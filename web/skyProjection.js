import { weatherBudget } from "./weatherProfile.js";
import { calibrationFor } from "./sceneCalibration.js";

// Off-axis pinhole, in units of the original image width. The principal
// point is at the registered horizon. A 180-degree panorama uses fixed
// equirectangular coordinates instead of a singular perspective matrix.
export function focalWidth(fov) {
  return fov > 0 && fov < 180 ? 0.5 / Math.tan(fov * Math.PI / 360) : 0;
}

// This existing window and its measured reflections were approved together.
// Keep the source identity across pack revisions. Other windows inherit the dome.
const legacyWindow = "792d0d50d902713adf07d7c0d8f5a5a12dbad7409905f42084962f4231fa40ef";

// Fit the sky once on the full source mask, before any viewport crop.
// Keep the mean ridge elevation of the plate when converting to 180°.
// A roof, cut-out window or all-sky column provides no ridge measurement.
export function skyForPlate(map, mask) {
  const camera = map.resources?.camera;
  if (!camera || map.hash === legacyWindow || landscapeLens(map)) return null;
  const { bearing, horizon, fov } = camera;
  if (![bearing, horizon, fov].every(Number.isFinite) ||
      horizon < 0 || horizon >= 1 || fov < 15 || fov >= 180) return null;
  const { cols, rows, width, height } = map;
  const aspect = width / height, focal = focalWidth(fov);
  let sum = 0, count = 0;
  for (let x = 0; x < cols; x++) {
    let y = 0;
    while (y < rows && mask[y * cols + x]) y++;
    if (!y || y === rows) continue;
    const ridge = y / rows;
    const range = Math.hypot(focal, (x + 0.5) / cols - 0.5);
    const altitude = Math.atan2((horizon - ridge) / aspect, range);
    sum += ridge + altitude * aspect / Math.PI;
    count++;
  }
  const zero = count ? sum / count : horizon;
  return { bearing, aspect, fov: 180, horizon: Math.max(0, Math.min(1, zero)), unitSky: true };
}

export function landscapeLens(map) {
  return calibrationFor(map).lens ?? null;
}

// Ease from the authored narrow crop back to centre as the viewport widens.
// Use viewport aspect only. The GPU passes normalised source dimensions.
function horizontalAnchor(lens, w, h) {
  if (lens?.portraitAnchor == null || !(w > 0 && h > 0)) return 0.5;
  const t = Math.min(1, Math.max(0, (1.25 - w / h) / 0.65));
  return 0.5 + (lens.portraitAnchor - 0.5) * t * t * (3 - 2 * t);
}

export function landscapePosition(map, w, h) {
  const lens = landscapeLens(map);
  return lens
    ? `${100 * horizontalAnchor(lens, w, h)}% ${lens.anchor * 100}%`
    : undefined;
}

// Legacy vertical calibration for the surveyed lake surface. Never
// apply it to the sky: resizing a window only changes the image crop.
export function verticalLimit(lens, top = 0, height = 1) {
  const reach = lens.horizon - top - height * lens.zenith;
  return reach / Math.sqrt(1 - (reach / (90 * lens.scale)) ** 2);
}

// object-position AND transform-origin use this same anchor. Thus overscan
// for CSS blur crops exactly the same pixels as the shader and glass.
export function coverCrop(width, height, w, h, blur = 0, lens = null) {
  const scale = Math.max(w / width, h / height) * (blur > 0 ? 1.08 : 1);
  const sw = Math.min(width, w / scale),
    sh = Math.min(height, h / scale);
  return {
    sx: (width - sw) * horizontalAnchor(lens, w, h),
    sy: (height - sh) * (lens?.anchor ?? 0.5),
    sw,
    sh,
  };
}

// Read the compact mask only on layout changes. Malformed, missing or
// completely cropped masks must not put a sun over a wall or a mountain.
export function projectSky(map, w, h, blur = 0, avoid = []) {
  if (map?.v !== 1 || ![w, h].every((n) => Number.isFinite(n) && n > 0))
    return null;
  const { width, height, cols, rows, runs } = map;
  if (
    ![width, height, cols, rows].every(
      (n) => Number.isInteger(n) && n > 0 && n <= 100000,
    ) ||
    cols > 1024 ||
    rows > 1024 ||
    cols * rows > 262144 ||
    !Array.isArray(runs) ||
    !runs.length ||
    runs.length % 2 ||
    runs.length > 2 * cols * rows
  )
    return null;
  const mask = new Uint8Array(cols * rows);
  let end = 0;
  for (let i = 0; i < runs.length; i += 2) {
    const start = runs[i],
      length = runs[i + 1];
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(length) ||
      start < end ||
      length < 1 ||
      start + length > mask.length
    )
      return null;
    end = start + length;
    mask.fill(1, start, end);
  }
  const lens = landscapeLens(map);
  const registered = skyForPlate(map, mask) ?? lens ?? map.resources?.camera;
  const camera = registered && Number.isFinite(registered.bearing) &&
    Number.isFinite(registered.horizon) && registered.fov > 0 && registered.fov <= 360
    ? { ...registered, aspect: width / height } : null;
  const crop = coverCrop(width, height, w, h, blur, lens);
  const sx = (crop.sx * cols) / width,
    sy = (crop.sy * rows) / height;
  const sw = (crop.sw * cols) / width,
    sh = (crop.sh * rows) / height;
  const dx = sw / w,
    dy = sh / h;
  const firstCol = Math.floor(sx),
    lastCol = Math.min(cols, Math.ceil(sx + sw));
  const firstRow = Math.floor(sy),
    lastRow = Math.min(rows, Math.ceil(sy + sh));
  // Prefix sums allow a constant-time check of the entire proposed disc,
  // including thin foreground obstructions between sample positions.
  const stride = cols + 1;
  const sums = new Uint32Array(stride * (rows + 1));
  let top = h,
    bottom = 0;
  for (let y = firstRow; y < lastRow; y++) {
    let rowSum = 0;
    for (let x = firstCol; x < lastCol; x++) {
      rowSum += mask[y * cols + x];
      const i = y * stride + x + 1;
      sums[i + stride] = sums[i] + rowSum;
    }
    if (rowSum) {
      top = Math.min(top, Math.max(0, (y - sy) / dy));
      bottom = Math.max(bottom, Math.min(h, (y + 1 - sy) / dy));
    }
  }
  if (bottom <= top) return null;
  function clear(x, y, r) {
    if (x < r || x + r > w || y - r < top || y + r > bottom) return false;
    const l = Math.max(firstCol, Math.floor(sx + (x - r) * dx)),
      rgt = Math.min(lastCol, Math.ceil(sx + (x + r) * dx));
    const a = Math.max(firstRow, Math.floor(sy + (y - r) * dy)),
      b = Math.min(lastRow, Math.ceil(sy + (y + r) * dy));
    return (
      sums[b * stride + rgt] -
        sums[b * stride + l] -
        sums[a * stride + rgt] +
        sums[a * stride + l] ===
      (rgt - l) * (b - a)
    );
  }
  const { scale } = weatherBudget(w, h, 1);
  const radius = 22 * scale;
  const rings = [1, 1.35, 2, 3, 4];
  const bolts = [];
  let orb = null,
    best = -Infinity;
  // Bound the search independently of device resolution. Prefer an open
  // upper third and a generous halo, with a strong penalty under controls.
  const stepX = w / 128,
    stepY = (bottom - top) / 72;
  for (let i = 1; i < 128; i++) {
    const x = i * stepX;
    let start = null,
      longest = 0,
      origin = 0;
    for (let j = 0; j <= 72; j++) {
      const y = top + (j + 0.5) * stepY;
      if (j < 72 && clear(x, y, 4 * scale)) {
        if (start === null) start = y;
      } else {
        if (start !== null && y - stepY / 2 - start > longest) {
          longest = y - stepY / 2 - start;
          origin = start;
        }
        start = null;
        continue;
      }
      // Registered scenes use the ephemeris rather than a guessed opening.
      if (camera || !clear(x, y, radius * 0.64)) continue;
      let space = 0.64;
      for (const k of rings) {
        if (!clear(x, y, radius * k)) break;
        space = k;
      }
      const pad = radius + 7;
      const blocked = avoid.some(
        (r) =>
          x > r.left - pad &&
          x < r.right + pad &&
          y > r.top - pad &&
          y < r.bottom + pad,
      );
      const score =
        Math.min(space, 1.35) * 3 +
        space * 0.4 -
        Math.min(Math.abs(x / w - 0.28), Math.abs(x / w - 0.72)) * 2 -
        Math.abs(y / h - 0.14) * 3 -
        (blocked ? 10 : 0);
      if (score > best) {
        best = score;
        orb = { x, y, radius: Math.min(radius, space * radius * 0.88) };
      }
    }
    if (longest > 35 * scale && x > w * 0.04 && x < w * 0.96)
      bolts.push({ x, y: origin, length: Math.min(longest, 0.38 * h) });
  }
  const threshold = bolts.reduce((v, b) => Math.max(v, b.length * 0.6), 0);
  return {
    ...(camera && { camera }),
    mask,
    cols,
    rows,
    sx,
    sy,
    sw,
    sh,
    top,
    bottom,
    orb,
    bolts: bolts.filter((b) => b.length >= threshold),
  };
}

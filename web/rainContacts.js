import { coverCrop } from "./skyProjection.js";
import { calibrationFor } from "./sceneCalibration.js";
import { expand } from "./landscape/regions.js";
import { waterline } from "./landscape/shore.js";
import { windowProfile } from "./windowWeather.js";
import { climate, smooth } from "./landscape/climate.js";
import { lakeClearance } from "./landscape/lake-basin.js";

const clamp = (v) => Math.min(1, Math.max(0, v));

// Project the horizontal water plane in full-plate UV, before any crop.
// For a pinhole, projected radius / image height = R * (v - horizon) / H.
// Use a 12 cm reference wave at 2% of image height as unit proximity.
// A validated eye height above local ground estimates H. Without it,
// retain relative perspective to the image foot, never to the last wet row.
export function rainPlane(map) {
  const horizon = map.resources?.camera?.horizon;
  const shore = map.waterType === "lake" ? map.shore : undefined;
  const first = Math.floor(map.regions?.water?.[0] / map.cols) / map.rows;
  const origin = [shore, horizon, first].find(
    v => Number.isFinite(v) && v >= 0 && v < 1,
  ) ?? 0;
  const height = windowProfile(map)?.heightM;
  const gain = Math.min(
    1 / Math.max(0.04, 1 - origin),
    height > 0 ? 0.12 / (0.02 * height) : Infinity,
  );
  // Shared onset and full visibility for individually resolved impacts.
  return [origin, gain, 0.055, 0.46];
}

// Rain and glass are in CSS pixels, the semantic mask is in uncropped
// source coordinates. This projection works before the GPU texture arrives.
export function rainWater(map, w, h, blur) {
  if (map?.v !== 1 || !map.regions?.water) return null;
  const { width, height, cols, rows, regions } = map;
  if (
    ![width, height, cols, rows].every((n) => Number.isInteger(n) && n > 0) ||
    cols > 1024 ||
    rows > 1024 ||
    !(w > 0 && h > 0)
  )
    return null;
  const water = expand(regions.water, cols * rows);
  if (!water) return null;
  const protectedArea = expand(regions.protected, water.length);
  const sky = expand(map.runs, water.length);
  const { lens, basin: sections } = calibrationFor(map);
  const { sx, sy, sw, sh } = coverCrop(width, height, w, h, blur, lens);
  const left = (sx * cols) / width,
    top = (sy * rows) / height;
  const dx = (sw * cols) / (width * w),
    dy = (sh * rows) / (height * h);
  let first = rows,
    last = 0;
  for (let i = 0; i < water.length; i++) {
    if (!water[i]) continue;
    if (sky?.[i] || protectedArea?.[i]) {
      water[i] = 0;
      continue;
    }
    if ((i % cols) + 1 <= left || i % cols >= left + w * dx) continue;
    const row = Math.floor(i / cols);
    first = Math.min(first, row);
    last = Math.max(last, row + 1);
  }
  const start = Math.max(0, (first - top) / dy),
    end = Math.min(h, (last - top) / dy);
  if (end <= start) return null;
  const basin =
    sections && waterline(map, (i) => water[i]).aligned ? sections : null;
  const [origin, gain, onset, full] = rainPlane(map);
  return {
    start,
    end,
    onset,
    full,
    // Intersection and projection are inverses. A drop in front of a
    // distant river continues below the viewport instead of landing on it.
    surfaceY(proximity) {
      return ((origin + proximity / gain) * rows - top) / dy;
    },
    depth(y) {
      return clamp(((top + y * dy) / rows - origin) * gain);
    },
    // Ice is registered to the exact far shore, not the first row of
    // the coarse water mask. Undo cropping and blur in both dimensions.
    clearance: basin
      ? (x, y, rx, ry) =>
          lakeClearance(
            basin,
            (left + (x - rx) * dx) / cols,
            (left + (x + rx) * dx) / cols,
            ((top + (y - ry) * dy) / rows - map.shore) / (1 - map.shore),
            ((top + (y + ry) * dy) / rows - map.shore) / (1 - map.shore),
          )
      : null,
    // Test the footprint only at impact. Never clip a ring to the bank
    // with a horizontal screen-space line or let it spill onto foreground.
    fits(x, y, rx, ry) {
      if (x - rx < 0 || x + rx >= w || y - ry < start || y + ry >= end)
        return false;
      const l = Math.floor(left + (x - rx) * dx),
        r = Math.floor(left + (x + rx) * dx);
      const b = Math.floor(top + (y + ry) * dy);
      for (let j = Math.floor(top + (y - ry) * dy); j <= b; j++)
        for (let i = l; i <= r; i++) if (!water[j * cols + i]) return false;
      return true;
    },
  };
}

// These are the few larger drops close enough to follow from air to water.
// Dense unresolved capillary waves are handled separately by the material.
export function rainContacts(map, w, h, blur, random = Math.random) {
  const water = rainWater(map, w, h, blur);
  if (!water) return null;
  const river =
    map.waterType === "river" &&
    map.resources?.version === 2 &&
    !!map.resources.maps?.river;
  let riverPass = false;
  const hits = [];
  // Six visible events per screen column. Excess overlapping impacts
  // keep their CPU splash on the original path only.
  const bins = new Float32Array(12 * 6 * 4);
  const counts = new Uint8Array(12);
  // One exactly representable 24-bit row mask per column. Empty tiles
  // can skip the search for contact centres, especially on 4K surfaces.
  const rows = new Float32Array(12);
  let previous,
    fallbackIce = 0,
    iceLoad = 0,
    useBasin = false,
    riverIce = false,
    amount,
    chop,
    light,
    active,
    scale,
    now;
  function clear() {
    hits.length = 0;
    active = false;
  }
  function begin(profile, frame, options, t, s, environmentIce) {
    // Only the active river shader understands packed lifetimes and can
    // clip against the moving ice edge. Discard stale hits on fallback.
    const measured = river && !!frame?.measuredRiver;
    if (riverPass !== measured) hits.length = 0;
    riverPass = measured;
    riverIce = river && (frame?.ice ?? environmentIce ?? 0) > 0;
    if (map.waterType === "lake") {
      const sharedIce = frame?.ice ?? environmentIce;
      // Standalone legacy callers may have no environment frame yet.
      if (sharedIce == null && previous !== options.live) {
        previous = options.live;
        fallbackIce = climate(
          previous || {},
          options.lat,
          options.lon,
          options.previewNow,
        ).ice;
      }
      const ice = sharedIce ?? fallbackIce;
      // Only the registered WebGL lake uses the same basin as the CPU.
      // Include the moving edge's exposure during a city change.
      useBasin = !!water.clearance && !!frame?.measuredLake;
      iceLoad = ice > 0.001 ? ice + (frame?.iceSweep ?? 0) : 0;
      if (iceLoad >= 1 || (iceLoad > 0 && !useBasin)) {
        clear();
        return false;
      }
    }
    now = t;
    scale = s;
    chop = clamp((frame?.speed ?? profile.speed ?? 0) / 42);
    light = frame?.light ?? (profile.night ? 0 : 1);
    amount = clamp(
      frame?.surfaceRain ?? profile.surfaceRain ?? profile.intensity,
    );
    if (!(amount > 0)) {
      clear();
      return false;
    }
    active = true;
    return true;
  }
  // Only the segment crossing the drop's own water plane may emit a
  // pulse. No random trials along a trajectory or new origin per frame.
  function strike(x, y, vy, slope, dt, hy, mass, column = 1) {
    if (
      !active ||
      !(dt > 0 && vy > 0 && hy <= y && hy >= y - vy * dt) ||
      hits.length >= 112
    )
      return null;
    const hx = x - (y - hy) * slope;
    const depth = water.depth(hy);
    const detail = smooth(water.onset, water.full, depth);
    if (!detail) return null;
    // Sample at impact. Later changes in rainfall cannot rescale this hit.
    // Match rainRing's response while retaining the mass of the falling drop.
    const flux = clamp(amount * column);
    const load = smooth(0.02, 0.8, flux);
    const strength = clamp(mass) * (0.53 + 0.47 * flux);
    const size = scale * (0.3 + 0.87 * depth) * (0.57 + 0.56 * strength) *
      (0.76 + 0.24 * load);
    const rx = size * (12 + 7 * strength) * (1 - 0.15 * chop);
    const ry = rx * (0.105 + 0.23 * depth);
    // Include the widest stroke, its antialiasing, the raised bright arc
    // and the ejected bead throughout the entire life of the splash.
    const pad = 1.4 + 0.44 * size;
    const ex = rx + pad;
    const ey = Math.max(1.4 * ry + 0.28 + 0.51 * size, 3.8 * size) + pad;
    if (!water.fits(hx, hy, ex, ey)) return null;
    const clearance = useBasin ? water.clearance(hx, hy, ex, ey) : 0;
    if (iceLoad > 0 && clearance <= iceLoad) return null;
    // Test the taller spray separately so a bank can obscure the beads
    // without suppressing a valid ripple. Never guess a moving ice edge.
    const spray = smooth(0.36, 0.82, depth) * smooth(0.21, 0.61, flux) *
      smooth(0.49, 0.82, mass);
    const top = 12 * size + pad;
    const canLift = spray >= 0.01 && !riverIce && water.fits(hx, hy, ex, top);
    const sprayClearance = canLift && useBasin ? water.clearance(hx, hy, ex, top) : 0;
    const hit = {
      detail,
      spray: canLift ? spray : 0,
      sprayClearance,
      x: hx,
      y: hy,
      born: now - (y - hy) / vy,
      life: (0.29 + 0.32 * strength) * (0.9 + 0.1 * load) * (1 - 0.31 * chop),
      rx,
      ry,
      size,
      strength,
      clearance,
      side: random() * 2 - 1,
      lean: Math.max(-1, Math.min(1, slope)),
    };
    hits.push(hit);
    return hit;
  }
  function impulses() {
    if (!active || !hits.length) return null;
    bins.fill(0);
    counts.fill(0);
    rows.fill(0);
    // Prioritize the young, steep part of a wave. Rings keep the
    // same centre as their streak even when the wind changes.
    for (let i = hits.length - 1; i >= 0; i--) {
      const hit = hits[i];
      hit.packed = false;
      const age = (now - hit.born) / hit.life;
      if (age < 0 || age >= 1 || (iceLoad > 0 && hit.clearance <= iceLoad))
        continue;
      const col = Math.floor((12 * hit.x) / w);
      if (counts[col] >= 6) continue;
      const offset = 4 * (6 * col + counts[col]++);
      bins[offset] = hit.x;
      bins[offset + 1] = hit.y;
      // See river-rain.glsl. Preserve the original air contact and encode
      // both its lifetime in ms and normalized age in one highp float.
      // Leave headroom for rounding up to the next integer in Float32.
      bins[offset + 2] = riverPass
        ? -(Math.round(hit.life * 1000) + Math.min(age, 0.9999))
        : age;
      bins[offset + 3] = hit.rx;
      const reach = 0.335 * hit.rx + 1.1;
      const top = Math.max(0, Math.floor((24 * (hit.y - reach)) / h));
      const bottom = Math.min(23, Math.floor((24 * (hit.y + reach)) / h));
      rows[col] |= (2 << bottom) - (1 << top);
      hit.packed = true;
    }
    return bins;
  }
  function paint(g, illumination) {
    if (!hits.length) return;
    // A stationary CSS ring would double the advected wave and paint on
    // ice. Retire the CPU events even on frames without a GPU draw.
    if (riverPass) {
      let count = 0;
      for (const hit of hits) {
        const age = now - hit.born;
        if (age >= hit.life) continue;
        hits[count++] = hit;
        // Advected river rings remain GPU-only. Only the airborne part
        // keeps the original impact as its launch point.
        if (g && !riverIce && hit.spray && age < 0.25) {
          g.save();
          g.lineCap = "round";
          drawSpray(g, hit, age, light, illumination);
          g.restore();
        }
      }
      hits.length = count;
      return;
    }
    g.save();
    g.lineCap = "round";
    let count = 0;
    for (const hit of hits) {
      const age = now - hit.born;
      if (age >= hit.life || (iceLoad > 0 && hit.clearance <= iceLoad))
        continue;
      hits[count++] = hit;
      const open = iceLoad ? clamp((hit.clearance - iceLoad) / 0.05) : 1;
      drawHit(g, hit, age, light, open * hit.detail, illumination);
      if (hit.spray && !riverIce && (!iceLoad || hit.sprayClearance > iceLoad))
        drawSpray(g, hit, age, light, illumination);
    }
    hits.length = count;
    g.restore();
  }
  return {
    begin,
    strike,
    paint,
    clear,
    surfaceY: water.surfaceY,
    impulses,
    rows,
  };
}

function drawHit(g, hit, age, light, open, illumination) {
  const { x, y, rx, ry, size, side, strength, lean } = hit;
  const u = age / hit.life;
  const sky = illumination?.sky ?? 0.12 + 0.4 * light;
  const intensity =
    open *
    (0.32 + 0.68 * strength) *
    (0.09 + 0.94 * sky + 0.24 * (illumination?.direct ?? 0));
  const travel = Math.sqrt(u);
  const a = rx * travel,
    b = ry * travel;
  const alpha =
    intensity *
    Math.min(1, age / 0.048) *
    (1 - u) ** 1.5 *
    (hit.packed ? 0.28 : 1);
  const lift = 0.28 + 0.51 * size;
  // Only segments of the inclined facets catch the sky. The opposing
  // dark trough and a shorter trailing arc break up on the wind waves.
  const offset = a * (0.27 * side + 0.11 * lean);
  g.lineWidth = 0.46 + 0.68 * size;
  g.beginPath();
  g.moveTo(x - 0.84 * a, y + 0.38 * b);
  g.bezierCurveTo(
    x - 0.6 * a,
    y + 1.17 * b,
    x + 0.31 * a + offset,
    y + 1.18 * b,
    x + 0.9 * a,
    y + (0.34 + 0.17 * side) * b,
  );
  g.moveTo(x - 0.65 * a, y - 0.63 * b);
  g.quadraticCurveTo(x + offset, y - 1.27 * b, x + 0.68 * a, y - 0.72 * b);
  g.strokeStyle = "#061728";
  g.globalAlpha = alpha * 0.49;
  g.stroke();
  g.beginPath();
  g.moveTo(x - 0.75 * a, y + 0.54 * b - lift);
  g.quadraticCurveTo(
    x + offset,
    y + 1.39 * b - lift,
    x + 0.8 * a,
    y + 0.48 * b - lift,
  );
  g.moveTo(x - 0.57 * a + offset, y - 0.74 * b - lift);
  g.quadraticCurveTo(
    x + offset,
    y - 1.25 * b - lift,
    x + 0.46 * a + offset,
    y - 0.78 * b - lift,
  );
  if (u > 0.19 && strength > 0.54) {
    g.moveTo(x - 0.48 * a, y + 0.17 * b);
    g.quadraticCurveTo(
      x + offset * 0.3,
      y + 0.68 * b,
      x + 0.34 * a,
      y + 0.31 * b,
    );
  }
  g.strokeStyle = (illumination?.warmth ?? 0) > 0.25 ? "#e9d4ba" : "#b2c4d3";
  g.globalAlpha = alpha * 0.42;
  g.stroke();
  const v = age / (0.086 + 0.068 * strength);
  if (v < 1 && !hit.spray) {
    // The crown rebounds briefly. Ejected beads retain a little crosswind
    // but the origin of the expanding wave stays on the water.
    const hop = 4 * v * (1 - v) * size;
    const cx = x + size * v * (lean * 2 + side);
    g.lineWidth = 0.58 + size * 0.87;
    g.globalAlpha = 0.56 * intensity * (1 - v * v);
    g.beginPath();
    g.moveTo(cx, y - 0.3 * hop);
    g.lineTo(cx + hop * 0.31 * lean, y - hop * (1.1 + strength));
    if (strength > 0.58) {
      const bx = cx + (side > 0 ? 1 : -1) * size * (0.9 + 1.6 * v);
      g.moveTo(bx, y - 3.8 * hop);
      g.lineTo(bx + 0.04, y - 3.65 * hop);
    }
    g.stroke();
  }
}

// A short water crown collapses before the heavier beads fall back.
// All motion uses the original sub-frame impact time, never a frame RNG.
function drawSpray(g, hit, age, light, illumination) {
  const { x, y, size, strength, spray, side, lean } = hit;
  const t = age / (0.15 + 0.08 * strength);
  if (t <= 0 || t >= 1) return;
  const sky = illumination?.sky ?? 0.12 + 0.4 * light;
  const glint = clamp(0.14 + 1.33 * sky + 0.23 * (illumination?.direct ?? 0));
  const alpha = glint * Math.sqrt(spray) * smooth(0, 0.08, t) * (1 - smooth(0.6, 1, t));
  const drift = size * (2.1 * lean + side);
  const span = size * (2.6 + 2.3 * strength);
  const lift = size * (4.1 + 6.9 * spray);
  const tone = (illumination?.warmth ?? 0) > 0.25 ? "#ffebca" : "#dfedfb";
  if (t < 0.65) {
    const v = t / 0.65;
    const peak = lift * 0.45 * 4 * v * (1 - v);
    const r = span * (0.27 + 0.59 * v);
    const cx = x + drift * t;
    g.beginPath();
    g.moveTo(cx - r, y - peak * (0.64 + 0.22 * side));
    g.quadraticCurveTo(cx - r * 0.29, y + 0.25 * size, cx, y - peak * 0.17);
    g.quadraticCurveTo(cx + r * 0.38, y, cx + r, y - peak * (0.64 - 0.22 * side));
    g.moveTo(cx, y);
    g.lineTo(cx + 0.23 * drift, y - peak);
    g.strokeStyle = "#102736";
    g.globalAlpha = alpha * 0.42;
    g.lineWidth = 0.9 + 1.52 * size;
    g.stroke();
    g.strokeStyle = tone;
    g.globalAlpha = alpha;
    g.lineWidth = 0.4 + 0.85 * size;
    g.stroke();
  }
  g.beginPath();
  for (let i = 0; i < (spray > 0.45 ? 3 : 2); ++i) {
    const v = t / (1 - 0.14 * i);
    if (v >= 1) continue;
    const dir = i === 2 ? -side * 0.33 : i ? 1 : -1;
    const bx = x + (dir * span + drift) * v;
    const by = y - lift * (0.83 - 0.17 * dir * side + (i === 2 ? 0.10 : 0)) * 4 * v * (1 - v);
    g.moveTo(bx, by);
    g.lineTo(bx - dir * 0.16 * size, by + size * (1 - 2 * v));
  }
  g.lineWidth = 0.42 + 0.86 * size;
  g.strokeStyle = tone;
  g.globalAlpha = alpha;
  g.stroke();
}

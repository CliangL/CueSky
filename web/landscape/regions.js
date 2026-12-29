import { mapShore, waterline } from "./shore.js";
import { projectSurfaceWind } from "./climate.js";
import { focalWidth, skyForPlate, verticalLimit } from "../skyProjection.js";
export { focalWidth };
import { calibrationFor } from "../sceneCalibration.js";
export { regionCapabilities as capabilities } from "../../sky/manifest.js";
// Mask channels are independent of the sky bounding rectangle. A panorama
// cropped to the lake or framed by a window may have no visible sky at all.
const channels = ["sky", "water", "trees", "mountain"];
const clip = (v) => Math.max(0, Math.min(1, v));

export function expand(runs, size) {
  if (
    !Array.isArray(runs) ||
    !runs.length ||
    runs.length % 2 ||
    runs.length > 2 * size ||
    !Number.isInteger(size) ||
    size < 1 ||
    size > 262144
  )
    return null;
  const out = new Uint8Array(size);
  let end = 0;
  for (let i = 0; i < runs.length; i += 2) {
    const a = runs[i],
      n = runs[i + 1];
    if (
      !Number.isInteger(a) ||
      !Number.isInteger(n) ||
      n <= 0 ||
      a < end ||
      a + n > size
    )
      return null;
    end = a + n;
    out.fill(255, a, end);
  }
  return out;
}
export function decode(map) {
  const w = map?.cols,
    h = map?.rows;
  if (
    map?.v !== 1 ||
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w < 2 ||
    h < 2 ||
    w > 1024 ||
    h > 1024 ||
    w * h > 262144 ||
    !Number.isFinite(map.width + map.height) ||
    !(map.width > 0 && map.height > 0)
  )
    return null;
  const data = new Uint8Array(w * h * 4);
  const active = {},
    details = new Uint8Array(data.length);
  for (const [ch, kind] of ["snow", "mist", "protected"].entries()) {
    const mask = expand(map.regions?.[kind], w * h);
    if (mask)
      for (let i = 0; i < mask.length; i++) details[i * 4 + ch] = mask[i];
  }
  let skyCamera = null;
  for (const [ch, kind] of channels.entries()) {
    const mask = expand(ch === 0 ? map.runs : map.regions?.[kind], w * h);
    if (!mask) continue;
    if (ch === 0) skyCamera = skyForPlate(map, mask);
    for (let k = 0; k < mask.length; k++) {
      const j = 4 * k;
      if (!mask[k] || details[j + 2] || data[j] || data[j + 1] || data[j + 2])
        continue;
      data[j + ch] = 255;
      active[kind] = true;
    }
  }
  const interior = map.type === "interior";
  if (!Object.values(active).some(Boolean) && !interior && map.type !== "other")
    return null;
  const aspect = map.width / map.height;
  // Compute at the original polygon grid resolution, once per background.
  if (map.waterType === "lake")
    mapShore({ w, h, active, aspect, data }, details);
  else for (let i = 3; i < details.length; i += 4) details[i] = 255;
  const bank = active.water && waterline(map, (i) => data[4 * i + 1]);
  const panorama = !!(
    active.sky &&
    active.water &&
    map.waterType === "lake" &&
    !interior &&
    bank.aligned
  );
  const { lens, basin, optics } = calibrationFor(map);
  return refine(
    {
      w,
      h,
      data,
      active,
      details,
      dw: w,
      dh: h,
      interior,
      mist: !!map.regions?.mist?.length,
      window: !!map.regions?.window?.length,
      waterType: map.waterType,
      vegetation: map.vegetation,
      side: map.lightFrom === "left" ? -1 : map.lightFrom === "right" ? 1 : 0,
      shore: panorama ? map.shore : (bank?.median ?? 0.47),
      skyCamera,
      bearing: 180,
      fov: panorama ? 154 : 132,
      ...(lens && { ...lens, limit: verticalLimit(lens) }),
      basin: panorama ? basin : null,
      opticalAtlas: active.sky ? optics : null,
      aspect,
      panorama,
    },
    map.source === "template" ? map.geometry : null,
  );
}

export function project(body, area) {
  const delta = ((body.az - area.bearing + 540) % 360) - 180;
  const horizon = area.horizon ?? area.shore;
  const focal = focalWidth(area.fov);
  if (!focal) return [0.5 + delta / area.fov, horizon - body.alt * area.aspect / area.fov];
  const yaw = delta * Math.PI / 180, pitch = body.alt * Math.PI / 180;
  const forward = Math.cos(pitch) * Math.cos(yaw);
  // Never fold the back hemisphere onto the image. Keep finite UVs for
  // off-screen light probes, which receive the actual direction separately.
  if (forward <= 1e-6) return [delta < 0 ? -2 : 3, horizon - Math.sin(pitch)];
  return [
    0.5 + focal * Math.cos(pitch) * Math.sin(yaw) / forward,
    horizon - focal * area.aspect * Math.sin(pitch) / forward,
  ];
}

// Direction of the bright limb on the disc, measured clockwise from the
// screen's right axis. The terminator uses the same angle in 2D and WebGL.
export function lunarTilt(sun, moon) {
  const theta = ((sun.az - moon.az) * Math.PI) / 180;
  const elevation = (moon.alt * Math.PI) / 180;
  const rise = (sun.alt * Math.PI) / 180;
  return Math.atan2(
    Math.sin(elevation) * Math.cos(rise) * Math.cos(theta) -
      Math.cos(elevation) * Math.sin(rise),
    Math.sin(theta) * Math.cos(rise),
  );
}

export function surfaceAt(area, uv, channel) {
  const [u, v] = uv;
  if (!area || u < 0 || u >= 1 || v < 0 || v >= 1) return false;
  return (
    area.data[
      4 * (Math.floor(u * area.w) + area.w * Math.floor(v * area.h)) + channel
    ] > 127
  );
}

// Sample one continuous surface gust for both components. Cloud decks
// keep their pressure-level winds. Local waves and branches retain inertia.
export function gustEnvelope(t) {
  return clip(
    0.45 +
      0.28 * Math.sin(t * 1.3) +
      0.17 * Math.sin(t * 2.75) +
      0.1 * Math.sin(t * 0.327),
  );
}

export function surfaceVelocity(c, t) {
  const pulse = c.gust > 0 ? gustEnvelope(t) : 0;
  const mean = Math.hypot(c.windEast, c.windNorth);
  // The source bearing survives a calm mean. Older observations may
  // carry just a gust magnitude, in which case follow the mean wind.
  const ratio = mean ? (c.gust ?? 0) / mean : 0;
  return {
    windEast: c.windEast + pulse * (c.gustEast ?? c.windEast * ratio),
    windNorth: c.windNorth + pulse * (c.gustNorth ?? c.windNorth * ratio),
  };
}

export function illumination(c, area, t) {
  const sun = project(c.sun, area), moon = project(c.moon, area);
  const mean = Math.hypot(c.windEast, c.windNorth);
  const vector = surfaceVelocity(c, t);
  const { across, alongView, speed } = projectSurfaceWind(vector, area.bearing);
  return {
    sun,
    moon,
    wind: across,
    alongView,
    light: clip((c.sun.alt + 8) / 14),
    speed,
    surge: clip((speed - mean) / 18),
  };
}

function refine(area, g) {
  if (
    !g ||
    ![g.w, g.h].every((n) => Number.isInteger(n) && n >= 40 && n <= 4096)
  )
    return area;
  const { skyline } = g;
  const sky =
    area.active.sky &&
    Array.isArray(skyline) &&
    skyline.length === g.w &&
    skyline.every((x) => Number.isInteger(x) && x >= 0 && x <= g.h);
  if (!sky || !area.panorama) return area;
  // Keep the 4K contour lightweight. Area textures are shared across frames.
  const scale = Math.min(1, 1920 / g.w, 1350 / g.h);
  const w = Math.round(g.w * scale),
    h = Math.round(g.h * scale);
  const ridge = Float32Array.from(
    { length: w },
    (_, x) => (skyline[Math.floor(((x + 0.5) * g.w) / w)] * h) / g.h,
  );
  const data = new Uint8Array(4 * w * h);
  const coast = Math.round(area.shore * h);
  for (let y = 0; y < h; y++) {
    const row = Math.floor((y * area.h) / h) * area.w;
    for (let x = 0; x < w; x++) {
      const at = 4 * (x + y * w),
        src = 4 * (row + Math.floor((x * area.w) / w));
      if (area.details[src + 2]) continue;
      if (y < ridge[x]) data[at] = Math.round(255 * Math.min(1, ridge[x] - y));
      else if (y >= coast && (area.data[src + 1] || y - coast < h / area.h))
        data[at + 1] = 255;
      else if (area.data[src + 2]) data[at + 2] = 255;
      else if (y < coast && area.active.mountain) data[at + 3] = 255;
    }
  }
  return { ...area, w, h, data };
}

export function canopy(area, crop, w, h) {
  if (!area.active.trees) return [];
  const [ox, oy, sw, sh] = crop,
    points = [];
  for (let i = 0; i < 34; i++) {
    const u = (i + 0.5 + 0.32 * Math.sin((i + 1) * 12.9898)) / 34;
    let first = -1,
      last = -1;
    for (let j = 0; j < 150; j++) {
      if (surfaceAt(area, [ox + u * sw, oy + ((j + 0.5) / 150) * sh], 2)) {
        if (first < 0) first = j;
        last = j;
      } else if (first >= 0) break;
    }
    const offset = Math.floor(
      (0.5 + 0.49 * Math.sin(i * 123.11)) * Math.min(last - first + 1, 5),
    );
    if (last - first >= 3)
      points.push({
        x: u * w,
        y: (h * (first + 0.5 + offset)) / 150,
        depth: clip((last - first) / 65),
      });
  }
  return points;
}

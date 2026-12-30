// A narrow desktop window is still a desktop. Track posture/input changes
// without re-running matchMedia for each render pass.
const touch = globalThis.matchMedia?.(
  "(pointer: coarse) and (hover: none), (horizontal-viewport-segments: 2), (vertical-viewport-segments: 2)",
);
export function mobileViewport() {
  return !!(touch?.matches || globalThis.navigator?.userAgentData?.mobile);
}

// Share the existing pacing controller across the scene and precipitation.
// Never change CSS pixels, the camera, the source registration or UI scaling.
export function wallpaperRatio(w, h, quality = 1, dpr = globalThis.devicePixelRatio || 1,
  mobile = mobileViewport()) {
  if (!mobile) return dpr;
  const cap = quality < 0.7 ? 1.25 : quality < 0.9 ? 1.5 : 2;
  return Math.min(dpr, cap, Math.max(1, Math.sqrt(2200000 / Math.max(1, w * h)) * cap / 2));
}

export function largeSurface(w, h, dpr) {
  return w * h * dpr * dpr > 1920 * 1080;
}

// Only the transparent precipitation canvas. Drops refracted by the pane
// and the landscape underneath still resolve at display density.
export function particleRatio(w, h, ratio, quality, bounded) {
  if (!bounded) return ratio;
  return Math.min(ratio, Math.sqrt((quality < .7 ? 1152000 : 1600000) / Math.max(1, w * h)));
}

// FXC can lose the entire WebGL context during linking, before the first
// timing sample. Older Intel iGPUs also saturate on the same shaders
// under ANGLE Vulkan. Never store a device identifier.
export function adapterProfile(gl, agent = globalThis.navigator?.userAgent ?? "") {
  if (!/Windows/.test(agent)) return "standard";
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const renderer = info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
  if (!renderer) return "unknown";
  return /Direct3D11|D3D11|Vulkan/i.test(renderer) &&
    /Intel.*(?:\bU?HD Graphics|Iris(?!.*Xe))|Microsoft Basic Render/i.test(renderer)
    ? "modest" : "standard";
}

export function boundedPrograms(gl, agent) {
  return adapterProfile(gl, agent) !== "standard";
}

const lakePixels = [520000, 720000, 980000, 1440000];
const scenePixels = [820000, 1250000, 1800000, 2600000];
const density = [1.5, 1.8, 2, 3];

// The precipitation layer has its own pixel limit. Keep the opaque view
// sharp even when particles and the shadow map are running at reduced size.
// Only a sustained run at 30 Hz can unlock the largest drawing buffer.
export function mobileSceneRatio(w, h, quality, detailed, wetLake, dpr = globalThis.devicePixelRatio || 1) {
  const level = quality < .7 ? 0 : quality < .9 ? 1 : detailed ? 3 : 2;
  const pixels = wetLake ? lakePixels : scenePixels;
  const limit = Math.sqrt(pixels[level] / Math.max(1, w * h));
  return Math.min(dpr, density[level], Math.max(1, limit));
}

// Shade the visible land at the output sampling density. Lighting remains
// independent, and the registered lamp/traffic atlas keeps master coordinates.
// A cropped portrait sees only part of a row, so use both crop axes.
export function mobileBackdrop(full, light, w, h, crop) {
  const scale = Math.min(1, Math.max(light[0] / full[0], light[1] / full[1],
    w / (full[0] * crop[2]), h / (full[1] * crop[3])));
  return full.map(n => Math.min(n, Math.ceil(n * scale)));
}

// Only intermediate, normalised-UV targets may shrink. Registered lamps,
// windows and road trajectories depend on absolute master pixel positions.
export function mobileTargets(full, registered, mobile = mobileViewport(), quality = 1) {
  if (!mobile) return { light: full, scene: full };
  // The existing controller steps down under sustained load and recovers
  // after a stable interval. Never resize a target on every frame.
  const height = quality < 0.7 ? 720 : quality < 0.9 ? 900 : 1080;
  const scale = Math.min(1, height / full[1], (height * 16 / 9) / full[0]);
  const light = full.map(n => Math.max(1, Math.round(n * scale)));
  return { light, scene: registered ? full : light };
}

// A lake can reflect the entire height of a plate. Keep every row and a
// lateral margin for bank rays, wave displacement, ice and light footprints.
// With narrow or unknown lenses keep the full environment.
export function environmentBand(width, crop, fov, enabled = true) {
  if (!enabled || !crop || !Number.isFinite(fov) || fov < 60 || !(crop[2] > 0)) return null;
  const pad = Math.max(0.125, 10 / fov);
  const left = Math.max(0, Math.floor((crop[0] - pad) * width));
  const right = Math.min(width, Math.ceil((crop[0] + crop[2] + pad) * width));
  return right > left && right - left < width * 0.95 ? [left, right - left] : null;
}

// Plan in source pixels, independent of DPR, device, scene ID and frame rate.
// Round outwards so small layout changes reuse the same upload and the
// native mip grid stays aligned. Reflections can reach any source row.
export function photoWindow(width, height, crop, fov, reflect = true) {
  if (!crop || !Number.isFinite(fov) || fov < 60 ||
      !crop.every(Number.isFinite) || !(crop[2] > 0 && crop[3] > 0) ||
      crop[0] < 0 || crop[1] < 0 || crop[0]+crop[2] > 1.000001 || crop[1]+crop[3] > 1.000001)
    return null;
  const band = environmentBand(width, crop, fov);
  const down = n => Math.max(0, Math.floor(n / 128) * 128);
  const up = n => Math.ceil(n / 128) * 128;
  const x = band ? down(band[0]) : 0;
  const end = band ? Math.min(width, up(band[0] + band[1])) : width;
  const y = reflect ? 0 : down(crop[1] * height - 64);
  const bottom = reflect ? height : Math.min(height, up((crop[1] + crop[3]) * height + 64));
  if ((end - x) * (bottom - y) >= width * height * 0.95) return null;
  return [x, y, end - x, bottom - y];
}

// Native assets and the environment retain the original coordinate system.
export function outputSize(w, h, dpr, limit = Infinity) {
  const size = [w, h].map((n) => Math.max(1, Math.round(n * (dpr || 1))));
  if (Math.max(...size) > limit) throw Error("Native viewport not supported");
  return size;
}
export function environmentSize(width, height, limit) {
  if (Math.max(width, height) > limit)
    throw Error("Native source not supported");
  return [width, height];
}

// The seasonal patch uses full-resolution, top-left coordinates. Read whole
// rows into the existing occlusion map, with one extra mip row on each side.
// An odd reduction can shift the filter footprint, so fall back to all rows.
export function depthRows(height, level, rect) {
  const step = 2 ** level;
  const rows = Math.max(1, height >> level);
  if (!rect?.[3] || height % step) return [0, rows];
  const start = Math.max(0, Math.floor(rect[1] / step) - 1);
  const end = Math.min(rows, Math.ceil((rect[1] + rect[3]) / step) + 1);
  return [start, end];
}

export function directLight(c, bearing) {
  const lunar = c.sun.alt < -1;
  const body = lunar ? c.moon : c.sun;
  const az = ((body.az - bearing) * Math.PI) / 180;
  const alt = (body.alt * Math.PI) / 180;
  // Ground frame: camera right, towards camera, up.
  return [
    Math.sin(az) * Math.cos(alt),
    -Math.cos(az) * Math.cos(alt),
    Math.sin(alt),
    Number(lunar),
  ];
}

const normalLight = Math.cos((0.2 * Math.PI) / 180);
const lowSun = Math.cos((0.02 * Math.PI) / 180);
const lowElevation = Math.sin((18 * Math.PI) / 180);

// A new instance owns one source and all its textures. Climate affects the
// colours, never the visibility of a ridge relative to a moving light.
export function passes() {
  let lastLight = null,
    lastEnvironment = -Infinity,
    prevSize = "",
    lastWeather = null,
    prevQuiet,
    reused = false;
  return ({
    lightDir,
    now,
    size,
    weather,
    quiet,
    quality,
    economy = false,
    constrained = false,
    spaced = false,
    paired,
    paceLake,
    force = false,
  }) => {
    // Long shadows move furthest at grazing incidence. Tighten only the
    // cached directional pass there, never the main animation's frame rate.
    const threshold =
      !lightDir[3] && lightDir[2] < lowElevation ? lowSun : normalLight;
    const relight =
      !lastLight ||
      lightDir[3] !== lastLight[3] ||
      lightDir[0] * lastLight[0] +
        lightDir[1] * lastLight[1] +
        lightDir[2] * lastLight[2] <
        threshold;
    const key = size.join("/");
    // One water frame may reuse the immediately preceding full-size sky and
    // terrain. Never extend a stale frame or delay a changed scene/light.
    const age = now - lastEnvironment;
    // A paced lake can reach the next water frame after a 50 ms input
    // interval. Preserve one reuse there too, never a second one.
    const due = economy ? age >= (quiet ? 240 : constrained ? 245 : quality < .7 ? 200 : 133) : spaced && !quiet
      ? age >= (quality < .9 ? 100 : 65)
      : paired
      ? reused || age >= (paceLake ? 65 : 48)
      : age >= (quiet ? 240 : quality < 0.7 ? 95 : quality < 0.9 ? 48 : 31);
    const environment =
      force ||
      relight ||
      prevSize !== key ||
      prevQuiet !== quiet ||
      lastWeather !== weather ||
      due;
    reused = paired && !environment;
    if (relight) lastLight = lightDir.slice();
    if (environment) {
      lastEnvironment = now;
      prevQuiet = quiet;
      prevSize = key;
      lastWeather = weather;
    }
    return { relight, environment };
  };
}

// Changing snowpack and wet ground have different time constants. Rebuild
// from the city's completed local days; no dependence on tab-open duration.
export function groundState(live, rain) {
  let frost = 0,
    thaw = 0;
  for (const day of Array.isArray(live?.history)
    ? live.history.slice(-14)
    : []) {
    if (!Number.isFinite(day?.mean)) continue;
    const frozenBefore = frost;
    frost = Math.min(1, Math.max(0, frost - day.mean / 32));
    // Only the ground frost lost today can replenish the melt film. Old
    // water drains each day, including on warm days with no frost left.
    // Keep this visual response independent of the instantaneous sun.
    const released = Math.max(0, frozenBefore - frost);
    const retained = day.mean > 0 ? Math.exp(-0.25 - day.mean / 15) : 0.55;
    thaw = Math.min(1, thaw * retained + 1.5 * released);
    if (thaw < 0.001) thaw = 0;
  }
  const loose = Math.min(1, Math.max(0, (live?.snowfall || 0) * 3));
  const wet = Math.min(1, Math.max(0, rain * 0.93 + thaw * 0.53));
  return [wet, frost, thaw, loose];
}

// Buffer dimensions are never a load-shedding control. The viewport
// uses physical pixels; off-screen buffers cover the original's full frame.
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
    const due = paired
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

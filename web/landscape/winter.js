import { smooth } from "./climate.js";

// Irradiance is continuous through the handoff at -1° in directLight.
// Cloud transmittance already accounts for reported visibility. Per-pixel
// occlusion by the relief and the moving cloud shadow follow on the GPU.
export function winterLight(enabled, c) {
  const sun = c.sun.alt;
  const night = 1 - smooth(-9, -1, sun);
  const lunar = smooth(-1, 19, c.moon.alt) * c.moon.lit ** 1.6;
  return [
    Number(enabled),
    night * lunar * c.direct,
    night,
    c.direct * smooth(-1, 5, sun),
  ];
}

// Match the accumulation model, including residual frost after precipitation
// stops. A near-freezing observation can prewarm the asset before the current
// interpolated climate catches up. Calendar winter alone is not evidence.
export function winterNeeded(c, live) {
  return Boolean(
    c?.ice > 0 || c?.snowCover > 0 || c?.snowing > 0 || c?.snowDepthCm > 0 ||
    c?.ground?.[1] > 0 || c?.ground?.[3] > 0 ||
    live?.snow_depth > 0 || live?.snowfall > 0 ||
    (Number.isFinite(c?.temperature) && c.temperature <= 2) ||
    (Number.isFinite(live?.temperature_2m) && live.temperature_2m <= 2)
  );
}

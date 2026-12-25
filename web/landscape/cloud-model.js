import { smooth } from "./climate.js";
import { lowerAir, valleyWeather } from "./valley.js";

// The base height is relative to the virtual camera. Height and column
// depth are bounded even in a thunderstorm. No isolated tower/supercell.
export function cloudModel(profile, c, motion) {
  const air = lowerAir(c),
    valley = valleyWeather(c, motion);
  if (!profile)
    return {
      lowerAir: air,
      valley,
      cloudLayout: [0, 0, 0, 0],
      cloudForm: [0, 0, 0, 0],
    };
  const bank = smooth(0.18, 0.95, c.low);
  const wet = Math.max(c.rain ?? 0, 0.7 * (c.snowing ?? 0), c.mist ?? 0);
  // Preserve humid dawn, twilight, fog and actual closed skies. Rise is
  // strongest for fair weather and high clouds over a broken low deck.
  const day = smooth(6, 20, c.sun.alt);
  const clearAir =
    day * (1 - (c.greySky ?? 0)) * (1 - (c.mist ?? 0)) * (1 - (c.rain ?? 0));
  const fair = Math.max(
    c.fairSky ?? 0,
    1 - smooth(0.26, 0.55, c.cover ?? c.low),
  );
  const layered = smooth(0.05, 0.5, (c.mid ?? 0) + 0.45 * (c.high ?? 0));
  // A broken deck can form well above dry valley air. With no low-level
  // flow to feed upslope scud, let its base clear the ridge. Ground calm
  // alone is insufficient when the pressure-level wind is still strong.
  const breeze = Math.max(
    Math.hypot(c.windEast, c.windNorth) + 0.18 * c.gust,
    Math.hypot(c.lowWindEast ?? c.windEast, c.lowWindNorth ?? c.windNorth),
  );
  const detached =
    clearAir *
    (1 - smooth(1, 6, breeze)) *
    (1 - smooth(0.64, 0.89, c.humidity)) *
    (1 - smooth(0.08, 0.55, c.obscurity)) *
    (1 - (c.snowing ?? 0)) *
    (1 - layered) *
    smooth(0.06, 0.32, c.low) *
    (1 - smooth(0.59, 0.82, c.low));
  const lift =
    clearAir *
    (1 - 0.68 * air[2]) *
    (1 - smooth(0.62, 0.96, c.low)) *
    Math.max(fair, 0.78 * layered);
  const raised = Math.max(lift, detached);
  const base =
    profile.baseM *
    (1 -
      0.48 * bank -
      0.16 * air[2] -
      0.12 * wet +
      0.63 * raised +
      0.24 * detached);
  air[1] *= 1 - Math.max(0.78 * lift, detached);
  valley[1] *= 1 - Math.max(0.9 * lift, detached);
  const height = profile.thickness * (1 - 0.24 * bank + 0.12 * air[1]);
  const groundMist = valley[0];
  valley[0] *= profile.pool;
  if (!profile.ridge) valley[1] = 0;
  const waterMist = profile.waterMist * groundMist;
  const sunWeight = smooth(-7, 0, c.sun.alt);
  function direction(body) {
    const az = ((body.az - c.bearing) * Math.PI) / 180;
    const alt = (body.alt * Math.PI) / 180;
    return [
      Math.sin(az) * Math.cos(alt),
      Math.cos(az) * Math.cos(alt),
      Math.sin(alt),
    ];
  }
  const sun = direction(c.sun);
  const light = direction(c.moon).map((x, i) => x + (sun[i] - x) * sunWeight);
  return {
    lowerAir: air,
    valley,
    cloudLayout: [1, base / profile.rangeM, profile.ridge ? 1 : 0, waterMist],
    // Preserve legacy packet metadata, not per-wallpaper clock rates.
    cloudForm: [height, 0.78, bank, clearAir],
    cloudSky: [raised, fair, layered, detached],
    cloudLight: [light[0], light[1], Math.max(0.12, light[2]), sunWeight],
  };
}

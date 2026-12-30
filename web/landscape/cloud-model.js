import { smooth } from "./climate.js";
import { lowerAir, valleyWeather } from "./valley.js";
import { cloudBoundaries, cloudLighting } from "./cloud-irradiance.js";

// Authored clear-sky distances already refer to the lens. Only the humid
// low bank descends towards a common ground datum. Blend that correction in
// with the weather, keeping the sun, scattering tables and upper winds on
// their original levels. The cloud base is a proxy, not a measured ceiling.
function windowDeck(profile, c, base, wet, air) {
  const eye = c.windowWeather?.heightM;
  if (!Number.isFinite(eye) || eye <= 0 || profile.ridge || !(base > 0))
    return [0, 0, 0, 0];
  const bank = smooth(0.33, 0.9, c.low) * air[2] *
    (0.26 + 0.74 * smooth(0.04, 0.72, wet));
  if (!(bank > 0)) return [0, 0, 0, 0];
  // A finite cloud layer occupies a band around the estimated base.
  // Outside that band use the geometric separation exactly. As the eye
  // enters it, let the remaining clearance decay with a continuous slope.
  const descent = eye * bank;
  const thickness = base * profile.thickness;
  const gap = base - descent;
  const span = gap >= thickness ? gap : thickness / (2 - gap / thickness);
  // Apparent shift for a parcel with finite extent along the ray.
  const magnification = (base - span) / (2 * base - span);
  const fringe = 0.022 + 0.047 * air[1] + 0.02 * magnification;
  return [bank * smooth(0, 45, eye), magnification, fringe, span / profile.rangeM];
}

// The base height is relative to the virtual camera. Height and column
// depth are bounded even in a thunderstorm. No isolated tower/supercell.
export function cloudModel(profile, c, motion, duskAmount = 0) {
  const air = lowerAir(c),
    valley = valleyWeather(c, motion);
  if (!profile)
    return {
      lowerAir: air,
      valley,
      cloudLayout: [0, 0, 0, 0],
      windowCloud: [0, 0, 0, 0],
      cloudForm: [0, 0, 0, 0],
      middleLift: 0,
      ...(duskAmount > 0 && cloudLighting(c)),
    };
  const bank = smooth(0.18, 0.95, c.low);
  const wet = Math.max(c.rain ?? 0, 0.7 * (c.snowing ?? 0), c.mist ?? 0);
  // Preserve humid dawn, twilight, fog and actual closed skies. Rise is
  // strongest for fair weather and high clouds over a broken low deck.
  const day = smooth(6, 20, c.sun.alt);
  // A dry middle deck keeps its perspective after sunset. Only the
  // lower air responds to solar heating and the breakup of valley fog.
  const clearWeather =
    (1 - (c.greySky ?? 0)) * (1 - (c.mist ?? 0)) * (1 - (c.rain ?? 0));
  // Snow has its own flag and can arrive without greySky, mist or rain.
  const middleLift = clearWeather * (1 - (c.snowing ?? 0));
  const clearAir = day * clearWeather;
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
  const cloudLight = [light[0], light[1], Math.max(0.12, light[2]), sunWeight];
  if (duskAmount > 0) {
    // A cloud can still see a sun below the eye's horizon. Preserve the
    // signed shadow ray until even the top of the ice layer loses its last
    // sliver of direct sunlight. Hand off to the old lunar path afterwards.
    const top = cloudBoundaries(base, height)[5];
    const contact =
      (-(Math.acos(6360000 / (6360000 + top)) + 0.004675) * 180) / Math.PI;
    const share = duskAmount * smooth(-7, contact, c.sun.alt);
    for (let i = 0; i < 3; i++)
      cloudLight[i] += (sun[i] - cloudLight[i]) * share;
    // Opposing solar/lunar rays can cancel during the unlit transition.
    if (Math.hypot(...cloudLight.slice(0, 3)) < 1e-5) cloudLight[2] = 1;
    cloudLight[3] += (1 - cloudLight[3]) * share;
  }
  return {
    lowerAir: air,
    valley,
    cloudLayout: [1, base / profile.rangeM, profile.ridge ? 1 : 0, waterMist],
    windowCloud: windowDeck(profile, c, base, wet, air),
    // Preserve legacy packet metadata, not per-wallpaper clock rates.
    cloudForm: [height, 0.78, bank, clearAir],
    middleLift,
    cloudSky: [raised, fair, layered, detached],
    cloudLight,
    ...(duskAmount > 0 && cloudLighting(c, base, height)),
  };
}

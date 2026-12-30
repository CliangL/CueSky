import { smooth } from "../climate.js";

// The scene only supplies relative range. Use the V2 optical path as the
// unit of distance; never assign a height, metre scale or camera to a scene.
// Keep the V2 14% far loss at the clean limit of the sky model. Only the
// *excess* optical depth relative to this reference depends on visibility.
// The default and upper bound are the sky range limits in climate.js.
const farPath = 0.52 + 2.05 + 1.8;
const clear = -Math.log1p(-0.14) / farPath;
const limit = -Math.log(0.05) / farPath; // 5% meteorological contrast threshold
const defaultRange = 20000, clearRange = 130000;
// Missing MOR only: log interpolation of optical visibility vs rain rate
// (ITU-R P.1817-1, Annex 1, p. 16). Do not overwrite an observation,
// add two overlapping precipitation measurements or interpret snow as rain.
export function opticalRange(visibility, rate) {
  if (Number.isFinite(visibility)) return Math.min(clearRange, Math.max(1, visibility));
  if (!(rate > 0) || !Number.isFinite(rate)) return defaultRange;
  const [r0, v0, r1, v1] = rate < 12.5
    ? [2.5, 5900, 12.5, 2800]
    : [12.5, 2800, 25, 1900];
  const t = Math.log(rate / r0) / Math.log(r1 / r0);
  return Math.min(defaultRange, Math.max(1, v0 * (v1 / v0) ** t));
}

export function opticalColumn(visibility, mist, rain = 0) {
  const range = opticalRange(visibility);
  const fog = Math.min(1, Math.max(0, mist || 0));
  const excess = clear * defaultRange * (1 / range - 1 / clearRange);
  // Blend into the existing mist renderer in dense air. Neither the cloud
  // fraction nor the presence of a low cloud is a visibility measurement.
  const dry = clear - (limit - clear) * Math.expm1(-excess / (limit - clear));
  // Continuous precipitation also fills the space *in front* of the
  // distant shafts. Use the observed loss to apportion the remaining
  // contrast budget, never add a second complete visibility column.
  const wet = Number.isFinite(rain) ? Math.min(1, Math.max(0, rain)) : 0;
  const share = -wet * Math.expm1(-(dry - clear) * farPath);
  // Interpolate whole optical paths instead of adding a fixed fog layer.
  // As range falls, even a short sightline must never become clearer.
  const distant = dry + share * (clear - dry);
  const suspended = share * (limit - clear) * farPath;
  return [distant * (1 - fog), fog * (0.26 + 0.74 * fog), 1, suspended * (1 - fog)];
}

export function frameOptics(weather, climate) {
  const range = climate.inverseRange > 0 ? 1 / climate.inverseRange : weather?.visibility;
  const visibility = opticalRange(range);
  // Preserve the legacy daylight-only rain path on unregistered plates.
  // Fog density, in contrast, is shared by every V2 camera, day and night.
  const day = Number.isFinite(climate.sun?.alt) ? smooth(-6, 8, climate.sun.alt) : 1;
  const rain = (climate.rain ?? 0) * (climate.windowWeather ? 1 : day);
  const optics = opticalColumn(visibility, climate.mist, rain);
  // Mist saturates before measured visibility stops falling. Apply the
  // shorter range to that share once, with or without an indoor foreground.
  optics[1] *= Math.max(1, clear * defaultRange / visibility);
  if (climate.windowWeather && (rain > 0 || climate.mist > 0)) {
    // z selects the optical path in both GL contexts. 0 = no calibrated
    // column, 1 = original photo path, 2 = wet window view.
    // The short suspended path saturates in the legacy photo model.
    // Preserve its clear-air slope, but let optical depth on the long
    // path grow with inverse visibility (Beer-Lambert). Put only the
    // missing loss on that path, so a nearby lamp keeps its short ray.
    // This uses the plate's existing distance scale, not invented metres.
    const wet = Number.isFinite(climate.rain) ? Math.min(1, Math.max(0, climate.rain)) : 0;
    if (wet > 0) {
      const open = 1 - Math.min(1, Math.max(0, climate.mist || 0));
      const excess = clear * defaultRange * (1 / visibility - 1 / clearRange);
      const slope = 1 + wet * (limit - clear) * farPath;
      const long = open * (clear + excess * slope);
      optics[0] += wet * Math.max(0, long - (optics[0] + optics[3] / farPath));
    }
    optics[2] = 2;
  }
  return optics;
}

// Borrow the same uploaded map as particles. Three has another GL context;
// transfer only R8, once, without a readback or a second image decode.
export function sourceDepth(pixels, width, height) {
  const size = width * height;
  if (pixels?.length !== size * 4) return;
  const depth = new Uint8Array(size);
  for (let i = 0; i < size; i++) depth[i] = pixels[i * 4];
  return depth;
}

// The calibration is measured in sRGB on four populations. Move only the
// surface ratios to the land pass. Moving water, the sky and indoor materials
// keep their own independent transfer. Older attachments use the old path.
export function surfaceRatios(ratios, referenceBeam, skyline = false) {
  const values = {};
  for (const role of ["structure", "glazing", "canopy", "rock"]) {
    const channels = ratios?.[role];
    if (!Array.isArray(channels) || channels.length !== 3 ||
       !channels.every(x => Number.isFinite(x) && x >= 0 && x <= 2)) return;
    values["gain_" + role] = [...channels, 0];
  }
  // The daylight proxy is metered with the clear 24 km sky. Its beam is
  // registered per plate. Use spare scalar lanes, so a cropped phone view
  // needs neither a second reference texture nor the private camera record.
  if (Number.isFinite(referenceBeam) && referenceBeam > 0 && referenceBeam <= 2) {
    values.gain_structure[3] = referenceBeam;
    values.gain_rock[3] = skyline ? 1 : 0;
    values.gain_glazing[3] = opticalColumn(24000, 0)[0];
  }
  return values;
}

// Keep the original sampling budget and texture lifecycle. Creating an
// extra texture would also consume UUID random draws during weather setup.
export function packViewZones(zones, depth) {
  if (zones.length !== depth.length * 4) throw Error("Unregistered view depth");
  const view = new Uint8Array(zones);
  for (let i = 0; i < depth.length; i++) view[4 * i + 2] = depth[i];
  return view;
}


// Calibrate the existing ordinal plate from observed open water, not
// from a nominal camera height. On a level reach the depth code should
// vary monotonically with the image row. Reject ambiguous or curved
// relationships rather than interpreting an arbitrary depth as metres.
// Output maps depth.r to a projected foot row, with uncertainty in px.
export function fitWaterPlane(zones, depth, width, height) {
  const disabled = [0, 0, 0, 0];
  if (!Number.isInteger(width) || !Number.isInteger(height) ||
      !depth || depth.length !== width * height ||
      zones?.length !== 4 * depth.length || width < 8 || height < 8)
    return disabled;
  const step = Math.max(1, Math.floor(Math.max(width, height) / 512));
  let n = 0, y = 0, z = 0, yy = 0, zz = 0, yz = 0;
  for (let j = 0; j < height; j += step) {
    for (let i = 0; i < width; i += step) {
      const k = j * width + i;
      if (zones[k * 4 + 1] !== 255) continue;
      const row = j + .5, code = depth[k];
      y += row; z += code; yy += row * row;
      zz += code * code; yz += row * code;
      n++;
    }
  }
  if (n < 32) return disabled;
  yy -= y * y / n;
  zz -= z * z / n;
  yz -= y * z / n;
  // Require significant depth variation and a tight negative fit.
  if (!(zz > n && yy > n && yz < 0 && yz * yz >= .98 * yy * zz))
    return disabled;
  const slope = yz / yy;
  const error = Math.sqrt(Math.max(0, (zz - yz * slope) / n));
  return [(y - z / slope) / n, 255 / slope, (.5 + error) / -slope, 1];
}

// Surface.rg encodes lateral and front normal, .b is relative relief.
// Only front-facing, nearly vertical facets can yield a wall profile.
// The height-zero water plane and upward-facing terrain are not walls.
export function wallHeights(surface, width, height) {
  if (!surface || surface.length !== 4 * width * height) return;
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i++) {
    const k = 4 * i;
    const nx = surface[k] - 127.5, nz = surface[k + 1] - 127.5;
    if (nz > 0 && nx * nx + nz * nz > (0.9 * 127.5) ** 2)
      out[i] = surface[k + 2];
  }
  return out;
}

import { smooth } from "./climate.js";

// A single adaptation curve, applied after both the camera and lake see the
// same radiance. Invert it only on a neutral test patch, never per pixel.
// For display value y and scene value x:
// y = (1 - a) * x + a * x * (1 + g) / (1 + g*x).
// The positive root below stays well conditioned at a=0 and a=1.
export const NIGHT_GAIN = 1.92;
export function sceneLevel(y, adaptation, g = NIGHT_GAIN) {
  const b = 1 + g * (adaptation - y);
  return (2 * y) / (b + Math.sqrt(b * b + 4 * g * (1 - adaptation) * y));
}

// Meter diffuse skylight independently of the direct beam (which may be
// hidden by a ridge). Morning and evening use the same geometric elevation.
// A low, opaque ceiling delays the ground response and softens its colour.
export function twilightLight({ sun, cover = 0, low = 0, mist = 0 }) {
  const height = sun.alt;
  const ceiling = Math.max(low, mist);
  // A closed sky has almost no direct beam to take over from the diffuse
  // source at sunrise. Carry its exposure farther into the day.
  const adaptation = 1 - smooth(-7 + 1.7 * cover, 3.8 + 1.65 * cover, height);
  const delay = 3 * ceiling;
  // Light first reaches the upper atmosphere, then the horizon, then
  // the shaded lower slopes. Overlap all three smooth contributions.
  const opening =
    0.2 * smooth(-12 + delay, -4 + delay, height) +
    0.25 * smooth(-8 + delay, -1 + delay, height) +
    0.55 * smooth(-8 + delay, 15, height);
  const neutral = 0.18;
  const sky = sceneLevel(neutral * (0.635 + 0.365 * opening), adaptation);
  return [sky / neutral, opening, adaptation, NIGHT_GAIN];
}

// Measure one exposure per registered view. Sectors contain mean linear
// emitter power per unit image area and a separate vertical moment. They
// exclude flashing beacons. Never meter a cropped viewport or read back a
// framebuffer, which would cause breathing when resizing or panning.
export function meterView(curve, sectors, moonBeam, altitude, meanCloud) {
  if (!(curve[2] > 0)) return curve;
  const middle = 0.18;
  const reference = sceneLevel(middle, 1) ** 2.2;
  let lamps = 0;
  for (let i = 0; i < sectors.length; i += 4) {
    lamps += 0.2126 * sectors[i] + 0.7152 * sectors[i+1] + 0.0722 * sectors[i+2];
  }
  lamps /= Math.max(1, sectors.length / 4);
  // Same lunar beam calibration as the surface meter, projected onto
  // a horizontal grey card. Use mean cloud, never the moving per-pixel shadow.
  const up = Math.max(0, Math.sin(altitude * Math.PI / 180));
  const lunar = middle * 0.035 * up * moonBeam * (1 - 0.96 * meanCloud);
  const ratio = (lamps + lunar) / reference;
  // Log-average the highlights with the ambient reference. In linear
  // space, doubling that weighted energy gives one stop less sensitivity.
  // Bound the response by the unamplified daylight sensor.
  const sensitivity = (1 + curve[3]) / (1 + ratio) ** (middle / 2.2);
  return [curve[0], curve[1], curve[2], Math.max(0, sensitivity - 1)];
}

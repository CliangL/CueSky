import { smooth } from "./climate.js";
import curves, { heights } from "./sky-light.js";

// Virtual heights above the local horizon, in metres. Three broad wind
// levels are proxies, not measurements of the cloud base over this photo.
const rad = Math.PI / 180;
const dip = heights.map((z) => Math.acos(6360000 / (6360000 + z)) / rad);

// The high veil sees the sun first at dawn, the low ceiling last. At
// dusk the order reverses. Neither depends on a local-clock threshold.
export function deckLight(c) {
  const { alt } = c.sun;
  // Quarter-degree samples, interpolated continuously through twilight.
  const row = Math.max(0, Math.min(144, 4 * (alt + 12)));
  const ix = Math.min(143, Math.floor(row)),
    t = row - ix;
  const wet = Math.max(c.rain ?? 0, (c.snowing ?? 0) * 0.65);
  const haze = c.mist ?? 0;
  const through = 1 - 0.19 * c.high;
  const underMid = through * (1 - 0.49 * c.mid);
  const shaft = [
    underMid * (1 - 0.67 * c.low ** 2),
    through * (1 - 0.4 * c.mid ** 2),
    1,
    underMid * (1 - 0.84 * c.low),
  ];
  const fade = (1 - 0.8 * haze) * (1 - 0.53 * wet);
  const deckDay = [],
    deckWarm = [];
  for (let i = 0; i < 4; i++) {
    const elevation = alt + dip[i];
    const ray = smooth(-3.2, 0.8, elevation) * (1 - smooth(2.3, 16, elevation));
    const samples = curves[i];
    const energy = (channel) =>
      (samples[2 * ix + channel] * (1 - t) +
        samples[2 * ix + 2 + channel] * t) /
      4095;
    // The deck texture is exposed for daytime. Calibrate to its white
    // point gradually, preserving the blue hour even in Earth's shadow.
    const diffuse = energy(0);
    const fill = diffuse + (1 - diffuse) * smooth(4, 22, alt);
    const ambient = 0.5 * smooth(-7, 8, alt) + 0.5 * smooth(-5.6, 9, elevation);
    deckDay.push(0.68 * fill + 0.32 * ambient);
    const edge = 0.48 * ray + 0.52 * energy(1) * (1 - smooth(3, 18, elevation));
    deckWarm.push(edge * shaft[i] * fade);
  }
  const lunar =
    smooth(-1, 13, c.moon.alt) * c.moon.lit * (1 - smooth(-9, 1, alt)) * fade;
  return { deckDay, deckWarm, deckMoon: shaft.map((s) => lunar * s) };
}

// Stable, independent of the three integrated wind offsets. Neutral seeds
// reproduce the metered reference. Never roll a new shape per forecast.
export function cloudSeed(random = Math.random) {
  return Array.from({ length: 4 }, () => 2 * random() - 1);
}

// Accumulate displacement, never elapsed time multiplied by a new wind.
// Tangential speed is smaller for high cloud at the same wind speed. The
// scene's angular travel is deliberately eased in very strong winds.
const levels = ["low", "mid", "high"];
const motion = [0.000158, 0.000087, 0.000041];
// A nearby deck crosses more of the image per kilometre. Compress its
// fastest travel sooner. Scale the full vector, never individual axes,
// preserving both the reported direction and calm, independent layers.
const kneeKmh = [29, 44, 62];
export function cloudMotion(random = () => 0.5) {
  // One horizontal phase per layer, per landscape. The 0.928 period
  // includes the atlas seam blend. Never reset on a forecast or resize.
  // Keep the optical vertical axis registered to the mountains.
  const start = () => (random() - 0.5) * 0.928;
  const cloudDrift = [start(), 0, start(), 0],
    cirrusDrift = [start(), 0, 0, 0];
  return (c, dt) => {
    const a = c.bearing * rad;
    const ca = Math.cos(a),
      sa = Math.sin(a);
    for (let k = 0; k < 3; k++) {
      const level = levels[k];
      const east = c[level + "WindEast"] ?? c.windEast;
      const north = c[level + "WindNorth"] ?? c.windNorth;
      const knee = kneeKmh[k];
      const step = (dt * motion[k]) / Math.hypot(1, east / knee, north / knee);
      const offset = k === 1 ? 2 : 0;
      const out = k === 2 ? cirrusDrift : cloudDrift;
      out[offset] += step * (east * ca - north * sa);
      out[offset + 1] += step * (east * sa + north * ca);
    }
    return { cloudDrift, cirrusDrift };
  };
}

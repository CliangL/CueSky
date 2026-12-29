import { meteorTrack } from "./nocturne.js";
import { surfaceVelocity } from "./regions.js";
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
  return (c, dt, bearing = c.bearing) => {
    const a = bearing * rad;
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

// State belongs to the desktop layer, not to a photo, GL context or canvas.
// Dropping the layer releases the entire timeline. A simulation never consumes
// live time. Keep only the current location in each lane (no location log).
const timelines = new WeakMap();
export function motionRandom(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// Half-day weather knots in UTC. Two neighbouring supplies of ice blend
// continuously, including across midnight. This is a shape envelope, never
// elapsed time for advection. Its random stream cannot reseed other effects.
function iceCycle(seed) {
  let index, from, to, current;
  function knot(n) {
    const random = motionRandom(seed ^ Math.imul(n, 0x9e3779b1));
    return [random() - 0.5, random() - 0.5, random() - 0.5];
  }
  return (ms, dt) => {
    const clock = Number.isFinite(ms) ? ms / 43200000 : 0;
    const i = Math.floor(clock);
    if (index !== i) {
      from = knot(i);
      to = knot(i + 1);
      index = i;
    }
    const weight = smooth(0, 1, clock - i);
    // A seek or suspended tab must not instantly repaint a new sky. Normal
    // wall-clock motion stays below this bound even at the steepest blend.
    const limit = dt / 180;
    current = from.map((a, k) => {
      const next = a + (to[k] - a) * weight;
      if (!current) return next;
      return Math.max(current[k] - limit, Math.min(current[k] + limit, next));
    });
    return current;
  };
}

function world(key) {
  let seed = 17;
  for (const char of key)
    seed = (Math.imul(seed, 31) + char.charCodeAt(0)) >>> 0;
  const random = motionRandom(seed);
  const shapeSeed = cloudSeed(random);
  const phase = [random(), random(), random()].map((r) => (r - 0.5) * 0.928);
  const fog = random(),
    stars = random() * 512,
    shower = random();
  const integrate = cloudMotion();
  const cycle = iceCycle(seed ^ 0xc137);
  const meteor = meteorTrack(motionRandom(seed ^ 0xa513));
  const thunder = motionRandom(seed ^ 0x5c31);
  let time = 0,
    east = 0,
    north = 0,
    wait = 1.45,
    strike = null;
  return {
    key,
    sample(c, dt, enabled, storm, timeMs) {
      time += dt;
      // Integrate east/north exactly once. Only the lens rotates the result;
      // the texture registration phase must remain horizontal on a panorama.
      const { cloudDrift: deck, cirrusDrift: ice } = integrate(c, dt, 0);
      const v = surfaceVelocity(c, time);
      east += dt * v.windEast;
      north += dt * v.windNorth;
      const a = c.bearing * rad,
        ca = Math.cos(a),
        sa = Math.sin(a);
      const project = (x, y, start) => [
        start + x * ca - y * sa,
        x * sa + y * ca,
      ];
      const [across, along] = project(east, north, 0);
      // The shared high deck stays in east/north coordinates. Do not rotate
      // its starting phase with the camera, or wind with a second bearing.
      const surfaceEast = c.windEast ?? 0, surfaceNorth = c.windNorth ?? 0;
      const shear = Math.hypot(
        (c.highWindEast ?? surfaceEast) - (c.midWindEast ?? surfaceEast),
        (c.highWindNorth ?? surfaceNorth) - (c.midWindNorth ?? surfaceNorth),
      );
      const layers = {
        iceFrame: [ca, sa, ice[0] + phase[2], ice[1]],
        iceCycle: [...cycle(timeMs, dt), smooth(8, 65, shear)],
        cloudDrift: [
          ...project(deck[0], deck[1], phase[0]),
          ...project(deck[2], deck[3], phase[1]),
        ],
        cirrusDrift: [...project(ice[0], ice[1], phase[2]), 0, 0],
      };
      if (!storm) {
        wait = 1.45;
        strike = null;
      } else if (enabled && dt > 0) {
        wait -= dt;
        if (wait <= 0) {
          strike = { at: time + wait, seed: (thunder() * 4294967296) >>> 0 };
          wait += 12 + thunder() * 16;
        }
        if (strike && time - strike.at >= 0.88) strike = null;
      }
      return {
        time,
        layers,
        shapeSeed,
        fog,
        stars,
        shower,
        meteor,
        flow: across * 0.00019,
        forward: along * 0.00019,
        travel: across * 0.52,
        strike: enabled ? strike : null,
      };
    },
  };
}

export function skyTimeline(host = {}) {
  if (timelines.has(host)) return timelines.get(host);
  const tracks = {};
  const sample = ({ observation: o, value, profile, timeMs }, dt, enabled = true) => {
    const lane = o.source === "preview" ? "preview" : "live";
    const key = Number(o.lat).toFixed(2) + "," + Number(o.lon).toFixed(2);
    if (tracks[lane]?.key !== key) tracks[lane] = world(key);
    // Never fast-forward through a suspended page or a wall-clock seek.
    const step = dt > 0 && dt <= 0.25 ? dt : 0;
    return tracks[lane].sample(value, step, enabled, profile?.flash, timeMs);
  };
  timelines.set(host, sample);
  return sample;
}

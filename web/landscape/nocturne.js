import { siderealAngle } from "./climate.js";

const rad = Math.PI / 180;
const ease = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Positions are celestial, not screen-space. The sidereal clock advances
// continuously, including transitions between cities.
export function starOrientation(c, now) {
  const lat = c.latitude * rad;
  return [
    Math.sin(lat),
    Math.cos(lat),
    (c.sidereal ?? siderealAngle(now, c.longitude)) * rad,
    c.bearing * rad,
  ];
}

// Preserve the registered near-horizon lens through 30 degrees. Beyond
// this, an equal increment of sin(altitude) covers equal solid angle.
// Fit a quadratic in that coordinate, matching the existing height and
// first derivative at the join and putting the pole just beyond the crop.
// Both star-vertex and the inverse galactic ray use these coefficients.
export function stellarLens(horizon, [limit, radiansPerUnit], crop) {
  if (!limit) return [0, 0, 0, 0];
  const scale = 1 / radiansPerUnit;
  const join = Math.PI / 6;
  const q = Math.hypot(1, (scale * join) / limit);
  const z = (scale * join) / q;
  const up = Math.sin(join);
  const span = horizon - crop[1] + 0.015 * crop[3] - z;
  if (!(span > 0)) return [0, 0, 0, 0];
  const slope = (scale * (1 - up)) / (Math.cos(join) * q ** 3 * span);
  return [z, span, Math.min(slope, 1.95), up];
}

// A faint star disappears before the brightest ones at twilight. Individual
// clouds, the ridge, the Moon and the UI still mask each fragment on the GPU.
export function skyTransmission(c) {
  const light = 1 - ease(-13, -3.4, c.sun.alt);
  const air =
    (1 - ease(0.03, 0.94, c.obscurity)) * (1 - ease(0.02, 0.72, c.mist));
  // A thin cirrus sheet transmits more starlight than a low ceiling.
  // Preserve total cover when there are no separate height observations.
  const thin = Math.max(0, (c.high ?? 0) - Math.max(c.mid, c.low));
  const clouds =
    1 - ease(0.16, 0.94, Math.max(c.cover - 0.42 * thin, c.low, c.mid * 0.9));
  const wet = 1 - ease(0, 0.35, Math.max(c.rain, c.snowing));
  return light * air * clouds * wet;
}

// Poisson-like pauses with a refractory period. Time is the active animation
// clock so hidden tabs neither accumulate nor replay missed events.
export function meteorTrack(random = Math.random) {
  let last, wait, flight;
  const pause = () => 34 - 54 * Math.log(Math.max(0.025, 1 - random()));
  return (t, visibility, crop, aspect, enabled = true) => {
    if (!enabled || visibility < 0.01 || last == null || t < last) {
      if (last == null || flight || t < last) wait = pause();
      flight = null;
      last = t;
      return null;
    }
    const dt = t - last;
    last = t;
    if (!flight) {
      wait -= dt * visibility;
      if (wait > 0) return null;
      wait = pause();
      // Store only normalized event parameters. A lens change in flight
      // must not reuse coordinates from the previous wallpaper's crop.
      flight = {
        t,
        sign: random() < 0.5 ? -1 : 1,
        length: 0.095 + 0.125 * random(),
        angle: 0.24 + 0.58 * random(),
        x: 0.1 + 0.8 * random(),
        y: 0.075 + 0.116 * random(),
        duration: 0.46 + 0.36 * random(),
        brightness: 0.52 + 0.45 * random(),
      };
    }
    const f = flight,
      age = (t - f.t) / f.duration;
    if (age >= 1) {
      flight = null;
      return null;
    }
    const [x, y, w, h] = crop;
    const length = Math.min(h * f.length, w * aspect * 0.39);
    const du = (f.sign * length * Math.cos(f.angle)) / aspect,
      dv = length * Math.sin(f.angle);
    const progress = 1.12 * age - 0.12 * age * age;
    const alpha =
      f.brightness * ease(0, 0.16, age) * (1 - ease(0.51, 1, age)) * visibility;
    // A short luminous train follows the decelerating head. Fade it out
    // in flight instead of painting a fixed streak all the way to the ridge.
    const tail = Math.min(progress, 0.36 - 0.12 * age);
    return {
      alpha,
      ray: [
        x + w * f.x + du * (progress - 0.45),
        y + h * f.y + dv * progress,
        du * tail * aspect,
        dv * tail,
      ],
    };
  };
}

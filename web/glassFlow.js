import { advanceContact } from "./glassShape.js";
import { meltRadius } from "./glassIce.js";
// Coordinates are CSS pixels. Keep the dynamics separate from the renderer
// so contact, coalescence, pinning and runoff can be tested without a DOM.
const { sin, cos, min, max } = Math;
const tau = 2 * Math.PI;

export function absorb(d, other, scale) {
  const a = d.r ** 3,
    b = other.r ** 3;
  const fraction = b / (a + b);
  // An incoming bead pulls first on the side it touched.
  d.bend =
    (d.bend || 0) +
    ((other.x - d.x) / (d.r + other.r)) * Math.sqrt(fraction) * 0.7;
  d.x += (other.x - d.x) * fraction;
  d.y += (other.y - d.y) * fraction;
  d.vy += (other.vy - d.vy) * fraction;
  d.r = min(17 * scale, Math.cbrt(a + b));
  if (d.ice) d.life = max(d.life, d.age + 4);
  // Contact briefly stretches the neck, then surface tension pulls it back.
  d.pulse = min(1, d.pulse + 2.2 * Math.sqrt(fraction));
  if (d.r > d.pin && d.age > 0.3) d.hold = min(d.hold, d.age + 0.12);
}

export function glassFlow(random = Math.random) {
  const incoming = [],
    drops = [],
    specks = [],
    trails = [];
  let next = 0,
    remaining = null,
    speckLimit = Infinity,
    first = true,
    previousWidth = 0,
    previousHeight = 0;
  function reset() {
    next = 0;
    remaining = null;
    first = true;
    previousWidth = previousHeight = 0;
    incoming.length = drops.length = trails.length = specks.length = 0;
  }
  function pin(x, y, r, life, vx = 0, vy = 0) {
    if (specks.length >= speckLimit) return null;
    const bead = { x, y, r, life, vx, vy, seed: random(), age: 0, tiny: true };
    specks.push(bead);
    return bead;
  }
  // The nearest layer can intersect the pane. Project the flight backwards
  // from that depth to find the top or upwind edge where it enters view.
  // Only the initial frame may already have a particle in flight.
  function launch(p, w, h, s, wind, pane) {
    // A registered pane catches rain over its entire area. Bias the upper
    // and upwind edges continuously, so a turn through calm cannot flip
    // the distribution abruptly. The legacy edge-heavy framing is retained.
    const side = 0.025 + 0.18 * random();
    const leftShare = pane ? 0.5 + 0.38 * Math.tanh(wind / 26) : 0.5;
    const u = random() < (pane ? 0.44 : 0.7)
      ? (random() < leftShare ? side : 1 - side) : random();
    const v = pane ? random() ** 1.35 : random();
    const seed = random();
    const ice = !!p.snow;
    const size =
      s *
      (ice
        ? 7 + 10 * random()
        : pane
          ? 3.1 + random() ** 1.68 * (5.8 + 3.7 * pane.load)
          : 4.2 + random() ** 1.55 * (7.4 + 3.5 * p.intensity));
    const fall = 0.86 + 0.25 * random();
    const vy =
      (ice ? 90 + 49 * p.intensity : 693 + 366 * p.intensity) * fall * s;
    const drift = (ice ? 3.2 : 9.4 * fall) * s;
    const vx = wind * drift;
    // A strike too close to the upwind edge can appear to pop into
    // existence on a small phone. Allow several frames of visible flight.
    const margin = min(w * 0.47, Math.abs(vx) * 0.14);
    const top = min(h * 0.55, max(h * 0.1, vy * 0.14));
    const x = (vx > 0 ? margin : 0) + u * (w - margin);
    const y = top + v * (h * 0.86 - top);
    const pad = 2 * size + s * 6;
    const upwind = (vx > 0 ? x : w - x) + pad;
    const left = first
      ? 0.34 + seed * 0.08
      : min((y + pad) / vy, upwind / Math.abs(vx));
    const phase = tau * seed;
    incoming.push({
      x: x - left * vx,
      y: y - left * vy,
      vx,
      vy,
      drift,
      seed,
      size,
      ice,
      left,
      phase,
    });
    if (pane) incoming.at(-1).load = pane.load;
    first = false;
  }

  // Integrate the spray analytically, including the fraction of a frame
  // after first contact. A slow display must not fling beads farther out.
  function scatter(a, dt) {
    const drag = Math.exp(-19 * dt);
    a.x += (a.vx * (1 - drag)) / 19;
    a.y += (a.vy * (1 - drag)) / 19;
    a.vx *= drag;
    a.vy *= drag;
  }

  function land(f, temperature, s, age) {
    const { x, y, seed, size, phase } = f;
    const cold = max(-0.28, min(1.5, -(temperature ?? 0) / 10));
    const ice = f.ice ? (3.2 + random() * 2.4) * (1 + cold) : 0;
    const r = ice ? meltRadius(size, seed) : size;
    // A wet contact line releases sooner. Small drops on dry glass
    // stay pinned until two or more beads pool into a moving rivulet.
    const wet = f.load ?? 0;
    const threshold = (5.0 + random() * 2.8 - 1.15 * wet) * s;
    const hold =
      ice + (r > threshold ? 0.36 + random() * 2.1 : 3.8 + random() * 4.2) *
        (1 - 0.48 * wet);
    const d = {
      x,
      y,
      r,
      ice,
      seed,
      hold,
      age,
      impact: f,
      vy: 0,
      pulse: 0,
      stretch: 0,
      bend: 0,
      travel: 0,
      pin: threshold,
      initial: size,
      run: 0,
      pause: 0,
      shed: 0,
      phase,
      life: ice ? ice + 4 + random() * 3 : hold + 9 + random() * 4,
    };
    drops.push(d);
    if (ice) return;
    // A short, asymmetric fan of satellite drops. Kinetic energy is quickly
    // lost to the glass, leaving individual beads pinned around the splash.
    const count = Math.floor(((3 + random() * 6) * r) / (8 * s)) + 2;
    const direction = random() * tau;
    for (let i = 0; i < count; i++) {
      const a = direction + ((i + random() * 0.9) * tau) / count;
      const v = (0.65 + 2.9 * random()) * r;
      const dx = cos(a),
        dy = sin(a);
      const bead = pin(
        x + dx * r * 0.38,
        y + dy * r * 0.32,
        min(3.6 * s, (0.07 + random() ** 1.7 * 0.23) * r),
        2.5 + random() * 6,
        19 * dx * v + 0.11 * f.vx,
        16 * dy * v + 0.1 * f.vy,
      );
      if (!bead) break;
      bead.age = age;
      scatter(bead, age);
    }
  }

  function fly(p, w, h, s, dt, wind, density, pane) {
    if (!pane) remaining = null;
    if (!p.rain && !p.snow) {
      incoming.length = 0;
      return;
    }
    let delay = next, fresh;
    if (!pane) next = max(0, next - dt);
    if (pane) {
      // Accumulate incident flux, not a delay based on the last gust.
      // Reserve space at launch; never evict a visible bead to admit one.
      const budget = min(1, Math.sqrt(max(0, density)));
      const capacity = Math.ceil(56 * budget);
      const rate = 6.65 * budget * pane.load;
      remaining ??= 0.15 + 0.45 * random();
      if (rate && incoming.length < 16 && drops.length + incoming.length < capacity) {
        delay = remaining / rate;
        if (delay <= dt) {
          launch(p, w, h, s, wind, pane);
          fresh = incoming.at(-1);
          remaining += 0.51 + 0.98 * random();
        }
        remaining = max(0, remaining - rate * dt);
      }
    } else if (next === 0 && incoming.length < 16) {
      launch(p, w, h, s, wind);
      fresh = incoming.at(-1);
      next =
        delay -
        dt +
        (0.54 + 0.92 * random()) /
          ((p.snow ? 0.27 + 0.58 * p.intensity : 0.58 + 1.96 * p.intensity) *
            Math.sqrt(density));
    }
    for (let i = incoming.length - 1; i >= 0; i--) {
      const f = incoming[i];
      if (f.ice !== !!p.snow) {
        incoming.splice(i, 1);
        continue;
      }
      const active = f === fresh ? dt - delay : dt;
      const span = min(active, f.left);
      const before = f.vx;
      f.vx +=
        (wind * f.drift - before) *
        (1 - Math.exp(-span / (f.ice ? 0.4 : 0.09)));
      f.x += 0.5 * (before + f.vx) * span;
      // Snow tumbles in the last eddies before it sticks to the glass.
      if (f.ice) {
        const end = f.phase + span * (1.9 + 1.7 * f.seed);
        f.x += 9 * s * (sin(end) - sin(f.phase));
        f.phase = end;
      }
      f.y += span * f.vy;
      f.left -= span;
      if (f.left > 0) continue;
      incoming.splice(i, 1);
      if (f.x >= 0 && f.x <= w) land(f, p.temperature, s, active - span);
    }
  }

  function runoff(d, dt, s, wind) {
    const r = d.r;
    // A lone melted crystal dries in place. Only pooled water can start
    // moving, but a moving rivulet can keep going as it sheds water.
    if (d.age < d.hold) return;
    if ((d.ice || d.impact.load != null) && !d.track && r < d.pin) return;
    d.pause -= dt;
    if (d.pause <= 0 && d.run <= 0) d.run = r * (2.6 + random() * 11);
    const moving = d.pause <= 0;
    // Gravity unpins the heavy end first. Grain in the glass creates short
    // stops and lateral drift instead of a constant linear descent.
    const speed = moving ? s * min(210, 15 + (r / s) ** 1.6 * 3.6) : 0;
    d.vy += (speed - d.vy) * (1 - Math.exp(-dt * (moving ? 6.5 : 18)));
    const dy = dt * d.vy;
    if (dy < 0.006) return;
    const oldX = d.x,
      oldY = d.y;
    d.phase += dy / (s * 12);
    const drift = d.impact.load != null ? 0.13 * Math.tanh(wind / 42) : 0.00085 * wind;
    d.x +=
      dy *
      (0.098 * sin(d.phase) + 0.052 * cos(d.phase * 2.26) + drift);
    d.y += dy;
    d.run -= dy;
    if (moving && d.run <= 0)
      d.pause = (0.17 + random() ** 2 * 1.6) * (1 - 0.52 * (d.impact.load ?? 0));
    // Leave a thin wet film and periodically pinch off a residual bead.
    const loss = (0.00155 * dy) / s;
    d.r *= Math.exp(-loss);
    if (!d.track || d.track.points.length >= 48 || d.track.age > 1.8) {
      d.track = {
        age: 0,
        seed: d.seed,
        points: [{ x: oldX, y: oldY, r, age: 0 }],
      };
      trails.push(d.track);
    }
    const points = d.track.points,
      last = points.at(-1);
    if (d.y - last.y > 2.1 * s)
      points.push({ x: d.x, y: d.y, r, age: d.track.age });
    d.shed -= dy;
    if (d.shed <= 0) {
      d.shed = s * (5 + random() ** 1.3 * 23);
      const size = r * (0.095 + 0.18 * random());
      pin(oldX + (random() - 0.5) * size, oldY, size, 2.7 + random() * 4);
      d.r = Math.cbrt(max(0, d.r ** 3 - size ** 3));
    }
  }

  function step(p, w, h, s, dt, wind, density, impact) {
    if (previousWidth !== w || previousHeight !== h) {
      reset();
      previousWidth = w;
      previousHeight = h;
    }
    if (dt <= 0) return;
    const pane = p.rain && !p.snow && Number.isFinite(impact?.load)
      ? { load: min(1, max(0, impact.load)) } : null;
    if (pane && Number.isFinite(impact.cross)) wind = min(65, max(-65, impact.cross));
    const wet = !!pane || drops.some(d => d.impact.load != null);
    speckLimit = wet ? min(256, Math.ceil(248 * density)) : Infinity;
    for (let i = trails.length - 1; i >= 0; i--) {
      const trail = trails[i];
      // Finish invisible segments first, leaving space for fresh runoff.
      const end = wet ? trail.points.at(-1).age + 3.5 : 5.6;
      if ((trail.age += dt) > end) trails.splice(i, 1);
    }
    for (let i = specks.length - 1; i >= 0; i--) {
      const a = specks[i];
      a.age += dt;
      if (a.age > a.life) {
        specks.splice(i, 1);
        continue;
      }
      if (a.age < 0.55 && (a.vx || a.vy)) scatter(a, dt);
    }
    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i];
      d.age += dt;
      if (!p.rain && d.impact.load != null)
        d.life = min(d.life, d.age + 4.5 + 8 * d.seed);
      if (d.y > h + 36 * s || d.age > d.life || d.r < s * 0.55) {
        drops.splice(i, 1);
        continue;
      }
      d.pulse *= Math.exp(-6 * dt);
      if (d.age < d.ice) continue;
      const lastX = d.x,
        lastY = d.y;
      runoff(d, dt, s, wind);
      advanceContact(d, d.x - lastX, d.y - lastY, dt);
      // Give the recoil time to finish before reabsorbing satellite beads.
      if (d.age < 0.32) continue;
      for (let j = specks.length - 1; j >= 0; j--) {
        const a = specks[j];
        if (a.age < 0.22 || Math.abs(a.x - d.x) > a.r + d.r) continue;
        const dy = a.y - d.y;
        // A receding tail must be allowed to separate from its parent.
        if (dy < 0 && d.vy > 1 && a.age < 0.8) continue;
        if ((a.x - d.x) ** 2 + dy * dy < (d.r + a.r * 0.76) ** 2) {
          absorb(d, a, s);
          specks.splice(j, 1);
        }
      }
      for (let j = i + 1; j < drops.length; j++) {
        const b = drops[j];
        if (b.age < max(0.2, b.ice)) continue;
        if ((b.x - d.x) ** 2 + (b.y - d.y) ** 2 < (d.r + b.r) ** 2) {
          absorb(d, b, s);
          drops.splice(j--, 1);
        }
      }
    }
    fly(p, w, h, s, dt, wind, density, pane);
    if (wet) {
      if (trails.length > 80) trails.splice(0, trails.length - 80);
      return;
    }
    const limit = Math.ceil(204 * density);
    if (specks.length > limit) specks.splice(0, specks.length - limit);
    if (drops.length > 36) drops.shift();
    if (trails.length > 45) trails.splice(0, trails.length - 45);
  }
  return { incoming, drops, specks, trails, step, reset };
}

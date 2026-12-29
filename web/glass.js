import { glassFlow } from "./glassFlow.js";
import { glassLens, rainGlassLight } from "./glassLens.js";
import { paintIce } from "./glassIce.js";
import { texture } from "./weatherSprites.js";

const clamp = (x) => Math.min(1, Math.max(0, x));
const { sin, cos, exp } = Math;

// A moving drop leaves a transparent, tapering film. The thin film recedes
// first, leaving the smaller detached beads behind for several more seconds.
function wetFilm(g, track, rain) {
  const { points, age, seed } = track;
  if (points.length < 2) return;
  const life = clamp(1 - (age - points.at(-1).age) / 3.5);
  if (!life) return;
  // The film breaks into wet patches of different lifetimes. Its banks
  // pull in first where less liquid was deposited.
  function edge(d) {
    const grain =
      sin(0.35 * d.y + seed * 7) * 0.48 + cos(0.17 * d.y - seed * 9) * 0.52;
    const filmAge = age - d.age;
    return (
      d.r * (0.094 + 0.066 * grain) * clamp(1 - filmAge / (2.1 + 1.32 * grain))
    );
  }
  g.beginPath();
  for (const d of points) g.lineTo(d.x - edge(d), d.y);
  for (let i = points.length - 1; i >= 0; i--) {
    const d = points[i];
    g.lineTo(d.x + edge(d), d.y);
  }
  g.closePath();
  g.globalAlpha = 0.24 * life;
  g.fillStyle = "#001326";
  g.fill();
  g.globalAlpha = 0.19 * life;
  g.strokeStyle = rain?.stroke ?? "#d2edff";
  g.lineWidth = 0.62;
  g.beginPath();
  let connected = false;
  for (const d of points) {
    const bank = edge(d);
    if (bank > 0.17) {
      if (connected) g.lineTo(d.x - bank, d.y);
      else g.moveTo(d.x - bank, d.y);
    }
    connected = bank > 0.17;
  }
  g.stroke();
}

// Retain the last shutter interval of the incoming streak. Once the tip
// hits the pane, shorten the tail towards that fixed point, never past it.
function approach(g, f, s, rain, age = 0) {
  const focus = exp(-f.left * (f.ice ? 3.3 : 16));
  g.save();
  g.translate(f.x, f.y);
  if (f.ice) {
    g.rotate((1 - focus) * (0.6 * sin(f.phase) + 0.14 * cos(f.phase * 2.1)));
    g.globalAlpha *= 0.58 + 0.42 * focus;
    paintIce(g, 0, 0, f.size * (0.54 + 0.46 * focus), f.seed, 0);
  } else {
    const shutter = 0.019 + 0.01 * f.seed;
    const tail = f.vy * (shutter - age);
    if (tail > 0) {
      const width = 1.65 * s + f.size * (0.13 + 0.32 * focus);
      g.transform(1, 0, f.vx / f.vy, 1, 0, 0);
      g.globalAlpha *=
        (0.22 + 0.26 * focus) * (rain?.energy ?? 1) * (1 - age / shutter);
      g.drawImage(
        rain?.streak ?? texture("rain"),
        -width / 2,
        -tail,
        width,
        tail,
      );
    }
  }
  g.restore();
}

// A narrow, off-centre print stays on the pane as the water retracts.
// The contact spot is fixed even if the main bead has already slid on.
function contactPrint(g, d, rain) {
  const f = d.impact;
  const wet = d.ice ? clamp((d.age / d.ice - 0.18) * 4) : clamp(d.age * 18);
  const life =
    wet * clamp(1 - Math.max(0, d.age - d.ice) / (1.05 + 0.83 * f.seed));
  if (!life) return;
  const length =
    f.size * (d.ice ? 0.42 : 1.24 + 0.68 * f.seed) * (0.62 + 0.38 * life);
  const width = f.size * (d.ice ? 0.13 : 0.32 + 0.13 * sin(f.phase));
  const lean = width * sin(13 * f.seed);
  const bend = width * (0.74 + cos(25 * f.seed) * 0.5);
  g.save();
  g.translate(f.x, f.y);
  g.transform(1, 0, f.vx / f.vy, 1, 0, 0);
  g.beginPath();
  g.moveTo(lean, -length);
  g.bezierCurveTo(
    lean - bend,
    -0.78 * length,
    -width,
    -0.5 * length,
    -width * 0.8,
    0,
  );
  g.lineTo(width, 0);
  g.bezierCurveTo(
    width * 0.76,
    -0.5 * length,
    lean + 0.15 * width,
    -0.9 * length,
    lean,
    -length,
  );
  g.globalAlpha = 0.18 * life;
  g.fillStyle = "#102d45";
  g.fill();
  g.beginPath();
  g.moveTo(lean - 0.3 * bend, -0.91 * length);
  g.quadraticCurveTo(
    lean - bend,
    -0.79 * length,
    -width * 0.78,
    -0.43 * length,
  );
  g.strokeStyle = rain?.stroke ?? "#d7f1ff";
  g.lineWidth = Math.min(1, width * 0.4);
  g.globalAlpha = 0.18 * life;
  g.stroke();
  g.restore();
}

export function createGlass() {
  const state = glassFlow();
  const lens = glassLens();
  let streak, colour;
  let elapsed = 0;
  function paint(
    g,
    p,
    w,
    h,
    s,
    dt,
    wind,
    reflection,
    opacity,
    density,
    illumination,
    pane,
    refracted,
  ) {
    elapsed += dt;
    if (!pane) state.step(p, w, h, s, dt, wind, density);
    const map = opacity > 0 ? reflection : null;
    const rain =
      p.rain && !p.snow ? rainGlassLight(map, p.night, illumination) : null;
    if (rain) {
      // Only tint our copy of the airborne sprite, keeping the contact
      // exposure in the same light as the bead and its receding wet edge.
      if (colour !== rain.stroke) {
        const source = texture("rain");
        if (!streak) {
          streak = document.createElement("canvas");
          streak.width = source.width;
          streak.height = source.height;
        }
        const pen = streak.getContext("2d");
        pen.globalCompositeOperation = "copy";
        pen.globalAlpha = 1;
        pen.drawImage(source, 0, 0);
        pen.globalCompositeOperation = "source-atop";
        pen.fillStyle = colour = rain.stroke;
        pen.globalAlpha = 0.62;
        pen.fillRect(0, 0, streak.width, streak.height);
      }
      rain.streak = streak;
    }
    g.save();
    g.globalAlpha = clamp(elapsed * 6);
    for (const f of state.incoming) approach(g, f, s, rain);
    if (!refracted) for (const track of state.trails) wetFilm(g, track, rain);
    g.globalAlpha = 1;
    for (const d of state.drops) {
      if (!d.ice && d.age < 0.045) approach(g, d.impact, s, rain, d.age);
      contactPrint(g, d, rain);
    }
    if (refracted) { g.restore(); return; }
    for (const d of state.specks) {
      const end = clamp((d.life - d.age) * 0.55);
      const r = d.r * (0.42 + 0.58 * end);
      const splash = exp(-14 * d.age);
      const lean = 0.31 * sin(43 * d.seed);
      const angle = lean + splash * Math.atan2(d.vy, d.vx);
      g.globalAlpha = 0.91 * clamp(d.age * 26) * end * clamp(elapsed * 4);
      const squash = 0.89 + 0.15 * cos(19 * d.seed);
      lens(
        g,
        map,
        d,
        d.x,
        d.y,
        r * (squash + splash * 1.2),
        r * (1.98 - squash),
        w,
        h,
        1,
        0,
        angle,
        rain,
      );
    }
    for (const d of state.drops) {
      const { x, y, ice, age, seed } = d;
      const melt = ice ? clamp(age / ice) : 1;
      const life = clamp((d.life - age) * 0.47);
      g.globalAlpha = 1;
      if (melt < 1) paintIce(g, x, y, d.initial, seed, melt);
      const water = clamp((melt - 0.32) / 0.65);
      if (!water) continue;
      // Rapid spread, elastic recoil and a much slower, gravity-driven sag.
      const hit = ice ? 0 : exp(-9.8 * age);
      const wave = hit * cos(43 * age) + 0.31 * d.pulse;
      const pull = clamp(d.stretch / 1.6);
      const soften = hit * sin(29 * age);
      const spread = ice ? 1 : 1 - 0.6 * exp(-age * 80);
      const r = d.r * (0.4 + 0.6 * life) * Math.sqrt(water) * spread;
      const sag = clamp((age - ice) / Math.max(0.2, d.hold - ice));
      const swell = 0.085 * sin(17 * seed) - sag * 0.06;
      const rx = r * (0.97 + swell - 0.16 * pull - 0.22 * wave + 0.47 * soften);
      const ry = r * (1 - swell - 0.17 * pull + 0.15 * wave - 0.26 * soften);
      const angle = 0.17 * sin(15 * seed) * (1 - pull) + 0.12 * soften;
      // The lower lobe creeps forward as its weight loads the pinned edge.
      const offset =
        r *
        (0.14 + 0.25 * sag + (ice ? 0.26 * water : 0)) *
        (1 - pull) *
        (1 - hit);
      g.globalAlpha = life * clamp(water * 1.55);
      lens(
        g,
        map,
        d,
        x + (r * soften * 0.36 * d.impact.vx) / d.impact.vy,
        y + offset + r * 0.32 * soften,
        rx,
        ry,
        w,
        h,
        water,
        hit + d.pulse,
        angle,
        rain,
      );
    }
    g.restore();
  }
  return {
    paint,
    drops: state.drops,
    get wet() {
      return !!(state.incoming.length || state.drops.length || state.specks.length || state.trails.length);
    },
    advance(p,w,h,s,dt,density,impact) {
      state.step(p,w,h,s,dt,impact.cross,density,impact);
      return {state,w,h,s,impact};
    },
    reset() {
      elapsed = 0;
      state.reset();
      lens.clear();
    },
  };
}

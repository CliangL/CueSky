// All motion originates at visible tree pixels in the supplied scene map.
// Only declared deciduous and mixed canopies may shed broad leaves.
const { sin, cos, PI } = Math;
const kinds = new Set(["evergreen", "deciduous", "mixed", "none"]);
const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
const mix = (a, b, t) => a + (b - a) * t;
const ramp = (lo, hi, value) => {
  const u = clamp((value - lo) / (hi - lo));
  return u * u * (3 - 2 * u);
};
function sequence(seed) {
  return () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

function crown(index) {
  const seed = Math.imul(index + 1, 2654435761);
  const random = sequence(seed ^ (seed >>> 16));
  const heading = PI * 2 * random();
  const leaves = Array.from({ length: 3 }, (_, i) => {
    const a = heading + [0, 1, -1][i] * (0.67 + 0.89 * random());
    return {
      angle: Math.atan2(sin(a) + 0.48, cos(a)),
      length: (0.78 + random() * 0.49) * (1 - 0.12 * i),
      aspect: 0.39 + 0.49 * random(),
      bow: 0.16 * random() - 0.08,
      phase: 2 * PI * random(),
      flutter: 2.4 + 2.35 * random(),
      tint: random(),
      ripeness: random(),
      returnAt: -4,
    };
  });
  return {
    phase: heading,
    visible: random() > 0.36,
    broadleaf: random() < 0.36,
    bend: 0,
    velocity: 0,
    leaves,
  };
}

// Keep the palette tied to the photographed canopy. The same leaf can
// reveal its pale underside and catch the sun during a tumble.
function color(leaf, tree, light, glow, frost) {
  const { r, g, b } = tree;
  const extra = (leaf.tint - 0.5) * 0.32;
  const daylight = (0.21 + 0.79 * light) * (0.78 + extra + 0.37 * glow);
  const ice = frost * (0.53 + 0.33 * leaf.tint);
  const red = mix(r, 216, ice) * daylight;
  const green = mix(g, 231, ice) * daylight;
  const blue = mix(b, 247, ice) * daylight + 15 * (1 - light);
  return `rgb(${Math.round(red)},${Math.round(green)},${Math.round(blue)})`;
}

function pigment(tree, rgb, frame, kind) {
  const { spring = 0, autumn = 0, winter = 0, summer = 0 } = frame;
  const dry = ramp(0, 0.85, autumn + winter * 0.57 - summer * 0.1);
  const sampled = rgb && Number.isFinite(rgb[0] + rgb[1] + rgb[2]);
  const u = sampled && Math.max(rgb[0], rgb[1], rgb[2]) <= 1 ? 255 : 1;
  const r = sampled ? clamp(rgb[0] * u, 0, 255) : 58;
  const g = sampled ? clamp(rgb[1] * u, 0, 255) : 89;
  const b = sampled ? clamp(rgb[2] * u, 0, 255) : 65;
  if (kind !== "deciduous") {
    // New growth is a little brighter. Older needles retain their cool
    // colour through autumn, getting darker rather than bare in winter.
    const pine = kind === "evergreen";
    tree.r = pine ? mix(r, 27 + 14 * spring, 0.68) : r;
    tree.g = pine ? mix(g, 76 + 19 * spring - 13 * winter, 0.71) : g;
    tree.b = pine ? mix(b, 68 - 4 * spring - 6 * winter, 0.67) : b;
    return;
  }
  const exposure = 0.53 + (0.25 * r + 0.61 * g + 0.14 * b) / 198;
  const tint = 0.32 + 0.23 * dry + 0.13 * tree.depth;
  tree.r = mix(r, exposure * mix(78 + 56 * spring, 211, dry), tint);
  tree.g = mix(
    g,
    exposure * mix(130 + 36 * spring, 112 - 35 * winter, dry),
    tint,
  );
  tree.b = mix(b, exposure * mix(66, 33, dry), tint);
}

// A short flexible shoot at the crown, with unequal, forward-pointing
// needles. Wind flexes the stem first and the fine tips lag behind it.
// For an unidentified canopy only the faint moving highlight is drawn.
function shoot(ctx, tree, point, frame, breeze, frost, pine) {
  const { t, light = 1, sunX = 0.7, w, s = 1 } = frame;
  const { x, y } = point;
  const { depth, bend, phase, leaves } = tree;
  const tip = leaves[0];
  const size = s * (3.6 + depth * 11.8) * tip.length * (pine ? 1 : 0.65);
  const heading = -PI / 2 + 1.02 * cos(phase);
  const flutter = breeze * sin(t * tip.flutter + phase);
  const angle =
    heading + bend * 0.54 + 0.055 * flutter + frost * 0.17 * cos(heading);
  const curve = tip.bow + 0.19 * bend + 0.04 * flutter;
  const exposure =
    0.5 + 0.23 * flutter + 0.21 * cos(angle) * clamp(sunX - x / w, -1, 1);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size, size);
  ctx.globalAlpha *= pine ? 0.39 + 0.25 * depth : 0.16;
  ctx.strokeStyle = color(tip, tree, light, exposure, frost * 0.57);
  ctx.lineWidth = Math.max(0.053, 0.65 / size);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(0.56, curve * 0.22, 1, curve);
  ctx.stroke();
  if (pine) {
    const count = size > 8 ? 9 : 5;
    const lit = (sunX - x / w) * -sin(angle) - 0.5 * cos(angle);
    for (const side of [-1, 1]) {
      const facing = side * lit > 0;
      const glint = facing ? exposure + 0.41 : exposure - 0.32;
      const dust = frost * (0.52 - 0.43 * side * cos(angle));
      ctx.strokeStyle = color(leaves[facing ? 1 : 2], tree, light, glint, dust);
      ctx.lineWidth = Math.max(0.041, 0.47 / size) + 0.048 * dust;
      ctx.beginPath();
      for (let i = side < 0 ? 0 : 1; i < count; i += 2) {
        const leaf = leaves[i % 3];
        const u = 0.09 + ((i + leaf.tint * 0.44) * 0.72) / count;
        const v = curve * u * u;
        const length = (0.36 - 0.15 * u) * leaf.length;
        const spread =
          side * length * (0.43 + 0.35 * leaf.aspect - 0.16 * u) +
          flutter * 0.026;
        ctx.moveTo(u, v);
        ctx.quadraticCurveTo(
          u + 0.46 * length,
          v + 0.71 * spread,
          u + length,
          v + spread + curve * length,
        );
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

// A narrow folded blade. Only close leaves resolve veins and a lit rim.
function blade(ctx, leaf, x, y, angle, size, width, alpha, shade, highlight) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size, size * width);
  ctx.fillStyle = shade;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  if (size > 5.5 && width > 0.24) {
    // A short stem, unequal teeth, and a tapered tip silhouetted against
    // the sky. The folded half remains shaded when the blade flips.
    const b = leaf.bow;
    ctx.lineTo(0.13, -0.035);
    ctx.quadraticCurveTo(0.23, -0.3, 0.42, b - 0.31);
    ctx.lineTo(0.4, b - 0.25);
    ctx.lineTo(0.62, b - 0.28);
    ctx.lineTo(0.59, b - 0.22);
    ctx.quadraticCurveTo(0.72, b - 0.23, 1, 0);
    const underside = () => {
      ctx.lineTo(0.69, b + 0.23);
      ctx.lineTo(0.66, b + 0.19);
      ctx.lineTo(0.47, b + 0.3);
      ctx.quadraticCurveTo(0.24, 0.29, 0.13, 0.035);
      ctx.lineTo(0, 0);
    };
    underside();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(0.42, b, 1, 0);
    underside();
    ctx.fillStyle = "#0715264f";
    ctx.fill();
    ctx.globalAlpha *= highlight;
    ctx.strokeStyle = "#fcf3cf";
    ctx.lineWidth = 0.033;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(0.39, leaf.bow, 0.9, 0);
    ctx.moveTo(0.36, 0);
    ctx.lineTo(0.51, -0.18);
    ctx.moveTo(0.51, 0);
    ctx.lineTo(0.67, 0.19);
    ctx.stroke();
  } else {
    ctx.quadraticCurveTo(0.31, -0.56 + leaf.bow, 1, 0);
    ctx.quadraticCurveTo(0.36, 0.68 + leaf.bow, 0, 0);
    ctx.fill();
  }
  ctx.restore();
}

export function createFoliage() {
  const crowns = [],
    falling = [];
  let random, next, width, height, previous;
  function reset() {
    random = sequence(2111);
    next = 0.87;
    crowns.length = falling.length = 0;
  }
  reset();

  function paint(ctx, frame) {
    const {
      w,
      h,
      s = 1,
      t,
      quiet,
      trees,
      landing,
      sunX = 0.7,
      light = 1,
      speed = 0,
      gust = 0,
      wind = 0,
      spring = 0,
      summer = 0,
      autumn = 0,
      winter = 0,
      leafFall = 0,
      snowCover = 0,
      ice = 0,
    } = frame;
    const kind = kinds.has(frame.area?.vegetation)
      ? frame.area.vegetation
      : "unknown";
    if (kind === "none" || !trees?.length || w <= 0 || h <= 0) {
      if (crowns.length || falling.length) reset();
      return;
    }
    if (width !== w || height !== h || kind !== previous) {
      width = w;
      height = h;
      previous = kind;
      reset();
    }
    const dt = clamp(frame.dt, 0, 0.067);
    const mobile = w <= 700;
    const energy = clamp((speed + gust * 0.28) / 39);
    const motion = (quiet ? 0.24 : 1) * (1 - 0.68 * snowCover);
    const breeze = (0.08 + energy * 0.92) * motion;
    const abundance = clamp(
      1 - 0.96 * winter - 0.21 * autumn ** 2 - 0.16 * spring,
    );
    const frost = ramp(0.02, 0.88, snowCover);
    const release =
      (kind === "deciduous" ? 1 : kind === "mixed" ? 0.36 : 0) *
      leafFall *
      ramp(1, 15, speed + gust * 0.35) *
      (1 - frost) *
      (1 - 0.72 * ice);
    if (!quiet && release && falling.length < (mobile ? 2 : 5))
      next -= dt * release;
    const detach = !quiet && release > 0 && dt > 0 && next <= 0;
    let chosen,
      n = 0,
      active = 0;
    const count = Math.min(trees.length, mobile ? 14 : 32);
    crowns.length = count;
    for (let i = 0; i < count; i++) {
      const index = Math.floor(((i + 0.5) * trees.length) / count);
      const point = trees[index];
      if (
        !point ||
        !(point.x >= 0 && point.x < w && point.y >= 0 && point.y < h) ||
        !Number.isFinite(point.x + point.y)
      )
        continue;
      const tree = (crowns[i] ??= crown(index));
      // Thin a dense line of samples without displacing any anchor.
      if (count > 10 && !tree.visible && i > 0 && i < count - 1) continue;
      active++;
      const { x, y } = point;
      const depth = (tree.depth = Number.isFinite(point.depth)
        ? clamp(point.depth)
        : 0);
      const species =
        kind === "mixed" ? (tree.broadleaf ? "deciduous" : "evergreen") : kind;
      pigment(tree, point.rgb, frame, species);
      // Gusts cross neighboring crowns together. Each stem springs back
      // with its own delay instead of tracking the wind speed instantly.
      const wave =
        sin(t * 1.51 - x * 0.012) + 0.46 * sin(t * 2.68 + tree.phase);
      const lean = motion * Math.tanh(wind / 34) * 0.56 + wave * breeze * 0.19;
      const stiffness = 30 + 10 * cos(tree.phase);
      tree.velocity +=
        ((lean - tree.bend) * stiffness - 7.4 * tree.velocity) * dt;
      tree.bend += tree.velocity * dt;
      if (species !== "deciduous") {
        shoot(ctx, tree, point, frame, breeze, frost, species === "evergreen");
        continue;
      }
      const amount = 1 + (depth > 0.29 ? 1 : 0) + (depth > 0.67 ? 1 : 0);
      for (let j = 0; j < amount; j++) {
        const leaf = tree.leaves[j];
        const live =
          ramp(leaf.ripeness * 0.85, leaf.ripeness * 0.85 + 0.15, abundance) *
          ramp(leaf.returnAt, leaf.returnAt + 2.5, t);
        if (live < 0.03) continue;
        const roll = sin(t * leaf.flutter + leaf.phase - x * 0.018);
        const angle =
          leaf.angle -
          tree.bend * sin(leaf.angle) +
          0.27 * breeze * roll +
          frost * 0.18 * cos(leaf.angle);
        const size =
          s *
          (2.75 + 9.2 * depth) *
          leaf.length *
          (1 - 0.23 * spring + 0.05 * summer) *
          (0.58 + 0.42 * live);
        const aspect = leaf.aspect * (0.9 + 0.25 * breeze * roll);
        const glow =
          0.46 +
          0.31 * roll * breeze +
          0.19 * cos(angle) * clamp(sunX - x / w, -1, 1);
        // The attached blade is partly occluded by the photographed tree.
        const alpha = live * (0.21 + 0.31 * depth) * (0.77 + 0.38 * leaf.tint);
        blade(
          ctx,
          leaf,
          x,
          y,
          angle,
          size,
          aspect,
          alpha,
          color(leaf, tree, light, glow, frost),
          light * (0.18 + 0.32 * glow),
        );
        if (detach && live > 0.67 && random() * ++n < 1) {
          chosen = {
            leaf,
            x,
            y,
            angle,
            size,
            aspect,
            alpha,
            depth,
            r: tree.r,
            g: tree.g,
            b: tree.b,
          };
        }
      }
    }
    if (!active) {
      reset();
      return;
    }
    const inFlight = falling.length;
    if (detach) {
      next = 0.91 + random() * 1.66;
      if (chosen) {
        chosen.leaf.returnAt = t + 9 + random() * 18;
        falling.push({
          ...chosen,
          age: 0,
          vx: 0,
          vy: 0,
          sink: 47 + random() * 37,
          phase: random() * 2 * PI,
          spin: 1.82 + random() * 2.43,
        });
      }
    }

    // A leaf released on this frame was already drawn on its crown.
    for (let i = inFlight - 1; i >= 0; i--) {
      const a = falling[i];
      const turn = a.spin * a.age + a.phase;
      const tilt = sin(turn * 0.75);
      // Depth scales projected size and travel together. The slight drift
      // toward and away from the camera follows the leaf's tumbling arc.
      const z =
        1 + (0.033 + 0.13 * a.depth) * sin(turn * 0.47) * ramp(0, 1.2, a.age);
      const parallax = (0.44 + 0.64 * a.depth) * z * s;
      const drift = clamp(wind, -65, 65) * 2.5 + 42 * tilt;
      const descent = a.sink * (0.89 + 0.25 * cos(turn * 1.51));
      a.vx += (drift * parallax - a.vx) * dt * 3.45;
      a.vy += (descent * parallax - a.vy) * dt * 4;
      a.x += a.vx * dt;
      a.y += a.vy * dt;
      a.age += dt;
      if (
        a.age > 11 ||
        a.x < 0 ||
        a.x >= w ||
        a.y >= h ||
        (dt > 0 && landing?.(a.x, a.y))
      ) {
        falling.splice(i, 1);
        continue;
      }
      const free = ramp(0, 0.5, a.age);
      const angle = a.angle + free * (sin(turn) * 0.95 + a.age * 0.86);
      const aspect = mix(a.aspect, 0.11 + 0.67 * Math.abs(cos(turn)), free);
      const alpha =
        (1 - ramp(8, 11, a.age)) *
        mix(a.alpha, 0.63 + 0.23 * a.depth, free) *
        (quiet ? 0.48 : 1);
      const glow = 0.5 + 0.43 * cos(turn);
      blade(
        ctx,
        a.leaf,
        a.x,
        a.y,
        angle,
        a.size * z,
        aspect,
        alpha,
        color(a.leaf, a, light, glow, frost),
        light * glow * 0.55,
      );
    }
  }
  return { paint, reset };
}

// Snow sticking to a pane. All geometry below is relative to the original
// crystal radius. The caller draws the growing water drop over the centre.
const sector = Math.PI / 3;
const sin = Math.sin,
  cos = Math.cos;
const smooth = (from, to, t) => {
  const u = Math.max(0, Math.min(1, (t - from) / (to - from)));
  return u * u * (3 - 2 * u);
};

// Grains on one flake share a seed in flight, on the pane and during thaw.
// Dense rime traps more ice than a spindly, damaged dendrite of equal size.
function crystal(seed) {
  let state = (seed * 4294967296) >>> 0;
  const rand = () =>
    (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296;
  const dendrite = rand() < 0.065;
  return {
    rand,
    dendrite,
    density: rand() * (dendrite ? 0.28 : 1),
    angle: (rand() - 0.5) * 0.62,
    tilt: 0.69 + 0.31 * rand(),
  };
}

export function meltRadius(size, seed) {
  const { density } = crystal(seed);
  return size * Math.cbrt(0.0018 + 0.0038 * density);
}

export function paintIce(g, x, y, r, seed, progress) {
  if (progress >= 1 || r <= 0) return;
  const { rand, angle, tilt: baseTilt, density, dendrite } = crystal(seed);
  const settle = smooth(0, 0.105, progress);
  const turn = seed * 6 * sector + (1 - settle) * angle;
  const tilt = baseTilt - 0.17 * (1 - settle);
  const scale =
    r *
    (0.74 +
      0.26 * smooth(0, 0.048, progress) +
      0.067 * Math.sin(Math.PI * settle));
  const ice = new Path2D(),
    facets = new Path2D(),
    veins = new Path2D();
  const beads = new Path2D(),
    trails = new Path2D(),
    lights = new Path2D();

  // Grow paired crystal faces with a narrow, interrupted glint. All random
  // values must be drawn before any progress-dependent early return.
  function prism(px, py, angle, length, width) {
    const root = 0.09 + 0.22 * rand(),
      tip = 0.48 + 0.41 * rand();
    const narrow = 0.26 + 0.77 * rand(),
      split = 0.17 + 0.4 * rand();
    const shine = rand();
    if (length < 0.012 || width < 0.003) return;
    const vx = cos(angle) * length,
      vy = sin(angle) * tilt * length;
    const nx = -sin(angle) * width,
      ny = cos(angle) * width * tilt;
    const ax = px + vx * root,
      ay = py + vy * root;
    const bx = px + vx * tip,
      by = py + vy * tip;
    const ex = px + vx,
      ey = py + vy;
    ice.moveTo(px, py);
    ice.lineTo(ax + nx, ay + ny);
    ice.lineTo(bx + nx * narrow, by + ny * narrow);
    ice.lineTo(ex, ey);
    ice.lineTo(bx - nx * 0.64, by - ny * 0.64);
    ice.lineTo(ax - nx * 0.85, ay - ny * 0.85);
    ice.closePath();

    if (shine < 0.16) return;
    const side = nx + ny > 0 ? -1 : 1;
    const midX = px + vx * split,
      midY = py + vy * split;
    facets.moveTo(shine > 0.48 ? px : midX, shine > 0.48 ? py : midY);
    facets.lineTo(ax + nx * side, ay + ny * side);
    facets.lineTo(bx + nx * side * narrow, by + ny * side * narrow);
    facets.lineTo(ex, ey);
    facets.closePath();
    veins.moveTo(midX, midY);
    veins.lineTo(px + vx * tip, py + vy * tip);
    if (shine > 0.68) {
      veins.moveTo(ax - nx * 0.74, ay - ny * 0.74);
      veins.lineTo(bx - nx * 0.54, by - ny * 0.54);
    }
  }

  // A pinned edge and a mobile edge leave a short, crooked wet print.
  // Unpinning draws the melt inward and slightly down towards the main drop.
  function bead(px, py, size, t) {
    const pin = rand(),
      skew = rand() - 0.5;
    if (t <= 0 || t >= 1) return;
    const pull = smooth(0.07 + 0.2 * pin, 0.91, t);
    const width = size * smooth(0, 0.21, t) * (1 - smooth(0.48, 1, t));
    if (width < 0.003) return;
    const curve = 4 * pull * (1 - pull);
    const cx = px * (1 - pull) + skew * 0.12 * curve;
    const cy = py * (1 - pull) + 0.14 * pull + 0.064 * curve;
    const a = Math.atan2(py - 0.14, px) + skew * 0.89;
    const vx = cos(a) * width,
      vy = sin(a) * width;
    const nx = -vy * (0.51 + 0.41 * pin),
      ny = vx * (0.51 + 0.41 * pin);
    const reach = 1.13 + pin * 0.55 + 0.51 * curve;
    const endX = cx + vx * reach,
      endY = cy + vy * reach;
    const tailX = endX + px * curve * 0.22,
      tailY = endY + (py - 0.14) * curve * 0.22;
    trails.moveTo(tailX, tailY);
    trails.quadraticCurveTo(
      endX + nx * skew,
      endY + ny * skew,
      cx + nx * 0.55,
      cy + ny * 0.55,
    );
    trails.lineTo(cx - nx * 0.42, cy - ny * 0.42);
    trails.quadraticCurveTo(endX - nx * 0.45, endY - ny * 0.45, tailX, tailY);
    beads.moveTo(endX, endY);
    beads.quadraticCurveTo(
      cx + 0.51 * vx + nx * 0.88,
      cy + 0.51 * vy + ny * 0.88,
      cx - 0.34 * vx + nx,
      cy - 0.34 * vy + ny,
    );
    beads.bezierCurveTo(
      cx - 1.19 * vx + nx,
      cy - 1.19 * vy + ny,
      cx - 1.46 * vx - nx * 0.96,
      cy - 1.46 * vy - ny * 0.96,
      cx - vx * 0.34 - nx,
      cy - vy * 0.34 - ny,
    );
    beads.quadraticCurveTo(endX - nx * 0.59, endY - ny * 0.59, endX, endY);
    // Only the light-facing edge catches the sky.
    const side = nx + ny > 0 ? -1 : 1;
    lights.moveTo(cx - vx * 0.93, cy - vy * 0.93);
    lights.quadraticCurveTo(
      cx - vx * 0.43 + nx * side * 1.42,
      cy - vy * 0.43 + ny * side * 1.42,
      cx + vx * 0.71 + nx * side * 0.54,
      cy + vy * 0.71 + ny * side * 0.54,
    );
    lights.lineTo(
      cx - 0.29 * vx + nx * side * 0.31,
      cy - 0.29 * vy + ny * side * 0.31,
    );
    lights.closePath();
  }

  // Aggregate several independently oriented ice fragments. Most clusters
  // carry translucent rime, with occasional surviving needles. Only the
  // local branches of one fragment still share a 60-degree growth angle.
  const count = dendrite ? 3 : 4 + Math.floor(rand() * 4);
  const aspect = 0.48 + 0.52 * rand();
  const size = 0.2 + 0.125 * density;
  for (let i = 0; i < count; i++) {
    // Combine a loose core with neighbouring, off-axis clusters. A few
    // large angles produce broad tufts. Other flakes settle almost edge-on.
    const phase =
      i === 1 ? 0 : (i === 2 ? 0.61 + 0.51 * rand() : 2 * rand()) * Math.PI;
    const span = i === 0 ? 0 : 0.23 + 0.37 * rand();
    const across = span * sin(phase) * aspect;
    const along = span * cos(phase);
    const x = along * cos(turn) - across * sin(turn);
    const y = (along * sin(turn) + across * cos(turn)) * tilt;
    const a = Math.atan2(y / tilt, x) + (rand() - 0.5) * 0.21;
    const radius = Math.hypot(along, across);
    const lobe = Math.min(
      (i === 0 ? 1.3 : 0.86 + 0.4 * rand()) * size,
      (1 - radius) * 0.75,
    );
    const start = 0.1 + 0.17 * rand();
    const end = 0.59 + 0.23 * rand() - 0.17 * radius;
    const melt = smooth(start, end, progress);
    const solid = 1 - melt;
    const px = x * (1 - 0.83 * melt),
      py = y * (1 - 0.83 * melt) + 0.1 * melt;
    const width = (0.035 + 0.07 * density) * (0.72 + 0.6 * rand());
    prism(0, 0, a, radius * solid, width * solid);
    bead(
      x,
      y,
      0.023 + 0.02 * rand(),
      (progress - start - 0.06) / (end - start + 0.2),
    );

    const axis = turn + rand() * Math.PI;
    const rays = dendrite ? 2 : 3 + Math.floor(rand() * 3);
    for (let j = 0; j < rays; j++) {
      const dir = axis + Math.floor(rand() * 6) * sector;
      const reach = Math.min(
        1 - radius,
        lobe * (0.73 + rand()) * (dendrite ? 1.86 : 1),
      );
      const shrink =
        1 - smooth(0.07 + rand() * 0.14, end - 0.04 * rand(), progress);
      const length = reach * shrink;
      const thick = width * (0.6 + 0.42 * rand()) * shrink;
      prism(px, py, dir, length, thick);
      const dx = cos(dir),
        dy = sin(dir) * tilt;
      const twigs = 1 + Math.floor(rand() * 3);
      for (let k = 0; k < twigs; k++) {
        const part = 0.06 + 0.68 * rand();
        const twig = dir + (rand() < 0.5 ? -1 : 1) * sector;
        const len = length * (0.3 + 0.41 * rand());
        prism(
          px + dx * length * part,
          py + dy * length * part,
          twig,
          len,
          thick * (0.39 + 0.49 * rand()),
        );
      }
    }

    // Wind-broken clumps have rough, unevenly packed centres. Ice grains
    // shrink into their own wet films before those films join the droplet.
    const chips = dendrite ? 2 : 5 + Math.floor(density * 5);
    for (let j = 0; j < chips; j++) {
      const phase = rand() * 2 * Math.PI;
      const edge = 0.88 * rand();
      const offset = lobe * solid * edge;
      const ax = px + offset * cos(phase),
        ay = py + offset * sin(phase) * tilt;
      const grain = lobe * (0.26 + 0.41 * rand()) * (1 - 0.48 * edge) * solid;
      // Paired faces, with the upper facet catching more of the sky.
      for (let k = 0; k < 7; k++) {
        const theta = -(k + rand() * 0.55) * ((2 * Math.PI) / 7);
        const span = grain * (0.56 + 0.67 * rand());
        const vx = ax + cos(theta) * span;
        const vy = ay + sin(theta) * span * tilt;
        if (k === 0) {
          ice.moveTo(vx, vy);
          facets.moveTo(vx, vy);
        } else {
          ice.lineTo(vx, vy);
          if (k < 4) facets.lineTo(vx, vy);
        }
      }
      ice.closePath();
      facets.lineTo(ax - 0.36 * grain, ay);
      facets.closePath();
    }
  }
  g.save();
  g.translate(x, y - (1 - settle) * r * 0.21);
  g.scale(scale, scale);
  g.lineJoin = "round";
  g.fillStyle = "#aed7ef68";
  g.fill(trails);
  // A cool lower edge keeps the crystal legible on snow-white backgrounds.
  g.save();
  g.translate(0.011, 0.032);
  g.fillStyle = "#173a5159";
  g.fill(ice);
  g.restore();
  g.fillStyle = "#addbf4b6";
  g.fill(ice);
  g.fillStyle = "#f1fcffdb";
  g.fill(facets);
  g.lineWidth = 0.024;
  g.strokeStyle = "#ffffffad";
  g.stroke(veins);
  g.fillStyle = "#4f738488";
  g.fill(beads);
  g.fillStyle = "#f4fcffe0";
  g.fill(lights);
  g.restore();
}

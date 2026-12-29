import { smooth } from "./climate.js";
import { flutter } from "./tsparticles/flutter.js";

const { sin, cos } = Math;
function valid(rgb, max) {
  if (rgb?.length !== 3) return false;
  for (let i = 0; i < 3; i++) {
    if (!Number.isFinite(rgb[i]) || rgb[i] < 0 || rgb[i] > max) return false;
  }
  return true;
}

// Match material.glsl: a neutral photographic sample, one linear-light
// gain, then display encoding. The old seasonal pigment never enters here.
function shade(leaf, frame, face) {
  const gain = frame.leafLight(leaf.tree);
  if (!valid(gain, Infinity)) return null;
  const flip = frame.leafHighlights !== false;
  const diffuse = flip ? 0.94 + 0.12 * face : 1;
  const glint = flip
    ? 0.045 * (frame.direct ?? 0) * Math.max(0, face) ** 16
    : 0;
  const rgb = leaf.albedo.map((value, i) => {
    const light = (value * diffuse + glint) * gain[i];
    return Math.round(255 * Math.min(1, light) ** (1 / 2.2));
  });
  return `rgb(${rgb.join(",")})`;
}

function visible(tree, w, h) {
  return (
    tree?.visible === true &&
    tree.kind === "deciduous" &&
    tree.canFall !== false &&
    Number.isFinite(tree.x) &&
    Number.isFinite(tree.y) &&
    Number.isFinite(tree.depth) &&
    tree.x >= 0 &&
    tree.x < w &&
    tree.y >= 0 &&
    tree.y < h &&
    tree.depth >= 0 &&
    tree.depth <= 1 &&
    valid(tree.rgb, 255)
  );
}

// Walk the swept path, not just its last position. In particular the first
// contact may be a strip of bank ice one CSS pixel wide. Occlusion alone
// hides the leaf without mistaking the edge of a nearer crown for ground.
function traverse(leaf, frame, dx, dy) {
  const { x, y, tree } = leaf;
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
  for (let i = 1; i <= n; i++) {
    leaf.x = x + (dx * i) / n;
    leaf.y = y + (dy * i) / n;
    if (leaf.x < 0 || leaf.x >= frame.w || leaf.y >= frame.h) return false;
    const hit = frame.leafContact(leaf.x, leaf.y, tree.depth, tree, leaf.zoom);
    if (hit === "water") frame.leafHit?.(leaf.x, leaf.y, tree);
    if (hit === "ground" || hit === "ice" || hit === "water") return false;
    leaf.hidden = hit === "hidden";
  }
  return true;
}

// A long blade can visibly poke through a near object before its centre
// gets there. Check both tips too, without producing extra surface hits.
function covered(leaf, frame) {
  const { x, y, angle, size, tree } = leaf;
  const dx = cos(angle) * size * 0.5,
    dy = sin(angle) * size * 0.5;
  for (let side = -1; side <= 1; side += 2) {
    const u = x + side * dx,
      v = y + side * dy;
    if (
      u >= 0 &&
      u < frame.w &&
      v >= 0 &&
      v < frame.h &&
      frame.leafContact(u, v, tree.depth, tree, leaf.zoom) === "hidden"
    )
      return true;
  }
  return false;
}

function advance(leaf, frame, dt) {
  leaf.age += dt;
  if (leaf.age >= 14) return false;
  const { dx, dy, face } = flutter(leaf, dt);
  const near = 1 - leaf.tree.depth;
  // Wind is already in camera coordinates and includes the gust. Positive
  // alongView carries the blade away from the camera, reducing its scale.
  const forward = Math.tanh((frame.alongView ?? 0) / 45);
  leaf.zoom = Math.max(0.77, Math.min(1.23, leaf.zoom - 0.045 * forward * dt));
  const scale = (frame.s ?? 1) * (0.42 + 0.66 * near) * leaf.zoom;
  const drift = 180 * Math.tanh((frame.wind ?? 0) / 65);
  const sink = leaf.sink * (1.08 - 0.34 * Math.abs(face)) + dy;
  leaf.vx += (scale * (drift + dx) - leaf.vx) * (1 - Math.exp(-3.7 * dt));
  leaf.vy += (scale * sink - leaf.vy) * (1 - Math.exp(-5 * dt));
  if (!traverse(leaf, frame, leaf.vx * dt, leaf.vy * dt)) return false;
  if (leaf.hidden) return true;
  leaf.angle = leaf.phase + 0.39 * leaf.age + 0.83 * sin(leaf.wobble);
  leaf.width = (face < 0 ? -1 : 1) * (0.11 + 0.89 * Math.abs(face));
  leaf.size = scale * leaf.length;
  if (covered(leaf, frame)) {
    leaf.hidden = true;
    return true;
  }
  leaf.alpha = (0.79 + 0.16 * near) * (1 - smooth(12, 14, leaf.age));
  leaf.color = shade(leaf, frame, face);
  return true;
}

export function createSeasonLeaves() {
  const leaves = [];
  let seed, next, width, height;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  function reset() {
    leaves.length = 0;
    seed = 2111;
    next = 0.39;
  }
  reset();

  function release(frame) {
    let tree,
      total = 0;
    for (const point of frame.trees) {
      if (!visible(point, frame.w, frame.h)) continue;
      total += 1.4 - point.depth;
      if (random() * total < 1.4 - point.depth) tree = point;
    }
    if (!tree) return;
    // Keep the light/contact metadata of the actual source even if the
    // caller reuses point objects for new canopy positions next frame.
    const rgb = Array.from(tree.rgb);
    const phase = random() * Math.PI * 2;
    const leaf = {
      tree: { ...tree, rgb },
      albedo: rgb.map((v) => (v / 255) ** 2.2),
      x: tree.x,
      y: tree.y,
      vx: 0,
      vy: 0,
      age: 0,
      zoom: 1,
      phase,
      shape: Math.floor((3 * phase) / (2 * Math.PI)),
      wobble: phase,
      roll: 2 * phase,
      glide: 26 + 10 * cos(phase),
      swing: 2.35 + 0.7 * sin(phase),
      spin: 2.7 + random() * 2.4,
      length: 5.5 + random() * 2.5,
      sink: 44 + random() * 28,
    };
    if (advance(leaf, frame, 0)) {
      leaves.push(leaf);
      leaves.sort((a, b) => b.tree.depth - a.tree.depth);
    }
    next = 0.68 + random() * 0.92;
  }

  function step(frame) {
    const {
      w,
      h,
      maxFalling = 5,
      windBase = 0,
      gust = 0,
      leafFall = 0,
    } = frame;
    if (w !== width || h !== height) {
      reset();
      width = w;
      height = h;
    }
    let sources = 0;
    for (const tree of frame.trees ?? []) {
      if (visible(tree, w, h)) sources++;
    }
    if (
      frame.reduced ||
      !Number.isInteger(maxFalling) ||
      maxFalling <= 0 ||
      !(leafFall > 0) ||
      !frame.leafLight ||
      !frame.leafContact ||
      !sources
    ) {
      reset();
      return;
    }
    const limit = Math.min(5, maxFalling);
    if (leaves.length > limit) leaves.splice(0, leaves.length - limit);
    const dt = frame.quiet ? 0 : Math.max(0, Math.min(frame.dt ?? 0, 0.066));
    for (let i = leaves.length - 1; i >= 0; i--) {
      if (!advance(leaves[i], frame, dt)) leaves.splice(i, 1);
    }
    if (dt && leaves.length < limit) {
      const rate =
        Math.min(1, leafFall) * smooth(1, 15, windBase + 0.35 * gust);
      // More eligible crowns give more independent starts. Keep the
      // single-tree cadence and cap busy stands well below a screen shower.
      next -= dt * rate * Math.min(3, Math.sqrt(sources));
      if (next <= 0) release(frame);
    }
  }

  function draw(g) {
    for (const leaf of leaves) {
      if (leaf.hidden || !leaf.color) continue;
      g.save();
      g.translate(leaf.x, leaf.y);
      g.rotate(leaf.angle);
      g.scale(leaf.size, leaf.size * leaf.width);
      g.globalAlpha *= leaf.alpha;
      g.fillStyle = leaf.color;
      g.beginPath();
      g.moveTo(-0.5, 0);
      g.lineTo(-0.36, -0.035);
      if (leaf.shape === 0) {
        g.quadraticCurveTo(-0.12, -0.26, 0.5, -0.12);
        g.quadraticCurveTo(0.15, 0.25, -0.36, 0.035);
      } else if (leaf.shape === 1) {
        g.quadraticCurveTo(-0.28, -0.43, 0.1, -0.23);
        g.quadraticCurveTo(0.36, -0.12, 0.5, 0);
        g.quadraticCurveTo(-0.13, 0.62, -0.36, 0.035);
      } else {
        g.lineTo(-0.19, -0.32);
        g.lineTo(-0.02, -0.18);
        g.lineTo(0.5, 0);
        g.lineTo(-0.03, 0.16);
        g.lineTo(-0.12, 0.33);
        g.lineTo(-0.36, 0.035);
      }
      g.fill();
      g.restore();
    }
  }
  return { step, draw, reset, get active() { return leaves.length > 0; } };
}

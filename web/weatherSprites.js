import { paintIce } from "./glassIce.js";

// Tiny procedural atlases. Noise and lighting are evaluated once per texture,
// not on every screen pixel in every animation frame.
function sprite(width, height, draw) {
  const tile = document.createElement("canvas");
  tile.width = width;
  tile.height = height;
  draw(tile.getContext("2d"), width, height);
  return tile;
}

const cache = new Map();
const airborne = { snow: [], flake: [] };
export function texture(kind, phase = 0) {
  if (kind === "snow" || kind === "flake") {
    // Particle phases are stable in [0, 2pi). Keep texture allocations
    // bounded even in a blizzard, and never reroll a flake between frames.
    const index = Math.floor((phase * 12) / (2 * Math.PI)) % 12;
    return (airborne[kind][index] ??= flake(index, kind === "snow"));
  }
  if (!cache.has(kind)) cache.set(kind, build(kind));
  return cache.get(kind);
}
function build(kind) {
  switch (kind) {
    case "cloud":
    case "storm":
    case "mist":
      return vapor(kind);
    case "sun":
      return halo("255,209,140", 0.66);
    case "moon":
      return halo("168,202,255", 0.47);
    case "flash":
      return halo("180,205,255", 0.59);
    case "rays":
      return spokes();
    case "sparkle":
      return sparkle();
    case "rain":
      return streak();
  }
}

const saturate = (a) => Math.max(0, Math.min(1, a));
const smooth = (a) => a * a * (3 - 2 * a);
function vapor(kind) {
  const fog = kind === "mist",
    dark = kind === "storm";
  return sprite(512, 128, (g, w, h) => {
    const pixels = g.createImageData(w, h),
      data = pixels.data;
    const field = new Float32Array(w * h);
    // Periodic value noise. Each layer wraps exactly at the horizontal seam.
    let weight = 1,
      total = 0;
    for (let step = 0; step < 6; step++) {
      const cols = (fog ? 3 : 6) << step,
        rows = (fog ? 5 : 3) << step;
      const random = Float32Array.from(
        { length: cols * (rows + 1) },
        Math.random,
      );
      total += weight;
      for (let y = 0; y < h; y++) {
        const fy = (y * rows) / h,
          iy = Math.floor(fy),
          v = smooth(fy - iy),
          row = iy * cols;
        for (let x = 0; x < w; x++) {
          const fx = (x * cols) / w,
            ix = Math.floor(fx),
            u = smooth(fx - ix),
            a = row + ix,
            b = row + ((ix + 1) % cols);
          const top = random[a] * (1 - u) + random[b] * u;
          const bottom = random[a + cols] * (1 - u) + random[b + cols] * u;
          field[y * w + x] += ((1 - v) * top + v * bottom) * weight;
        }
      }
      weight *= 0.55;
    }
    for (let y = 0; y < h; y++) {
      const t = y / h,
        edge = fog
          ? Math.sin(Math.PI * t) ** 1.5
          : 1 - smooth(saturate((t - 0.44) / 0.56));
      for (let x = 0; x < w; x++) {
        const i = y * w + x,
          p = i * 4;
        const n = field[i] / total;
        // A steeper threshold leaves clear gaps between sunlit clouds.
        const opacity = smooth(
          saturate(
            fog
              ? (n - 0.21) / 0.63
              : dark
                ? (n - 0.32) / 0.35
                : (n - 0.42) / 0.21,
          ),
        );
        const slope =
          (field[i] - field[Math.min(h - 1, y + 6) * w + ((x + 4) % w)]) /
          total;
        const rim = saturate(0.55 + slope * 1.4 - t * 0.45 + (n - 0.4) * 0.58);
        const light = fog
          ? 179 + rim * 56
          : dark
            ? 39 + rim * 113
            : 143 + rim * 157;
        data[p] = light;
        data[p + 1] = light + (fog ? 13 : 9);
        data[p + 2] = light + (dark ? 31 : 20);
        data[p + 3] = Math.round(
          edge * (dark ? 0.26 + 0.74 * opacity : opacity) * 255,
        );
      }
    }
    g.putImageData(pixels, 0, 0);
  });
}
function halo(rgb, alpha, core = 0.03) {
  const size = core > 0.1 ? 40 : 240;
  return sprite(size, size, (g, w, h) => {
    const grad = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    for (const [pos, a] of [
      [0, 1],
      [core, 0.95],
      [0.5, 0.25],
      [0.8, 0.055],
      [1, 0],
    ])
      grad.addColorStop(pos, "rgba(" + rgb + "," + a * alpha + ")");
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  });
}
function spokes() {
  // A broad fan of soft shafts reaches down from the sun.
  return sprite(320, 220, (g, w, h) => {
    const image = g.createImageData(w, h),
      data = image.data;
    const rays = [
      [0.21, 0.15, 0.36],
      [0.65, 0.083, 0.46],
      [0.91, 0.21, 0.51],
      [1.24, 0.036, 0.45],
      [1.42, 0.09, 0.64],
      [1.84, 0.18, 0.8],
      [2.09, 0.055, 0.68],
      [2.26, 0.1, 0.65],
      [2.55, 0.19, 0.57],
      [2.92, 0.05, 0.43],
    ];
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const dx = x - w / 2,
          theta = Math.atan2(y, dx);
        const fade = 1 - saturate(Math.sqrt(dx * dx + y * y) / (w * 0.5));
        if (!fade) continue;
        let light = 0;
        for (const ray of rays)
          light +=
            smooth(saturate(1 - Math.abs(theta - ray[0]) / ray[1])) * ray[2];
        const p = (x + y * w) * 4;
        data[p] = 255;
        data[p + 1] = 235;
        data[p + 2] = 177;
        data[p + 3] = Math.min(255, light * fade * fade * 192);
      }
    g.putImageData(image, 0, 0);
  });
}
function sparkle() {
  return sprite(42, 42, (g) => {
    g.translate(21, 21);
    g.fillStyle = "#f3f7ff";
    for (let i = 0; i < 4; i++) {
      g.rotate(Math.PI / 2);
      g.beginPath();
      g.moveTo(-4, 0);
      g.quadraticCurveTo(-1, -3, 0, -19);
      g.quadraticCurveTo(1, -3, 4, 0);
      g.fill();
    }
  });
}
function flake(index, soft) {
  const seed = ((index + 1) * 0.61803398875) % 1;
  // No six-spoked glyphs. The near layer shares the structure of the
  // attaching snow. Smaller tufts dissolve into a few soft mottled lobes.
  if (!soft) return sprite(48, 48, (g) => paintIce(g, 24, 24, 22, seed, 0.08));
  return sprite(24, 24, (g) => {
    const axis = seed * 2 * Math.PI;
    const dx = Math.cos(axis),
      dy = Math.sin(axis);
    const spread = 3 + seed * 2;
    for (const [x, y, r, a] of [
      [-dx * spread, -dy * spread, 6, 0.59],
      [dx * spread, dy * spread, 5, 0.68],
      [dy * 2, -dx * 2, 7, 0.84],
    ]) {
      const grad = g.createRadialGradient(12 + x, 12 + y, 0, 12 + x, 12 + y, r);
      grad.addColorStop(0, "rgba(250,253,255," + a + ")");
      grad.addColorStop(0.45, "rgba(238,248,255," + a * 0.62 + ")");
      grad.addColorStop(1, "rgba(224,240,255,0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, 24, 24);
    }
  });
}

// Soft sides, a sparse tail, a refracting core and a bright leading tip.
// Reuse one tiny texture for all three depths of airborne rain.
function streak() {
  return sprite(20, 96, (g, w, h) => {
    const pixels = g.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const t = y / h;
      const shutter = smooth(t) * smooth(saturate((1 - t) * 8));
      const focus =
        0.48 + 0.4 * shutter + 0.22 * Math.exp(-(((t - 0.86) * 16) ** 2));
      for (let x = 0; x < w; x++) {
        const dx = (x + 0.5 - w * 0.5) / (w * (0.12 + 0.06 * t));
        const i = 4 * (y * w + x);
        pixels.data[i] = 196 + 38 * shutter;
        pixels.data[i + 1] = 220 + 28 * shutter;
        pixels.data[i + 2] = 255;
        pixels.data[i + 3] =
          255 * focus * Math.sqrt(shutter) * Math.exp(-0.5 * dx * dx);
      }
    }
    g.putImageData(pixels, 0, 0);
  });
}

// Bounded rain atlas: mixed light, a short core and discontinuous glints.
// The pane uses its own contact exposure, independent of airborne drops.
export function rainTrace(seed, day, warmth, proximity) {
  const phase = Math.floor((4 * seed) / (Math.PI * 2));
  const defocus = proximity > 1.07;
  const level = Math.round(day * 4);
  const warm = warmth > 0.16;
  const key = phase + 4 * Number(defocus) + 8 * level + 40 * Number(warm);
  if (!cache.has(key))
    cache.set(
      key,
      sprite(16, 64, (g, w, h) => {
        const pixels = g.createImageData(w, h);
        for (let y = 0; y < h; y++) {
          const t = (y + 0.5) / h;
          const shutter = Math.sin(t * Math.PI) ** 0.68;
          const glint = Math.exp(-(((t - 0.26 - phase * 0.16) * 10) ** 2));
          const energy = 0.82 + 0.14 * glint + 0.04 * Math.sin(phase + t * 19);
          for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            const r = (x + 0.5 - w / 2) / (defocus ? 3.34 : 2.48);
            const v = energy * (120 + level * 21);
            pixels.data[i] = v * (warm ? 1.07 : 0.88);
            pixels.data[i + 1] = v * 0.98;
            pixels.data[i + 2] = v * (warm ? 0.89 : 1.07);
            pixels.data[i + 3] =
              255 * shutter * (0.73 + 0.22 * glint) * Math.exp(-0.5 * r * r);
          }
        }
        g.putImageData(pixels, 0, 0);
      }),
    );
  return cache.get(key);
}

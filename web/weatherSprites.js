import { motionRandom } from "./landscape/cloud-state.js";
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

// Canvas weather passes share the same atlas and procedural motion.
const { PI, cos, sin } = Math;
const tau = PI * 2;
const wrap = (x, period) => x - Math.floor(x / period) * period;

export function sky(p, light) {
  if (light) {
    // Quantizing opacity avoids invalidating the whole canvas background on
    // every frame. Only a visible colour change reaches the compositor.
    const alpha = (n) =>
      Math.round(n * 255)
        .toString(16)
        .padStart(2, "0");
    const dark = 1 - light.day;
    const cloud = p.snow ? "#90b3dd" : p.fog ? "#b7c3cf" : "#1b304e";
    const veil = light.day * Math.max(p.cover, p.mist);
    return [
      `linear-gradient(#071942${alpha(0.65 * dark)},#153260${alpha(0.32 * dark)} 30%,#173557${alpha(0.13 * dark)})`,
      `linear-gradient(#ff854a${alpha(0.16 * light.warm)},#ffc17e${alpha(0.37 * light.warm)} 41%,#f0a660${alpha(0.07 * light.warm)})`,
      `linear-gradient(${cloud}${alpha(0.64 * veil)},transparent 56%)`,
    ].join(",");
  }
  if (p.night) return "linear-gradient(#071942a6,#15326052 30%,#17355722)";
  if (p.storm) return "linear-gradient(#0b183acc,#1d254732 52%,#09244344)";
  if (p.mode === "晴天")
    return "linear-gradient(#ffb26155,#ffbd7605 55%,#f0ab4f0b)";
  if (p.fog) return "linear-gradient(#8ca7c650,#bccdda17 65%,transparent)";
  if (p.snow) return "linear-gradient(#90b3ddaa,#aed3ff21 52%,#b1dbff13)";
  if (p.rain || p.mode === "阴天")
    return "linear-gradient(#1b304eac,#10375725 62%,#0d22383a)";
  return "linear-gradient(#5d97c677,transparent 42%)";
}

function stamp(g, img, x, y, r) {
  g.drawImage(img, x - r, y - r, r * 2, r * 2);
}

// The alpha tile stays at segmentation resolution. Bilinear sampling
// smooths the silhouette, with a slight inward fade beside foreground.
export function skyTile({ mask, cols, rows }) {
  const tile = document.createElement("canvas");
  tile.width = cols;
  tile.height = rows;
  const ctx = tile.getContext("2d");
  const pixels = ctx.createImageData(cols, rows);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % cols;
    const edge =
      (x && !mask[i - 1]) ||
      (x < cols - 1 && !mask[i + 1]) ||
      (i >= cols && !mask[i - cols]) ||
      (i < mask.length - cols && !mask[i + cols]);
    pixels.data[4 * i + 3] = edge ? 105 : 255;
  }
  ctx.putImageData(pixels, 0, 0);
  return tile;
}

export function celestial(g, p, w, s, t, particles, view, light) {
  const { top, bottom, orb } = view;
  const lunar = light?.lunar ?? p.night;
  const disc = light?.disc ?? 1;
  const x = orb?.x,
    y = orb?.y;
  const r = Math.min(orb?.radius || 0, s * (lunar ? 16 : 22));
  g.save();
  if (lunar) {
    const star = texture("sparkle");
    for (let i = 0; i < particles.length; i++) {
      const a = particles[i];
      g.globalAlpha =
        (light?.stars ?? 1) *
        (0.64 + 0.33 * sin(a.seed + t * (1 + a.depth))) *
        (1 - a.y * 0.84);
      const px = a.x * w,
        py = top + a.y * (bottom - top);
      if (i % 8 === 0) stamp(g, star, px, py, s * (2 + 5 * a.depth));
      else {
        g.fillStyle = "#eff6ff";
        g.beginPath();
        g.arc(px, py, s * (0.38 + a.depth), 0, tau);
        g.fill();
      }
    }
    if (!orb) {
      g.restore();
      return;
    }
    g.globalAlpha = disc * (orb.lit ?? 1);
    stamp(g, texture("moon"), x, y, r * 8);
    g.globalAlpha = disc;
    g.translate(x, y);
    g.rotate(orb.roll ?? -0.5);
    g.beginPath();
    if (orb.phase != null) {
      const edge = cos(tau * orb.phase);
      g.arc(0, 0, r, -PI / 2, PI / 2);
      g.ellipse(0, 0, r * Math.abs(edge), r, 0, PI / 2, -PI / 2, edge > 0);
    } else {
      // Generic wallpaper without a calibrated camera.
      g.arc(0, 0, r, 1.23, tau - 1.23);
      g.arc(2 * r * cos(1.23), 0, r, PI + 1.23, PI - 1.23, true);
    }
    g.fillStyle = "#f3f8ff";
    g.fill();
  } else if (orb) {
    const radius = Math.min(w * 0.92, (bottom - top) * 3.8);
    const rays = texture("rays");
    g.translate(x, y);
    g.rotate(0.065 * sin(t * 0.31));
    g.globalAlpha = disc * (0.81 + 0.15 * cos(t * 0.8));
    g.drawImage(
      rays,
      -radius,
      0,
      2 * radius,
      ((2 * radius) / rays.width) * rays.height,
    );
    g.globalAlpha = disc;
    const halo = texture("sun");
    stamp(g, halo, 0, 0, r * (13 + sin(t * 0.83)));
    stamp(g, halo, 0, 0, r * 3.4);
    g.fillStyle = "#fffbe1";
    g.beginPath();
    g.arc(0, 0, r, 0, tau);
    g.fill();
  }
  g.restore();
}

// Two seamless cloud banks travel at different altitudes. Mist drifts lower
// and rolls in ribbons, leaving the sky and the navigation readable.
export function clouds(g, patterns, p, w, h, travel, t, day = 1, ice) {
  if (!p.fog && p.cover === 0) return;
  function layer(type, span, y, height, offset, alpha) {
    const atlas = texture(type);
    const x = wrap(offset, span);
    const scale = span / atlas.width;
    g.save();
    g.globalAlpha = saturate(alpha) * (0.32 + 0.68 * day);
    g.translate(x, y * h);
    g.scale(scale, (height * h) / atlas.height);
    g.fillStyle = patterns[type] ??= g.createPattern(atlas, "repeat-x");
    g.fillRect(-x / scale, 0, w / scale, atlas.height);
    g.restore();
  }
  const span = Math.max(0.98 * w, 1.33 * h);
  const cover = p.cover;
  const dark = p.mode === "阴天" || p.storm || p.night || p.rain;
  if (!p.fog) {
    // For a masked sky without WebGL, crossfade the dark banks into
    // a translucent high sheet. Leave precipitation and raw photos alone.
    const sheet =
      ice && !p.rain && !p.storm && !p.snow ? 1 - Math.exp(-ice.depth) : 0;
    if (sheet) {
      g.save();
      g.globalAlpha = sheet * (0.14 + 0.72 * day);
      g.fillStyle = "#b7c8d9";
      g.fillRect(0, 0, w, h);
      g.restore();
      layer("cloud", span * 1.3, -0.06, 0.65, ice.offset * span, 0.62 * sheet);
    }
    layer(
      dark ? "storm" : "cloud",
      span,
      -0.08,
      0.29 + cover * 0.25,
      travel * 0.61,
      ((dark ? 0.18 : 0.29) + cover * 0.68) * (1 - sheet),
    );
    layer(
      dark ? "storm" : "cloud",
      span * 0.78,
      -0.14,
      0.28 + 0.17 * cover,
      travel * 1.31 + 0.35 * span,
      (0.13 + cover * 0.46) * (1 - sheet),
    );
    if (p.storm || p.rain || p.snow)
      layer(
        "mist",
        span,
        0.06,
        0.51,
        travel * 0.42,
        (p.snow ? 0.28 : 0.19) * p.intensity,
      );
  } else {
    const mist = p.mist;
    layer("mist", span, -0.31, 0.93, travel * 0.52, 0.16 + 0.46 * mist);
    layer(
      "mist",
      span * 1.12,
      0.02 + 0.055 * sin(t * 0.23),
      0.61,
      travel + span * 0.4,
      0.16 + 0.62 * mist,
    );
    layer(
      "mist",
      span * 0.84,
      0.31 + 0.03 * cos(t * 0.42),
      0.37,
      travel * 1.42,
      0.19 + 0.64 * mist,
    );
    layer(
      "mist",
      span * 1.37,
      0.48,
      0.6,
      travel * 1.96 + 0.31 * span,
      0.14 + 0.36 * mist,
    );
  }
  g.globalAlpha = 1;
}

export function snowfall(g, p, w, h, s, t, particles, dt, wind) {
  for (let i = 0; i < 3; i++) {
    const depth = (i + 1) / 3;
    const velocity = 26 + depth * (64 + 49 * p.intensity);
    const drift = 3.2 * wind * depth;
    g.save();
    g.globalAlpha = 0.34 + 0.61 * depth;
    for (let j = i; j < particles.length; j += 3) {
      const a = particles[j];
      const vx =
        (drift + (12 + depth * 20) * sin(t * (0.56 + a.depth) + a.seed)) * s;
      const vy = velocity * (0.82 + a.depth * 0.32) * s;
      a.x = wrap(a.x + (dt * vx) / (w + 64), 1);
      a.y = wrap(a.y + (dt * vy) / (h + 90), 1);
      const x = a.x * (w + 64) - 32,
        y = a.y * (h + 90) - 38;
      if (i === 2 && a.depth > 0.82) {
        g.save();
        g.translate(x, y);
        // A light clump tumbles around its own axis, occasionally
        // presenting a thinner edge to the viewer.
        const roll = a.seed + t * (0.61 + a.depth * 0.38) * cos(a.seed);
        g.rotate(roll + 0.22 * sin(1.57 * t + a.seed));
        g.scale(1, 0.83 + 0.17 * cos(2.31 * roll));
        stamp(g, texture("flake", a.seed), 0, 0, (4.8 + a.depth * 3.5) * s);
        g.restore();
      } else
        stamp(
          g,
          texture("snow", a.seed),
          x,
          y,
          (0.64 + depth * 1.9 + a.depth * 1.74) * s,
        );
    }
    g.restore();
  }
  g.globalAlpha = 1;
}

// A single soft, localized discharge, never a full-screen strobe.
export function discharge(zones, event) {
  const random = motionRandom(event.seed);
  const bolt = new Path2D();
  const {
    x: origin,
    y: start,
    length,
  } = zones[Math.floor(random() * zones.length)];
  const h = length * 2.8;
  function fork(x, y, n, skew) {
    bolt.moveTo(x, y);
    for (let i = 0; i < n; i++) {
      x += h * (skew + (random() - 0.5) * 0.032);
      y += h * (0.005 + random() * 0.014);
      bolt.lineTo(x, y);
      if (n > 13 && i % 9 === 6) {
        fork(x, y, 8, random() < 0.5 ? -0.01 : 0.01);
        bolt.moveTo(x, y);
      }
    }
  }
  fork(origin, start, 28, (random() - 0.5) * 0.013);
  return { origin, start, length, bolt, event, age: 0 };
}

export function lightning(g, s, flash) {
  const k = flash.age / 0.88;
  g.save();
  g.globalAlpha = saturate(k * 9) * (1 - k) ** 2;
  stamp(
    g,
    texture("flash"),
    flash.origin,
    flash.start + 0.18 * flash.length,
    1.75 * flash.length,
  );
  g.strokeStyle = "#b9cdff66";
  g.lineWidth = 5 * s;
  g.stroke(flash.bolt);
  g.strokeStyle = "#f1f6ff";
  g.lineWidth = 1.6 * s;
  g.stroke(flash.bolt);
  g.restore();
}

// Distances are in the photograph's depth convention (0 near, 1 sky).
// Proximity is the inverse, extended past the lower edge for lens-side rain.
// It sets the projected velocity, diameter, defocus and water intersection.
import { rainTrace } from "./weatherSprites.js";
import { rainColumn } from "./rainPattern.js";
export { rainColumn };

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
function smooth(value) {
  const v = clamp(value);
  return v * v * (3 - 2 * v);
}
const full = [0, 0, 1, 1];

function indexAt(map, u, v) {
  return (
    4 *
    (Math.floor(clamp(u, 0, 0.999999) * map.w) +
      map.w * Math.floor(clamp(v, 0, 0.999999) * map.h))
  );
}

export function rainVisibility(depth, area, u, v, distance) {
  if (distance <= 0) return 1;
  let scene = 1;
  if (depth) scene = depth.data[indexAt(depth, u, v)] / 255;
  else if (area?.data) {
    const i = indexAt(area, u, v);
    if (area.data[i + 2]) scene = 0.32;
    else if (area.data[i + 3]) scene = 0.76;
    else if (area.panorama && area.data[i + 1])
      scene = (1 - v) / (1 - area.shore);
  }
  // Soft transition at partially covered texels. The water line itself
  // is intersected analytically, so its final exposure stays visible.
  return smooth((scene - distance + 0.018) / 0.052);
}

export function advanceRain(
  particles,
  p,
  frame,
  depth,
  water,
  w,
  h,
  s,
  wind,
  dt,
  random = Math.random,
) {
  const [ox, oy, cw, ch] = frame?.crop ?? full;
  const along = clamp((frame?.alongView ?? 0) / 3.6, -12, 12);
  const cross = clamp(wind / 3.6, -13, 13);
  const pulse = frame?.rainPattern?.[0] ?? 1;
  const flux = frame?.surfaceRain ?? p.surfaceRain ?? 0;
  const density = 0.74 * pulse ** 0.6;
  for (const a of particles) {
    if (a.restart) {
      a.seed = random() * Math.PI * 2;
      a.x = random();
      a.y = 0;
    }
    // Each slot keeps its depth. Resampling it on every landing would
    // progressively fill the population with only slow, distant drops.
    const q = 0.045 + 1.31 * a.depth;
    const distance = 1 - q;
    const surface = water?.surfaceY(q) ?? h + 55;
    const bottom = Math.min(h + 55, surface);
    a.visible = 0;
    if (bottom <= -38) {
      a.restart = true;
      continue;
    }
    const mass =
      (0.17 + 0.83 * (a.seed / (2 * Math.PI)) ** 1.35) *
      (0.42 + 0.58 * p.intensity);
    // Approximate drag-limited fall speed. Rate mostly changes population,
    // while a larger drop travels faster and deflects less in crosswind.
    const fall = 3.25 + 5.3 * Math.sqrt(mass);
    const projection = s * (19 + 109 * q);
    const x0 = a.x * (w + 64) - 32;
    const y0 = a.y * (bottom + 38) - 38;
    // Perspective contraction away from the lens, expansion in a headwind.
    // Bound near-field divergence in gales, keep the central ray vertical
    // in pure longitudinal wind and use the same tangent for water hits.
    const near = smooth((q - 0.14) / 1.12);
    const perspective = along * (0.61 + 0.46 * near);
    const vy =
      projection * Math.max(2, fall - 0.62 * perspective * (y0 / h - 0.5));
    const vx =
      projection *
      (cross * (0.68 - 0.21 * mass) - perspective * (x0 / w - 0.5));
    const slope = vx / vy;
    const x = x0 + vx * dt,
      y = y0 + vy * dt;
    // A drop leaving downwind is replaced at the same height upwind.
    // Resetting all of them at the top creates a dry triangular wedge.
    a.x = (x + 32) / (w + 64);
    a.x -= Math.floor(a.x);
    a.y = (y + 38) / (bottom + 38);
    a.restart = y >= bottom;
    const tip = Math.min(y, bottom);
    const tx = x - (y - tip) * slope;
    const u = ox + (cw * tx) / w,
      v = oy + (ch * tip) / h;
    const column = rainColumn(u, v, frame);
    // Keep spare trajectories in flight. Passing bands fade these in and
    // out without respawning whole rows or changing the falling velocity.
    const active = frame?.rainPattern
      ? smooth(
          (density * (0.45 + 0.55 * column) - ((a.depth * 831.717) % 1)) * 8 +
            0.5,
        )
      : 1;
    if (active <= 0.001) continue;
    // Stable mass selection throughout the flight. A tiny, unresolved
    // drop feeds surface roughness instead of a visible individual crown.
    if (
      y >= surface &&
      y0 < surface &&
      active > 0.5 &&
      mass * (0.86 + 0.14 * column) > 0.4 + 0.24 * p.intensity - 0.12 * flux
    ) {
      water.strike(x, y, vy, slope, dt, surface, mass, column);
    }
    const blur = smooth((q - 0.91) / 0.44);
    const lensScale = 1 - near * clamp(along * 0.035, -0.28, 0.25);
    const exposure = vy * lensScale * (0.013 + 0.013 * mass + 0.003 * flux);
    const length = exposure - (y - tip);
    if (length <= 0 || tip <= 0 || tip - length >= h) continue;
    const head = rainVisibility(depth, frame?.area, u, v, distance);
    const tail = rainVisibility(
      depth,
      frame?.area,
      u - (cw * length * slope) / w,
      v - (ch * length) / h,
      distance,
    );
    const mid = rainVisibility(
      depth,
      frame?.area,
      u - (cw * length * slope) / (2 * w),
      v - (ch * length) / (2 * h),
      distance,
    );
    // Clip against branches at both ends, including the case in which
    // the leading tip disappears behind a ridge before the tail.
    if (head + tail + mid < 0.01) continue;
    const cut = head < 0.08 ? (mid < 0.08 ? 0.72 : 0.35) : 0;
    const trim = tail < 0.08 ? (mid < 0.08 ? 0.72 : 0.35) : 0;
    a.tx = tx - slope * length * cut;
    a.ty = tip - length * cut;
    a.slope = slope;
    a.length = length * (1 - cut - trim);
    a.width = s * lensScale * (0.67 + 1.02 * mass + 1.08 * q + 1.62 * blur);
    a.visible =
      active *
      (0.76 + 0.91 * flux) *
      (length / exposure) *
      (0.65 + 0.35 * column) *
      (0.31 + 0.69 * smooth(q * 1.83)) *
      (0.43 + 0.57 * mass) *
      (1 - 0.46 * blur) *
      (0.26 * head + 0.48 * mid + 0.26 * tail);
    a.proximity = q;
  }
}

export function rainLight(p, frame, meter) {
  const [ox, , cw] = frame?.crop ?? full;
  const day = frame?.light ?? (p.night ? 0 : 1);
  const cover = frame?.cover ?? p.cover ?? 0.9;
  const moon = (1 - day) * (frame?.moonFill ?? 0) * (1 - cover * 0.88);
  const direct = clamp((frame?.direct ?? 0.06) * day + moon * 0.16);
  const alt = frame?.altitude ?? frame?.sun?.alt ?? 30;
  const warmth =
    (1 - smooth((Math.abs(alt) - 1) / 14)) * day * (1 - 0.65 * cover);
  const sky = clamp(
    meter?.sky ?? 0.105 + day * (0.6 - 0.21 * cover) + 0.06 * moon,
  );
  const sunX = ((day < 0.35 ? frame?.moon?.[0] : frame?.sunX) ?? 0.5) - ox;
  return { day, direct, sky, sunX: sunX / cw, warmth };
}

function luma(data, u, v) {
  const x = clamp(96 * u - 0.5, 0, 94.9999),
    y = clamp(60 * v - 0.5, 0, 58.9999);
  const i = Math.floor(x) + 96 * Math.floor(y);
  const dx = x % 1,
    dy = y % 1;
  return (
    (1 - dy) * ((1 - dx) * data[i] + dx * data[i + 1]) +
    dy * ((1 - dx) * data[i + 96] + dx * data[i + 97])
  );
}

export function paintRain(g, particles, w, h, light, meter) {
  const { day, direct, sky, sunX, warmth } = light;
  const height = 0.11;
  const m = g.getTransform();
  g.save();
  for (const a of particles) {
    if (!(a.visible > 0.002)) continue;
    const u = a.tx / w,
      v = a.ty / h;
    const source = meter ? luma(meter.values, u, height) : sky;
    const background = meter ? luma(meter.values, u, v) : sky * 0.42;
    const alignment = 1 / (1 + 21 * (u - sunX) ** 2);
    const backlight = direct * alignment;
    const radiance = 0.6 * sky + 0.4 * source;
    const contrast = clamp((radiance - background) * 2.5, -0.15, 1);
    const energy =
      (0.18 + 0.58 * radiance + 0.19 * day + 0.23 * backlight) *
      (0.62 + 0.55 * contrast);
    const glint =
      1 + 0.13 * Math.sin(a.seed * 8 + a.ty * 0.023) * (0.4 + backlight);
    g.globalAlpha = clamp(a.visible * energy * glint, 0, 0.68);
    const trace = rainTrace(a.seed, day, warmth, a.proximity);
    // One affine update per drop instead of a full canvas state stack.
    g.setTransform(
      m.a,
      m.b,
      m.a * a.slope + m.c,
      m.b * a.slope + m.d,
      m.a * a.tx + m.c * a.ty + m.e,
      m.b * a.tx + m.d * a.ty + m.f,
    );
    g.drawImage(trace, -a.width / 2, -a.length, a.width, a.length);
  }
  g.restore();
}

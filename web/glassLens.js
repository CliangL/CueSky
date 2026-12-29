import { contactRows, footprint } from "./glassShape.js";
// A bead is small enough to shade in its own local coordinates. The wallpaper
// crop is sampled once, never read back from the live animation canvas.
const clamp = (x) => Math.min(1, Math.max(0, x));
const bell = (x) => 1 / (1 + x * x);
const { cos } = Math;

// A stationary river preview needs the same periodic refresh as live mode.
// Keep fast feedback while scrubbing and sample the final settled frame.
// Reading the reflection is independent of lighting the moving droplets.
export function glassRefresh() {
  let last = -Infinity;
  let dirty = true;
  return {
    invalidate() {
      dirty = true;
    },
    due(t, { missing, preview, river, moving, defer, typing }) {
      if (moving) dirty = true;
      // Postpone only a cached glass readback, never the live scene or the
      // first reflection. Keep dirty/last intact for the next eligible frame.
      if (!missing && (typing || (preview && river && defer))) return false;
      const fast = preview && (!river || dirty);
      if (!missing && t - last <= (fast ? 0.5 : 25)) return false;
      last = t;
      dirty = moving;
      return true;
    },
  };
}

export function sampleGlass(canvas) {
  const { width, height } = canvas;
  try {
    const data = canvas.getContext("2d").getImageData(0, 0, width, height).data;
    return { width, height, data };
  } catch {
    // Keep the glints on a background the browser cannot read.
    return null;
  }
}

// Meter the colour of the upper view, leaving exposure to the current
// weather. A stored reflection may predate the latest change in sun or sky.
export function rainGlassLight(map, night, illumination) {
  const day = clamp(illumination?.day ?? (night ? 0 : 1));
  const sky = clamp(illumination?.sky ?? 0.13 + 0.31 * day);
  const beam = day * clamp(illumination?.direct ?? 0);
  const warm = clamp(illumination?.warmth ?? 0);
  const sunX = illumination?.sunX ?? (map?.lightX ?? 0) + 0.5;
  const axis = Math.max(-0.64, Math.min(0.64, sunX - 0.5));
  const tint = [0.88, 0.97, 1.04];
  if (map?.data) {
    const sum = [0, 0, 0];
    const row = Math.floor(0.12 * map.height) * map.width;
    for (let i = 0; i < 8; i++) {
      const offset = 4 * (row + Math.floor(((i + 0.5) * map.width) / 8));
      for (let c = 0; c < 3; c++) sum[c] += map.data[offset + c];
    }
    const luma = (2 * sum[0] + 5 * sum[1] + sum[2]) / 8;
    if (luma > 32) {
      for (let c = 0; c < 3; c++)
        tint[c] = 0.35 * tint[c] + 0.65 * Math.min(1.35, sum[c] / luma);
    }
  }
  const ambient = tint.map((value, c) =>
    Math.round(255 * clamp(sky * (value + (1 - c) * warm * 0.16))),
  );
  const direct = [255, 249 - 36 * warm, 240 - 75 * warm];
  // Cache highlights across imperceptibly small changes. A pinned drop
  // must still react while the time slider moves over a stationary map.
  const key = [sky, beam, warm, axis, day]
    .map((v) => Math.round(v * 40))
    .join("/");
  return {
    ambient,
    direct,
    beam,
    axis,
    key,
    stroke: "rgb(" + ambient.join(",") + ")",
    energy: clamp(0.1 + 0.78 * sky + 0.36 * beam),
  };
}

function tile(n) {
  const image = document.createElement("canvas");
  image.width = n;
  image.height = n < 32 ? 22 : 88;
  const pen = image.getContext("2d");
  return {
    image,
    pen,
    pixels: pen.createImageData(n, image.height),
    rows: Array.from({ length: image.height }, () => ({})),
  };
}

// Shade the actual water surface. For a section of half-width R(y) and
// centre C(y), the cap height is proportional to R² - (x - C)². Its gradient
// bends the wallpaper and highlights together, even under a thin neck.
function expose(out, map, u, v, seed, shape, wet, tiny, rain) {
  const target = out.pixels.data,
    n = out.image.width,
    rows = out.rows;
  const { top, height, dy } = contactRows(rows, seed, shape, wet, tiny);
  out.top = top;
  out.height = height;
  const phase = seed * 6.283185;
  const lightX =
    (rain?.axis ?? map?.lightX ?? -0.27) + 0.1 * cos(phase) + (u - 0.5) * 0.25;
  const ww = (map?.width || 1) - 1,
    hh = (map?.height || 1) - 1;
  const src = map?.data;
  const ox = 0.5 + 0.62 * (u - 0.5),
    oy = 0.5 + 0.21 * (v - 0.5);
  const step = 3.2 / n;
  target.fill(0);
  for (let j = 1; j < rows.length - 1; j++) {
    const row = rows[j],
      radius = row.width;
    if (radius < 0.001) continue;
    const prev = rows[j - 1],
      next = rows[j + 1];
    const slope = (next.center - prev.center) / (2 * dy);
    const lift = (prev.width * prev.width - next.width * next.width) / (4 * dy);
    const rear = clamp(-row.y / 1.65);
    const gleam = 0.16 * cos(row.y * 6 + phase);
    // Surface tension smooths the interior, even when the contact line is
    // locally pinned. Damp short undulations away from the two edges.
    const curve = row.y < 0 ? row.y * (0.91 + 0.14 * shape.stretch) : row.y;
    const head = clamp(1.72 - Math.abs(row.y) * 0.67);
    const x0 = Math.max(0, Math.floor((row.center - radius + 1.6) / step));
    const x1 = Math.min(n, Math.ceil((row.center + radius + 1.6) / step));
    for (let i = x0; i < x1; i++) {
      const index = 4 * (j * n + i);
      const x = (i + 0.5) * step - 1.6 - row.center;
      const thickness = radius * radius - x * x;
      const edgeDistance = radius - Math.abs(x);
      const a = x / Math.max(0.16, radius);
      const nx = x * (1.02 - 0.12 * thickness);
      const mix = 0.13 + 0.22 * a * a;
      const ny =
        head * (curve * (1 - mix) + mix * lift - x * (0.4 * slope + 0.09 * a)) +
        0.1 * rear;
      const grazing = clamp(1 - thickness * 1.25);
      const edge = bell(edgeDistance * 11);
      const k = 0.26 + 0.23 * grazing + 0.05 * wet;
      // Invert the scene through the cap. Refraction strengthens at grazing
      // angles. Blend the wide view with a displaced sample of nearby detail.
      const tx = Math.round(clamp(ox - nx * k) * ww);
      const ty = Math.round(clamp(oy - ny * (k + 0.052) + 0.12 * nx * nx) * hh);
      const near =
        4 *
        (Math.round(clamp(v - ny * 0.105) * hh) * (ww + 1) +
          Math.round(clamp(u - nx * 0.075) * ww));
      const far = 4 * (ty * (ww + 1) + tx);
      const local = 0.26 + 0.37 * clamp(thickness) + 0.32 * rear;
      const gain = (1 - 0.64 * edge) * (0.95 + 0.18 * ny);
      const sun = nx - lightX;
      const caustic =
        bell((thickness - 0.29 + nx * 0.12) * 10) * clamp(1.4 * ny - 0.29);
      const arc =
        bell((ny + 0.62 + nx * 0.32 + nx * nx * 0.38) * 13) * bell(sun * 4.2);
      const glint = bell((ny + 0.61) * 18) * bell((sun + 0.08) * 15);
      const pin = bell((ny + 0.76) * 28) * bell((sun - 0.37) * 19);
      // No continuous rim. The wet seam catches a few disconnected glints.
      const seam =
        bell((edgeDistance - 0.046) * 19) *
        clamp(-a * 0.56 + ny * 0.43 + gleam);
      const diffuse =
        0.42 * seam +
        caustic * (0.26 + 0.29 * bell((nx - 0.23) * 3)) +
        0.065 * bell((edgeDistance - 0.13) * 11) * Math.abs(a);
      const specular =
        (0.87 * arc + glint * 1.08 + pin * 0.7) * clamp(1.5 * radius);
      // Reflection replaces part of the refracted view. A broad cloudy
      // sky lights the rim, while narrow highlights require a direct beam.
      const skyMix = rain ? clamp(0.09 * grazing + diffuse + 0.18 * arc) : 0;
      const beamMix = rain ? (rain.beam * specular) / (1 + specular) : 0;
      const light = rain ? skyMix * rain.energy + beamMix : diffuse + specular;
      const shade = (src ? 1 : 0.32) * gain;
      for (let c = 0; c < 3; c++) {
        const color = src
          ? src[far + c] * (1 - local) + src[near + c] * local
          : 95 + c * 35;
        if (rain) {
          const transmitted = (src ? color : rain.ambient[c]) * shade;
          const reflected =
            transmitted + skyMix * (rain.ambient[c] - transmitted);
          target[index + c] =
            reflected + beamMix * (rain.direct[c] - reflected);
        } else {
          target[index + c] =
            color * shade + (5 + 6 * c) + light * (211 + 22 * c);
        }
      }
      target[index + 3] =
        255 *
        clamp(0.5 + edgeDistance / step) *
        clamp(0.62 + 0.28 * grazing + light * 0.82) *
        (1 - 0.36 * rear);
    }
  }
  out.pen.putImageData(out.pixels, 0, 0);
}

export function glassLens() {
  const small = [];
  let previous;
  function draw(g, map, d, x, y, rx, ry, w, h, water, wet, angle, rain) {
    if (previous !== map) {
      previous = map;
      small.length = 0;
    }
    const mini = d.tiny;
    const shape = footprint(d, water);
    const slot = Math.floor(d.seed * 8) + (y > h / 2 ? 8 : 0);
    let cap = mini ? small[slot] : d.cap;
    if (!cap) {
      cap = tile(mini ? 18 : 64);
      if (mini) small[slot] = cap;
      else d.cap = cap;
    }
    const u = x / w,
      v = y / h;
    if (
      !cap.ready ||
      cap.map !== map ||
      cap.light !== rain?.key ||
      (!mini &&
        (Math.abs(cap.u - u) + Math.abs(cap.v - v) > 0.006 ||
          Math.abs(cap.stretch - shape.stretch) > 0.077 ||
          Math.abs(cap.load - shape.load) > 0.065 ||
          Math.abs(cap.bend - shape.bend) > 0.08 ||
          Math.abs(cap.thaw - shape.thaw) > 0.062 ||
          Math.abs(cap.wet - wet) > 0.085))
    ) {
      expose(cap, map, u, v, d.seed, shape, wet, mini, rain);
      Object.assign(cap, {
        ready: true,
        map,
        u,
        v,
        ...shape,
        wet,
        light: rain?.key,
      });
    }
    g.save();
    g.translate(x, y);
    if (angle) g.rotate(angle);
    g.drawImage(cap.image, -1.6 * rx, -cap.top * ry, 3.2 * rx, cap.height * ry);
    g.restore();
  }
  draw.clear = () => {
    previous = null;
    small.length = 0;
  };
  return draw;
}

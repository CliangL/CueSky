import { extensionLimits } from "../../sky/calibration.js";
import { crownOffset, crownWind } from "./crown-wind.js";
import { createSeasonLeaves } from "./season-leaves.js";
import { surfaceAt } from "./regions.js";
import { twilightLight } from "./twilight.js";
import { smooth } from "./climate.js";

import { verifyStands } from "../../sky/season-stands.js";

// Linear incident light as in photo-light.glsl. The detached blade has
// its own flip and specular response. Never reapply seasonal pigmentation.
export function leafMeter(frame, [lx, ly, lz, lunar]) {
  const [sky, opening] = twilightLight({
    sun: { alt: frame.altitude },
    cover: frame.cover,
    low: frame.low,
    mist: frame.mist,
  });
  const ambient = sky ** 2.2 * (1 - 0.25 * frame.cover);
  const tint = [
    0.265 + 0.275 * opening,
    0.53 + 0.12 * opening,
    1.18 - 0.4 * opening,
  ];
  const ray = lunar
    ? [0.53, 0.69, 1]
    : [1, 0.49 + 0.44 * opening, 0.24 + 0.55 * opening];
  const beam =
    1.14 *
    (lunar
      ? 0.035 * frame.moonFill
      : frame.direct * smooth(-1, 5, frame.altitude) * (1 - frame.mist));
  return ({ surface, openness }) => {
    const x = surface[0] / 127.5 - 1,
      y = surface[1] / 127.5 - 1;
    const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
    const field =
      ambient *
      (0.24 + 0.76 * openness) *
      (0.33 + (0.67 * surface[3]) / 255) *
      (0.68 + 0.32 * z);
    const direct = beam * Math.max(0, x * lx + y * ly + z * lz);
    return tint.map((v, i) => v * field + ray[i] * direct);
  };
}

export function contact(frame, readDepth) {
  const {
    area,
    crop: [ox, oy, sw, sh],
    w,
    h,
  } = frame;
  let cache;
  const horizon = ((area.horizon - oy) * h) / sh;
  return (x, y, z, tree, zoom = 1) => {
    const u = ox + (x / w) * sw,
      v = oy + (y / h) * sh;
    if (u < 0 || u >= 1 || v < 0 || v >= 1) return "hidden";
    if (cache === undefined) cache = readDepth() ?? null;
    const water = area.active.water && surfaceAt(area, [u, v], 1);
    // Interpolate toward a nearby trunk's root only at a comparable
    // distance. A distant treeline is not a landing plane for this blade.
    let landing = tree.groundY,
      span = Infinity;
    for (const q of frame.trees) {
      const dx = q.rootX - tree.rootX;
      if (!dx || Math.abs(dx) >= span || Math.abs(q.depth - z) > 0.05) continue;
      const u = (x - tree.rootX) / dx;
      if (u >= 0 && u <= 1) {
        landing = tree.groundY + u * (q.groundY - tree.groundY);
        span = Math.abs(dx);
      }
    }
    // The same foreshortening that sets projected blade size also shifts
    // its ground intersection about the camera horizon. Using the static
    // root row would stop wind-blown leaves just short of the near bank.
    if (Number.isFinite(horizon) && landing > horizon) {
      landing = horizon + (landing - horizon) * zoom;
      z = Math.min(1, z / zoom);
    }
    if (cache) {
      const k = Math.floor(u * cache.w) + cache.w * Math.floor(v * cache.h);
      const depth = cache.data[4 * k] / 255;
      // A nearer crown or roof hides a blade. Never use a canopy edge
      // as a landing plane. The river shader checks the exact wet pixel.
      if (depth + 0.045 < z) return y < landing ? "hidden" : "ground";
    }
    if (y < landing) return null;
    if (!water) return "ground";
    if (!frame.measuredRiver && frame.ice >= 0.96) return "ice";
    return "water";
  };
}

export function createSeasonCanopy(pack, points, foliage) {
  const stands = verifyStands(pack, points);
  const fields = stands.fields;
  const wind = crownWind(),
    leaves = createSeasonLeaves();
  let key;
  function reset() {
    leaves.reset();
    wind({ reduced: true });
    key = undefined;
  }
  function step(frame, appearance, lightDir, reduced, readDepth, hit) {
    const {
      crop: [ox, oy, sw, sh],
      w,
      h,
      t,
    } = frame;
    frame.windBase = Math.hypot(frame.windEast, frame.windNorth);
    // illumination() already projected the horizontal gust. In a complete
    // lull use the retained weather bearing and the same gust envelope.
    let across = frame.wind;
    let along =
      frame.alongView *
      (1 + (frame.speed - frame.windBase) / Math.max(1, frame.windBase));
    if (!frame.windBase && frame.gust > 0) {
      const a = (frame.area.bearing * Math.PI) / 180,
        f = frame.speed / frame.gust;
      across =
        f * (frame.gustEast * Math.cos(a) - frame.gustNorth * Math.sin(a));
      along =
        f * (frame.gustEast * Math.sin(a) + frame.gustNorth * Math.cos(a));
    }
    const motion = wind({
      wind: across,
      alongView: along,
      dt: frame.quiet ? 0 : frame.dt,
      reduced,
    });
    const { from, to, progress } = appearance.displayed;
    // Distinct photographs can have different safe sample positions.
    // During a crossfade neither endpoint is an exact leaf colour.
    const id =
      progress === 1 ? to : progress === 0 || from === to ? from : null;
    if (key !== id) {
      leaves.reset();
      key = id;
    }
    const canFall = stands.falling.includes(id);
    const trees = (frame.trees = []);
    if (id && frame.area.active.trees)
      for (const point of stands.layers[id]) {
        const [dx, dy] = crownOffset(point, motion, t);
        const x = (((point.x + 0.5 + dx) / stands.width - ox) * w) / sw;
        const y = (((point.y + 0.5 + dy) / stands.height - oy) * h) / sh;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        trees.push({
          id: point.stem,
          x,
          y,
          rgb: point.rgb,
          kind: point.kind,
          visible: true,
          canFall: canFall && point.kind === "deciduous",
          depth: point.depth,
          surface: point.surface,
          openness: point.openness,
          rootX: (((point.pivot[0] + 0.5) / stands.width - ox) * w) / sw,
          groundY: (((point.groundY + 0.5) / stands.height - oy) * h) / sh,
        });
      }
    frame.maxFalling = reduced
      ? 0
      : (foliage.maxFalling ?? extensionLimits.defaultFalling);
    frame.leafLight = leafMeter(frame, lightDir);
    frame.leafContact = contact(frame, readDepth);
    frame.leafHit = (x, y) => hit(ox + (x / w) * sw, oy + (y / h) * sh);
    leaves.step({ ...frame, wind: across, alongView: along });
    const uniforms = {
      canopyBend: motion.bend,
      canopyWave: motion.wave,
      ...(motion.gust && { canopyGust: motion.gust }),
    };
    if (fields) {
      // Follow the two images actually displayed, even when a selection
      // is still loading or a crossfade reverses.
      const a = fields.stages[from],
        b = fields.stages[to];
      uniforms.fieldRect = fields.rect;
      uniforms.fieldStage = [
        a[0] * (1 - progress) + b[0] * progress,
        a[1] * (1 - progress) + b[1] * progress,
        0,
        0,
      ];
    }
    return uniforms;
  }
  return { step, draw: leaves.draw, reset };
}

const fraction = (n) => Number.isFinite(n) && n >= 0 && n <= 1;
function bytes(a, n) {
  return (
    Array.isArray(a) &&
    a.length === n &&
    a.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)
  );
}
// Only an allow-listed public sampling record can reach the preview.
function keys(o, list) {
  return (
    o &&
    typeof o === "object" &&
    !Array.isArray(o) &&
    Object.keys(o).length === list.length &&
    list.every((k) => Object.hasOwn(o, k))
  );
}
// Field blades occupy fixed land outside the seasonal crown patches.
// Their bending envelope is baked into this revision's response.a.
function verifyFields(pack, fields, ids) {
  if (
    !keys(fields, ["revision", "rect", "stages"]) ||
    !pack.revision ||
    fields.revision !== pack.revision ||
    !keys(fields.stages, ids) ||
    !Array.isArray(fields.rect) ||
    fields.rect.length !== 4 ||
    !fields.rect.every(Number.isSafeInteger)
  )
    throw Error("田块与场景修订不匹配");
  const [x, y, w, h] = fields.rect;
  if (
    x < 0 ||
    y < 0 ||
    w <= 0 ||
    h <= 0 ||
    x + w > pack.width ||
    y + h > pack.height
  )
    throw Error("田块越界");
  const snow = new Set(
    (pack.winterPhotos ?? []).flatMap((rule) =>
      rule.bandsCm.map((b) => b.photo),
    ),
  );
  for (const { id, rect } of pack.layers) {
    if (rect) {
      const [u, v, a, b] = rect;
      if (x < u + a && x + w > u && y < v + b && y + h > v)
        throw Error("田块不可叠入树冠裁片");
    }
    const stage = fields.stages[id];
    if (
      !Array.isArray(stage) ||
      stage.length !== 2 ||
      !fraction(stage[0]) ||
      !fraction(stage[1]) ||
      (snow.has(id) && stage.some(Boolean))
    )
      throw Error("作物风动档位无效");
  }
}

export function verifyStands(pack, s) {
  const ids = pack.layers.map((l) => l.id);
  const fields = s && Object.hasOwn(s, "fields");
  if (
    !keys(s, [
      "source",
      "version",
      "width",
      "height",
      "falling",
      "photoHashes",
      "layers",
      ...(fields ? ["fields"] : []),
    ]) ||
    !keys(s.layers, ids) ||
    !keys(s.photoHashes, ids)
  )
    throw Error("叶簇清单与季相不一致");
  if (
    !s ||
    !["width", "height", "source", "version"].every((k) => s[k] === pack[k]) ||
    !Array.isArray(s.falling) ||
    s.falling.some((id) => !pack.layers.some((l) => l.id === id))
  )
    throw Error("叶簇与季相来源不匹配");
  for (const { id, photo } of pack.layers) {
    const points = s.layers?.[id];
    if (s.photoHashes?.[id] !== photo.hash || !Array.isArray(points))
      throw Error("缺少对应照片的叶簇采样");
    const seen = new Set();
    for (const p of points) {
      if (
        !keys(p, [
          "stem",
          "kind",
          "x",
          "y",
          "rgb",
          "depth",
          "pivot",
          "groundY",
          "range",
          "gain",
          "backDepth",
          "flex",
          "shelter",
          "surface",
          "openness",
        ]) ||
        (p.backDepth !== null && !fraction(p.backDepth)) ||
        !Number.isSafeInteger(p.stem) ||
        seen.has(p.stem) ||
        !["evergreen", "deciduous"].includes(p.kind) ||
        !bytes(p.rgb, 3) ||
        !bytes(p.surface, 4) ||
        ![p.depth, p.shelter, p.openness, p.flex, p.gain].every(fraction) ||
        !bytes(p.range, 2) ||
        p.range.some((v) => v > 15) ||
        !Array.isArray(p.pivot) ||
        p.pivot.length !== 2 ||
        ![p.x, p.y, ...p.pivot, p.groundY].every(
          (v) => Number.isInteger(v) && v >= 0,
        ) ||
        p.x >= s.width ||
        p.y >= p.groundY ||
        p.groundY > s.height ||
        p.pivot[0] >= s.width ||
        p.pivot[1] >= s.height
      )
        throw Error("无效的中性叶色或树簇位置");
      seen.add(p.stem);
    }
  }
  if (fields) verifyFields(pack, s.fields, ids);
  return s;
}

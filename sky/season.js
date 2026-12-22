// Public, data-only T2 sidecar. No filesystem, actor, paths, image selection
// or rendering. A validated group is still disabled until the T7 reader exists.
import { digest, MAP_LIMIT, PIXEL_LIMIT } from "./maps.js";

export const SEASON_VERSION = 2;
export const seasonLimits = Object.freeze({
  groupBytes: 48 * 1024 ** 2,
  pairBytes: 96 * 1024 ** 2,
  pairPixels: 33554432,
});
export const structures = Object.freeze({
  fixed: "复用已核验不变的母版结构",
  coverage: "局部更新前景、后景、可见分区、深度和表面",
  motion: "局部更新结构并提供运动支点",
});
export const specialFields = Object.freeze({
  temperature: "气温 °C",
  humidity: "湿度比例",
  mist: "雾权重",
  rain: "雨权重",
});

const identifier = (value) =>
  typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
const hash = (value) => typeof value === "string" && digest.test(value);
const ratio = (n) => Number.isFinite(n) && n >= 0 && n <= 1;
const list = (value) => Array.isArray(value) && value.length > 0;
function check(ok, message) {
  if (!ok) throw Object.assign(Error(message), { status: 400 });
}
function keys(value, required, optional = []) {
  check(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      required.every((k) => Object.hasOwn(value, k)) &&
      Object.keys(value).every(
        (k) => required.includes(k) || optional.includes(k),
      ),
    "季节包字段缺失或出现未登记字段",
  );
}

// Progress is cyclic. Split any wrapping interval at zero. The following
// stage owns the boundary, so 1.0 is the next cycle's 0.0.
export function validateSeasonRoutes(routes, photos) {
  keys(
    routes,
    ["defaultPhoto", "seasonRoutes", "winterPhotos"],
    ["otherRoutes"],
  );
  const { defaultPhoto, seasonRoutes, winterPhotos, otherRoutes = [] } = routes;
  check(
    list(photos) &&
      list(seasonRoutes) &&
      Array.isArray(winterPhotos) &&
      Array.isArray(otherRoutes),
    "全年规则缺失",
  );
  const display = photos.filter((p) => p?.purpose === "display");
  const available = new Set(display.map((p) => p.id));
  check(
    display.length === available.size &&
      display.every(
        (p) =>
          identifier(p.id) &&
          typeof p.structure === "string" &&
          Object.hasOwn(structures, p.structure),
      ),
    "展示照片须明确编号和结构变化",
  );
  const stages = new Set(),
    used = new Map();
  function reference(id, type) {
    check(
      available.has(id) && (!used.has(id) || used.get(id) === type),
      "未批准的照片或外观类型冲突",
    );
    used.set(id, type);
  }
  let end = 0;
  for (const r of seasonRoutes) {
    keys(r, ["stage", "from", "to", "boundary", "when", "photo"]);
    check(
      identifier(r.stage) &&
        r.from === end &&
        ratio(r.to) &&
        r.to > r.from &&
        r.boundary === "[)" &&
        r.when === "progress",
      "生长进度必须按顺序无重叠覆盖全年，左闭右开",
    );
    end = r.to;
    stages.add(r.stage);
    reference(r.photo, "regular");
  }
  check(
    end === 1 && used.has(defaultPhoto),
    "全年进度有缺口或缺省照片不是常规照",
  );
  function allowedStages(group) {
    check(
      list(group) &&
        new Set(group).size === group.length &&
        group.every((s) => stages.has(s)),
      "特殊阶段重复或不存在",
    );
  }
  const snowy = new Set();
  function bands(entries, approximate) {
    check(list(entries) && entries[0]?.min === 0, "有雪档需从正值起连续分档");
    const ids = new Set();
    let last = -1;
    for (const b of entries) {
      keys(b, ["min", "photo"]);
      check(
        Number.isFinite(b.min) &&
          b.min > last &&
          (!approximate || ratio(b.min)) &&
          !ids.has(b.photo),
        "雪景分界或档位重复",
      );
      reference(b.photo, "snow");
      ids.add(b.photo);
      last = b.min;
    }
  }
  for (const group of winterPhotos) {
    keys(
      group,
      [
        "stages",
        "sources",
        "bandsCm",
        "zero",
        "missing",
        "ttlMinutes",
        "holdMinutes",
        "debounceMinutes",
      ],
      ["intensity"],
    );
    allowedStages(group.stages);
    for (const key of group.stages) {
      check(!snowy.has(key), "同一阶段有多个雪景组");
      snowy.add(key);
    }
    check(
      Array.isArray(group.sources) &&
        group.sources[0] === "measured" &&
        (group.sources.length === 1 ||
          (group.sources.length === 2 && group.sources[1] === "estimated")) &&
        group.zero === "regular" &&
        group.missing === "hold" &&
        [group.ttlMinutes, group.holdMinutes, group.debounceMinutes].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        ) &&
        group.ttlMinutes > 0 &&
        group.holdMinutes <= group.ttlMinutes,
      "雪深来源、零值、缺测及有效期规则无效",
    );
    bands(group.bandsCm, false);
    // Only used if neither measured nor estimated depth is available.
    if (Object.hasOwn(group, "intensity")) bands(group.intensity, true);
  }
  const priorities = new Set();
  for (const r of otherRoutes) {
    keys(r, ["stages", "field", "atLeast", "priority", "photo"]);
    allowedStages(r.stages);
    check(
      typeof r.field === "string" &&
        Object.hasOwn(specialFields, r.field) &&
        (r.field === "temperature"
          ? Number.isFinite(r.atLeast) && r.atLeast >= -90 && r.atLeast <= 60
          : ratio(r.atLeast)) &&
        Number.isSafeInteger(r.priority) &&
        r.priority > 0 &&
        !priorities.has(r.priority),
      "特殊条件未登记、越界或优先级冲突",
    );
    priorities.add(r.priority);
    reference(r.photo, "special");
  }
  // A lower priority "at least" threshold must be reachable in one of
  // its stages. Priority 1 wins. Never mutate the signed proposal.
  const thresholds = new Map();
  for (const r of [...otherRoutes].sort((a, b) => a.priority - b.priority)) {
    let reachable = false;
    for (const stage of r.stages) {
      const key = r.field + "/" + stage;
      if ((thresholds.get(key) ?? Infinity) > r.atLeast) {
        thresholds.set(key, r.atLeast);
        reachable = true;
      }
    }
    check(reachable, "特殊条件被更高优先级的同类规则完全遮蔽");
  }
  check(used.size === display.length, "存在没有对应触发条件的展示照片");
}

// Coverage stores geometry permission, foreground alpha, protection and
// full-resolution mobility. Backdrop alpha is distance (zero = unavailable).
// Motion stores the low pivot bytes, packed high nibbles and XY bounds.
const localMaps = [
  "coverage",
  "backdrop",
  "backGeometry",
  "zones",
  "depth",
  "surface",
];
function asset(a, role, rect, files) {
  keys(a, ["hash", "bytes", "width", "height", "encoding", "matrix"]);
  const { hash: key, bytes, width, height, encoding, matrix } = a;
  check(
    hash(key) &&
      Number.isSafeInteger(bytes) &&
      bytes >= 57 &&
      bytes <= MAP_LIMIT &&
      [width, height].every(
        (n) => Number.isSafeInteger(n) && n > 0 && n <= 4096,
      ) &&
      width * height <= PIXEL_LIMIT,
    "季节附件尺寸、字节或摘要无效",
  );
  const color = role === "photo" || role === "backdrop";
  check(
    encoding === "RGBA8" || (color && encoding === "RGB8"),
    "季节附件编码无效",
  );
  check(
    Array.isArray(matrix) &&
      matrix.length === 6 &&
      matrix.every(Number.isFinite),
    "需要 2×3 像素配准矩阵",
  );
  // Pixel centres are (.5,.5), (1.5,.5), ... in a top-left frame. Allow
  // subpixel alignment and a half-sample rounding error on the short axis.
  const [x, y, w, h] = rect,
    [s, b, tx, d, t, ty] = matrix;
  check(
    s >= 1 &&
      s === t &&
      b === 0 &&
      d === 0 &&
      s === Math.max(w, h) / Math.max(width, height) &&
      Math.abs(width * s - w) <= s / 2 &&
      Math.abs(height * s - h) <= s / 2 &&
      Math.abs(tx - x - (w - width * s) / 2) <= 0.5 &&
      Math.abs(ty - y - (h - height * s) / 2) <= 0.5,
    "附件与母版像素中心不对齐或存在非等比变形",
  );
  const old = files.get(key);
  check(
    !old ||
      (role !== "photo" &&
        old.role !== "photo" &&
        old.bytes === bytes &&
        old.width === width &&
        old.height === height &&
        old.encoding === encoding),
    "照片成品重复或附件声明冲突",
  );
  if (!old) files.set(key, { role, ...a });
}
function cost(files) {
  let bytes = 0,
    pixels = 0;
  for (const a of files.values()) {
    bytes += a.bytes;
    pixels += a.width * a.height;
  }
  return { bytes, pixels, decodedRGBA8: pixels * 4 };
}
function estimate(groups, files) {
  let bytes = 0,
    pixels = 0;
  for (const [i, a] of groups.entries()) {
    for (let j = 0; j <= i; j++) {
      const both = cost(new Map([...a, ...groups[j]]));
      bytes = Math.max(bytes, both.bytes);
      pixels = Math.max(pixels, both.pixels);
    }
  }
  check(
    bytes <= seasonLimits.pairBytes && pixels <= seasonLimits.pairPixels,
    "切换两组季节照片及配套数据超出预算",
  );
  return {
    archive: cost(files),
    peakPair: { bytes, pixels, decodedRGBA8: pixels * 4 },
  };
}

// A post-production routing decision can select an existing regular stage.
// It does not amend the signed annual table or grant any new photo rights.
export function noDormancyRoute(rule, { source, version, routes, photos }) {
  if (rule === undefined) return null;
  keys(rule, ["source", "version", "stage", "photo", "sha256"]);
  const route = routes.seasonRoutes.find(
    (r) => r.stage === rule.stage && r.photo === rule.photo,
  );
  check(
    route &&
      hash(rule.sha256) &&
      rule.source === source &&
      rule.version === version &&
      photos.some(
        (p) =>
          p.id === rule.photo &&
          p.purpose === "display" &&
          p.sha256 === rule.sha256,
      ),
    "无休眠规则必须绑定同版母图及已批准的常规阶段和照片",
  );
  return route;
}

// This atlas is indexed by source pixel, independently of the canopy crop.
// Every appearance shares its layout, including the fixed master.
function riverAtlasHeight(pack) {
  const { width, height, riverOptics, layers } = pack;
  keys(riverOptics, ["v", "y", "rows", "spans"]);
  const { v, y, rows, spans } = riverOptics;
  check(
    v === 1 &&
      Number.isSafeInteger(y) &&
      y >= 0 &&
      y % 8 === 0 &&
      Number.isSafeInteger(rows) &&
      rows >= 1 &&
      rows <= Math.ceil((height - y) / 8) &&
      Number.isSafeInteger(spans) &&
      spans >= 1 &&
      spans <= 255,
    "河面光学版本、水域瓦片范围或分段数无效",
  );
  const h = layers[0]?.aux?.riverOptics?.height;
  const tiles = Math.ceil(width / 8) * rows;
  const header = spans * width + 3 * tiles;
  // Only the last row may have padding. There must be a possible whole
  // number of wet 8x8 tiles, even if width is less than 64.
  const used = Math.min(tiles, Math.floor((width * h - header) / 64));
  check(
    Number.isSafeInteger(h) &&
      used >= 1 &&
      Math.ceil((header + used * 64) / width) === h,
    "河面光学图索引和瓦片容量不符",
  );
  return h;
}

export function validateSeason(pack, context) {
  // Only a separately bound display original can replace the geometry master.
  // This binding comes from the delivery authority, never from the layers.
  const d = context.masterDisplay;
  if (d === undefined) return inspectSeason(pack, context, context.approved);
  keys(d, [
    "source",
    "revision",
    "version",
    "id",
    "input",
    "neutral",
    "structure",
  ]);
  const layer = pack?.layers?.find?.((p) => p?.id === d.id);
  check(
    d.source === context.source &&
      d.revision === context.revision &&
      d.version === context.version &&
      d.source !== d.input &&
      hash(d.input) &&
      hash(d.neutral) &&
      identifier(d.id) &&
      d.input === layer?.source &&
      d.neutral === layer.photo?.hash &&
      d.structure === layer.structure &&
      d.id !== pack.noDormancy?.photo &&
      !pack.layers.some((p) => p?.source === d.source),
    "空间母版和独立展示照的登记不匹配",
  );
  return inspectSeason(pack, context, context.approved, d.source);
}

// A local proof may replace the photograph that originally established the
// camera. The signed parent remains the authority for geometry and routing.
// The result deliberately cannot be passed to validateSeason as a delivery.
export function stageSeasonPhoto(pack, context, change) {
  validateSeason(pack, context);
  keys(change, ["input", "previous", "layer"]);
  const { input, previous, layer } = change;
  const target = pack.layers.find((p) => p.id === layer?.id);
  check(
    target &&
      target.source === previous &&
      hash(input) &&
      input !== previous &&
      layer.source === input &&
      layer.photo?.hash !== target.photo.hash &&
      target.id !== pack.noDormancy?.photo,
    "试制原件、基线或专用选片规则不匹配",
  );
  const draft = {
    ...pack,
    layers: pack.layers.map((p) => (p === target ? layer : p)),
  };
  const photos = context.approved.map((p) =>
    p.id === target.id
      ? { ...p, sha256: input, structure: layer.structure }
      : p,
  );
  const resources = inspectSeason(draft, context, photos, previous);
  return { draft, photos, resources };
}

function inspectSeason(pack, context, approved, replaced) {
  keys(
    pack,
    [
      "v",
      "source",
      "revision",
      "version",
      "width",
      "height",
      "coordinates",
      "colorSpace",
      "layers",
      "defaultPhoto",
      "seasonRoutes",
      "winterPhotos",
    ],
    ["otherRoutes", "noDormancy", "riverOptics"],
  );
  const { source, revision, version, width, height } = context;
  check(
    pack.v === SEASON_VERSION &&
      [source, revision, version].every(hash) &&
      pack.source === source &&
      pack.revision === revision &&
      pack.version === version &&
      pack.width === width &&
      pack.height === height &&
      [width, height].every((n) => Number.isSafeInteger(n) && n > 0) &&
      pack.coordinates === "top-left-pixel-centers" &&
      pack.colorSpace === "sRGB",
    "季节包版本、母版、主包修订或坐标不符",
  );
  check(
    list(approved) &&
      list(pack.layers) &&
      pack.layers.length === approved.length,
    "无法核对照片批准清单",
  );
  validateSeasonRoutes(packRoutes(pack), approved);
  const riverHeight = Object.hasOwn(pack, "riverOptics")
    ? riverAtlasHeight(pack)
    : 0;
  noDormancyRoute(pack.noDormancy, {
    source,
    version,
    routes: pack,
    photos: approved,
  });
  check(
    (pack.noDormancy === undefined && context.noDormancy === undefined) ||
      (pack.noDormancy &&
        context.noDormancy &&
        Object.keys(pack.noDormancy).every(
          (k) => pack.noDormancy[k] === context.noDormancy[k],
        )),
    "无休眠规则与本机核准记录不一致",
  );
  const expected = new Map(approved.map((p) => [p.id, p])),
    originals = new Set(),
    files = new Map(),
    groups = [];
  const layers = pack.layers.map((layer) => {
    keys(layer, [
      "id",
      "source",
      "purpose",
      "structure",
      "photo",
      "rect",
      "aux",
    ]);
    const { id, source: original, structure, photo, rect, aux } = layer;
    const accepted = expected.get(id);
    check(
      accepted &&
        accepted.purpose === "display" &&
        layer.purpose === "display" &&
        accepted.structure === structure &&
        hash(original) &&
        accepted.sha256 === original &&
        !originals.has(original),
      "未批准、用途或结构不符、重复照片或指纹不匹配",
    );
    expected.delete(id);
    originals.add(original);
    asset(photo, "photo", [0, 0, width, height], files);
    if (structure === "fixed")
      check(rect === null, "静态结构不应含局部修正区域");
    else
      check(
        Array.isArray(rect) &&
          rect.length === 4 &&
          rect.every((n) => Number.isSafeInteger(n) && n >= 0) &&
          rect[2] > 0 &&
          rect[3] > 0 &&
          rect[0] + rect[2] <= width &&
          rect[1] + rect[3] <= height,
        "局部修正矩形越界",
      );
    const roles =
      structure === "fixed"
        ? []
        : structure === "motion"
          ? [...localMaps, "motion"]
          : localMaps;
    keys(aux, riverHeight ? [...roles, "riverOptics"] : roles);
    for (const role of roles) asset(aux[role], role, rect, files);
    if (riverHeight) {
      const atlas = aux.riverOptics;
      asset(atlas, "riverOptics", [0, 0, width, riverHeight], files);
      check(
        atlas.width === width &&
          atlas.height === riverHeight &&
          atlas.matrix[2] === 0 &&
          atlas.matrix[5] === 0,
        "河面光学图须全宽、等高、原位配准",
      );
    }
    const group = new Map(
      [photo, ...Object.values(aux)].map((a) => [a.hash, a]),
    );
    const resources = cost(group);
    check(
      resources.bytes <= seasonLimits.groupBytes,
      "单组季节照片与配套数据超出预算",
    );
    groups.push(group);
    return { ...layer, resources };
  });
  check(originals.has(source) || replaced === source, "缺少已批准的展示母版");
  return { layers, ...estimate(groups, files) };
}

export function packRoutes({
  defaultPhoto,
  seasonRoutes,
  winterPhotos,
  otherRoutes,
}) {
  return {
    defaultPhoto,
    seasonRoutes,
    winterPhotos,
    ...(otherRoutes === undefined ? {} : { otherRoutes }),
  };
}

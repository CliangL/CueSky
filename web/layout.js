export const initialWidgets = [
  { id: "headlines", kind: "资讯聚合" },
  { id: "player", kind: "音乐" },
  { id: "month", kind: "日历" },
  { id: "notes", kind: "待办" },
];
export const widgetRegistry = Object.freeze({
  "资讯聚合": { icon: "Newspaper", tint: "#ff9878", description: "微博热榜、新闻头条与 RSS", size: "l", multiple: true },
  "音乐": { icon: "Music2", tint: "#ffb8cc", description: "搜索和播放本机及 NAS 音乐", size: "m", multiple: false },
  "照片": { icon: "Images", tint: "#96dcff", description: "相册和自动轮播", size: "m", multiple: true },
  "日历": { icon: "CalendarDays", tint: "#ffab91", description: "月历与农历", size: "m", multiple: true },
  "待办": { icon: "ListChecks", tint: "#79e1c0", description: "清单与完成进度", size: "m", multiple: true },
  "备忘录": { icon: "NotebookPen", tint: "#ffd985", description: "随手记录", size: "m", multiple: true },
  "计算器": { icon: "Calculator", tint: "#ffc389", description: "日常运算", size: "m", multiple: true },
  "倒计时": { icon: "Hourglass", tint: "#ffb39a", description: "距离目标的天数", size: "m", multiple: true },
  "正计时": { icon: "Sunrise", tint: "#98ebcf", description: "纪念日与里程碑", size: "m", multiple: true },
  "内嵌网页": { icon: "PanelTop", tint: "#a9cfff", description: "网页实时预览", size: "l", multiple: true },
  "自定义 HTML": { icon: "CodeXml", tint: "#cfb7ff", description: "自定义静态内容", size: "l", multiple: true },
  "时钟": { icon: "Clock3", tint: "#bacbff", description: "世界时钟", size: "m", multiple: true },
  "天气": { icon: "CloudSun", tint: "#ffdb8c", description: "当前天气和三日预报", size: "m", multiple: true },
  "书签夹": { icon: "Bookmark", tint: "#97c9ff", description: "分组快捷入口", size: "m", multiple: true },
  "IP 信息": { icon: "Globe2", tint: "#8ae5ed", description: "查看与复制 IP", size: "m", multiple: true },
});
export const kinds = Object.freeze(Object.keys(widgetRegistry));
export const canAddWidget = (kind, widgets) =>
  Object.hasOwn(widgetRegistry,kind) &&
  (widgetRegistry[kind].multiple || !widgets.some(w=>w.kind===kind));
// Old backups can contain several quote cards. Retire only those IDs and
// keep the saved coordinates of all other items, including locked ones.
export function desktopState(initial) {
  const widgets = initial.widgets ?? initialWidgets;
  const retired = new Set(
    widgets
      .filter((w) => ["每日一句", "每日一言"].includes(w.kind))
      .map((w) => w.id),
  );
  if (!retired.size) return { ...initial, widgets };
  const clean = (entries) =>
    Object.fromEntries(
      Object.entries(entries).filter(([id]) => !retired.has(id)),
    );
  const state = {
    ...initial,
    widgets: widgets.filter((w) => !retired.has(w.id)),
  };
  if (initial.locks) state.locks = clean(initial.locks);
  if (initial.grids)
    state.grids = Object.fromEntries(
      Object.entries(initial.grids).map(([key, grid]) => [
        key,
        grid?.cells ? { ...grid, cells: clean(grid.cells) } : grid,
      ]),
    );
  return state;
}
// Older phone grids can have rows reserved for widgets. Reclaim those
// spaces in reading order once, without changing an icon-only layout.
export function phoneGrid(saved, widgets, locks = {}) {
  const cells = saved?.cells;
  if (
    !Number.isInteger(saved?.cols) ||
    saved.cols < 1 ||
    !cells ||
    !widgets.some((w) => cells[w.id])
  )
    return saved;
  const ids = new Set(widgets.map((w) => w.id));
  const order = (b) => b.y * saved.cols + b.x;
  const icons = Object.entries(cells)
    .filter(([id]) => !ids.has(id))
    .sort((a, b) => order(a[1]) - order(b[1]));
  const layout = packer(saved.cols);
  for (const [id, box] of icons)
    if (locks[id]) layout.place(id, constrain(box, saved.cols, true));
  for (const [id] of icons)
    if (!locks[id]) layout.place(id, { x: 0, y: 0, w: 1, h: 1 });
  return { cols: saved.cols, cells: layout.cells };
}

export const clamp = (x, a, b) => Math.max(a, Math.min(x, b));

// Integer cells are the source of truth. Pixel rectangles only exist for rendering.
export function dimensions(width, centered = width >= 768, style={}) {
  const phone = width < 650,
    compact = width < 900;
  const rail = phone
    ? width < 350
      ? 53
      : 62
    : compact
      ? 108
      : Math.round(clamp(width * 0.112, 124, 164));
  // Keep the original breakpoints for saved grids. Only the pixel size of
  // the cells changes when the centred desktop leaves more wallpaper visible.
  const reserved =
    rail + (phone ? 9 : Math.round(clamp(width * 0.018, 16, 30)));
  const available = width - reserved;
  const baseGap = phone ? 9 : width < 1180 ? 13 : 17;
  const pitchSpace = available + baseGap;
  const baseCols = phone
    ? clamp(Math.floor(pitchSpace / 71), 3, 6)
    : // Keep a row of four medium cards on 1280–1440 px laptops.
      clamp(Math.floor(pitchSpace / (width < 900 ? 97 : 86)), 6, 12);
  // Leave at least an 80px pitch for labels and card controls where space allows.
  const cols = centered && !phone ? Math.max(6,baseCols-(style.columns||0)) : baseCols;
  const gap = centered && !phone ? (style.gap ?? 13) : baseGap;
  if (centered && !phone && Number.isFinite(style.iconSize)) {
    // Resize the real cell, never zoom the artwork. Keep the existing
    // group ratio and reserve a line for the label, even at the upper end.
    const requested = Math.round(clamp(style.iconSize, 40, 104) * (style.icon ?? 67) / 67);
    const pitch = Math.max(84, requested + 25 + gap);
    const fitting = Math.max(4, Math.floor((available + gap) / pitch));
    const count = Math.min(cols, fitting);
    const actual = Math.min(pitch, (available + gap) / count);
    const cell = actual - gap;
    return {
      rail, inset: width - (actual * count - gap), cols: count,
      pitch: actual, cell, gap, sz: Math.min(requested, Math.floor(cell - 25)),
    };
  }
  const gridWidth = centered
    ? Math.min(available, clamp(width * 0.76, cols * 80 - gap, 1160))
    : available;
  const pitch = (gridWidth + gap) / cols,
    cell = pitch - gap;
  return {
    rail,
    inset: width - gridWidth,
    cols,
    pitch,
    cell,
    gap,
    sz: Math.round(clamp(cell * (style.icon ?? 67)/100, Math.min(35, cell - 19), 76)),
  };
}
export const intersects = (a, b) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function constrain(r, cols, icon = false) {
  const n = (v, min, max) => clamp(Math.round(Number(v) || 0), min, max);
  const w = icon ? 1 : n(r.w, 1, Math.min(8, cols)),
    h = icon ? 1 : n(r.h, 1, 8);
  return { x: n(r.x, 0, cols - w), y: n(r.y, 0, 1000), w, h };
}

function packer(cols) {
  const cells = {},
    taken = new Set();
  const available = ({ x, y, w, h }) => {
    if (x < 0 || x + w > cols || y < 0) return false;
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++) if (taken.has(j * cols + i)) return false;
    return true;
  };
  function occupy(id, r) {
    const { x, y, w, h } = r;
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++) taken.add(j * cols + i);
    cells[id] = r;
  }
  function place(id, r, start = 0) {
    if (available(r)) return occupy(id, r);
    for (let i = start; ; i++) {
      const test = { ...r, x: i % cols, y: Math.floor(i / cols) };
      if (available(test)) return occupy(id, test);
    }
  }
  return { available, occupy, place, cells };
}

export const sizes = { s: "小", m: "中", l: "大" };
export function defaultSize(kind) {
  return widgetRegistry[kind]?.size ?? "m";
}

export function cardSpan(kind, size, cols = 12) {
  if (size === "l")
    return { w: Math.min(cols, kind === "资讯聚合" ? 3 : 4), h: 4 };
  return { w: size === "s" ? 2 : 3, h: kind === "计算器" ? 3 : 2 };
}

// A preset has a distinct footprint even on a three-column phone. Infer it
// from the saved cells so legacy layouts and drag operations use one format.
export function closestSize(kind, cell, cols) {
  let choice = defaultSize(kind),
    distance = Infinity;
  for (const size of [choice, ...Object.keys(sizes)]) {
    const { w, h } = cardSpan(kind, size, cols);
    const d = (cell.w - w) ** 2 + (cell.h - h) ** 2;
    if (d < distance) {
      distance = d;
      choice = size;
    }
  }
  return choice;
}
// The strip and its gutter are outside the drag surface. Use board width
// after safe areas, not device pixels, to preserve usable touch targets.
export function phoneDimensions(width) {
  const rail = 54;
  const inset = rail + (width >= 500 ? 16 : 8);
  const available = Math.max(0, width - inset);
  const cols = clamp(Math.floor(available / 80), available < 208 ? 2 : available < 272 ? 3 : 4, 12);
  const gap = clamp(Math.round(available / 55), 5, 10);
  const pitch = (available + gap) / cols;
  const cell = pitch - gap;
  const sz = Math.round(clamp(Math.min(cell - 20, cell * 0.74), 38, 60));
  return { rail, inset, cols, pitch, cell, gap, sz };
}

export function makeLayout(
  width,
  entries,
  widgets,
  saved = {},
  locks = {},
  { centered, style, mobile } = {},
) {
  const metrics = mobile ? phoneDimensions(width) : dimensions(width, centered, style),
    { cols } = metrics;
  const { place, cells } = packer(cols);
  const icons = entries.map((x) => x.id),
    cards = widgets.map((x) => x.id);
  const existing = {},
    spans = {},
    cardKinds = {};
  for (const { id, kind, size } of widgets) {
    cardKinds[id] = kind;
    const old = saved.cells?.[id];
    const preset = old
      ? closestSize(kind, old, saved.cols)
      : Object.hasOwn(sizes, size)
        ? size
        : defaultSize(kind);
    spans[id] = cardSpan(kind, preset, cols);
  }
  for (const id of [...cards, ...icons]) {
    const old = saved.cells?.[id];
    if (!old) continue;
    // Reflow phone shortcuts in reading order without writing a layout on
    // rotation. An unfolded screen can fit more items on each row.
    if (mobile && saved.cols && cols !== saved.cols && !spans[id]) {
      const slot = old.y * saved.cols + old.x;
      existing[id] = constrain({ x: slot % cols, y: Math.floor(slot / cols) }, cols, true);
      continue;
    }
    const x = saved.cols ? (old.x * cols) / saved.cols : old.x;
    existing[id] = constrain({ ...old, x, ...spans[id] }, cols, !spans[id]);
  }
  for (const id of Object.keys(existing))
    if (locks[id]) place(id, existing[id]);
  const missing = [];
  // On a medium canvas reserve a single column of cards beside the bookmarks.
  // The tall feed can occupy the next free space after shortcuts. Saved or
  // custom-sized layouts always keep the original placement rules.
  const stacked =
    !saved.cells && cols >= 5 && cols < 10 &&
    cardKinds.player === "音乐" && cardKinds.month === "日历" &&
    ["player", "month"].every((id) => spans[id].w === 3 && spans[id].h === 2);
  const reserve = cols >= 8 && !stacked;
  // On a fresh desktop the three medium cards share the first row,
  // with the taller feed alongside them. Never repack a saved layout.
  const starterRow =
    !saved.cells &&
    cols === 12 &&
    cards.length === initialWidgets.length &&
    initialWidgets.every(
      ({ id, kind }) =>
        cardKinds[id] === kind &&
        spans[id].w === 3 &&
        spans[id].h === (id === "headlines" ? 4 : 2),
    );
  for (const item of widgets) {
    const { id } = item;
    if (cells[id]) continue;
    if (existing[id]) {
      place(id, existing[id]);
      continue;
    }
    const box = { x: 0, y: 0, ...spans[id] };
    if (starterRow) {
      place(id, {
        ...box,
        x: ["month", "player", "notes", "headlines"].indexOf(id) * 3,
      });
    } else if (!saved.cells && reserve && id === "headlines") {
      place(id, { ...box, x: cols - box.w });
    } else if (
      !saved.cells &&
      (cols >= 10 || stacked) &&
      (id === "player" || id === "month")
    ) {
      place(id, {
        ...box,
        x: cols - box.w - (reserve && cards.includes("headlines") ? 3 : 0),
        y: id === "month" && cards.includes("player") ? 2 : 0,
      });
    } else missing.push([id, box]);
  }
  const order = (r) => r.y * cols + r.x;
  const old = icons
    .filter((id) => existing[id] && !cells[id])
    .sort((a, b) => order(existing[a]) - order(existing[b]));
  const rest = [];
  for (const id of old) {
    const r = existing[id];
    if (Object.values(cells).some((x) => intersects(x, r))) rest.push(id);
    else place(id, r);
  }
  for (const id of [...rest, ...icons.filter((id) => !existing[id])])
    place(id, { x: 0, y: 0, w: 1, h: 1 });
  for (const [id, r] of missing) place(id, r);
  return toPixels({ ...metrics, icons, cards, cardKinds, cells });
}

// Append after the last visible shortcut in reading order. Earlier gaps
// are deliberate, and the add control never becomes a saved layout entry.
export function nextIconCell({ cols, cells, icons, cards }) {
  let next = 0;
  for (const id of icons) {
    const { x, y } = cells[id];
    next = Math.max(next, y * cols + x + 1);
  }
  for (; ; next++) {
    const cell = { x: next % cols, y: Math.floor(next / cols), w: 1, h: 1 };
    if (!cards.some((id) => intersects(cell, cells[id]))) return cell;
  }
}

export function toPixels(grid) {
  const { cells, pitch, gap } = grid;
  const loc = {};
  const presets = {};
  let rows = 0;
  for (const [id, { x, y, w, h }] of Object.entries(cells)) {
    if (grid.cardKinds[id])
      presets[id] = closestSize(grid.cardKinds[id], cells[id], grid.cols);
    loc[id] = [x * pitch, y * pitch, w * pitch - gap, h * pitch - gap];
    rows = Math.max(rows, y + h);
  }
  return { ...grid, loc, rows, presets };
}

export function rearrange(grid, id, request, locks = {}) {
  const { cols, cells: base, icons, cards } = grid;
  if (!base[id] || locks[id]) return grid;
  const icon = icons.includes(id);
  const candidate = { ...base[id], ...request };
  if (!icon) {
    const kind = grid.cardKinds[id];
    Object.assign(
      candidate,
      cardSpan(kind, closestSize(kind, candidate, cols), cols),
    );
  }
  const target = constrain(candidate, cols, icon);
  const index = (r) => r.y * cols + r.x;
  const compare = (a, b) => index(base[a]) - index(base[b]);
  const fixed = Object.keys(base).filter((k) => locks[k]);
  if (fixed.some((k) => intersects(target, base[k]))) return grid;
  const { available, occupy, place, cells } = packer(cols);
  for (const k of fixed) occupy(k, base[k]);
  occupy(id, target);
  // Reserve unaffected cards first. Displaced cards use the nearest free footprint.
  const displaced = [];
  for (const key of cards.filter((k) => k !== id && !locks[k]).sort(compare)) {
    if (available(base[key])) occupy(key, base[key]);
    else displaced.push(key);
  }
  for (const key of displaced) {
    const r = base[key];
    let found;
    for (let step = 1; !found; step++) {
      for (let offset = 0; offset <= Math.min(cols, step) && !found; offset++) {
        for (const dx of offset ? [offset, -offset] : [0]) {
          for (const dy of [step - offset, offset - step]) {
            const candidate = { ...r, x: r.x + dx, y: r.y + dy };
            if (available(candidate)) {
              found = candidate;
              break;
            }
          }
          if (found) break;
        }
      }
    }
    occupy(key, found);
  }
  const movingIcons = icons.filter((k) => !locks[k]).sort(compare);
  const other = movingIcons.filter((k) => k !== id);
  const insert = icon && other.some((k) => index(base[k]) === index(target));
  if (insert) {
    // Insert, do not merge: move only the icons between the old and new slots.
    const slots = movingIcons
      .map((k) => base[k])
      .filter((r) => index(r) !== index(target));
    other.forEach((key, i) => place(key, slots[i]));
  } else {
    // Keep existing gaps outside the affected area and fill slots in reading order.
    const slots = other.map((k) => base[k]).filter(available);
    const indices = new Set(slots.map(index));
    for (let n = 0; slots.length < other.length; n++) {
      const r = { x: n % cols, y: Math.floor(n / cols), w: 1, h: 1 };
      if (!indices.has(n) && available(r)) slots.push(r);
    }
    slots.sort((a, b) => index(a) - index(b));
    other.forEach((key, i) => occupy(key, slots[i]));
  }
  return toPixels({ ...grid, cells });
}

// A gesture changes coordinates, locks or folder membership. Never retain live card contents.
export function layoutSnapshot(d) {
  return { grids:d.grids, locks:d.locks,
    folders:new Map(d.items.map(({id,folder,folderName})=>[id,{folder,folderName}])) };
}
export function applyLayout(d,snapshot) {
  return {...d, grids:snapshot.grids, locks:snapshot.locks,
    items:d.items.map(item=>({...item,...snapshot.folders.get(item.id)}))};
}

// Rules are evaluated against installed artwork, never an online listing or
// metadata from a restored desktop. Ignore incomplete legacy rules.
export function activeScene(config, installed, live, hour) {
  if (config.autoScenes !== true || !Array.isArray(config.sceneRules)) return config;
  for (const rule of config.sceneRules.slice(0, 8)) {
    if (typeof rule?.wall !== "string" || ![rule.start, rule.end].every(
      n => Number.isInteger(n) && n >= 0 && n <= 23)) continue;
    if (rule.mode && (!live || live.stale || live.mode !== rule.mode)) continue;
    if (rule.start !== rule.end && !(rule.start < rule.end ?
      hour >= rule.start && hour < rule.end : hour >= rule.start || hour < rule.end)) continue;
    if (!rule.wall) return { ...config, wall: "", wallSky: undefined, wallSize: undefined };
    const entry = Array.isArray(installed) && installed.find(w =>
      w?.wall === rule.wall && w.wallSky?.path === rule.wall && !w.wallSky.sceneIssue);
    if (entry) return { ...config, wall: entry.wall, wallSky: entry.wallSky, wallSize: entry.wallSize };
  }
  return config;
}

export function wallpaperSettings(config, change) {
  return { ...config, ...change, ...(Object.hasOwn(change, "wall") && { autoScenes: false }) };
}

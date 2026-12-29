// SPDX-License-Identifier: MPL-2.0
import { kinds } from "./layout.js";
import { acceptsPrivateParams, personalDeviceURL } from "./deviceLinks.js";

export const backupLimit = 2 * 1024 ** 2;
const format = "CueSky.desktop.v1";
const fixedGroups = ["常用", "全部"];

function check(ok) {
  if (!ok) throw Error("备份格式不符或包含不安全的内容");
}
function record(value) {
  check(value && Object.getPrototypeOf(value) === Object.prototype);
  return Object.entries(value);
}
const string =
  (max = 200) =>
  (value) => {
    check(
      typeof value === "string" &&
        value.length <= max &&
        !value.includes("\0") &&
        !/^(?:cuesky-local|blob):/i.test(value),
    );
    return value;
  };
const label = (value) => {
  check(
    string()(value).trim() &&
      !(value in Object.prototype) &&
      value !== "prototype",
  );
  return value;
};
const id = (value) => {
  check(/^[a-zA-Z0-9_-]{1,96}$/.test(label(value)));
  return value;
};
const choice =
  (...choices) =>
  (value) => {
    check(choices.includes(value));
    return value;
  };
const bool = choice(true, false);
const number =
  (min, max, decimal = false) =>
  (value) => {
    check(
      (decimal ? Number.isFinite(value) : Number.isInteger(value)) &&
        value >= min &&
        value <= max,
    );
    return value;
  };
const array = (limit, rule) => (values) => {
  check(Array.isArray(values) && values.length <= limit);
  return values.map(rule);
};
const unique = (values) => {
  check(new Set(values).size === values.length);
  return values;
};
const place = {
  city: string(),
  region: string(),
  lat: number(-90, 90, true),
  lon: number(-180, 180, true),
};
const glass = {
  enabled: bool,
  transparency: number(0, 100),
  frost: number(0, 24, true),
  tone: choice("white", "color"),
};
const rect = {
  x: number(0, 11),
  y: number(0, 1000),
  w: number(1, 8),
  h: number(1, 8),
};

function link(value, rss = false, personal = false) {
  if (!rss && value === "") return value;
  check(
    /^https?:\/\//i.test(string(2048)(value)) && !/[\s\\\x00-\x1f]/.test(value),
  );
  check(URL.canParse(value));
  const url = new URL(value);
  check(acceptsPrivateParams(url));
  // Signed resource links belong only in private backups and owner profiles.
  if (!personal) {
    const fragment = url.hash.slice(1);
    for (const params of [
      url.searchParams,
      new URLSearchParams(fragment.slice(fragment.indexOf("?") + 1)),
    ])
      for (const key of params.keys())
        check(!/(?:token|password|passcode|auth|secret|key|signature|session|cookie|^sid$|^code$)/i.test(key));
  }
  if (rss)
    check(
      url.protocol === "https:" &&
        !url.port &&
        !url.hash &&
        /^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/.test(url.hostname) &&
        !/\.(localhost|local|lan|internal|home|arpa|onion)$/.test(url.hostname),
    );
  return value;
}

// One allowlist for both directions. Ignore nonportable fields on export,
// reject them on import. No uploaded files, embedded pages or HTML are loaded.
const photoSettings = {
  photoInterval: choice(0, 5, 15, 30, 60, 300),
  photoFit: choice("cover", "contain"),
  photoMode: choice("sequential", "random"),
};
const photoDefaults = { photoInterval: 15, photoFit: "cover", photoMode: "sequential" };

function project(data, importing, personal = false, instance = false) {
  function fields(value, rules, required = []) {
    const result = {};
    for (const [key, item] of record(value)) {
      if (!Object.hasOwn(rules, key)) {
        check(!importing);
        continue;
      }
      if (item != null || importing) result[key] = rules[key](item);
    }
    for (const key of required) check(Object.hasOwn(result, key));
    return result;
  }
  const dictionary = (allowed, rule) => (value) =>
    Object.fromEntries(
      record(value)
        .filter(([key]) => {
          const valid = allowed.has(key);
          check(!importing || valid);
          return valid;
        })
        .map(([key, entry]) => [key, rule(entry)]),
    );

  const groups = array(100, label)(data.groups);
  check(groups.length > 0);
  const categories = new Set(unique([...groups, ...fixedGroups]));
  const ids = new Set();
  const folders = new Set();
  const key = (value) => {
    check(!ids.has(id(value)));
    ids.add(value);
    return value;
  };
  const bookmark = (value) => {
    try {
      return link(value, false, personal);
    } catch {
      check(!importing && !personal);
      return "";
    }
  };
  function item(value) {
    const result = fields(
      value,
      {
        id: key,
        name: string(),
        group: choice(...groups),
        pin: bool,
        url: bookmark,
        lan: bookmark,
        folder: id,
        folderName: string(),
        originalIcon: bool,
        serviceIcon: string(64),
        icon: (path) => {
          check(/^\/starter-icons\/[a-f0-9]{64}\.webp$/.test(string()(path)));
          return path;
        },
      },
      ["id", "name", "url", "group"],
    );
    if (result.folder) folders.add(result.folder);
    return result;
  }
  function widget(value) {
    const rules = {
      id: key,
      kind: choice(...kinds),
      size: choice("s", "m", "l"),
      title: string(),
    };
    switch (value.kind) {
      case "照片":
        if (personal) Object.assign(rules, photoSettings);
        // Server folders belong only to the signed-in instance document.
        if (instance) rules.photoFolders = (rows) => {
          const list = array(16, row => fields(row, {
            id: value => {
              check(/^[a-f0-9]{64}$/.test(string(64)(value)));
              return value;
            },
            subdir: value => {
              check(!/[\\\x00-\x1f]/.test(string(1024)(value)) && value.isWellFormed() &&
                (!value || value.split("/").every(part => part && !part.startsWith("."))));
              return value;
            },
          }, ["id"]))(rows);
          check(list.length);
          unique(list.map(f => f.id + "/" + (f.subdir || "")));
          return list;
        };
        break;
      case "资讯聚合":
        rules.feed = (v) =>
          ["", "news", "weibo"].includes(v) ? v : link(v, true, personal);
        break;
      case "书签夹":
        rules.group = choice("", ...groups);
        break;
      case "天气":
        Object.assign(rules, place);
        break;
      case "备忘录":
        rules.text = string(100000);
        break;
      case "待办":
        rules.todos = array(1000, (t) =>
          fields(t, { text: string(4000), done: bool }, ["text"]),
        );
        break;
      case "正计时":
      case "倒计时":
        rules.target = (v) => {
          check(
            /^\d{4}-\d{2}-\d{2}$/.test(string()(v)) &&
              Number.isFinite(Date.parse(v)),
          );
          return v;
        };
        break;
      case "时钟":
        rules.zone = (v) => {
          new Intl.DateTimeFormat("en", { timeZone: string(64)(v) });
          return v;
        };
        break;
    }
    const saved = fields(value, rules, ["id", "kind"]);
    return personal && !importing && saved.kind === "照片"
      ? { ...photoDefaults, ...saved } : saved;
  }
  const items = array(1500, item)(data.items);
  const widgets = array(100, widget)(data.widgets);
  for (const folder of folders) key(folder);
  const gridKeys = new Set(
    ["desk", "tablet", "phone"].flatMap((device) =>
      [...categories].map((name) => device + "-" + name),
    ),
  );
  const result = fields(
    data,
    {
      groups: () => groups,
      items: () => items,
      widgets: () => widgets,
      ...(personal && {
        deviceLinks: dictionary(new Set(["monitor", "topology"]), (value) =>
          fields(value, {
            href: (v) => {
              check(personalDeviceURL(v, globalThis.location?.origin));
              return v;
            },
            enabled: bool,
          }, ["href", "enabled"]),
        ),
      }),
      searchProviders,
      engine: choice(
        "Google",
        "Bing",
        "百度",
        "站内",
        ...searchProviders(data.searchProviders).map((x) => x.name),
      ),
      groupStyles: dictionary(categories, (value) =>
        fields(value, {
          gap: number(8, 18),
          icon: number(50, 75),
          columns: number(0, 2),
          tone: choice("clear", "mist", "night"),
        }),
      ),
      groupLabels: dictionary(new Set(fixedGroups), label),
      groupIcons: dictionary(new Set(groups), label),
      feeds: array(20, (feed) =>
        fields(
          feed,
          { topic: string(32), title: string(), url: (v) => link(v, true, personal) },
          ["url", "title"],
        ),
      ),
      locks: dictionary(ids, bool),
      grids: dictionary(gridKeys, (g) =>
        fields(
          g,
          {
            cols: number(1, 12),
            cells: dictionary(ids, (r) => fields(r, rect, Object.keys(rect))),
          },
          ["cols", "cells"],
        ),
      ),
      config: (c) =>
        fields(c, {
          ...place,
          idleSeconds: choice(0, 10, 15, 30, 60, 120),
          showDailyQuote: bool,
          iconGlass: (v) => fields(v, glass),
          landscape: bool,
          weatherFx: bool,
          autoScenes: bool,
          mobileScene: (v) => v === "alpine" ? v : selectedScene(v),
          sceneRules: array(8, (r) =>
            fields(
              r,
              {
                start: number(0, 23),
                end: number(0, 23),
                wall: selectedScene,
                mode: choice(
                  "",
                  "晴天",
                  "晴间多云",
                  "多云",
                  "阴天",
                  "大雾",
                  "下雨",
                  "闪电",
                  "下雪",
                ),
              },
              ["start", "end", "wall", "mode"],
            ),
          ),
          previewSet: (v) =>
            fields(
              v,
              {
                wind: number(0, 60),
                minute: number(0, 1439),
                highCloud: bool,
                alpine: bool,
                season: choice("spring", "summer", "autumn", "winter"),
                weather: choice(
                  "clear",
                  "cloudy",
                  "overcast",
                  "fog",
                  "mistRain",
                  "drizzle",
                  "moderate",
                  "rain",
                  "storm",
                  "snow",
                ),
              },
              ["wind", "minute", "season", "weather", "highCloud", "alpine"],
            ),
          opacity: number(0, 100),
          shade: number(0, 90),
          blur: number(0, 30),
          mask: (v) => {
            check(/^#[0-9a-f]{6}$/i.test(string()(v)));
            return v;
          },
        }),
    },
    ["groups", "items", "widgets", "feeds", "config", "engine"],
  );
  unique(result.feeds.map((f) => f.url));
  // Retired public switches do not change the weather or a sync baseline.
  for (const key of ["landscape", "weatherFx"])
    if (result.config[key] === false) result.config[key] = true;
  return {
    groups,
    groupIcons: {},
    groupLabels: {},
    grids: {},
    locks: {},
    ...result,
  };
}

function encodeDesktop(d, personal, instance = false) {
  const items = d.items.map(({ icon, ...item }) =>
    typeof icon === "string" && icon.startsWith("/starter-icons/")
      ? { ...item, icon }
      : item,
  );
  const feeds = personal ? d.feeds ?? [] : (d.feeds || []).filter((f) => {
    try {
      return !!link(f.url, true);
    } catch {
      return false;
    }
  });
  const desktop = project({ ...d, items, feeds }, false, personal, instance);
  const json = JSON.stringify({ format, desktop });
  if (new Blob([json]).size > backupLimit) throw Error("备份超过 2 MB");
  return json;
}

export const exportDesktop = d => encodeDesktop(d, false);
export const parseDesktop = json => readDesktop(json, false);

function readDesktop(json, personal, instance = false) {
  check(
    typeof json === "string" &&
      json.length <= backupLimit &&
      new Blob([json]).size <= backupLimit,
  );
  const file = JSON.parse(json);
  check(record(file).length === 2 && file.format === format);
  return project(file.desktop, true, personal, instance);
}

// A full restore replaces portable preferences. Local-only assets remain scoped
// to the current installation, independent of the desktop in the file.
export function restoreDesktop(desktop, current, complete = false) {
  // Preserve the current catalogue, local media and per-installation settings.
  // Match by ID only within this browser, never resolve paths from the file.
  const items = desktop.items.map((item) => {
    const prev = current.items.find(
      (i) => i.id === item.id && i.url === item.url,
    );
    return !complete && !item.icon && prev?.icon?.startsWith("blob:")
      ? { ...item, icon: prev.icon }
      : item;
  });
  const widgets = desktop.widgets.map((w) => {
    if (!["照片", "内嵌网页", "自定义 HTML"].includes(w.kind)) return w;
    const prev = current.widgets.find(
      (v) => v.id === w.id && v.kind === w.kind,
    );
    if (w.kind === "照片") {
      // A remote unlink must also remove the old reference on this device.
      const photo = { ...(complete ? photoDefaults : prev), ...w };
      if (complete || !w.photoFolders) delete photo.photoFolders;
      if (prev?.photos) photo.photos = prev.photos;
      return photo;
    }
    return prev ? { ...prev, ...w } : w;
  });
  const config = { ...current.config };
  if (complete) {
    for (const key of [
      ...Object.keys(place), "idleSeconds", "showDailyQuote", "iconGlass", "landscape",
      "weatherFx", "autoScenes", "mobileScene", "sceneRules", "previewSet",
      "opacity", "shade", "blur", "mask",
    ]) delete config[key];
    Object.assign(config, structuredClone(defaultPreferences));
  }
  return {
    ...(current.groupStyles ? { groupStyles: {} } : {}),
    ...(current.searchProviders ? { searchProviders: [] } : {}),
    ...desktop,
    items,
    widgets,
    config: { ...config, ...desktop.config },
    ...(complete && !desktop.deviceLinks && current.deviceLinks && { deviceLinks: current.deviceLinks }),
  };
}

export function searchProviders(entries = []) {
  check(Array.isArray(entries) && entries.length <= 12);
  const providers = entries.map((row) => {
    check(record(row).length === 2);
    const name = label(row.name);
    check(name.trim() === name && name.length <= 24);
    const template = link(row.template);
    const url = new URL(template);
    check(
      url.protocol === "https:" &&
        !url.hash &&
        /^https:\/\/[^/{}?#]+\//i.test(template) &&
        template.split("{q}").length === 2,
    );
    return { name, template };
  });
  unique(["Google", "百度", "Bing", "站内", ...providers.map((x) => x.name)]);
  return providers;
}
export function customSearch(providers, engine, query) {
  const row = searchProviders(providers).find((x) => x.name === engine);
  return row?.template.replace("{q}", encodeURIComponent(query));
}

// Public projections never carry private addresses.
export function publicLink(url) {
  if (!url) return "";
  try {
    return link(url, true);
  } catch {
    return "";
  }
}
const selectedScene = (value) => {
  check(
    typeof value === "string" &&
      (!value ||
        /^\/api\/files\/[a-f0-9]{64}\.(png|webp|jpg|gif)$/.test(value)),
  );
  return value;
};
export function portable(d) {
  const items = d.items.map(({ lan, ...item }) => ({
    ...item,
    url: publicLink(item.url),
  }));
  const providers = d.searchProviders?.filter(p => publicLink(p.template));
  const engine = d.searchProviders?.some(p => p.name === d.engine && !publicLink(p.template))
    ? "Google" : d.engine;
  const desktop = parseDesktop(exportDesktop({ ...d, items, searchProviders: providers, engine }));
  const scene = d.config.wall?.startsWith("/api/files/")
    ? selectedScene(d.config.wall)
    : "";
  return { desktop, scene };
}
// Keep missing values in old files distinct from empty choices in new ones.
export const defaultPreferences = {
  city: "杭州", region: "浙江省 · 中国", lat: 30.27, lon: 120.16,
  idleSeconds: 15, showDailyQuote: true, landscape: true, weatherFx: true,
  iconGlass: { enabled: true, transparency: 29, frost: 0.5, tone: "color" },
  opacity: 100, shade: 0, blur: 0, mask: "#041328",
  autoScenes: false, sceneRules: [], mobileScene: "",
};

// Private account records share the backup allowlist, never the public links projection.
export function accountProfile(d, instance = true) {
  const scene = d.config.wall?.startsWith("/api/files/") ? selectedScene(d.config.wall) : "";
  const source = { ...d, deviceLinks: d.deviceLinks ?? {},
    config: { ...defaultPreferences, ...d.config } };
  if (d.config.mobileWall?.startsWith("blob:") && !d.config.mobileScene)
    delete source.config.mobileScene;
  return { desktop: readDesktop(encodeDesktop(source, true, instance), true, instance), scene, routes: true };
}
export function validateProfile(doc, account = false) {
  const routes = account && doc?.routes === true;
  check(record(doc).length === 2 + Number(Object.hasOwn(doc, "icons")) + Number(routes));
  const desktop = readDesktop(JSON.stringify({ format, desktop: doc.desktop }), routes, routes);
  if (!routes) {
    for (const p of desktop.searchProviders ?? []) check(publicLink(p.template));
    for (const i of desktop.items)
      check(!Object.hasOwn(i, "lan") && i.url === publicLink(i.url));
  }
  const result = { desktop, scene: selectedScene(doc.scene), ...(routes && { routes: true }) };
  // A thumbnail belongs to exactly one bookmark. Do not accept SVG, a URL,
  // a filesystem name, an IDB key or an unbounded original on this channel.
  if (Object.hasOwn(doc, "icons")) {
    const keys = new Set(desktop.items.filter(i => !i.icon).map(i => i.id));
    let size = 0;
    result.icons = Object.fromEntries(record(doc.icons).map(([key, data]) => {
      check(keys.has(key) && typeof data === "string" && data.length <= 64 * 1024);
      size += data.length;
      check(size <= backupLimit);
      const bytes = decodeFile(data, true);
      const view = new DataView(bytes.buffer);
      check(bytes.length >= 45 && view.getUint32(8) === 13 &&
        view.getUint32(12) === 0x49484452 && view.getUint32(16) > 0 &&
        view.getUint32(16) <= 96 && view.getUint32(20) > 0 &&
        view.getUint32(20) <= 96 && view.getUint32(bytes.length - 8) === 0x49454e44);
      return [key, data];
    }));
  }
  return result;
}

export function mergeProfile(base, local, remote, account = false) {
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const object = (x) => !!x && Object.getPrototypeOf(x) === Object.prototype;
  function merge(a, b, c, key) {
    if (equal(b, c) || equal(a, c)) return b;
    if (equal(a, b)) return c;
    if (object(b) && object(c) && (object(a) || a === undefined)) {
      const keys = new Set([...Object.keys(b), ...Object.keys(c)]);
      return Object.fromEntries(
        [...keys]
          .map((k) => [k, merge(a?.[k], b[k], c[k], k)])
          .filter(([, v]) => v !== undefined),
      );
    }
    if (["items", "widgets"].includes(key) && [a, b, c].every(Array.isArray)) {
      const index = (rows) =>
        Object.fromEntries(rows.map((row) => [row.id, row]));
      const entries = merge(index(a), index(b), index(c), "records");
      const ids = (rows) =>
        rows.map((r) => r.id).filter((id) => Object.hasOwn(entries, id));
      const common = ids(a).filter(
        (id) => ids(b).includes(id) && ids(c).includes(id),
      );
      const order = (rows) => ids(rows).filter((id) => common.includes(id));
      const first = equal(common, order(b)) ? c : b;
      if (
        !equal(common, order(b)) &&
        !equal(common, order(c)) &&
        !equal(order(b), order(c))
      )
        throw Error("排序冲突");
      return [...new Set([...ids(first), ...ids(b), ...ids(c)])].map(
        (id) => entries[id],
      );
    }
    throw Error("同一设置已在另一台设备修改");
  }
  // Older local baselines may still contain the retired public switches.
  if (account && base?.desktop?.config) {
    const config = { ...base.desktop.config };
    for (const key of ["landscape", "weatherFx"])
      if (config[key] === false) config[key] = true;
    base = { ...base, desktop: { ...base.desktop, config } };
  }
  return validateProfile(merge(base, local, remote), account);
}

export function desktopStatus(d) {
  if (!d._sync) return "仅本机";
  if (d._sync.dirty) return "已存本机 · 等待同步";
  return d._sync.revision ? "已同步到服务器" : "自动同步到服务器";
}

// Project only user settings and icons. Read old files without copying media forward.
export const userFormat = "CueSky.user.v3";
export const legacyFormat = "CueSky.user.v2";

export const userLimit = 160 * 1024 ** 2;
const image = /^image\/(png|jpeg|webp|gif);base64,/;
const audio = /^audio\/(mpeg|mp4|x-m4a|flac|x-flac|wav|x-wav|ogg|aac|webm);base64,/;
export function decodeFile(data, thumbnail = false, sound = false) {
  check(typeof data === "string" && data.startsWith("data:"));
  const match = (sound ? audio : image).exec(data.slice(5, 64));
  check(match && (!thumbnail || match[1] === "png"));
  const code = data.slice(5 + match[0].length);
  const max = (sound ? 100 : 48) * 1024 ** 2;
  check(code.length > 0 && code.length <= Math.ceil(max / 3) * 4 && code.length % 4 === 0);
  const raw = atob(code);
  check(raw.length <= max && btoa(raw) === code);
  const has = (s, pos = 0) => raw.startsWith(s, pos);
  const magic = (...bytes) => bytes.every((byte, i) => raw.charCodeAt(i) === byte);
  const kind = match[1];
  if (sound) {
    const frame = raw.charCodeAt(0) === 255 && (raw.charCodeAt(1) & 224) === 224;
    check((kind === "mpeg" && (has("ID3") || frame)) ||
      (kind === "aac" && frame) || (["mp4", "x-m4a"].includes(kind) && has("ftyp", 4)) ||
      (["flac", "x-flac"].includes(kind) && has("fLaC")) ||
      (["wav", "x-wav"].includes(kind) && has("RIFF") && has("WAVE", 8)) ||
      (kind === "ogg" && has("OggS")) || (kind === "webm" && magic(0x1a, 0x45, 0xdf, 0xa3)));
  } else {
    check((kind === "png" && magic(137, 80, 78, 71, 13, 10, 26, 10)) ||
      (kind === "jpeg" && magic(255, 216, 255)) ||
      (kind === "webp" && has("RIFF") && has("WEBP", 8)) ||
      (kind === "gif" && (has("GIF87a") || has("GIF89a"))));
  }
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export function userDocument(d, { icons = {} } = {}) {
  const { desktop, scene } = accountProfile(d, false);
  return { format: userFormat, desktop, scene: d.config.wall?.startsWith("blob:") ? null : scene,
    icons, ...(d.musicFavorites && { musicFavorites: songIds(d.musicFavorites) }) };
}

function songIds(values) {
  return unique(array(10000, value => {
    check(/^(?:nas-[a-f0-9]{64}|[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(id(value)));
    return value;
  })(values));
}

export function parseUserDocument(json) {
  check(typeof json === "string" && json.length <= userLimit && new Blob([json]).size <= userLimit);
  const file = JSON.parse(json);
  if (file?.format === format) return { desktop: parseDesktop(json), scene: null, icons: {}, media: {} };
  const current = file?.format === userFormat;
  // Older v3 files also stored a directory. Never restore it or copy it forward.
  const hasSongs = current && Object.hasOwn(file, "musicFavorites");
  const count = record(file).length - Number(hasSongs);
  check(current ? count === 4 || (count === 5 && Array.isArray(file.members) && file.members.length <= 100)
    : file.format === legacyFormat && count === 5);
  const { icons, scene } = file;
  const media = current ? {} : file.media;
  const desktop = readDesktop(JSON.stringify({ format, desktop: file.desktop }), true);
  if (scene !== null) selectedScene(scene);
  const valid = new Set(desktop.items.filter(i => !i.icon).map(i => i.id));
  for (const [key, data] of record(icons)) {
    check(valid.has(key));
    decodeFile(data);
  }
  const albums = new Set(desktop.widgets.filter(w => w.kind === "照片").map(w => w.id));
  for (const [key, value] of record(media)) {
    if (key === "wall" || key === "mobileWall") {
      check(key !== "wall" || scene === null);
      decodeFile(value);
    } else if (key === "albums") {
      for (const [key, row] of record(value)) {
        check(albums.has(key) && record(row).length === 2);
        choice(0, 5, 15, 30, 60, 300)(row.interval);
        array(24, v => { decodeFile(v); })(row.photos);
      }
    } else if (key === "tracks") {
      const ids = new Set();
      array(1000, row => {
        const rules = { id, title: string(500), artist: string(500), album: string(500),
          lrc: string(1000000), src: v => decodeFile(v, false, true), cover: v => decodeFile(v) };
        for (const [k, v] of record(row)) {
          check(Object.hasOwn(rules, k));
          rules[k](v);
        }
        check(row.id && row.src && !ids.has(row.id));
        ids.add(row.id);
      })(value);
    } else check(false);
  }
  return { desktop, scene, icons, media,
    ...(hasSongs && { musicFavorites: songIds(file.musicFavorites) }) };
}

import { publicConfig, previewDirectory } from "./catalog.js";
import { setOpenings } from "../../web/landscape/opening-index.js";
export let previewOnly = false;
let catalog = {wallpapers: []};
export let previews = previewDirectory(catalog);
let loading;
async function loadCatalog(){
  loading ??= fetch(appPath("/catalog.json"),{cache:"no-store"}).then(r=>{
    if(!r.ok)throw Error("无法读取壁纸目录");
    return r.json();
  }).catch(e=>{loading=undefined;throw e});
  const data=await loading;
  const directory=previewDirectory(data);
  const {openings,previews: _routes,...current}=data;
  previews=directory;
  setOpenings(openings);
  catalog=current;
}
import { localCities } from "../../cities.js";
import { initialWidgets } from "../../web/layout.js";
import { appPath, appPrefix, postApi } from "../../web/appPath.js";

let stateKey = "cuesky.desktop.v1";
const oldKey = "cuesky.preview.bookmarks.v1";
const mediaPrefix = "cuesky-local:";
const slots = new Map();
const reverse = new Map();
let storage, temporary;

// On a NAS reached over LAN HTTP, getRandomValues is available even when
// randomUUID is not. These IDs are local storage keys, never credentials.
export function localId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

const bbcChinese = "https://feeds.bbci.co.uk/zhongwen/trad/rss.xml";
// Known legacy BBC links redirect twice. Keep saved widget IDs intact and
// request the final public URL without enabling redirects for arbitrary feeds.
export function feedAddress(url) {
  return url === "https://www.bbc.com/zhongwen/simp/index.xml" ||
    url === "https://feeds.bbci.co.uk/zhongwen/simp/rss.xml" ? bbcChinese : url;
}

const starterFeeds = [
  { title: "Solidot", url: "https://www.solidot.org/index.rss" },
  { title: "少数派", url: "https://sspai.com/feed" },
  { title: "BBC", url: bbcChinese },
];

export function missingStarterFeeds(feeds) {
  const existing = new Set(feeds.map((f) => feedAddress(f.url)));
  return structuredClone(starterFeeds.filter((f) => !existing.has(f.url)));
}

// Include unsubscribed sources as suggestions only. A saved empty list must
// stay empty until the user explicitly subscribes again.
export function subscriptionRows(feeds) {
  const builtin = [], custom = [];
  for (const feed of feeds) {
    const source = starterFeeds.find((s) => s.url === feedAddress(feed.url));
    (source ? builtin : custom).push({ feed, source });
  }
  const missing = missingStarterFeeds(feeds);
  for (const source of missing) builtin.push({ source });
  const order = (row) => starterFeeds.findIndex((s) => s.url === row.source.url);
  builtin.sort((a, b) => order(a) - order(b));
  return { builtin, custom, missing };
}

export function unsubscribe({ feeds, widgets }, feed) {
  return {
    feeds: feeds.filter((row) => row !== feed),
    widgets: widgets.map((w) => w.kind === "资讯聚合" && w.feed === feed.url
      ? { ...w, feed: "" } : w),
  };
}

const defaults = {
  version: 1,
  groups: ["工具", "阅读", "娱乐"],
  items: [
    ["GitHub", "https://github.com/", "工具"],
    ["高德地图", "https://www.amap.com/", "工具"],
    ["腾讯文档", "https://docs.qq.com/", "工具"],
    ["知乎", "https://www.zhihu.com/", "阅读"],
    ["豆瓣读书", "https://book.douban.com/", "阅读"],
    ["哔哩哔哩", "https://www.bilibili.com/", "娱乐"],
    ["网易云音乐", "https://music.163.com/", "娱乐"],
  ].map(([name, url, group], i) => ({
    id: "demo-" + i,
    name,
    url,
    group,
    pin: true,
  })),
  widgets: [],
  tracks: [],
  feeds: starterFeeds,
  engine: "Google",
  config: {
    city: "杭州",
    region: "浙江省 · 中国",
    lat: 30.27,
    lon: 120.16,
    landscape: true,
    weatherFx: true,
    opacity: 100,
    shade: 0,
    idleSeconds: 15,
    iconGlass: { enabled: true, transparency: 29, frost: 0.5, tone: "color" },
  },
};

// Only replace the untouched legacy samples, never a visitor's own arrangement.
let starter;
function loadStarter() {
  return starter ??= fetch(appPath("/api/desktop-starter"), { cache: "no-store" })
    .then((r) => r.status === 200 ? r.json() : null)
    .catch(() => null)
    .then((items) => {
      if (!items?.length) starter = undefined;
      return items;
    });
}

export function withStarter(state, items) {
  // Older browser profiles may predate the glass and idle controls. Inherit
  // only missing preferences, even when the icon catalogue is unavailable.
  state = {
    engine: defaults.engine,
    ...state,
    config: {
      idleSeconds: defaults.config.idleSeconds,
      iconGlass: { ...defaults.config.iconGlass },
      ...state.config,
    },
  };
  if (!Array.isArray(items) || !items.length || !Array.isArray(state.items))
    return state;
  const original = state.items.length === defaults.items.length &&
    state.items.every((item, n) => {
      const demo = defaults.items[n];
      return Object.keys(item).length === Object.keys(demo).length &&
        Object.keys(demo).every((k) => item[k] === demo[k]);
    });
  if (original && !state.grids && !state.locks && !state.widgets?.length &&
      JSON.stringify(state.groups) === JSON.stringify(defaults.groups)) {
    return {
      ...state,
      groups: [...new Set(items.map((item) => item.group))],
      items: structuredClone(items),
      // Use the layout engine's responsive placements. Never copy a saved grid.
      widgets: initialWidgets
        .filter(({ id }) => ["headlines", "player", "month"].includes(id))
        .map((widget) => ({ ...widget })),
    };
  }
  // Allow a previously edited desktop to inherit matching artwork, without
  // re-adding deleted entries or changing any user-entered address.
  const byURL = new Map(items.filter(i => i.url && i.icon).map(i => [i.url, i.icon]));
  return { ...state, items: state.items.map(item => {
    if (item.icon || item.serviceIcon || !byURL.has(item.url) ||
        !defaults.items.some(i => i.id === item.id && i.url === item.url && i.name === item.name))
      return item;
    return { ...item, icon: byURL.get(item.url) };
  }) };
}

function bookmark(input) {
  try {
    const url = new URL(input);
    return (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function legacyState() {
  const result = structuredClone(defaults);
  try {
    const old = JSON.parse(localStorage.getItem(oldKey));
    if (!Array.isArray(old?.groups) || !Array.isArray(old.items)) return result;
    result.groups = [
      ...new Set(
        old.groups.filter(
          (g) => typeof g === "string" && g && !["常用", "全部"].includes(g),
        ),
      ),
    ];
    if (!result.groups.length) result.groups = defaults.groups;
    result.items = old.items
      .filter((i) => typeof i.title === "string" && bookmark(i.url))
      .map((i, n) => ({
        id: "import-" + n,
        url: i.url,
        name: i.title,
        group: result.groups.includes(i.group) ? i.group : result.groups[0],
        pin: i.group === "常用",
      }));
    if (["百度", "Bing", "Google", "站内"].includes(old.engine))
      result.engine = old.engine;
  } catch {}
  return result;
}

function savedState() {
  try {
    return (
      JSON.parse(localStorage.getItem(stateKey)) ?? temporary ?? (stateKey === "cuesky.desktop.v1" ? legacyState() : structuredClone(defaults))
    );
  } catch {
    return temporary ?? (stateKey === "cuesky.desktop.v1" ? legacyState() : structuredClone(defaults));
  }
}

function openMedia(name) {
  return new Promise((ok, fail) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("files");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}
function mediaFile(db, ref, value) {
  return new Promise((ok, fail) => {
    const tx = db.transaction("files", value ? "readwrite" : "readonly");
    const store = tx.objectStore("files");
    const r = value ? store.put(value, ref) : store.get(ref);
    tx.oncomplete = () => ok(value || r.result);
    tx.onerror = () => fail(tx.error);
    tx.onabort = () => fail(tx.error);
  });
}

// Earlier builds kept blobs in one database. Only migrate references already
// attached to this member's local desktop, before merging any remote content.
let legacyMedia;
const previousRefs = new Set();
function rememberFiles(state) {
  for (const track of state.tracks || []) {
    previousRefs.add(track.src);
    previousRefs.add(track.cover);
  }
  for (const item of state.items || []) previousRefs.add(item.icon);
  for (const widget of state.widgets || []) {
    for (const photo of widget.photos || []) previousRefs.add(photo.src || photo);
  }
  previousRefs.add(state.config?.wall);
  previousRefs.add(state.config?.mobileWall);
}
async function getMedia(ref, value) {
  if (slots.has(ref)) return slots.get(ref);
  const pending = (async () => {
    const db = await mediaStore();
    let blob = await mediaFile(db, ref, value);
    if (!blob && accountId && accountId !== "owner" && previousRefs.has(ref)) {
      const old = await (legacyMedia ??= openMedia("cuesky.media"));
      blob = await mediaFile(old, ref);
      if (blob) await mediaFile(db, ref, blob).catch(()=>{});
    }
    // A missing local thumbnail may be refilled from this account below.
    // Only cache a successful read, never the empty result of an evicted file.
    if (!blob) { slots.delete(ref); return ""; }
    const url = URL.createObjectURL(blob);
    reverse.set(url, ref);
    return url;
  })().catch((error) => {
    slots.delete(ref);
    throw error;
  });
  slots.set(ref, pending);
  return pending;
}

async function restoreMedia(value) {
  if (typeof value === "string" && value.startsWith(mediaPrefix))
    return getMedia(value).catch(() => "");
  if (Array.isArray(value)) return Promise.all(value.map(restoreMedia));
  if (value && typeof value === "object")
    return Object.fromEntries(
      await Promise.all(
        Object.entries(value).map(async ([key, entry]) => [
          key,
          await restoreMedia(entry),
        ]),
      ),
    );
  return value;
}

export const isAlbumImage = url => reverse.get(url)?.startsWith(mediaPrefix + "album:") === true;
async function addImage(body, album = false) {
  if (
    !(body instanceof Blob) ||
    body.size > 48 * 1024 ** 2 ||
    !/^image\/(png|jpeg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon)$/.test(
      body.type,
    )
  )
    throw Error("请选择 48 MB 以内的图片");
  let key = localId();
  if (album) {
    if (!/^image\/(?:png|jpeg|webp|gif)$/.test(body.type)) throw Error("图片格式不支持");
    // Scope deduplication to this browser's album storage.
    if (globalThis.crypto.subtle) {
      const hash = await crypto.subtle.digest("SHA-256", await body.arrayBuffer());
      key = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,"0")).join("");
    }
    key = "album:" + key;
  }
  const path = await getMedia(mediaPrefix + key, body);
  const image = new Image();
  image.src = path;
  await image.decode();
  return {
    path,
    size: { path, width: image.naturalWidth, height: image.naturalHeight },
  };
}

async function weather(params, signal) {
  const response = await fetch(appPath("/api/weather?") + params.toString(), { signal });
  if (!response.ok)
    throw Object.assign(Error("城市天气暂未获取"), {
      status: response.status,
      reason: response.headers.get("X-CueSky-Weather"),
      retryAfter: Number(response.headers.get("Retry-After")) * 1000,
    });
  const data = await response.json();
  if (data.source !== "met-norway") throw Error("城市天气数据无效");
  return data;
}

// A package change replaces only the scene catalogue. Keep the editor,
// local media, and unsaved appearance controls alive.
export async function refreshCatalogue() {
  loading = undefined;
  await loadCatalog();
  const current = savedState();
  const wall = current.config?.wall;
  let version;
  if (wall?.startsWith("/api/files/") && !catalog.wallpapers.some(w => w.wall === wall)) {
    const config = {...current.config};
    delete config.wall;
    delete config.wallSky;
    delete config.wallSize;
    const saved = await demoApi("state", {...current, config}, "PUT");
    version = saved.version;
  }
  return {catalog, version};
}

export function sceneTitle(wall) {
  if (!wall) return catalog.title ?? "内置壁纸";
  return (
    catalog.wallpapers.find((scene) => scene.wall === wall)?.title ??
    "自定义壁纸"
  );
}

export async function demoApi(route, body, method=body===undefined?"GET":"POST", signal) {
  signal?.throwIfAborted();
  const url = new URL(route, "https://preview.invalid/");
  switch (url.pathname.slice(1)) {
    case "state": {
      if (method === "GET") return loadDesktop();
      if (savedState().version !== body.version)
        throw Error("布局已在另一个标签页保存，请刷新");
      if (accountId) {
        if(!matchesState(body)) throw Error("账号已切换，请刷新");
        if (!canSync(body)) {
          // A paused edit is local. Never treat the server's copy as its merge base.
          const pending = body._sync ?? { revision: 0 };
          return storeProfile(body,{...pending,dirty:true,compare:true,checkpoint:true});
        }
        portable(body);
        return storeProfile(body,{...body._sync,dirty:true});
      }
      return {version:storeProfile(body,undefined).version};
    }
    case "weather":
      return weather(url.searchParams, signal);
    case "cities":
      return { cities: localCities(url.searchParams.get("q")) };
    case "image":
      return addImage(body, url.searchParams.get("purpose") === "photo");
    case "audio":
      if (!(body instanceof Blob) || body.size > 100 * 1024 ** 2)
        throw Error("请选择 100 MB 以内的音频");
      {
        const id = localId();
        const src = await getMedia(mediaPrefix + id, body);
        return { id, src, url: src, title: body.name?.replace(/\.[^.]+$/, "") };
      }
    case "ip": {
      const result = await fetch(appPath("/api/ip"), { cache: "no-store", redirect: "error", signal });
      const data = await result.json().catch(() => ({}));
      if (!result.ok) throw Error(data.error || "无法读取连接地址");
      const {ip} = data;
      if (typeof ip !== "string" || !ip) throw Error("无地址");
      return {ip};
    }
    case "news": {
      const source = url.searchParams.get("source");
      if (!source || source.length > 2048)
        throw Error("请填写有效的公开 HTTPS 订阅地址");
      // Keep subscription URLs out of the request path and access logs.
      const response = await fetch(appPath("/api/news"), {
        headers: { "X-CueSky-Feed": encodeURIComponent(feedAddress(source)) },
        cache: "no-store",
        redirect: "error",
        signal,
      });
      const result = await response.json();
      if (!response.ok || !Array.isArray(result))
        throw Error(result?.error || "暂时无法读取资讯");
      return result;
    }
    case "icon":
      throw Error("公开预览可使用内置图标或从本机上传");
    default:
      throw Error("此功能需要个人站服务");
  }
}

import { portable, publicLink as portableLink, restoreDesktop, validateProfile, mergeProfile,
  userDocument, userFormat, parseUserDocument, decodeFile, backupLimit, userLimit } from "../../web/desktopBackup.js";
import { sha256 } from "@noble/hashes/sha2.js";

const fingerprint = str => Array.from(sha256(new TextEncoder().encode(str)),
  byte => byte.toString(16).padStart(2, "0")).join("");
const actor = remote => remote?.user?.id ||
  (remote?.owner && (remote.identityOnly || Number.isSafeInteger(remote.revision)) ? "owner" : "");
const matchesState = d => accountId === "owner" ? d.ownerDesktop && !d.profileId : d.profileId === accountId;
function mediaStore() {
  const scope = accountId || (stateKey === "cuesky.owner.v1" ? "owner" : "");
  return storage ??= openMedia("cuesky.media" + (scope ? "." + scope : ""));
}


let accountId = "";
const desktopPath = "/api/profile/desktop";
// Opt-in is not an account property, backup field or synced setting. Changing
// browser, gateway mount, account or scope of processing requires a new choice.
const modeKey = () => `cuesky.sync.v2:${appPrefix}:${accountId}`;
export function desktopMode() {
  if (!accountId) return;
  try {
    const mode = localStorage.getItem(modeKey());
    if (mode === "enabled" || mode === "local") return mode;
  } catch { /* unavailable storage cannot grant permission */ }
  return "ask";
}
export function chooseDesktopMode(state, mode) {
  if (!accountId || !matchesState(state) || !["enabled", "local"].includes(mode) ||
      state.syncMode !== desktopMode() || savedState().version !== state.version)
    throw Error("桌面或账号已改变，请刷新后再选择");
  try { localStorage.setItem(modeKey(), mode); }
  catch { throw Error("无法保存同步选择，请检查浏览器存储"); }
}
const canSync = state => state.syncMode === "enabled" && desktopMode() === "enabled" && matchesState(state);
async function remoteDesktop(sync, body, beforeSend) {
  const signal = AbortSignal.timeout(15000);
  const response = body ? await postApi(desktopPath, body, { signal, beforeSend })
    : await fetch(appPath(desktopPath), {
      cache: "no-store", redirect: "error", signal,
      headers: sync ? {"X-CueSky-Version": sync.identity ? "identity" : accountId + "." + sync.revision} : {},
    });
  if (!response.ok) throw Object.assign(Error("同步未完成"),{status:response.status});
  return response.json();
}
function writeCache(state) {
  const json = JSON.stringify(state,(_,v)=>reverse.get(v)??v);
  try { localStorage.setItem(stateKey,json); }
  catch { throw Error("浏览器没有保存空间，请导出备份"); }
  temporary=JSON.parse(json);
}
const thumbnails = new Map();
async function thumbnail(url) {
  if (thumbnails.has(url)) return thumbnails.get(url);
  if (!reverse.has(url)) throw Error("图标未保存在当前账号");
  const img = new Image();
  img.src = url;
  await img.decode();
  const scale = Math.min(1, 96 / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  const png = canvas.toDataURL("image/png");
  thumbnails.set(url, png);
  return png;
}
function asBlob(data, sound = false) {
  return new Blob([decodeFile(data, false, sound)], { type: data.slice(5, data.indexOf(";")) });
}
// A fallback is presentation, not a new selection. Keep the account choice
// until the user actually switches (including an explicit built-in "").
function preserveSelection(d, doc) {
  const sync = d._sync;
  if (doc.scene !== null && sync && Object.hasOwn(sync, "fallback") &&
      (d.config.wall ?? null) === sync.fallback) doc.scene = sync.base.scene;
  return doc;
}
async function accountDocument(d) {
  const doc = preserveSelection(d, portable(d));
  const icons = {};
  let size = new Blob([JSON.stringify(doc)]).size;
  for (const { id, icon } of d.items) {
    if (!icon?.startsWith("blob:")) continue;
    icons[id] = await thumbnail(icon);
    size += icons[id].length;
    if (size > backupLimit) throw Error("桌面及图标超过同步上限");
  }
  return validateProfile({ ...doc, icons });
}
// Keep only fingerprints for three-way comparison in localStorage. The
// original and the restored images live in this identity's IndexedDB.
function synced(doc, revision, state) {
  const { icons, ...base } = doc;
  const hashes = icons && Object.fromEntries(Object.entries(icons).map(([k, v]) => [k, fingerprint(v)]));
  return { revision, base, hashes,
    ...(missingScene(doc.scene) && { fallback: state.config.wall ?? null }) };
}
function unchangedDesktop(state, sync) {
  if (JSON.stringify(state._sync) !== JSON.stringify(sync)) return false;
  const files = new Set(state.items.filter(i => i.icon?.startsWith("blob:")).map(i => i.id));
  return Object.keys(sync.hashes ?? {}).every(id => files.has(id));
}
function commonBase(sync, local, remote) {
  if (!sync.hashes) return sync.base;
  const icons = Object.fromEntries(Object.entries(sync.hashes).map(([key, hash]) => {
    const previous = [local.icons?.[key], remote.icons?.[key]].find(v => v && fingerprint(v) === hash);
    // A differing digest is a sentinel, never valid media in the merge result.
    return [key, previous ?? hash];
  }));
  return { ...sync.base, icons };
}
async function applyDoc(doc, local) {
  const { desktop, scene, icons } = validateProfile(doc);
  const updated = restoreDesktop(desktop, local);
  for (const p of local.searchProviders ?? []) {
    if (portableLink(p.template) || updated.searchProviders?.some(v => v.name === p.name)) continue;
    (updated.searchProviders ??= []).push(p);
    if (local.engine === p.name) updated.engine = p.name;
  }
  for (const item of updated.items) {
    const old = local.items.find(i => i.id === item.id);
    if (old?.lan) item.lan = old.lan;
    if (!item.url && old?.url && !portableLink(old.url)) item.url = old.url;
    if (icons?.[item.id]) {
      const data = icons[item.id];
      if (old?.icon?.startsWith("blob:") && await thumbnail(old.icon) === data) {
        item.icon = old.icon; // Keep the original, not a thumbnail of it.
      } else {
        item.icon = await getMedia(mediaPrefix + "icon:" + fingerprint(data), asBlob(data));
        thumbnails.set(item.icon, data);
      }
    } else if (icons && item.icon?.startsWith("blob:")) delete item.icon;
  }
  if ((scene && catalog.wallpapers.some(w => w.wall === scene)) ||
      (!scene && !local.config.wall?.startsWith("blob:"))) {
    delete updated.config.wallSky;
    delete updated.config.wallSize;
    updated.config.wall = scene;
  }
  return { ...local, ...updated, config: publicConfig(updated.config, catalog) };
}
function storeProfile(data,sync) {
  const config={...data.config};
  delete config.alpine;
  delete config.wallpapers;
  delete config.title;
  delete config.openings;
  delete config.previews;
  if (config.wall?.startsWith("/api/files/")) delete config.wallSky;
  const saved={...data,config,syncMode:undefined,features:undefined,version:data.version+1,_sync:sync};
  writeCache(saved);
  return {...data,version:saved.version,_sync:sync};
}

async function loadDesktop() {
  const [,items,host] = await Promise.all([loadCatalog(),loadStarter(),
    fetch(appPath("/api/runtime"),{cache:"no-store"}).then(r=>r.ok?r.json():null).catch(()=>null)]);
  previewOnly = host?.previewOnly === true;
  // A failed identity request is not a guest login. Do not load another desktop.
  const identify = () => remoteDesktop({ identity: true });
  let remote = previewOnly ? null : host?.accounts ? await identify() : await identify().catch(()=>null);
  const key = previewOnly ? "cuesky.demo.v1" : remote?.user?.id ? "cuesky.profile.v1." + remote.user.id :
    remote?.owner ? "cuesky.owner.v1" : "cuesky.desktop.v1";
  if (key !== stateKey) {
    stateKey = key;
    temporary = storage = undefined;
    previousRefs.clear(); slots.clear(); reverse.clear(); thumbnails.clear();
  }
  accountId = actor(remote);
  const mode = desktopMode();
  if (mode === "enabled") {
    remote = await remoteDesktop();
    if (actor(remote) !== accountId || desktopMode() !== mode) throw Error("账号或同步选择已改变，请刷新");
  }
  const stored=savedState();
  if (stored.profileId && stored.profileId === accountId) rememberFiles(stored);
  // An explicit empty list may be intentional, even on a synced desktop.
  stored.feeds ??= structuredClone(starterFeeds);
  const state=await restoreMedia(stored.profileId || stored.ownerDesktop ? stored : withStarter(stored,items));
  // Use the approved Pages default only for a fresh or withdrawn selection.
  // An explicit empty wall is a visitor's choice of the built-in scene.
  state.config=publicConfig(state.config,catalog);
  if (previewOnly && previews.home && !Object.hasOwn(state.config,"wall"))
    state.config=publicConfig({...state.config,wall:previews.home},catalog);
  if (remote?.owner) state.ownerDesktop=true;
  state.syncMode = mode;
  if (!accountId) { delete state._sync; return state; }
  if (remote.user) state.profileId = accountId;
  if (mode !== "enabled") return state;
  if (state._sync?.dirty) {
    if (!state._sync.base) state._sync.base = portable(state);
    return state;
  }
  const legacyOwner = accountId === "owner" && !stored._sync && (stored.ownerDesktop || stored.version > 1);
  const oldIcons = !stored._sync?.hashes && state.items.some(i => i.icon?.startsWith("blob:"));
  if (legacyOwner || oldIcons || (!remote.doc && stored._sync?.revision)) {
    // Never overwrite an unversioned local desktop or a newly empty account.
    // Keep both sides until the user resolves differing initial copies.
    const sync = state._sync ?? { base: portable(state), revision: 0 };
    const compare = legacyOwner || (oldIcons && !!remote.doc?.icons) || remote.revision !== sync.revision;
    const migration = { ...sync, dirty: true, compare: !!compare, checkpoint: true };
    // Do not make a local-only owner wait for IndexedDB to see their desktop.
    // Snapshot it during the first sync, before any network write.
    return { ...state, _sync: migration };
  }
  if (remote.doc) {
    // A read in another tab must not bump this tab's optimistic edit version.
    // Also compare the full base and icon digests: a restored DB may reuse a revision.
    if (unchangedDesktop(state, synced(remote.doc, remote.revision, state))) return state;
    const updated = await applyDoc(remote.doc, state);
    if (!canSync(state) || savedState().version !== state.version) throw Error("另一个标签页已保存修改，请刷新");
    return storeProfile(updated, synced(remote.doc, remote.revision, updated));
  }
  state._sync = { base: portable(state), revision: 0 };
  return state;
}

let checking = false;
export async function syncDesktop(state, choice, ready = () => true) {
  if (!accountId || !canSync(state) || !state._sync || checking) return;
  checking = true;
  const stale = () => !canSync(state) || savedState().version !== state.version;
  try {
    if (stale()) return { notice: "此浏览器的其他标签页已保存修改，请刷新" };
    const sync = state._sync;
    if (sync.checkpoint) {
      const json = await exportUserBackup(state, { routes: true });
      if (stale() || !ready()) return;
      await saveVersion("首次同步前 · 本机桌面与图标", json);
      if (stale() || !ready()) return;
      // Persist the marker before a retry or conflict so waiting does not
      // rotate a user's ten versions every time the network is checked.
      return {state: storeProfile(state, { ...sync, checkpoint: false }), notice: ""};
    }
    const remote = await remoteDesktop(sync.compare ? null : sync);
    if (actor(remote) !== accountId) { location.reload(); return; }
    if (stale() || !ready()) return;
    let updated = state, revision = remote.revision, base = remote.doc;
    let write = sync.dirty, merged;
    if (revision !== sync.revision || (sync.compare && remote.doc)) {
      if (!remote.doc) {
        if (!choice?.local || choice.revision !== 0)
          return { notice: "账号桌面为空，已保留本机修改。是否重新上传？", conflict: 0 };
        write = true;
      } else if (!sync.dirty) updated = await applyDoc(remote.doc, state);
      else {
        const local = await accountDocument(state);
        try {
          if (sync.compare && JSON.stringify(local) !== JSON.stringify(remote.doc)) throw Error();
          merged = sync.compare ? local : mergeProfile(commonBase(sync, local, remote.doc), local, remote.doc);
        } catch {
          if (!choice || choice.revision !== revision)
            return { notice: "本机与账号桌面不同。两份均已保留，请选择。", conflict: revision };
          const json = choice.local ? encodeBackup({ format: userFormat, desktop: remote.doc.desktop,
            scene: remote.doc.scene, icons: remote.doc.icons ?? {}, media: {} }) :
            await exportUserBackup(state, { routes: true, personal: true });
          await saveVersion("同步冲突前 · " + (choice.local ? "账号" : "本机"), json);
          merged = choice.local ? local : remote.doc;
        }
        write = JSON.stringify(merged) !== JSON.stringify(remote.doc);
        updated = await applyDoc(merged, state);
      }
    } else if (!sync.dirty) return { notice: "" };
    if (write) {
      base = merged ?? await accountDocument(updated);
      if (stale() || !ready()) return;
      const ack = await remoteDesktop(null, { id: accountId, revision, doc: base }, () => !stale() && ready());
      if (stale()) return;
      const read = await remoteDesktop();
      if (actor(read) !== accountId || ack.revision !== revision + 1 || read.revision !== ack.revision ||
          JSON.stringify(read.doc) !== JSON.stringify(base))
        return { notice: "账号回读未确认，已保留本机修改" };
      revision = read.revision;
    }
    if (stale() || !ready()) return;
    return { state: storeProfile(updated, synced(base, revision, updated)), notice: "" };
  } catch (error) {
    if (error.status === 401) { location.reload(); return; }
    return { notice: error.status === 400 || !error.status && !(error instanceof TypeError) && error.name !== "TimeoutError"
      ? "暂未同步，请检查桌面、图标大小和本机存储。已保留本机修改" : "暂未同步，连接恢复后自动重试" };
  } finally { checking = false; }
}

// External backups are not sync payloads. Only explicit local selections can
// add private addresses or personal files. No URL from a file is fetched.
function encodeBackup(doc) {
  const checksum = fingerprint(JSON.stringify(doc));
  const json = JSON.stringify({ ...doc, checksum });
  if (new Blob([json]).size > userLimit) throw Error("备份超过 160 MB，请减少所选媒体");
  return json;
}
export function readUserBackup(json) {
  if (typeof json !== "string" || json.length > userLimit) throw Error("备份过大");
  const file = JSON.parse(json);
  if (file?.format !== userFormat) return parseUserDocument(json);
  const { checksum, ...doc } = file;
  const text = JSON.stringify(doc);
  if (fingerprint(text) !== checksum) throw Error("备份校验失败");
  return parseUserDocument(text);
}
export async function exportUserBackup(d, { routes = false, personal = false } = {}) {
  let remaining = userLimit;
  async function embedded(url, icon = false) {
    const ref = reverse.get(url);
    const file = ref && await mediaFile(await mediaStore(), ref);
    if (!(file instanceof Blob)) throw Error("找不到本机媒体");
    if (icon && !/^image\/(png|jpeg|gif|webp)$/.test(file.type)) return thumbnail(url);
    remaining -= 4 * Math.ceil(file.size / 3);
    if (remaining < 0) throw Error("备份超过 160 MB，请减少所选媒体");
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }
  const icons = {}, media = {};
  for (const item of d.items)
    if (item.icon?.startsWith("blob:")) icons[item.id] = await embedded(item.icon, true);
  if (personal) {
    for (const key of ["wall", "mobileWall"])
      if (d.config[key]?.startsWith("blob:")) media[key] = await embedded(d.config[key]);
    media.albums = {};
    for (const w of d.widgets) {
      if (w.kind !== "照片") continue;
      const photos = [];
      for (const photo of w.photos ?? []) photos.push(await embedded(photo));
      media.albums[w.id] = { photos, interval: w.photoInterval ?? 15 };
    }
    media.tracks = [];
    for (const { id, title, artist, album, lrc, src, cover } of d.tracks ?? []) {
      if (!src?.startsWith("blob:")) continue;
      media.tracks.push({ id, title, artist, album, lrc, src: await embedded(src),
        ...(cover && { cover: await embedded(cover) }) });
    }
  }
  const doc = preserveSelection(d, userDocument(d, { routes, icons, media }));
  // An unreadable export must never be reported as a successful checkpoint.
  parseUserDocument(JSON.stringify(doc));
  return encodeBackup(doc);
}
export const missingScene = scene => !!scene && !catalog.wallpapers.some(w => w.wall === scene);
export async function restoreUserBackup({ desktop, scene, icons, media }, current) {
  const next = restoreDesktop(desktop, current);
  for (const item of next.items) {
    const old = current.items.find(i => i.id === item.id);
    if (icons[item.id]) item.icon = (await addImage(asBlob(icons[item.id]))).path;
    if (!item.url && old?.url && !portableLink(old.url)) item.url = old.url;
    if (!Object.hasOwn(item, "lan") && old?.lan && old.url === item.url) item.lan = old.lan;
  }
  if (scene !== null && !missingScene(scene)) {
    const row = catalog.wallpapers.find(w => scene && w.wall === scene);
    Object.assign(next.config, { wall: scene, wallSky: row?.wallSky, wallSize: row?.wallSize });
  }
  for (const key of ["wall", "mobileWall"]) {
    if (!media[key]) continue;
    const { path, size } = await addImage(asBlob(media[key]));
    Object.assign(next.config, { [key]: path, [key+"Size"]: size, [key+"Sky"]: undefined });
  }
  for (const w of next.widgets) {
    const album = media.albums?.[w.id];
    if (!album) continue;
    w.photos = [];
    w.photoInterval = album.interval;
    for (const data of album.photos) w.photos.push((await addImage(asBlob(data), true)).path);
  }
  if (media.tracks) {
    next.tracks = [];
    for (const { src, cover, ...track } of media.tracks) {
      const url = await getMedia(mediaPrefix + localId(), asBlob(src, true));
      next.tracks.push({ ...track, src: url, url, ...(cover && { cover: (await addImage(asBlob(cover))).path }) });
    }
  }
  return next;
}

// Named versions are local checkpoints, not off-device backups. Store their
// bytes outside localStorage so they cannot crowd out the live desktop.
const versionScope = () => accountId || (stateKey === "cuesky.owner.v1" ? "owner" : previewOnly ? "demo" : "local");
async function versions(change) {
  const scope = versionScope();
  const db = await openMedia("cuesky.versions.v2." + scope);
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("files", "readwrite");
      const store = tx.objectStore("files");
      const request = store.get("list");
      let rows;
      tx.onabort = () => reject(tx.error ?? Error("本机版本保存失败"));
      tx.oncomplete = () => resolve(rows);
      request.onsuccess = () => {
        try {
          rows = request.result;
          if (!rows) {
            const legacy = JSON.parse(localStorage.getItem("cuesky.versions.v1." + (scope === "demo" ? "local" : scope)) || "[]");
            rows = legacy.slice(0, 10).map(({ at, name, json }) => {
              const key = localId();
              store.put(json, key);
              return { at, name, key };
            });
          }
          if (change) rows = change(rows, store);
          if (change || !request.result) store.put(rows, "list");
        } catch { tx.abort(); }
      };
    });
  } finally { db.close(); }
}
export const listVersions = () => versions();
export async function versionFile(key) {
  const db = await openMedia("cuesky.versions.v2." + versionScope());
  try { return await mediaFile(db, key); } finally { db.close(); }
}
export function saveVersion(name, json) {
  return versions((rows, store) => {
    const key = localId();
    store.put(json, key);
    rows.unshift({ key, name, at: Date.now() });
    while (rows.length > 10) store.delete(rows.pop().key);
    return rows;
  });
}
export function deleteVersion(key) {
  return versions((rows, store) => {
    store.delete(key);
    return rows.filter(r => r.key !== key);
  });
}

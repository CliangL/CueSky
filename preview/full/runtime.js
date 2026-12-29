import { readEffects } from "../../web/landscape/scene-effects.js";
import { publicConfig, previewDirectory } from "./catalog.js";
import { setOpenings } from "../../web/landscape/opening-index.js";
export let previewOnly = false;
export let catalogMarker;
let catalog = {wallpapers: []};
export let previews = previewDirectory(catalog);
let loading;
async function loadCatalog(){
  loading ??= fetch(appPath("/catalog.json"),{cache:"no-store"}).then(r=>{
    if (!r.ok) throw Object.assign(Error(r.statusText), {status:r.status});
    catalogMarker = r.headers?.get?.("X-CueSky-Library");
    return r.json();
  }).catch(cause => {
    loading = undefined;
    throw Object.assign(Error("无法读取壁纸目录", {cause}), {catalog:true, status:cause.status});
  });
  const data=readEffects(await loading);
  const directory=previewDirectory(data);
  const {openings,previews: _routes,...current}=data;
  previews=directory;
  setOpenings(openings);
  catalog=current;
}
import { localCities } from "../../cities.js";
import { initialWidgets } from "../../web/layout.js";
import { appPath, postApi } from "../../web/appPath.js";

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

import { initialFeeds, feedAddress } from "../../web/subscriptions.js";
export { feedAddress, missingStarterFeeds, subscriptionRows, unsubscribe } from "../../web/subscriptions.js";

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
  engine: "Google",
  config: defaultPreferences,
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
    if (old?.profileId || old?.ownerDesktop || !Array.isArray(old?.groups) || !Array.isArray(old.items)) return result;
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
  let cached;
  try { cached = JSON.parse(localStorage.getItem(stateKey)); } catch {}
  const state = cached ?? temporary ?? (stateKey === "cuesky.desktop.v1" ? legacyState() : structuredClone(defaults));
  // Never adopt or overwrite a private desktop saved under the wrong key.
  if (state.profileId || (!ownerSession() && (state.ownerDesktop || state._sync)))
    throw Error("本机桌面与当前登录状态不符，请刷新");
  return { ...state, feeds: initialFeeds(state) };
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

async function getMedia(ref, value) {
  if (slots.has(ref)) return slots.get(ref);
  const pending = (async () => {
    const db = await mediaStore();
    const blob = await mediaFile(db, ref, value);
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
  if (!["met-norway", "open-meteo"].includes(data.source)) throw Error("城市天气数据无效");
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
      if (!matchesState(body)) throw Error("登录状态已改变，请刷新");
      if (ownerSession()) {
        if (!body._sync) throw Error("请重新打开账号桌面");
        accountProfile(body);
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

import { defaultPreferences, accountProfile, publicLink as portableLink, restoreDesktop, validateProfile, mergeProfile,
  userDocument, userFormat, legacyFormat, parseUserDocument, decodeFile, backupLimit, userLimit } from "../../web/desktopBackup.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { clearLegacyDesktop } from "../../web/clearLegacyDesktop.js";
import { legacyDeviceLinks } from "../../web/deviceLinks.js";

const fingerprint = str => Array.from(sha256(new TextEncoder().encode(str)),
  byte => byte.toString(16).padStart(2, "0")).join("");
// Also runs on the login page. Use the existing digest on HTTP LAN installs.
const cleanup = clearLegacyDesktop(fingerprint).catch(() => {});
const isOwner = remote => remote?.owner === true && !remote.user && Number.isSafeInteger(remote.revision);
const ownerSession = () => stateKey === "cuesky.owner.v1";
const matchesState = d => !d.profileId && !!d.ownerDesktop === ownerSession();
function mediaStore() {
  return storage ??= openMedia(ownerSession() ? "cuesky.media.owner" : "cuesky.media");
}

const desktopPath = "/api/profile/desktop";
const canSync = state => ownerSession() && matchesState(state);
async function remoteDesktop(sync, body, beforeSend) {
  const signal = AbortSignal.timeout(15000);
  const response = body ? await postApi(desktopPath, body, { signal, beforeSend })
    : await fetch(appPath(desktopPath), {
      cache: "no-store", redirect: "error", signal,
      headers: sync ? { "X-CueSky-Version": "owner." + sync.revision +
        (sync.base && /^[a-f0-9]{64}$/.test(sync.baseHash) ? "." + sync.baseHash : "") } : {},
    });
  if (!response.ok) throw Object.assign(Error("同步未完成"),{status:response.status});
  if (!body && !sync && response.status === 204) return null;
  const result = await response.json();
  if (!body && isOwner(result)) result.baseHash = response.headers.get("X-CueSky-Base");
  return result;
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
  if (sync && Object.hasOwn(sync, "mobileFallback") &&
      (d.config.mobileScene ?? "") === sync.mobileFallback)
    doc.desktop.config.mobileScene = sync.base.desktop.config.mobileScene;
  return doc;
}
async function accountDocument(d) {
  const doc = preserveSelection(d, accountProfile(d));
  const icons = {};
  let size = new Blob([JSON.stringify(doc)]).size;
  for (const { id, icon } of d.items) {
    if (!icon?.startsWith("blob:")) continue;
    icons[id] = await thumbnail(icon);
    size += icons[id].length;
    if (size > backupLimit) throw Error("桌面及图标超过同步上限");
  }
  return validateProfile({ ...doc, icons }, true);
}
// Keep only fingerprints for three-way comparison in localStorage. The
// original and the restored images live in this identity's IndexedDB.
function synced(doc, revision, state, baseHash) {
  const { icons, ...base } = doc;
  const hashes = icons && Object.fromEntries(Object.entries(icons).map(([k, v]) => [k, fingerprint(v)]));
  return { revision, base, hashes, baseHash,
    ...(missingScene(doc.scene) && { fallback: state.config.wall ?? null }),
    ...(missingMobileScene(doc.desktop.config.mobileScene) && { mobileFallback: state.config.mobileScene ?? "" }) };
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
  const { desktop, scene, icons } = validateProfile(doc, true);
  const updated = restoreDesktop(desktop, local);
  restorePhoneChoice(desktop, updated.config, local.config);
  for (const p of doc.routes ? [] : local.searchProviders ?? []) {
    if (portableLink(p.template) || updated.searchProviders?.some(v => v.name === p.name)) continue;
    (updated.searchProviders ??= []).push(p);
    if (local.engine === p.name) updated.engine = p.name;
  }
  for (const item of updated.items) {
    const old = local.items.find(i => i.id === item.id);
    if (!doc.routes && old?.lan) item.lan = old.lan;
    if (!doc.routes && !item.url && old?.url && !portableLink(old.url)) item.url = old.url;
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
  const saved={...data,config,features:undefined,version:data.version+1,_sync:sync};
  writeCache(saved);
  return {...data,version:saved.version,_sync:sync};
}

async function loadDesktop() {
  const [,items,host] = await Promise.all([loadCatalog(),loadStarter(),
    fetch(appPath("/api/runtime"),{cache:"no-store"}).then(r=>r.ok?r.json():null).catch(()=>null)]);
  previewOnly = host?.previewOnly === true;
  // A failed identity request is not a guest login. Do not load another desktop.
  const remote = previewOnly || host?.accounts === false ? null : await remoteDesktop().catch(error => {
    if (!host && error.status === 404) return null; // account-free static export
    throw error;
  });
  if ((host?.accounts && !previewOnly && remote?.user !== null) || remote?.user ||
      (remote?.owner && !isOwner(remote)))
    throw Error("无法确认当前账号，请刷新");
  const key = previewOnly ? "cuesky.demo.v1" : isOwner(remote) ? "cuesky.owner.v1" : "cuesky.desktop.v1";
  if (key !== stateKey) {
    stateKey = key;
    temporary = storage = undefined;
    slots.clear(); reverse.clear(); thumbnails.clear();
  }
  const stored=savedState();
  if (!stored.musicFavorites) {
    const scope = ownerSession() ? "owner" : previewOnly ? "preview" : "guest";
    let saved;
    try { saved = JSON.parse(localStorage.getItem("cuesky.favorites." + scope)); } catch {}
    stored.musicFavorites = Array.isArray(saved) ? saved.slice(0, 10000) : [];
  }
  const state=await restoreMedia(stored.ownerDesktop ? stored : withStarter(stored,items));
  if (key !== stateKey) throw Error("登录状态已改变，请刷新");
  // Use the approved Pages default only for a fresh or withdrawn selection.
  // An explicit empty wall is a visitor's choice of the built-in scene.
  state.config=publicConfig(state.config,catalog);
  if (previewOnly && previews.home && !Object.hasOwn(state.config,"wall"))
    state.config=publicConfig({...state.config,wall:previews.home},catalog);
  if (remote?.owner) state.ownerDesktop=true;
  state.deviceLinks ??= previewOnly ? {} : legacyDeviceLinks(ownerSession());
  const importLinks = !stored.deviceLinks && Object.keys(state.deviceLinks).length > 0;
  delete state.syncMode;
  if (!ownerSession()) { delete state._sync; return state; }
  if (state._sync?.dirty) {
    if (!state._sync.base) {
      // No common ancestor: read both full copies before considering a write.
      state._sync.base = accountProfile(state);
      state._sync.compare = true;
    }
    return state;
  }
  const legacyOwner = !stored._sync && (stored.ownerDesktop || stored.version > 1);
  const oldIcons = !stored._sync?.hashes && state.items.some(i => i.icon?.startsWith("blob:"));
  const oldRoutes = stored._sync && !stored._sync.base?.routes && !remote.doc?.routes &&
    (state.items.some(i => i.lan || (i.url && !portableLink(i.url))) ||
      state.searchProviders?.some(p => !portableLink(p.template)));
  if (legacyOwner || oldIcons || oldRoutes || (!remote.doc && stored._sync?.revision)) {
    // Never overwrite an unversioned local desktop or a newly empty account.
    // Keep both sides until the user resolves differing initial copies.
    const sync = state._sync ?? { base: accountProfile(state), revision: 0 };
    const compare = legacyOwner || (oldIcons && !!remote.doc?.icons) || remote.revision !== sync.revision;
    const migration = { ...sync, dirty: true, compare: !!compare, checkpoint: true };
    // Do not make a local-only owner wait for IndexedDB to see their desktop.
    // Snapshot it during the first sync, before any network write.
    return { ...state, _sync: migration };
  }
  if (remote.doc) {
    // A read in another tab must not bump this tab's optimistic edit version.
    // Also compare the full base and icon digests: a restored DB may reuse a revision.
    const doc = validateProfile(remote.doc, true);
    if (!importLinks && unchangedDesktop(state, synced(doc, remote.revision, state, remote.baseHash))) return state;
    const updated = await applyDoc(doc, state);
    const sync = synced(doc, remote.revision, updated, remote.baseHash);
    if (importLinks) {
      // Preserve the server desktop when importing the old browser-only links.
      // A different address for the same panel requires the existing choice.
      const server = doc.desktop.deviceLinks ?? {};
      updated.deviceLinks = { ...server, ...state.deviceLinks };
      for (const [id, link] of Object.entries(state.deviceLinks)) {
        const current = server[id];
        if (current?.href === link.href && current.enabled === link.enabled) continue;
        sync.dirty = true;
        if (current) sync.compare = true;
      }
    }
    if (!canSync(state) || savedState().version !== state.version) throw Error("另一个标签页已保存修改，请刷新");
    return storeProfile(updated, sync);
  }
  state._sync = { base: accountProfile(state), revision: 0, ...(importLinks && {dirty: true}) };
  return state;
}

let checking = false;
const conflicts = new WeakMap();
export async function syncDesktop(state, choice, ready = () => true) {
  if (!canSync(state) || !state._sync || checking) return;
  checking = true;
  const stale = () => !canSync(state) || savedState().version !== state.version;
  try {
    if (stale()) return { notice: "此浏览器的其他标签页已保存修改，请刷新" };
    const sync = state._sync;
    if (sync.checkpoint) {
      const json = await exportUserBackup(state);
      if (stale() || !ready()) return;
      await saveVersion("首次同步前 · 本机桌面与图标", json);
      if (stale() || !ready()) return;
      // Persist the marker before a retry or conflict so waiting does not
      // rotate a user's ten versions every time the network is checked.
      return {state: storeProfile(state, { ...sync, checkpoint: false }), notice: ""};
    }
    const remote = await remoteDesktop(sync.compare ? null : sync);
    if (!isOwner(remote)) { location.reload(); return; }
    if (stale() || !ready()) return;
    let { revision, baseHash } = remote;
    // Old servers only compare the revision. Keep pending edits local until
    // both sides can condition a write on the same document.
    if (revision ? !/^[a-f0-9]{64}$/.test(baseHash) : baseHash !== "empty")
      return { notice: "无法核对服务器版本，已保留本机桌面" };
    if (revision && !remote.doc && (!sync.base || sync.baseHash !== baseHash || sync.revision !== revision))
      throw Error("缺少同步基线");
    if (remote.doc) remote.doc = validateProfile(remote.doc, true);
    let updated = state, base = remote.doc;
    let write = sync.dirty, merged;
    if (revision !== sync.revision || remote.doc) {
      if (!remote.doc) {
        if (!choice?.local || choice.revision !== 0)
          return { notice: "账号桌面为空，已保留本机修改。是否重新上传？", conflict: 0 };
        write = true;
      } else if (!sync.dirty) updated = await applyDoc(remote.doc, state);
      else {
        const local = await accountDocument(state);
        try {
          if (sync.compare && JSON.stringify(local) !== JSON.stringify(remote.doc)) throw Error();
          merged = sync.compare ? local : mergeProfile(commonBase(sync, local, remote.doc), local, remote.doc, true);
        } catch {
          if (!choice || choice.revision !== revision || conflicts.get(state) !== baseHash) {
            conflicts.set(state, baseHash);
            return { notice: "本机与账号桌面不同。两份均已保留，请选择。", conflict: revision };
          }
          const json = choice.local ? accountCheckpoint(remote.doc) : await exportUserBackup(state);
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
      const ack = await remoteDesktop(null, { id: "owner", revision, baseHash, doc: base }, () => !stale() && ready());
      if (stale()) return;
      const read = await remoteDesktop();
      if (!isOwner(read) || ack.revision !== revision + 1 || read.revision !== ack.revision ||
          !read.baseHash || JSON.stringify(read.doc) !== JSON.stringify(base))
        return { notice: "账号回读未确认，已保留本机修改" };
      revision = read.revision;
      baseHash = read.baseHash;
    }
    if (stale() || !ready()) return;
    return { state: storeProfile(updated, synced(base, revision, updated, baseHash)), notice: "" };
  } catch (error) {
    if (error.status === 401) { location.reload(); return; }
    return { notice: error.status === 400 || !error.status && !(error instanceof TypeError) && error.name !== "TimeoutError"
      ? "暂未同步，请检查桌面、图标大小和本机存储。已保留本机修改" : "暂未同步，连接恢复后自动重试" };
  } finally { checking = false; }
}

function accountCheckpoint({ desktop, scene, icons = {} }) {
  // Keep folder grants in the instance document only. Preserve absent fields
  // in older profiles instead of filling them with new desktop defaults.
  const widgets = desktop.widgets.map(({ photoFolders, ...widget }) => widget);
  return encodeBackup({ format: userFormat, desktop: { ...desktop, widgets }, scene, icons });
}

// Export projected settings and icons only, never installation or media files.
function encodeBackup(doc) {
  const checksum = fingerprint(JSON.stringify(doc));
  const json = JSON.stringify({ ...doc, checksum });
  if (new Blob([json]).size > userLimit) throw Error("备份超过 160 MB");
  return json;
}
export function readUserBackup(json) {
  if (typeof json !== "string" || json.length > userLimit) throw Error("备份过大");
  const file = JSON.parse(json);
  if (![userFormat, legacyFormat].includes(file?.format)) return parseUserDocument(json);
  const { checksum, ...doc } = file;
  const text = JSON.stringify(doc);
  if (fingerprint(text) !== checksum) throw Error("备份校验失败");
  return parseUserDocument(text);
}
export function cleanVersion(json) {
  const { desktop, scene, icons, musicFavorites } = readUserBackup(json);
  return encodeBackup({ format: userFormat, desktop, scene, icons, ...(musicFavorites && { musicFavorites }) });
}
export async function exportUserBackup(d) {
  if (!matchesState(d)) throw Error("登录状态已改变，请刷新");
  let remaining = userLimit;
  async function embedded(url) {
    const ref = reverse.get(url);
    const file = ref && await mediaFile(await mediaStore(), ref);
    if (!(file instanceof Blob)) throw Error("找不到本机媒体");
    if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) return thumbnail(url);
    remaining -= 4 * Math.ceil(file.size / 3);
    if (remaining < 0) throw Error("备份超过 160 MB");
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }
  const icons = {};
  for (const item of d.items)
    if (item.icon?.startsWith("blob:")) icons[item.id] = await embedded(item.icon);
  if (!matchesState(d)) throw Error("登录状态已改变，请刷新");
  const doc = preserveSelection(d, userDocument(d, { icons }));
  // An unreadable export must never be reported as a successful checkpoint.
  parseUserDocument(JSON.stringify(doc));
  return encodeBackup(doc);
}
export const missingScene = scene => !!scene && !catalog.wallpapers.some(w => w.wall === scene);
const missingMobileScene = scene => !!scene && scene !== "alpine" &&
  !catalog.wallpapers.some(w => w.wall === scene && w.wallSky?.path === scene);

function restorePhoneChoice(desktop, config, current) {
  const choice = desktop.config.mobileScene;
  if (missingMobileScene(choice) || choice === undefined) {
    config.mobileScene = current.mobileScene ?? "";
    return;
  }
  // A fixed choice or an explicit "follow desktop" replaces a local override.
  if (!desktop.deviceLinks && !choice && current.mobileWall) return;
  config.mobileWall = "";
  delete config.mobileWallSky;
  delete config.mobileWallSize;
}

async function availableFavorites(ids, current) {
  const available = new Set((current.tracks ?? []).filter(t => t.src?.startsWith("blob:")).map(t => t.id));
  if (current.ownerDesktop && ids.some(id => id.startsWith("nas-"))) {
    const response = await fetch(appPath("/api/music"), {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error("暂时无法核对曲库，已保留当前桌面");
    for (const track of (await response.json()).songs) available.add(track.id);
  }
  return ids.filter(id => available.has(id));
}

export async function restoreUserBackup({ desktop, scene, icons, media, musicFavorites }, current) {
  if (!matchesState(current)) throw Error("登录状态已改变，请刷新");
  const next = restoreDesktop(desktop, current, true);
  if (musicFavorites) next.musicFavorites = await availableFavorites(musicFavorites, current);
  for (const item of next.items) {
    if (icons[item.id]) item.icon = (await addImage(asBlob(icons[item.id]))).path;
    // Older files could omit a filtered URL. New files preserve explicit deletions.
    if (!desktop.deviceLinks) {
      const old = current.items.find(i => i.id === item.id);
      if (!item.url && old?.url && !portableLink(old.url)) item.url = old.url;
      if (!Object.hasOwn(item, "lan") && old?.lan && old.url === item.url) item.lan = old.lan;
    }
  }
  if (scene !== null && !missingScene(scene)) {
    const row = catalog.wallpapers.find(w => scene && w.wall === scene);
    Object.assign(next.config, { wall: scene, wallSky: row?.wallSky, wallSize: row?.wallSize });
  }
  restorePhoneChoice(desktop, next.config, current.config);
  // Legacy media is validated on read, never installed by restoring preferences.
  for (const w of next.widgets) {
    const album = media.albums?.[w.id];
    if (album) w.photoInterval = album.interval;
  }
  if (!matchesState(current)) throw Error("登录状态已改变，请刷新");
  return next;
}

// Named versions are local checkpoints, not off-device backups. Store their
// bytes outside localStorage so they cannot crowd out the live desktop.
const versionScope = () => ownerSession() ? "owner" : previewOnly ? "demo" : "local";
async function versions(change) {
  const scope = versionScope();
  await cleanup;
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
              const legacyList = json.includes('"members"') && Object.hasOwn(JSON.parse(json), "members");
              store.put(legacyList ? cleanVersion(json) : json, key);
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
  const scope = versionScope();
  await cleanup;
  const db = await openMedia("cuesky.versions.v2." + scope);
  try { return await mediaFile(db, key); } finally { db.close(); }
}
export function saveVersion(name, json) {
  const file = cleanVersion(json);
  return versions((rows, store) => {
    const key = localId();
    store.put(file, key);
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

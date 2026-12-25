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
    const scope = accountId || (stateKey === "cuesky.owner.v1" ? "owner" : "");
    const db = await (storage ??= openMedia("cuesky.media" + (scope ? "."+scope : "")));
    let blob = await mediaFile(db, ref, value);
    if (!blob && accountId && previousRefs.has(ref)) {
      const old = await (legacyMedia ??= openMedia("cuesky.media"));
      blob = await mediaFile(old, ref);
      if (blob) await mediaFile(db, ref, blob).catch(()=>{});
    }
    if (!blob) return "";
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
        if(body.profileId!==accountId) throw Error("账号已切换，请刷新");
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

import { portable, publicLink as portableLink, exportDesktop, restoreDesktop, validateProfile, mergeProfile } from "../../web/desktopBackup.js";

let accountId = "";
const desktopPath = "/api/profile/desktop";
async function remoteDesktop(sync, body) {
  const signal = AbortSignal.timeout(5000);
  const response = body ? await postApi(desktopPath, body, { signal })
    : await fetch(appPath(desktopPath), {
      cache: "no-store", redirect: "error", signal,
      headers: sync ? {"X-CueSky-Version": accountId + "." + sync.revision} : {},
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
function applyDoc(doc,local) {
  const { desktop,scene } = validateProfile(doc);
  const updated=restoreDesktop(desktop,local);
  updated.items=updated.items.map(item=>{
    const old=local.items.find(i=>i.id===item.id);
    return {...item,...(old?.lan && {lan:old.lan}),
      ...(!item.url && old?.url && !portableLink(old.url) && {url:old.url})};
  });
  if (scene || !local.config.wall?.startsWith("blob:")) {
    delete updated.config.wallSky;
    delete updated.config.wallSize;
    updated.config.wall=scene;
  }
  return {...local,...updated,config:publicConfig(updated.config,catalog)};
}
function storeProfile(data,sync) {
  const config={...data.config};
  delete config.alpine;
  delete config.wallpapers;
  delete config.title;
  if (config.wall?.startsWith("/api/files/")) delete config.wallSky;
  const saved={...data,config,features:undefined,version:data.version+1,_sync:sync};
  writeCache(saved);
  return {...data,version:saved.version,_sync:sync};
}

async function loadDesktop() {
  const [,items,host] = await Promise.all([loadCatalog(),loadStarter(),
    fetch(appPath("/api/runtime"),{cache:"no-store"}).then(r=>r.ok?r.json():null).catch(()=>null)]);
  previewOnly = host?.previewOnly === true;
  if (previewOnly) stateKey = "cuesky.demo.v1";
  // A failed identity request is not a guest login. Do not load another desktop.
  const remote = previewOnly ? null : host?.accounts ? await remoteDesktop() : await remoteDesktop().catch(()=>null);
  if (remote?.owner) stateKey = "cuesky.owner.v1";
  if (remote?.user?.id) {
    accountId=remote.user.id;
    stateKey="cuesky.profile.v1."+accountId;
    temporary=undefined;
  }
  const stored=savedState();
  if (accountId && stored.profileId === accountId) rememberFiles(stored);
  // An explicit empty list may be intentional, even on a synced desktop.
  stored.feeds ??= structuredClone(starterFeeds);
  const state=await restoreMedia(stored.profileId ? stored : withStarter(stored,items));
  // Use the approved Pages default only for a fresh or withdrawn selection.
  // An explicit empty wall is a visitor's choice of the built-in scene.
  state.config=publicConfig(state.config,catalog);
  if (previewOnly && previews.home && !Object.hasOwn(state.config,"wall"))
    state.config=publicConfig({...state.config,wall:previews.home},catalog);
  if (remote?.owner) state.ownerDesktop=true;
  if (!accountId) return state;
  state.profileId=accountId;
  if (state._sync?.dirty) return state;
  if (remote.doc) {
    const updated=applyDoc(remote.doc,state);
    return storeProfile(updated,{base:remote.doc,revision:remote.revision});
  }
  state._sync={base:portable(state),revision:0};
  return state;
}

let checking=false;
export async function syncDesktop(state,choice,ready=()=>true) {
  if (!accountId || checking) return;
  checking=true;
  const stale=()=>savedState().version!==state.version;
  try {
    if(stale()) return {notice:"此浏览器的其他标签页已保存修改，请刷新"};
    const sync=state._sync;
    const remote=await remoteDesktop(sync);
    if (remote.user?.id!==accountId) { location.reload();return; }
    if (stale() || !ready()) return;
    let updated=state;
    if (remote.revision!==sync.revision) {
      if (!sync.dirty) updated=applyDoc(remote.doc,state);
      else {
        try {
          const merged=mergeProfile(sync.base,portable(state),remote.doc);
          updated=applyDoc(merged,state);
        } catch {
          if (!choice || choice.revision!==remote.revision)
            return {notice:"两台设备修改了同一设置。两份桌面均已保留。",conflict:remote.revision};
          const key="cuesky.versions.v1."+accountId;
          const rows=JSON.parse(localStorage.getItem(key)||"[]");
          const snapshot=choice.local?remote.doc.desktop:state;
          localStorage.setItem(key,JSON.stringify([{at:Date.now(),name:"同步冲突前 · "+(choice.local?"账号":"本机"),json:exportDesktop(snapshot)},...rows].slice(0,10)));
          if (!choice.local) updated=applyDoc(remote.doc,state);
        }
      }
    } else if (!sync.dirty) return {notice:""};
    let revision=remote.revision,base=remote.doc;
    if (sync.dirty && (!choice || choice.local)) {
      base=portable(updated);
      revision=(await remoteDesktop(null,{id:accountId,revision,doc:base})).revision;
    }
    if (stale() || !ready()) return;
    return {state:storeProfile(updated,{revision,base}),notice:""};
  } catch (error) {
    if(error.status===401) { location.reload(); return; }
    return {notice:error.status===400?"请检查桌面格式和大小，已保留本机修改":"暂未同步，连接恢复后自动重试"};
  } finally { checking=false; }
}

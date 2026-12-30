import test from "node:test";
import assert from "node:assert/strict";
import {
  kinds,
  canAddWidget,
  defaultSize,
  cardSpan,
  widgetRegistry,
} from "../web/layout.js";
test("card catalogue retains valid sizes, repeat policy and labels", () => {
  assert.equal(kinds.length, 15);
  for (const kind of kinds) {
    const meta = widgetRegistry[kind];
    assert(meta.description && meta.icon && meta.tint);
    assert.equal(canAddWidget(kind, [{ kind }]), kind !== "音乐");
    assert(cardSpan(kind, defaultSize(kind)).w > 0);
  }
  assert.equal(canAddWidget("unknown", []), false);
});
import { layoutSnapshot, applyLayout } from "../web/layout.js";
test("layout undo never rolls back card contents", () => {
  const snap = layoutSnapshot({
    items: [{ id: 1 }],
    grids: { a: 1 },
    widgets: [{ text: "old" }],
  });
  const live = {
    items: [{ id: 1, name: "new", folder: "f" }],
    widgets: [{ text: "new" }],
    grids: {},
  };
  const after = applyLayout(live, snap);
  assert.equal(after.items[0].folder, undefined);
  assert.equal(after.widgets[0].text, "new");
  assert.equal(after.items[0].name, "new");
  assert.equal(after.grids.a, 1);
});
import { customSearch, searchProviders } from "../web/desktopBackup.js";
test("custom engines require one placeholder outside the origin", () => {
  const rows = [{ name: "Docs", template: "https://example.com/find?q={q}" }];
  assert.equal(
    customSearch(rows, "Docs", "a & b"),
    "https://example.com/find?q=a%20%26%20b",
  );
  for (const template of [
    "javascript:void(0)",
    "https:" + "//{q}.example.com/",
    "https://example.com/{q}/{q}",
  ])
    assert.throws(() => searchProviders([{ name: "Docs", template }]));
  assert.throws(() => searchProviders([...rows, ...rows]));
});
import { dimensions, makeLayout } from "../web/layout.js";
test("category aesthetics scoped to the active desktop grid", () => {
  const original = dimensions(1440, true);
  const custom = dimensions(1440, true, { columns: 2, icon: 50, gap: 8 });
  assert.equal(custom.gap, 8);
  assert.equal(custom.cols, original.cols - 2);
  assert.deepEqual(dimensions(1440, true), original);
});

import {
  portable,
  mergeProfile,
  validateProfile,
} from "../web/desktopBackup.js";
test("account documents retain layout but omit local routes and reject concurrent overwrites", () => {
  const state = {
    engine: "Google",
    groups: ["A"],
    feeds: [],
    items: [
      {
        id: "a",
        name: "Test",
        group: "A",
        url: "https://example.com/",
        lan: "http://localhost/",
      },
    ],
    config: {
      city: "上海",
      opacity: 80,
      mobileScene: "alpine",
      wall: "/api/files/" + "a".repeat(64) + ".png",
    },
    widgets: [
      { id: "n", kind: "备忘录", text: "1" },
      { id: "p", kind: "照片", images: ["local"] },
    ],
    grids: { "desk-A": { cols: 6, cells: { n: { x: 0, y: 1, w: 2, h: 2 } } } },
  };
  const base = portable(state),
    left = structuredClone(base),
    right = structuredClone(base);
  assert.equal(base.scene, state.config.wall);
  assert.equal(validateProfile(base).desktop.config.mobileScene, "alpine");
  const phone = structuredClone(base);
  phone.desktop.config.mobileScene = state.config.wall;
  assert.equal(validateProfile(phone).desktop.config.mobileScene, state.config.wall);
  phone.desktop.config.mobileScene = "https://example.com/";
  assert.throws(() => validateProfile(phone));
  assert.equal(base.desktop.items[0].lan, undefined);
  assert.equal(base.desktop.widgets[1].images, undefined);
  left.desktop.grids["desk-A"].cells.n.x = 2;
  right.desktop.widgets[0].text = "2";
  const merged = mergeProfile(base, left, right);
  assert.equal(merged.desktop.grids["desk-A"].cells.n.x, 2);
  assert.equal(merged.desktop.widgets[0].text, "2");
  right.desktop.grids["desk-A"].cells.n.x = 1;
  assert.throws(() => mergeProfile(base, left, right));
  right.desktop.items[0].lan = "http://localhost/";
  assert.throws(() => validateProfile(right));
});
import { accessUrls, useLocalRoute } from "../web/lanTarget.js";
test("per-service network choice defaults to WAN on unknown reachability", () => {
  const item = { lan: new URL("http:" + "//service.local/").href };
  assert.equal(useLocalRoute(item, "wan", true, true), false);
  assert.equal(useLocalRoute(item, "auto", true, false), false);
  assert.equal(useLocalRoute(item, "auto", false, true), true);
  assert.equal(useLocalRoute(item, "lan", false, false), true);
  assert.equal(useLocalRoute({}, "lan", true, true), false);
});
import { activeScene } from "../web/layout.js";
test("scene schedule skips missing artwork, crosses midnight and respects manual choice", () => {
  const w = { wall: "W", wallSky: { path: "W" } },
    c = {
      city: "杭州",
      autoScenes: true,
      sceneRules: [{ mode: "下雨", start: 21, end: 5, wall: w.wall }],
    };
  assert.equal(activeScene(c, [], { mode: "下雨" }, 23), c);
  for (const h of [23, 0, 4])
    assert.equal(activeScene(c, [w], { mode: "下雨" }, h).wall, w.wall);
  assert.equal(activeScene(c, [w], { mode: "下雨" }, 5), c);
  assert.equal(activeScene(c, [w], { mode: "下雨", stale: true }, 22), c);
  assert.equal(
    activeScene({ ...c, autoScenes: false }, [w], { mode: "下雨" }, 22).wall,
    undefined,
  );
});

test("phone grid keeps rail, targets, order and saved slots across folding", () => {
  const icons = Array.from({ length: 36 }, (_, i) => ({ id: "a" + i }));
  const layout = (width, saved) =>
    makeLayout(width, icons, [], saved, {}, { mobile: true, centered: false });
  const { cols, cells } = layout(358);
  assert.equal(cols, 4);
  const saved = { cols, cells };
  const before = structuredClone(saved);
  for (const width of [246, 288, 343, 358, 394, 568, 696, 810, 972, 1160]) {
    const grid = layout(width, saved);
    assert.ok(grid.inset > grid.rail && grid.cell >= 60);
    assert.ok(grid.sz >= 40 && grid.sz <= 60);
    assert.ok(Math.abs(grid.inset + grid.pitch * grid.cols - grid.gap - width) < 0.1);
    for (const [i, { id }] of icons.entries()) {
      const { x, y } = grid.cells[id];
      assert.equal(y * grid.cols + x, i);
    }
  }
  assert.deepEqual(saved, before);
  assert.deepEqual(layout(358, saved).cells, before.cells);
});

import { readFile } from "node:fs/promises";
test("the control mask leaves the daily quote as plain text over the scene", async () => {
  const code = await readFile(new URL("../web/homeBackground.js", import.meta.url), "utf8");
  const watch = code.match(/const watch\s*=\s*([\s\S]*?);/);
  assert.ok(watch, "the control mask selector should be found in homeBackground.js");
  assert.doesNotMatch(watch[1], /dailyQuote|quoteText/);
});


test("settings keep the NAS prefix and port on local and public links", () => {
  const base = "/app/com-cliang-cuesky";
  const hosts = [[192,168,1,2], [172,31,0,4], [100,64,0,5]].map(octets => octets.join("."));
  for (const host of [...hosts, "nas.home.arpa", "[fd01::b]"]) {
    const origin = new URL("https://example.com:8754");
    origin.hostname = host;
    assert.deepEqual(accessUrls(origin, base), { lan: origin.origin + base + "/", public: null });
    assert.deepEqual(accessUrls("https://example.com", base, {lanUrl:origin.href}), {
      public: "https://example.com" + base + "/", lan: origin.origin + base + "/",
    });
  }
});

test("settings do not advertise localhost or unsafe deployment links", () => {
  for (const value of ["http://127.0.0.1:8080", "http://localhost:8999"]) {
    for (const publicUrl of ["javascript:alert(1)", "https://name@invalid.example", "https://example.com/?q=a", "http://localhost"]) {
      assert.deepEqual(accessUrls(value, "", {publicUrl}), {lan:null, public:null});
    }
  }
  const publicUrl = "https://example.com/sky/";
  assert.deepEqual(accessUrls("http://localhost:8899", "", {publicUrl}), {lan:null,public:publicUrl});
});

import { removeBookmark } from "../web/categories.js";

test("bookmark removal preserves siblings, respects locks and cleans all layouts", () => {
  const link = { id: "a", folder: "pair", url: "https://example.com/" };
  const data = {
    items: [link, { ...link, id: "b" }], locks: { a: false, w: true },
    grids: {
      "phone-全部": { cells: { a: {}, pair: {}, w: {} } },
      "desk-工具": { cells: { b: {}, pair: {} } },
    },
  };
  for (const id of ["a", "pair"])
    assert.equal(removeBookmark({ ...data, locks: { [id]: true } }, "a"), null);
  assert.equal(removeBookmark(data, "missing"), null);
  const first = removeBookmark(data, "a");
  assert.deepEqual(first.items, [data.items[1]]);
  assert.deepEqual(first.locks, { w: true });
  assert.deepEqual(first.grids["phone-全部"].cells, { pair: {}, w: {} });
  const last = removeBookmark(first, "b");
  assert.deepEqual(last.grids["phone-全部"].cells, { w: {} });
  assert.deepEqual(last.grids["desk-工具"].cells, {});
  assert.equal(data.items.length, 2);
  assert.deepEqual(data.grids["phone-全部"].cells.a, {});
});

import { userDocument, parseUserDocument, exportDesktop, desktopStatus, accountProfile, legacyFormat } from '../web/desktopBackup.js';
import { exportUserBackup, readUserBackup, restoreUserBackup, cleanVersion } from '../preview/full/runtime.js';
import { clearLegacyDesktop } from '../web/clearLegacyDesktop.js';
import { createHash, randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
// Generate a transparent test pixel; no embedded artwork in the release.
function chunk(type, payload) {
  const bytes = Buffer.alloc(payload.length + 12);
  bytes.writeUInt32BE(payload.length);
  bytes.write(type,4);
  payload.copy(bytes,8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4,-4)),bytes.length-4);
  return bytes;
}
const header = Buffer.alloc(13);
header.writeUInt32BE(1,0); header.writeUInt32BE(1,4); header[8]=8; header[9]=6;
const uploadPng = 'data:image/png;base64,' + Buffer.concat([
  Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR',header),
  chunk('IDAT',deflateSync(Buffer.alloc(5))), chunk('IEND',Buffer.alloc(0)),
]).toString('base64');
const fixture = () => ({
  groups: ['A'], items: [{ id: 'link', name: 'x', group: 'A', url: 'https://example.com/', lan: 'http://localhost/' }],
  engine: 'Google', feeds: [], widgets: [{ id: 'album', kind: '照片' }],
  config: { wall: '/api/files/' + 'a'.repeat(64) + '.png', wallSky: {revision:'internal'}, wallpapers:[{}] },
  account: { session: 'internal' }, features: { access:true }, tracks: [],
});
test('external files carry a selection, including private bookmarks but never a catalogue, personal files or session', async () => {
  const d = fixture();
  d.config.mobileWall = 'blob:external';
  d.widgets[0].photos = ['blob:external'];
  d.tracks = [{src:'blob:external'}];
  const json = await exportUserBackup(d);
  assert.doesNotMatch(json, /external|media|tracks|internal|session|wallSky|wallpapers|access|features|profileId|members|_sync/);
  assert.equal(readUserBackup(json).scene, d.config.wall);
  assert.equal(readUserBackup(json).desktop.items[0].lan, d.items[0].lan);
  assert.throws(() => readUserBackup(json.replace('Google','Bing')));
  assert.equal(readUserBackup(exportDesktop(d)).scene,null);
  const other = { ...d, config: { wall: 'blob:local' } };
  const restored = await restoreUserBackup(readUserBackup(json), other);
  assert.equal(restored.config.wall,'blob:local');
  assert.equal(restored.items[0].lan,d.items[0].lan);
  assert.match(desktopStatus(d), /仅本机/);
  assert.match(desktopStatus({_sync:{dirty:true,revision:3}}), /等待同步/);
  assert.match(desktopStatus({_sync:{revision:3}}), /已同步/);
});

test('user media is scoped to a bookmark or photo widget, never an executable or device reference', () => {
  const settings = userDocument(fixture(), { icons:{link:uploadPng} });
  const doc = { ...settings, format:legacyFormat, media:{ albums:{album:{interval:5,photos:[uploadPng]}} } };
  const checksum = createHash('sha256').update(JSON.stringify(doc)).digest('hex');
  const clean = cleanVersion(JSON.stringify({...doc,checksum}));
  assert.doesNotMatch(clean, /albums|photos|media/);
  assert.equal(readUserBackup(clean).icons.link, uploadPng);
  const read = patch => parseUserDocument(JSON.stringify({...doc,...patch}));
  assert.equal(read({}).media.albums.album.photos[0],uploadPng);
  for (const patch of [
    { media: {wall:'cuesky-local:other'} }, { icons:{link:'blob:local'} }, { icons:{missing:uploadPng} },
    { icons:{link:'data:image/svg+xml;base64,' + btoa('<svg/>')} }, { media:{tracks:[{id:'x',src:uploadPng}]} },
    { media:{albums:{wrong:{interval:5,photos:[uploadPng]}}} }, { media:{files:[]} },
    { scene:'https://example.com/' }, { desktop:{...doc.desktop, config:{wallSky:{}}} }, {code:'test'},
  ]) assert.throws(() => read(patch));
});

test('account icon transport accepts bounded PNG only and rejects foreign keys and route leakage', () => {
  const doc = {...portable(fixture()), icons:{link:uploadPng}};
  assert.deepEqual(validateProfile(doc),doc);
  for (const icons of [{other:uploadPng},{link:'data:image/svg+xml;base64,' + btoa('<svg/>')},{link:'cuesky-local:key'},
    {link:uploadPng+'A'.repeat(65536)}, {link:'data:image/png;base64,' + btoa('bad')}])
    assert.throws(()=>validateProfile({...doc,icons}));
  const d = fixture();
  d.searchProviders = [{name:'Private',template:'https://localhost/search?q={q}'}];
  d.engine = 'Private';
  assert.doesNotMatch(JSON.stringify(portable(d)), /localhost|Private/);
});

test('a second read cannot invalidate an editor or replace a temporarily missing account scene', async t => {
  const remote = { user:null, owner:true, revision:4, doc:{ ...portable(fixture()), icons:{} } };
  const cache = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable:true, value:{
    getItem:k => cache.get(k) ?? null, setItem:(k,v) => cache.set(k,v),
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis,'localStorage',original);
    else delete globalThis.localStorage;
  });
  t.mock.method(globalThis, 'fetch', async path => {
    if (path === '/catalog.json') return Response.json({wallpapers:[]});
    if (path === '/api/profile/desktop') return Response.json(remote);
    return new Response(null, {status:204});
  });
  const tab = await import('../preview/full/runtime.js?missing');
  const other = await import('../preview/full/runtime.js?second');
  const first = await tab.demoApi('state');
  const second = await other.demoApi('state');
  assert.equal(second.version,first.version);
  assert.equal(first.config.wall,undefined);
  assert.equal(readUserBackup(await tab.exportUserBackup(first)).scene,remote.doc.scene);
  assert.equal(readUserBackup(await tab.exportUserBackup({...first,config:{...first.config,wall:''}})).scene,'');
  // A restored server may have a different document at the same revision.
  remote.doc.desktop.engine = 'Bing';
  const replaced = await other.demoApi('state');
  assert.equal(replaced.engine,'Bing');
  await assert.rejects(tab.demoApi('state',first,'PUT'),/标签页/);
});

test('the default desktop isolates pending edits from guest sessions and rejects stale writes', async t => {
  const old = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const cache = new Map();
  let offline = false, remote = {user:null, owner:true, revision:0, doc:null};
  Object.defineProperty(globalThis, 'localStorage', {configurable:true, value:{
    get length() { return cache.size; }, key(i) { return [...cache.keys()][i]; },
    removeItem(k) { cache.delete(k); },
    getItem(k) { if (offline) throw Error(); return cache.get(k) ?? null; },
    setItem(k,v) { if (offline) throw Error(); cache.set(k,v); },
  }});
  t.after(() => {
    if (old) Object.defineProperty(globalThis,'localStorage',old);
    else delete globalThis.localStorage;
  });
  const requests=[];
  t.mock.method(globalThis,'fetch',async(path,options)=>{
    if (path === '/catalog.json') return Response.json({wallpapers:[]});
    if (path === '/api/runtime') return Response.json({accounts:true});
    if (path !== '/api/profile/desktop') return new Response(null,{status:204});
    requests.push([options.method ?? 'GET', options.headers['X-CueSky-Version']]);
    assert.equal(options.method ?? 'GET', 'GET');
    return Response.json(remote);
  });
  const id = randomUUID();
  const retired = JSON.stringify({profileId:id, groups:['private']});
  const oldKey = 'cuesky.profile.v1.' + id;
  cache.set(oldKey,retired);
  const rt=await import('../preview/full/runtime.js?auto-account');
  assert.equal(cache.has(oldKey),false);
  const d=await rt.demoApi('state');
  assert.equal(d._sync.revision,0);
  assert.equal(d.ownerDesktop,true);
  assert.notDeepEqual(d.groups,['private']);
  await assert.rejects(rt.demoApi('state',{...d, profileId:id},'PUT'));
  await assert.rejects(rt.exportUserBackup({...d, profileId:id}));
  assert.equal(d.syncMode,undefined);
  const edited=await rt.demoApi('state',{...d,groups:['local'],items:[]},'PUT');
  assert.equal(edited._sync.dirty,true);
  const key='cuesky.owner.v1';
  const legacy=JSON.parse(cache.get(key));
  legacy._sync={revision:0, dirty:true, compare:true, checkpoint:true};
  cache.set(key,JSON.stringify(legacy));
  const resumed=await rt.demoApi('state');
  assert.deepEqual(resumed.groups,['local']);
  assert.equal(resumed._sync.checkpoint,true);
  assert.match(desktopStatus(resumed), /等待同步/);
  assert.doesNotMatch(await rt.exportUserBackup(resumed), /syncMode|checkpoint/);
  remote={user:null};
  const guest=await rt.demoApi('state');
  assert.equal(guest.ownerDesktop,undefined);
  assert.equal(guest._sync,undefined);
  assert.notDeepEqual(guest.groups,['local']);
  assert.notDeepEqual(guest.groups,['private']);
  assert.equal(await rt.syncDesktop(resumed),undefined);
  await assert.rejects(rt.demoApi('state',{...resumed,version:guest.version},'PUT'));
  await assert.rejects(rt.exportUserBackup(resumed));
  offline=true;
  await assert.rejects(rt.demoApi('state',guest,'PUT'));
  offline=false;
  remote={user:{id},revision:0,doc:null};
  await assert.rejects(rt.demoApi('state'), /无法确认/);
  remote={user:null,owner:true,revision:0,doc:null};
  assert.deepEqual((await rt.demoApi('state')).groups,['local']);
  cache.set(key,retired);
  await assert.rejects(rt.demoApi('state'), /登录状态/);
  assert.equal(cache.get(key),retired);
  assert.equal(cache.has(oldKey),false);
  assert.deepEqual(requests,Array(6).fill(['GET',undefined]));
});

test('private account links never enter the public projection or accept credentials', () => {
  const d=fixture();
  const doc=accountProfile(d);
  assert.equal(validateProfile(doc,true).desktop.items[0].lan,d.items[0].lan);
  assert.throws(()=>validateProfile(doc));
  assert.doesNotMatch(JSON.stringify(portable(d)), /localhost/);
  for (const query of ["keyword=test&author=demo", "token=sample", "signature=sample", "key=demo"]) {
    d.items[0].lan = "http://localhost/?" + query;
    const profile = accountProfile(d);
    assert.equal(validateProfile(profile, true).desktop.items[0].lan, d.items[0].lan);
    assert.doesNotMatch(JSON.stringify(portable(d)), /localhost/);
  }
  for (const url of ["https://name@invalid.example/", "javascript:bad()",
    ...["password=x", "session=x", "cookie=x", "access_token=x", "code=x", "otp=x",
      "login_code=x", "apiKey=x", "%70ass=x"].flatMap(q =>
        ["https://example.com/?" + q, "https://example.com/#/login?" + q])]) {
    d.items[0].lan = doc.desktop.items[0].lan = url;
    assert.throws(()=>validateProfile(doc,true));
    assert.throws(()=>accountProfile(d));
  }
});

test("personal snapshots restore private links and album preferences without inheriting stale choices", async () => {
  const d = fixture();
  const feed = "https://example.com/rss?token=sample&author=test";
  d.items[0].url += "?keyword=demo&author=me";
  d.items[0].lan += "?signature=sample";
  d.feeds = [{ title: "Weather", url: feed }];
  d.deviceLinks = { monitor: { href: "http://localhost:8088/?token=sample", enabled: false },
    topology: { href: "https://example.com/map?key=test", enabled: true } };
  Object.assign(d.widgets[0], {photoInterval:0, photoFit:"contain", photoMode:"random", photos:["blob:source"]});
  d.widgets.push({id:"second",kind:"照片"}, {id:"news",kind:"资讯聚合",feed});
  Object.assign(d.config, { landscape:false, weatherFx:false, idleSeconds:0, opacity:0, autoScenes:false });
  const track = randomUUID();
  d.musicFavorites = [track, randomUUID()];
  const saved = await exportUserBackup(d);
  const restored = readUserBackup(cleanVersion(saved));
  assert.deepEqual(restored.desktop.feeds, d.feeds);
  assert.equal(restored.desktop.widgets[2].feed, feed);
  assert.deepEqual(restored.desktop.deviceLinks, d.deviceLinks);
  assert.deepEqual(accountProfile(d).desktop, restored.desktop);
  assert.throws(() => validateProfile(accountProfile(d)));
  assert.doesNotMatch(saved, /blob:|mobileWall|wallSky/);
  const photoFolders = [{id:"b".repeat(64), subdir:"private-album"}];
  const linked = structuredClone(d);
  linked.widgets[0].photoFolders = photoFolders;
  assert.deepEqual(validateProfile(accountProfile(linked),true).desktop.widgets[0].photoFolders,photoFolders);
  assert.equal(await exportUserBackup(linked),saved);
  const injected = userDocument(d);
  injected.desktop.widgets[0].photoFolders = photoFolders;
  assert.throws(() => parseUserDocument(JSON.stringify(injected)));
  const fresh = { items:[], widgets:[], tracks:[], config:{} };
  const target = fixture();
  target.config = {showDailyQuote:false, mobileScene:"alpine", weatherFx:false,
    wall:"blob:local", autoScenes:true, previewSet:{wind:50}, mobileWall:"blob:mobile"};
  target.items[0] = { ...d.items[0], icon:"blob:removed" };
  target.deviceLinks = { monitor: {href:"http://localhost:8080/", enabled:true} };
  target.widgets = [{ id:"album", kind:"照片", photos:["blob:kept"], photoFolders, photoInterval:60 },
    {id:"second",kind:"照片", photoMode:"random", photoFit:"contain", photoInterval:300}];
  target.tracks = [{id:track,src:"blob:original"}];
  for (const before of [fresh, target]) {
    const next = await restoreUserBackup(restored, before);
    assert.deepEqual(next.items, d.items);
    assert.equal(next.widgets[0].photoInterval, 0);
    assert.equal(next.widgets[0].photoMode, "random");
    assert.equal(next.widgets[0].photoFolders, undefined);
    assert.equal(next.widgets[0].photoFit, "contain");
    assert.deepEqual(next.widgets[0].photos, before.widgets[0]?.photos);
    assert.deepEqual(next.widgets[1], { id:"second", kind:"照片", photoInterval:15, photoMode:"random", photoFit:"cover" });
    assert.equal(next.config.showDailyQuote, true);
    assert.equal(next.config.weatherFx, true);
    assert.equal(next.config.landscape, true);
    assert.equal(next.config.idleSeconds, 0);
    assert.equal(next.config.opacity, 0);
    assert.equal(next.config.previewSet, undefined);
    assert.equal(next.config.autoScenes, false);
    assert.equal(next.config.wall, before.config.wall);
    assert.equal(next.config.mobileScene, "");
    assert.equal(next.config.mobileWall, "");
    assert.deepEqual(next.musicFavorites, before === fresh ? [] : [track]);
  }
  const cleared = fixture();
  cleared.config.showDailyQuote = false;
  cleared.items[0].url = "";
  delete cleared.items[0].lan;
  const next = await restoreUserBackup(readUserBackup(await exportUserBackup(cleared)), target);
  assert.deepEqual(next.deviceLinks, {});
  assert.deepEqual(next.items, cleared.items);
  assert.equal(next.config.showDailyQuote,false);
  const old = readUserBackup(exportDesktop(fixture()));
  old.desktop.config.mobileScene = fixture().config.wall;
  old.media.wall = uploadPng;
  old.media.mobileWall = uploadPng;
  const legacy = await restoreUserBackup(old, target);
  assert.deepEqual(legacy.deviceLinks, target.deviceLinks);
  assert.equal(legacy.config.mobileScene,"alpine");
  assert.equal(legacy.config.wall,"blob:local");
  assert.equal(legacy.widgets[1], undefined);
  assert.equal(legacy.widgets[0].photoMode, "random");
  for (const change of [
    v => v.deviceLinks.monitor.href = "http://example.com/",
    v => v.deviceLinks.monitor.href = "https://example.com/?session=x",
    v => v.feeds[0].url = "https://example.com/rss?password=x",
    v => v.widgets[2].feed = "https://example.com/rss?code=x",
    v => v.widgets[0].photoMode = "invalid",
  ]) {
    const invalid = structuredClone(d);
    change(invalid);
    await assert.rejects(exportUserBackup(invalid));
  }
});

test("restored phones use installed scenes, follow desktop or keep their original choice", async t => {
  const d = fixture(), scene = d.config.wall;
  const current = { ...d, config: { wall: "", mobileScene: "alpine" } };
  const urls = [];
  t.mock.method(globalThis, "fetch", async url => {
    urls.push(url);
    if (url === "/catalog.json") return Response.json({ wallpapers: [{ wall:scene, wallSky:{ path:scene } }] });
    return new Response(null,{status:204});
  });
  const app = await import("../preview/full/runtime.js?installed-backup");
  await app.demoApi("state");
  urls.length = 0;
  const choices = [[scene,scene], ["alpine","alpine"], ["",""], [scene.replace(/a{64}/,"b".repeat(64)),"alpine"]];
  for (const [choice, expected] of choices) {
    d.config.mobileScene = choice;
    const file = readUserBackup(await app.exportUserBackup(d));
    const updated = await app.restoreUserBackup(file,current);
    assert.equal(updated.config.wall, scene);
    assert.equal(updated.config.mobileScene, expected);
  }
  assert.deepEqual(urls, []);
});

test('old v3 backups keep the desktop and icons but never restore or export the retired directory', () => {
  const original = userDocument(fixture(), { icons:{link:uploadPng} });
  const doc = {...original, members:[{name:'retired',role:'admin',disabled:false}]};
  const checksum = createHash('sha256').update(JSON.stringify(doc)).digest('hex');
  const json = JSON.stringify({...doc,checksum});
  const data = readUserBackup(json);
  assert.deepEqual(data.desktop, original.desktop);
  assert.deepEqual(data.icons, original.icons);
  assert.equal(Object.hasOwn(data,'members'),false);
  const clean = cleanVersion(json);
  assert.doesNotMatch(clean, /members|retired/);
  assert.deepEqual(readUserBackup(clean),data);
  assert.throws(() => readUserBackup(json.replace('retired','changed')), /校验失败/);
  for (const extra of [{members:{}}, {members:[], access:[]}, {unknown:[]}, {members:Array(101).fill({})}])
    assert.throws(() => parseUserDocument(JSON.stringify({...original,...extra})));
});

test('browser cleanup removes only retired storage keys and cleans default snapshots without reading retired data', async t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  });
  const id = randomUUID();
  const retired = [
    ...['profile.v1','versions.v1','read','history','favorites','device-links.v1'].map(k => 'cuesky.' + k + '.' + id),
    ...['services','mode','target'].map(k => 'home.address.' + id + '.' + k),
  ];
  const kept = ['cuesky.desktop.v1','cuesky.owner.v1','cuesky.read.' + 'local','cuesky.history.guest',
    'home.address.owner.services','home.address.mode','other.' + id,'home.address.' + id + '.unrelated'];
  const cache = new Map([...retired,...kept].map(k => [k, 'fixture']));
  const owner = 'cuesky.versions.v1.owner';
  const doc = {...userDocument(fixture(), {icons:{link:uploadPng}}), members:[{name:'retired',role:'user',disabled:false}]};
  const checksum = createHash('sha256').update(JSON.stringify(doc)).digest('hex');
  const json = JSON.stringify({...doc, checksum});
  cache.set(owner, JSON.stringify([{name:'saved',at:1,json}]));
  const reads = [];
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    get length() { return cache.size; }, key(i) { return [...cache.keys()][i]; },
    removeItem(k) { cache.delete(k); }, getItem(k) { reads.push(k); return cache.get(k); },
    setItem(k,v) { cache.set(k,v); },
  }});
  await clearLegacyDesktop();
  await clearLegacyDesktop();
  assert.ok(reads.every(k => k === owner));
  assert.deepEqual([...cache.keys()],[...kept,owner]);
  assert.ok(kept.every(k => cache.get(k) === 'fixture'));
  assert.deepEqual(JSON.parse(cache.get(owner)), [{name:'saved',at:1,json:cleanVersion(json)}]);
});

import { wallpaperSettings } from "../web/layout.js";
test("manual desktop choices override rules; broken rules and expired scenes cannot take over", () => {
  const rule = { start: 0, end: 0, mode: "", wall: "W" };
  const config = { autoScenes: true, wall: "user", sceneRules: [rule] };
  const scene = { wall: "W", wallSky: { path: "W" } };
  const expired = { wall: "W", wallSky: { path: "W", sceneIssue: "season-expired" } };
  assert.equal(activeScene(config, [expired], null, 12), config);
  for (const sceneRules of [null, {}, [null], [{}], [{ ...rule, start: -1 }], [{ ...rule, end: 24 }]]) {
    const invalid = { ...config, sceneRules };
    assert.equal(activeScene(invalid, [scene], null, 12), invalid);
  }
  assert.equal(activeScene(config, [scene], null, 12).wallSky, scene.wallSky);
  assert.equal(config.wall, "user");
  assert.equal(wallpaperSettings(config, { city: "成都" }).autoScenes, true);
  const manual = wallpaperSettings(config, { wall: "" });
  assert.equal(activeScene(manual, [scene], null, 12), manual);
  assert.equal(manual.autoScenes, false);
});

test("desktop size changes the real grid without modifying saved cells or phone geometry", () => {
  const items = Array.from({ length: 25 }, (_, i) => ({ id: "link-" + i }));
  const widgets = [{ id: "calendar", kind: "日历" }, { id: "feed", kind: "资讯聚合" }];
  const saved = makeLayout(1660, items, widgets);
  const source = structuredClone(saved);
  const layout = (width, iconSize, mobile = false) => makeLayout(
    width, items, widgets, saved, { calendar: true }, { centered: !mobile, mobile, style: { iconSize } },
  );
  assert.equal(layout(1660, 70).sz, 70);
  assert(layout(1660, 104).cols < layout(1660, 70).cols);
  assert.deepEqual(layout(390, 40, true), layout(390, 104, true));
  for (const width of [700, 780, 900, 1050, 1172, 1352, 1440, 1660]) {
    for (let size = 40; size <= 104; size += 2) {
      const grid = layout(width, size);
      assert.equal(grid.sz, size);
      assert(grid.cell >= size + 25);
      const all = Object.values(grid.loc);
      for (const [i, [x, y, w, h]] of all.entries()) {
        assert(x >= 0 && y >= 0 && x + w <= width - grid.inset + .01);
        for (const [u, v, a, b] of all.slice(i + 1))
          assert(x + w <= u || u + a <= x || y + h <= v || v + b <= y);
      }
    }
  }
  assert.deepEqual(saved, source);
});

test("fresh medium desktops stack medium cards without disturbing saved grids", () => {
  const items = Array.from({length: 9}, (_, n) => ({id: "icon"+n}));
  const cards = [
    { id:"headlines", kind:"资讯聚合" },
    { id:"player", kind:"音乐" },
    { id:"month", kind:"日历" },
  ];
  for (const width of [710, 850, 940, 1030, 1150]) {
    const create = (saved) => makeLayout(width, items, cards, saved, {}, {
      centered: true, style: { iconSize: 70 },
    });
    const {cols, cells} = create();
    assert(cols >= 5 && cols < 10);
    assert.deepEqual(cells.player, {x:cols-3, y:0, w:3, h:2});
    assert.deepEqual(cells.month, {x:cols-3, y:2, w:3, h:2});
    const used = new Set();
    for (const {x,y,w,h} of Object.values(cells)) {
      assert(x>=0 && x+w<=cols);
      for(let i=x;i<x+w;i++) for(let j=y;j<y+h;j++) {
        assert(!used.has(j*cols+i));
        used.add(j*cols+i);
      }
    }
    const placed = { x:0, y:6, w:3, h:2 };
    const saved = {cols, cells:{player:placed}};
    assert.deepEqual(create(saved).cells.player,placed);
  }
});

import {
  cycleTab,
  isolateDesktop,
  panelPath,
  pushPanel,
} from "../web/panelNavigation.js";

test("nested routes return to the original page without duplicating an ancestor", () => {
  const original = { type: "look" };
  const admin = pushPanel(original, "management");
  const permissions = pushPanel(admin, "permissions");
  assert.deepEqual(panelPath(permissions), [original, admin, permissions]);
  assert.equal(pushPanel(admin, "look"), original);
  assert.equal(pushPanel(permissions, "permissions"), permissions);
  assert.deepEqual(panelPath({ type: "category", back: "library" })
    .map(page => page.type || page), ["library", "category"]);
});

test("modal isolation survives desktop updates and restores existing inert state", t => {
  const original = globalThis.MutationObserver;
  t.after(() => {
    if (original) globalThis.MutationObserver = original;
    else delete globalThis.MutationObserver;
  });
  let notify;
  globalThis.MutationObserver = class {
    constructor(callback) { notify = callback; }
    observe() {}
    disconnect() { notify = null; }
  };
  const element = (inert = false) => ({ inert, classList: { contains: () => false } });
  const layer = element(), desktop = element(), disabled = element(true);
  const parent = { children: [layer, desktop, disabled] };
  layer.parentElement = parent;
  const release = isolateDesktop(layer);
  assert.equal(desktop.inert, true);
  assert.equal(layer.inert, false);
  const updated = element();
  parent.children.push(updated);
  notify();
  assert.equal(updated.inert, true);
  release();
  assert.equal(notify, null);
  assert.equal(disabled.inert, true);
  assert.equal(desktop.inert || updated.inert, false);
});

test("Tab wraps only within the active panel and ignores hidden controls", t => {
  const original = globalThis.getComputedStyle;
  t.after(() => {
    if (original) globalThis.getComputedStyle = original;
    else delete globalThis.getComputedStyle;
  });
  globalThis.getComputedStyle = node => node;
  let focused;
  const control = (opts = {}) => ({
    matches: () => false, closest: () => null, getClientRects: () => [1],
    tabIndex: 0, visibility: "visible", focus() { focused = this; }, ...opts,
  });
  const first = control(), middle = control(), last = control();
  const title = control({ tabIndex: -1 });
  const currentTarget = {
    querySelectorAll: () => [
      title, control({ closest: () => ({ inert: true }) }),
      first, middle, last,
      control({ getClientRects: () => [] }),
      control({ visibility: "hidden" }),
      control({ matches: () => true }),
    ],
  };
  for (const [target, shiftKey, expected] of [
    [title, false, first], [title, true, last],
    [last, false, first], [first, true, last],
    [middle, false, last], [first, false, middle],
    [middle, true, first], [last, true, middle],
  ]) {
    focused = undefined;
    let prevented = false;
    cycleTab({ currentTarget, target, shiftKey, preventDefault() { prevented = true; } });
    assert.equal(prevented, !!expected);
    assert.equal(focused, expected);
  }
});

import { photoRound, dwellTime, dwellRange, photoIntervals } from "../web/photoPlayback.js";
test("photo rounds visit each image once and never repeat at the boundary", () => {
  for (const count of [2, 3, 24, 1000]) {
    for (const number of [0, .49, .999999]) {
      let last = count - 1;
      for (const first of [true, false, false]) {
        const order = photoRound(count, last, first, () => number);
        assert.notEqual(order.at(-1), last);
        if (first) order.push(last);
        assert.equal(order.length, count);
        assert.equal(new Set(order).size, count);
        assert(order.every(i => Number.isInteger(i) && i >= 0 && i < count));
        last = order[0];
      }
    }
  }
  assert.deepEqual(photoRound(1, 0, false), []);
});

test("the saved duration sets a bounded, per-slide dwell range and preserves manual mode", () => {
  assert.deepEqual(dwellRange(15), [10, 20]);
  assert.equal(dwellTime(0), 0);
  for (const seconds of photoIntervals.filter(Boolean)) {
    const low = dwellTime(seconds, () => 0);
    const high = dwellTime(seconds, () => .9999999);
    assert(low > 0 && low < seconds * 1000 && high > seconds * 1000);
    assert.equal((low + high) / 2, seconds * 1000);
  }
});

test("a saved sequential album still plays in order after export and restore", async () => {
  const source = fixture();
  Object.assign(source.widgets[0], { photoInterval: 30, photoMode: "sequential" });
  const backup = readUserBackup(await exportUserBackup(source));
  const next = await restoreUserBackup(backup, fixture());
  assert.equal(next.widgets[0].photoMode, "sequential");
  assert.equal(next.widgets[0].photoInterval, 30);
});

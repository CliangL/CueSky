import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadStarter, parseStarter } from "./starter.mjs";
import { createCueServer } from "./server.mjs";
import { withStarter, demoApi, localId } from "../preview/full/runtime.js";
import { makeLayout } from "../web/layout.js";
import { exportDesktop, parseDesktop, restoreDesktop } from "../web/desktopBackup.js";
import { iconGlassProps, starterMark } from "../web/iconGlass.js";

const blank = { name: "Photos", group: "Tools", pin: true };
const index = (items) => ({ version: 1, items });
const publicIcon = { ...blank, name: "GitHub", site: "github" };
const items = JSON.parse(parseStarter(index([blank, publicIcon])).items);

test("only the approved public homepage can become a link", () => {
  assert.equal(items[0].url, "");
  assert.equal(items[1].url, "https://github.com/");
  for (const field of [
    "url",
    "lan",
    "backupUrls",
    "backupLanUrls",
    "icon",
    "site",
  ]) {
    assert.throws(() =>
      parseStarter(index([{ ...blank, [field]: "https://example.invalid/" }])),
    );
  }
  assert.throws(() => parseStarter(index([blank, blank])));
  assert.throws(() =>
    parseStarter(index([{ ...blank, name: "name.example" }])),
  );
  assert.throws(() =>
    parseStarter(index([{ ...blank, webp: "not an image" }])),
  );
});

test("offline symbols are scoped to their exact bundled destinations and images", async () => {
  const stock = JSON.parse((await loadStarter()).items);
  assert.deepEqual(stock.map(starterMark).sort(), [
    "aliyun", "bilibili", "chatgpt", "cloudflare", "feishu",
    "github", "tencent", "youtube", "zhihu",
  ]);
  for (const item of stock) {
    for (const change of [
      { originalIcon: true }, { iconSource: "upload" }, { serviceIcon: "album" },
      { lan: "https://example.invalid/" }, { url: item.url + "other" },
      { url: "https://example.invalid/" }, { icon: "/api/files/test.webp" },
      { icon: "/starter-icons/" + "0".repeat(64) + ".webp" },
      { icon: "" },
    ]) assert.equal(starterMark({ ...item, ...change }), undefined);
  }
});

test("only pristine samples are replaced, edited layouts and deleted entries survive", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) =>
    url === "/catalog.json"
      ? Response.json({ wallpapers: [] })
      : new Response(null, { status: 204 }),
  );
  const state = await demoApi("state");
  assert.equal(state.items.length, 7);
  const after = withStarter(state, items);
  assert.deepEqual(after.items, items);
  assert.deepEqual(after.groups, ["Tools"]);
  assert.deepEqual(after.config, {
    ...state.config,
    iconGlass: { enabled: true, transparency: 29, frost: 0.5, tone: "color" },
  });
  const disabled = { ...state.config, iconGlass: { enabled: false } };
  assert.deepEqual(withStarter({ ...state, config: disabled }, items).config, disabled);
  const personal = { ...state, widgets: [{ id: "custom", kind: "待办" }] };
  assert.deepEqual(withStarter(personal, items), personal);
  assert.deepEqual(withStarter(after, items), after);
  const revised = items.map((i) => ({
    ...i,
    icon: "/starter-icons/test.webp",
  }));
  const custom = { ...state, items: state.items.slice(0, 2) };
  const improved = withStarter(custom, revised);
  assert.equal(improved.items.length, 2);
  assert.equal(improved.items[0].icon, revised[1].icon);
  assert.deepEqual(improved.items[1], state.items[1]);
  custom.items[0].icon = "own";
  assert.deepEqual(withStarter(custom, revised), custom);
  const moved = { ...state, grids: { wide: {} } };
  assert.deepEqual(withStarter(moved, items), moved);
  const deleted = { ...state, items: [] };
  assert.deepEqual(withStarter(deleted, items), deleted);
});

test("the bundled desktop matches the 12-column widget layout and respects subsequent deletions", async (t) => {
  const stock = JSON.parse((await loadStarter()).items);
  t.mock.method(globalThis, "fetch", async (url) => Response.json(
    url === "/api/desktop-starter" ? stock : { wallpapers: [] },
  ));
  const desktop = await demoApi("state");
  assert.equal(desktop.engine, "Google");
  assert.equal(desktop.config.idleSeconds, 15);
  assert.equal(desktop.items.length, 9);
  assert.ok(desktop.items.every((item) => item.pin && item.url && item.icon));
  assert.deepEqual(desktop.widgets.map((w) => w.kind), ["资讯聚合", "音乐", "日历"]);
  assert.deepEqual(iconGlassProps(desktop.config.iconGlass), {
    "data-icon-glass": "color",
    style: { "--icon-tint": 0.71, "--icon-frost": "0.5px" },
  });
  const { cells } = makeLayout(1500, desktop.items, desktop.widgets);
  assert.deepEqual(cells.player, { x: 6, y: 0, w: 3, h: 2 });
  assert.deepEqual(cells.month, { x: 6, y: 2, w: 3, h: 2 });
  assert.deepEqual(cells.headlines, { x: 9, y: 0, w: 3, h: 4 });
  assert.ok(desktop.items.every(({ id }) => cells[id].x < 6 && cells[id].y < 2));
  const edited = { ...desktop, widgets: [], items: desktop.items.slice(1) };
  assert.deepEqual(withStarter(edited, stock), edited);
});

test("RSS defaults survive backup and never replace a saved empty or custom list", async (t) => {
  const cache = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key) => cache.get(key) ?? null,
    setItem: (key, value) => cache.set(key, value),
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  });
  let remote = {};
  let source;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "/catalog.json") return Response.json({ wallpapers: [] });
    if (url === "/api/profile/desktop") return Response.json(remote);
    if (url === "/api/news") {
      source = decodeURIComponent(options.headers["X-CueSky-Feed"]);
      return Response.json([]);
    }
    return new Response(null, { status: 204 });
  });
  const guest = await import("../preview/full/runtime.js?guest");
  const desktop = await guest.demoApi("state");
  assert.deepEqual(desktop.feeds.map((f) => f.title), ["Solidot", "少数派", "BBC"]);
  assert.deepEqual(parseDesktop(exportDesktop(desktop)).feeds, desktop.feeds);
  // Old installations and private starter templates seeded an unedited [].
  const seed = { ...desktop, feeds: [] };
  cache.set("cuesky.desktop.v1", JSON.stringify(seed));
  assert.deepEqual((await guest.demoApi("state")).feeds, desktop.feeds);
  cache.set("cuesky.desktop.v1", JSON.stringify({ ...seed, feeds: undefined }));
  assert.deepEqual((await guest.demoApi("state")).feeds, desktop.feeds);
  await guest.demoApi("state", { ...desktop, feeds: [] });
  assert.deepEqual((await guest.demoApi("state")).feeds, []);
  const saved = [{ title: "中文", topic: "新闻", url: "https://www.bbc.com/zhongwen/simp/index.xml" }];
  const additions = guest.missingStarterFeeds(saved);
  assert.deepEqual(additions, desktop.feeds.slice(0, 2));
  assert.deepEqual(guest.missingStarterFeeds([...saved, ...additions]), []);
  const other = { title: "自定义", url: "https://example.com/rss" };
  const feeds = [...saved, other];
  const { builtin, custom, missing } = guest.subscriptionRows(feeds);
  assert.deepEqual(builtin.map((row) => row.source.title), ["Solidot", "少数派", "BBC"]);
  assert.equal(builtin[2].feed, saved[0]);
  assert.equal(custom[0].feed, other);
  assert.deepEqual(missing, additions);
  const widgets = [saved[0].url, other.url, "news"].map((feed) => ({ kind: "资讯聚合", feed }));
  const next = guest.unsubscribe({ feeds, widgets }, builtin[2].feed);
  assert.deepEqual(next.feeds, [other]);
  assert.deepEqual(next.widgets.map((w) => w.feed), ["", other.url, "news"]);
  assert.equal(widgets[0].feed, saved[0].url);
  assert.deepEqual(guest.subscriptionRows(next.feeds).missing, desktop.feeds);
  await guest.demoApi("news?source=" + encodeURIComponent(saved[0].url));
  assert.equal(source, desktop.feeds[2].url);
  assert.equal(source, "https://feeds.bbci.co.uk/zhongwen/trad/rss.xml");
  remote = { user: null, owner: true, revision: 0 };
  const owner = await import("../preview/full/runtime.js?owner");
  cache.set("cuesky.owner.v1", JSON.stringify(seed));
  const pending = await owner.demoApi("state");
  assert.deepEqual(pending.feeds, desktop.feeds);
  assert.equal(pending._sync.revision, 0);
  for (const feeds of [saved, []]) {
    remote = { ...remote, revision: 1, doc: { desktop: parseDesktop(exportDesktop({ ...desktop, feeds })), scene: "" } };
    assert.deepEqual((await owner.demoApi("state")).feeds, feeds);
  }
});

test("older profiles inherit missing appearance settings but keep saved choices", () => {
  const old = { version: 2, items: [], widgets: [], config: { shade: 7 } };
  const current = withStarter(old, null);
  assert.equal(current.engine, "Google");
  assert.equal(current.config.idleSeconds, 15);
  assert.equal(current.config.iconGlass.enabled, true);
  assert.equal(current.config.shade, 7);
  assert.deepEqual(old.config, { shade: 7 });
  const customized = {
    ...old,
    engine: "百度",
    config: { idleSeconds: 0, iconGlass: { enabled: false }, showDailyQuote: false },
  };
  assert.deepEqual(withStarter(customized, items), customized);
  assert.deepEqual(withStarter(customized, null), customized);
});

test("local IDs for shortcuts, images and audio work over LAN HTTP without randomUUID", (t) => {
  const getRandomValues = crypto.getRandomValues.bind(crypto);
  t.mock.getter(globalThis, "crypto", () => ({ getRandomValues }));
  const id = localId();
  assert.match(id, /^[a-f0-9]{32}$/);
  assert.notEqual(id, localId());
});

test("the desktop starter follows home access rules and its backing file is never served", async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), "starter-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  await writeFile(
    join(dataDir, "desktop-icons.json"),
    JSON.stringify(index([blank])),
  );
  const server = await createCueServer({
    root: dataDir,
    dataDir,
    accountsEnabled: true,
    weather: false,
    builtinFile: null,
    loadLibrary: async () => null,
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const path = origin + "/api/desktop-starter";
  const response = await fetch(path);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), [items[0]]);
  assert.equal((await fetch(origin + "/desktop-icons.json")).status, 404);
  const setup = await fetch(origin + "/api/account/setup", {
    method: "POST",
    headers: {
      origin,
      "Content-Type": "application/json",
      "X-CueSky-Action": "account",
    },
    body: JSON.stringify({ password: randomBytes(24).toString("hex") }),
  });
  assert.equal(setup.status, 200);
  assert.equal((await fetch(path)).status, 401);
  assert.equal((await fetch(origin + "/starter-icons/test.webp")).status, 401);
  const cookie = setup.headers.get("set-cookie").split(";")[0];
  assert.equal((await fetch(path, { headers: { cookie } })).status, 200);
});

test("desktop backups preserve layout and appearance without importing local media or access settings", async () => {
  const stock = JSON.parse((await loadStarter()).items);
  const desktop = {
    version: 7, groups: [...new Set(stock.map(i => i.group))],
    items: [...stock, { id:"custom", name:"Docs", url:"https://example.com/", icon:"blob:media", group:stock[0].group }],
    feeds: [{ title:"Example", url:"https://example.com/rss" }],
    widgets: [
      { id:"home", kind:"资讯聚合", size:"m" },
      { id:"todo", kind:"待办", todos:[{text:"Read",done:true}] },
      { id:"gallery", kind:"照片", photos:["blob:media"] },
      { id:"local", kind:"自定义 HTML", text:"<b>Example</b>" },
    ],
    grids: { "desk-常用":{ cols:12, cells:{ home:{ x:9, y:0, w:3, h:4 } } } },
    locks:{ home:true }, engine:"Google",
    config:{ idleSeconds:15, iconGlass:{ enabled:true }, wall:"blob:wall", wallpapers:[{}] },
    tracks:[{src:"blob:audio"}], account:{password:"omit"}, device:{id:"private"},
  };
  const json = exportDesktop(desktop);
  assert.doesNotMatch(json, /blob:|<b>|password|private|wallpapers|tracks|account/);
  const data = parseDesktop(json);
  assert.deepEqual(data.items.slice(0,stock.length),stock);
  const restored = restoreDesktop(data, desktop);
  assert.equal(Object.hasOwn(restored, "version"),false);
  assert.deepEqual({ ...desktop, ...restored }, { groupIcons:{}, groupLabels:{}, ...desktop });
  assert.equal(restoreDesktop(data,{...desktop,config:{wall:"active"}}).config.wall,"active");
  const fresh = restoreDesktop(data,{items:[],widgets:[],config:{}});
  assert.equal(fresh.widgets[2].photos, undefined);
  assert.equal(fresh.widgets[3].text, undefined);
});

test("desktop restore rejects unsafe keys, links, payloads, IDs and out-of-bounds layouts", () => {
  const desktop = {
    groups:["Tools"], items, widgets:[], feeds:[], config:{}, engine:"Google",
  };
  const clean = exportDesktop(desktop);
  const replace = patch => JSON.stringify({ ...JSON.parse(clean), desktop:{...desktop,...patch} });
  for (const patch of [
    { config:{ wall:"blob:media" } }, { config:{ mask:"url(x)" } }, { version:7 },
    { feeds:[{title:"Bad",url:"http://example.invalid"}] },
    { feeds:[{title:"Bad",url:"https://example.invalid/feed?token=sample"}] },
    { items:[items[0],items[0]] }, { groups:["constructor"] },
    { widgets:[{id:"__proto__",kind:"待办"}] },
    { widgets:[{id:"bad",kind:"自定义 HTML",text:"<b>unsafe</b>"}] },
    { widgets:[{id:"bad",kind:"内嵌网页",url:"https://example.com/"}] },
    { widgets:[{id:"bad",kind:"待办",todos:[{text:"cuesky-local:test"}]}] },
    { grids:{ "desk-常用":{ cols:999,cells:{} } } },
  ]) assert.throws(() => parseDesktop(replace(patch)));
  for (const url of ["javascript:void(0)","blob:test","https://name@invalid.example/","https://example.invalid/?apiKey=x"]) {
    const unsafe = { items:[{...items[0],url}] };
    assert.throws(() => parseDesktop(replace(unsafe)));
    assert.equal(parseDesktop(exportDesktop({...desktop,...unsafe})).items[0].url,"");
  }
  assert.throws(() => parseDesktop(clean.replace('"config":{}','"config":{"__proto__":{}}')));
  assert.throws(() => parseDesktop(" ".repeat(2 * 1024 ** 2 + 1)));
});

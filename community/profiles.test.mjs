// SPDX-License-Identifier: MPL-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { openProfiles, purgeLegacyProfiles } from "./profiles.mjs";
import { traffic, monitor } from "./metrics.mjs";
import { createCueServer } from "./server.mjs";
import { accountProfile, portable } from "../web/desktopBackup.js";

function directory(t) {
  const dir = mkdtempSync(join(tmpdir(), "desktop-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function legacy(dir) {
  mkdirSync(join(dir, "profiles"), { mode: 0o700 });
  const db = new DatabaseSync(join(dir, "profiles", "desktop.sqlite"));
  db.exec(`CREATE TABLE members (
    id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL
  ) STRICT;
  CREATE TABLE desktops (
    member TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, content TEXT NOT NULL
  ) STRICT;
  INSERT INTO members VALUES ('m','A','','');
  INSERT INTO desktops VALUES ('m',3,'{"legacy":true}');
  PRAGMA user_version=1`);
  return db;
}

const dbFile = dir => join(dir, "profiles", "desktop.sqlite");
const tables = db => db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")
  .all().map(row => row.name);
const currentTables = ["music_links", "owner_desktop"];

test("fresh installs and upgrades from v1 to v6 remove retired tables transactionally", t => {
  const fresh = openProfiles(directory(t));
  assert.deepEqual(tables(fresh.db), currentTables);
  assert.throws(() => fresh.db.exec("INSERT INTO owner_desktop VALUES ('m',1,'{}')"), /CHECK/);
  assert.throws(() => fresh.db.exec("INSERT INTO music_links VALUES ('m','file')"), /CHECK/);
  fresh.close();

  const dir = directory(t);
  const old = legacy(dir);
  old.exec("CREATE TABLE owner_desktop (collision INTEGER)");
  old.close();
  assert.throws(() => openProfiles(dir), /already exists/);
  const check = new DatabaseSync(dbFile(dir));
  assert.equal(check.prepare("PRAGMA user_version").get().user_version, 1);
  assert.deepEqual(tables(check), ["desktops", "members", "owner_desktop"]);
  assert.equal(check.prepare("SELECT revision FROM desktops").get().revision, 3);
  check.exec("DROP TABLE owner_desktop; PRAGMA user_version=7");
  check.close();
  for (const open of [openProfiles, purgeLegacyProfiles])
    assert.throws(() => open(dir), /版本不兼容/);
  const future = new DatabaseSync(dbFile(dir));
  assert.equal(future.prepare("SELECT revision FROM desktops").get().revision, 3);
  future.exec("PRAGMA user_version=1");
  future.close();

  const updated = openProfiles(dir);
  assert.equal(updated.db.prepare("PRAGMA user_version").get().user_version, 6);
  assert.deepEqual(tables(updated.db), currentTables);
  assert.equal(updated.db.prepare("SELECT * FROM owner_desktop").get(), undefined);
  updated.close();
});

function oldDesktop(dir, marker) {
  const old = legacy(dir);
  old.exec(`PRAGMA secure_delete=OFF;
    ALTER TABLE members ADD COLUMN role TEXT NOT NULL DEFAULT 'user';
    CREATE TABLE tickets (digest TEXT PRIMARY KEY, member TEXT NOT NULL REFERENCES members(id), expires INTEGER);
    CREATE TABLE shares (member TEXT PRIMARY KEY REFERENCES members(id), content TEXT NOT NULL);
    CREATE TABLE music_links (principal TEXT NOT NULL, folder TEXT NOT NULL, PRIMARY KEY(principal,folder));
    CREATE TABLE owner_desktop (member TEXT PRIMARY KEY CHECK(member='owner'), revision INTEGER NOT NULL, content TEXT NOT NULL) STRICT;
    INSERT INTO owner_desktop VALUES ('owner',7,'{"default":true}');
    INSERT INTO music_links VALUES ('owner','retained');
    PRAGMA user_version=5`);
  old.prepare("UPDATE members SET hash=?").run(marker);
  old.prepare("UPDATE desktops SET content=?").run(marker);
  old.prepare("INSERT INTO tickets VALUES (?, 'm', 1)").run(marker);
  old.prepare("INSERT INTO shares VALUES ('m', ?)").run(marker);
  old.prepare("INSERT INTO music_links VALUES ('m', ?)").run(marker);
  old.close();
}

function onlyDefault(db, version) {
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, version);
  assert.deepEqual({...db.prepare("SELECT * FROM owner_desktop").get()},
    {member:"owner", revision:7, content:'{"default":true}'});
  assert.deepEqual(db.prepare("SELECT * FROM music_links").all().map(row=>({...row})),
    [{principal:"owner", folder:"retained"}]);
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
}

test("v5 cleanup deletes retired data and retains the default desktop and music links across restarts", t => {
  const dir = directory(t);
  const marker = randomUUID();
  oldDesktop(dir, marker);
  assert.ok(readFileSync(dbFile(dir)).includes(marker));
  for (let i=0; i<2; i++) {
    const {db,close} = openProfiles(dir);
    onlyDefault(db, 6);
    assert.deepEqual(tables(db), currentTables);
    assert.throws(() => db.exec("INSERT INTO music_links VALUES ('m','file')"), /CHECK/);
    for (const file of readdirSync(join(dir, "profiles")))
      assert.equal(readFileSync(join(dir, "profiles", file)).includes(marker), false);
    close();
  }
});

test("updater rollback cleanup keeps a readable empty v5 schema without following links", t => {
  const dir = directory(t);
  purgeLegacyProfiles(dir);
  assert.deepEqual(readdirSync(dir), []);
  const marker = randomUUID();
  oldDesktop(dir, marker);
  const altered = new DatabaseSync(dbFile(dir));
  altered.exec("CREATE TRIGGER wipe AFTER DELETE ON members BEGIN DELETE FROM owner_desktop; END");
  altered.close();
  for (const open of [openProfiles, purgeLegacyProfiles])
    assert.throws(() => open(dir), /数据库结构/);
  const intact = new DatabaseSync(dbFile(dir));
  assert.equal(intact.prepare("SELECT revision FROM owner_desktop").get().revision, 7);
  intact.exec("DROP TRIGGER wipe");
  intact.close();
  const other = directory(t);
  symlinkSync(dir, join(other, "volume"));
  for (const open of [openProfiles, purgeLegacyProfiles])
    assert.throws(() => open(join(other, "volume")), /数据目录/);
  symlinkSync(join(dir, "profiles"), join(other, "profiles"));
  assert.throws(() => purgeLegacyProfiles(other), /0700/);
  const hardlink = join(other, "copy");
  linkSync(dbFile(dir), hardlink);
  assert.throws(() => purgeLegacyProfiles(dir), /数据库文件/);
  rmSync(hardlink);
  assert.ok(readFileSync(dbFile(dir)).includes(marker));
  for (let i=0; i<2; i++) {
    purgeLegacyProfiles(dir);
    const db = new DatabaseSync(dbFile(dir), {readOnly:true});
    onlyDefault(db, 5);
    for (const name of ["members", "desktops", "tickets", "shares"])
      assert.equal(db.prepare("SELECT count(*) AS n FROM " + name).get().n, 0);
    db.close();
    assert.equal(readFileSync(dbFile(dir)).includes(marker), false);
  }
});

test("read-only metrics aggregate Linux counters without exposing interfaces and coalesce samples", async () => {
  assert.equal(traffic("invalid"), null);
  assert.deepEqual(
    traffic(
      "lo: 3 1 0 0 0 0 0 0 8 0 0 0 0 0 0 0\n eth0: 5 0 0 0 0 0 0 0 9 1 0 0 0 0 0 0",
    ),
    { received: 5, sent: 9 },
  );
  const collect = monitor(tmpdir());
  const [a, b] = await Promise.all([collect(), collect()]);
  assert.ok(a.memory.total > 0 && a.disk.total > 0);
  assert.equal(a, b);
});

async function start(t, dataDir, photoRoots = []) {
  const server = await createCueServer({dataDir, accountsEnabled: true, weather: false, photoRoots});
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  const stop = () => server.listening && new Promise(resolve => server.close(resolve));
  t.after(stop);
  const send = fetch;
  const request = (path, cookie = "", data, headers) => send(origin + "/api/" + path, {
    method: data ? "POST" : "GET",
    headers: {
      origin, cookie, "Content-Type": "application/json",
      "X-CueSky-Action": "account", ...headers,
    },
    body: data ? JSON.stringify(data) : undefined,
  });
  return {request, stop, origin};
}
function cookie(response) {
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie").split(";")[0];
}

const path = "profile/desktop";
const empty = {user: null, owner: true, revision: 0, doc: null};

test("v4 tickets cannot sign in, read private data, delegate access or change the default desktop", async t => {
  const dir = directory(t);
  const old = legacy(dir);
  const ticket = randomBytes(32).toString("hex");
  old.exec(`ALTER TABLE members ADD COLUMN role TEXT NOT NULL DEFAULT 'user';
    UPDATE members SET role='admin',hash='legacy';
    CREATE TABLE tickets (digest TEXT PRIMARY KEY, member TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE shares (member TEXT PRIMARY KEY, content TEXT NOT NULL);
    CREATE TABLE music_links (principal TEXT NOT NULL, folder TEXT NOT NULL, PRIMARY KEY(principal,folder));
    INSERT INTO music_links VALUES ('m','private');
    INSERT INTO music_links VALUES ('owner','retained');
    PRAGMA user_version=4`);
  old.prepare("INSERT INTO tickets VALUES (?, 'm', ?)").run(
    createHash("sha256").update(ticket).digest("hex"), Date.now() + 3_600_000,
  );
  old.close();

  const {request, stop} = await start(t, dir);
  const client = "cue_member=" + ticket;
  const first = await request("account", client);
  const expired = "cue_member=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict";
  assert.deepEqual(first.headers.getSetCookie(), [expired]);
  const setupResponse = await request("account/setup", client, {password: randomUUID()});
  assert.equal(setupResponse.headers.getSetCookie()[1], expired);
  const setup = cookie(setupResponse);
  const status = await (await request("account", client)).json();
  assert.equal(status.admin, false);
  assert.equal(status.authenticated, false);
  assert.equal(Object.hasOwn(status, "memberId"), false);
  assert.equal((await request(path, client)).status, 401);
  assert.equal((await request("music", client)).status, 401);
  const owner = cookie(await request("account/access", setup, {publicHome: true}));
  assert.deepEqual(await (await request(path, client)).json(), {user: null});
  assert.deepEqual(await (await request(path, owner + "; " + client)).json(), empty);
  assert.equal((await request(path, client, {id:"owner"})).status, 401);
  assert.equal((await request(path, owner, {id:"m"})).status, 401);
  assert.equal((await request("music", client)).status, 401);
  assert.equal((await request("gallery/install", client, {}, {"X-CueSky-Action":"gallery"})).status, 401);
  assert.equal((await request("gallery", client).then(r=>r.json())).mode, "readonly");
  assert.equal((await request("metrics", client)).status, 403);
  for (const identity of [client, owner]) {
    for (const route of ["profile", "profile/roster"])
      assert.equal((await request(route, identity)).status, 404, route);
    for (const action of ["create", "login", "logout", "role", "password", "reset", "disable",
      "share", "unshare", "roster", "inbox/list", "inbox/send", "inbox/get"])
      assert.equal((await request("profile/" + action, identity, {})).status, 404, action);
  }
  await stop();
  const stored = openProfiles(dir);
  assert.deepEqual(tables(stored.db), currentTables);
  assert.deepEqual(stored.db.prepare("SELECT * FROM music_links").all().map(row => ({...row})),
    [{principal:"owner", folder:"retained"}]);
  assert.equal(stored.db.prepare("SELECT * FROM owner_desktop").get(), undefined);
  stored.close();
});

test("default desktop requires a login, survives restart and detects stale edits", async t => {
  const dataDir = directory(t);
  const {request, stop} = await start(t, dataDir);
  const credentials = {password: randomUUID()};
  const doc = portable({
    groups: ["Desk"],
    items: [],
    engine: "Google",
    feeds: [],
    config: { city: "成都", lat: 30.6, lon: 104.1 },
    widgets: [{ id: "note", kind: "备忘录", text: "one" }],
    grids: {
      "desk-Desk": { cols: 6, cells: { note: { x: 1, y: 1, w: 2, h: 2 } } },
    },
  });
  const change = { id: "owner", revision: 0, doc };
  assert.deepEqual(await (await request(path)).json(), {user: null});
  assert.equal((await request(path, "", change)).status, 401);
  assert.equal((await request("music")).status, 401);
  const first = cookie(await request("account/setup", "", credentials));
  const admin = cookie(await request("account/access", first, {publicHome: true}));
  assert.equal((await request("metrics", first)).status, 403);
  assert.equal((await request("metrics", admin)).status, 404);
  assert.equal((await request("containers", admin)).status, 404);
  assert.deepEqual(await (await request(path, admin)).json(), empty);
  assert.equal((await request(path, first, change)).status, 401);
  assert.equal((await request(path, admin, {...change, revision: -1})).status, 400);
  assert.equal((await request(path, admin, {...change, doc: {}})).status, 400);
  assert.deepEqual(await (await request(path, admin, change)).json(), {revision: 1});
  assert.equal((await request(path, admin, change)).status, 409);
  await stop();
  const {request: restored} = await start(t, dataDir);
  const login = cookie(await restored("account/login", "", credentials));
  const loaded = await restored(path, login);
  const baseHash = loaded.headers.get("X-CueSky-Base");
  assert.match(baseHash, /^[a-f0-9]{64}$/);
  assert.deepEqual(await loaded.json(), {...empty, revision: 1, doc});
  const version = value => restored(path, login, undefined, {"X-CueSky-Version":value}).then(r=>r.json());
  assert.deepEqual(await version("identity"), {user:null, owner:true, identityOnly:true});
  assert.deepEqual(await version("owner.1." + baseHash), {user:null, owner:true, revision:1});
  // A missing or stale baseline must force a full read, including after a
  // database restore that reused the same revision.
  assert.deepEqual(await version("owner.1"), {...empty, revision: 1, doc});
  assert.deepEqual(await version("owner.1." + "a".repeat(64)), {...empty, revision: 1, doc});
  assert.deepEqual(await version("other.1"), {...empty, revision: 1, doc});
  const next = {...change, revision: 1, baseHash};
  for (const stale of [undefined, "a".repeat(64)]) {
    const refused = await restored(path, login, {...next, baseHash: stale});
    assert.equal(refused.status, 409);
  }
  const results = await Promise.all([restored(path,login,next),restored(path,login,next)]);
  assert.deepEqual(results.map(r=>r.status).sort(), [200,409]);
  assert.equal((await version("owner.1")).revision, 2);
  assert.deepEqual(await (await restored(path, admin)).json(), {user:null});
});

// Emulate the two IndexedDB operations used by local checkpoints in Node.
function checkpointStore(t) {
  const files = new Map();
  function transaction() {
    const tx = { objectStore: () => ({
      put: (value, key) => files.set(key, structuredClone(value)),
      get(key) {
        const read = { result: structuredClone(files.get(key)) };
        queueMicrotask(() => { read.onsuccess?.(); tx.oncomplete(); });
        return read;
      },
    }) };
    return tx;
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: {
    open(name) {
      assert.equal(name, "cuesky.versions.v2.owner");
      const request = { result: { close() {}, transaction } };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "indexedDB", previous);
    else delete globalThis.indexedDB;
  });
}

test("two sessions preserve private links, refuse stale choices and keep folder grants out of conflict backups", async t => {
  const dir = directory(t);
  const root = realpathSync(directory(t));
  for (const name of ["local-album", "remote-album"]) mkdirSync(join(root, name));
  const { request, origin } = await start(t, dir, [root]);
  const credentials = { password: randomUUID() };
  const a = { cookie: cookie(await request("account/setup", "", credentials)), cache: new Map() };
  const b = { cookie: cookie(await request("account/login", "", credentials)), cache: new Map() };
  const db = new DatabaseSync(dbFile(dir));
  t.after(() => db.close());
  const feed = "https://example.com/feed?token=subscription";
  const monitor = { href: "https://example.com/dashboard?signature=panel", enabled: false };
  a.cache.set("cuesky.device-links.v1.owner", JSON.stringify({ monitor }));
  const initial = { ...accountProfile({
    groups: ["Desk"], engine: "Google", config: { city: "成都" },
    items: [{ id:"one", name:"A", group:"Desk", url:"https://example.com/?token=share",
      lan:"http://localhost:8800/?keyword=example" }],
    feeds: [{ title:"Feed", url:feed }], widgets: [{ id:"news", kind:"资讯聚合", feed }],
  }), icons: {} };
  delete initial.desktop.deviceLinks;
  db.prepare("INSERT INTO owner_desktop VALUES ('owner',5,?)").run(JSON.stringify(initial));

  // Serve real desktop GET/POST requests from two separate browser stores.
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let active = a;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: k => active.cache.get(k) ?? null, setItem: (k, v) => active.cache.set(k, v),
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  });
  const send = fetch;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "/catalog.json") return Response.json({ wallpapers: [] });
    if (url === "/api/runtime") return Response.json({ accounts: true });
    if (url === "/api/desktop-starter") return new Response(null, { status: 204 });
    assert.equal(url, "/api/profile/desktop");
    return send(origin + url, { ...options, headers: { ...options.headers, origin, cookie: active.cookie } });
  });
  const A = await import("../preview/full/runtime.js?cold-a");
  const B = await import("../preview/full/runtime.js?cold-b");
  const save = (rt, state, patch) => rt.demoApi("state", { ...state, ...patch }, "PUT");
  const first = await A.demoApi("state");
  assert.equal(first._sync.dirty, true);
  const edited = await save(A, first, { config: { ...first.config, city: "深圳" } });
  const other = structuredClone(initial);
  other.desktop.items.push({ ...initial.desktop.items[0], id:"two", name:"B" });
  const swap = db.prepare("UPDATE owner_desktop SET content=? WHERE member='owner'");
  swap.run(JSON.stringify(other)); // restored backup also has revision 5
  const merged = await A.syncDesktop(edited);
  assert.equal(merged.notice, "");
  assert.equal(merged.state._sync.revision, 6);
  assert.equal(merged.state.config.city, "深圳");
  assert.deepEqual(merged.state.items, other.desktop.items);
  assert.deepEqual(merged.state.deviceLinks, { monitor });
  const topology = { href: "https://example.com/map?token=shared", enabled: true };
  const links = { monitor, topology };
  const panels = await A.syncDesktop(await save(A, merged.state, { deviceLinks: links }));
  assert.equal(panels.notice, "");

  active = b;
  const second = await B.demoApi("state");
  assert.deepEqual(second.deviceLinks, links);
  const changed = await B.syncDesktop(await save(B, second, { config: { ...second.config, city: "上海" } }));
  assert.equal(changed.notice, "");
  active = a;
  assert.equal((await request("account/logout", a.cookie, {})).status, 200);
  a.cookie = cookie(await request("account/login", "", credentials));
  const back = await A.demoApi("state");
  assert.equal(back.config.city, "上海");
  assert.deepEqual(back.items, other.desktop.items);
  assert.equal(back.feeds[0].url, feed);
  assert.equal(back.widgets[0].feed, feed);
  assert.deepEqual(back.deviceLinks, links);

  const dirty = await save(A, back, { config: { ...back.config, city: "重庆" } });
  const current = () => db.prepare("SELECT revision,content FROM owner_desktop").get();
  const restored = JSON.parse(current().content);
  restored.desktop.config.city = "北京";
  swap.run(JSON.stringify(restored));
  const conflict = await A.syncDesktop(dirty);
  assert.equal(conflict.conflict, back._sync.revision);
  restored.desktop.config.city = "南京";
  swap.run(JSON.stringify(restored));
  const stale = await A.syncDesktop(dirty, { local: true, revision: conflict.conflict });
  assert.equal(stale.conflict, conflict.conflict);
  assert.deepEqual(JSON.parse(current().content), restored);
  assert.equal((await A.demoApi("state")).config.city, "重庆");

  checkpointStore(t);
  const [{ id }] = (await (await request("photos?folders=1", a.cookie)).json()).folders;
  const album = (subdir, photoInterval) => ({
    id: "album", kind: "照片", photoInterval, photoFolders: [{id, subdir}],
  });
  const localCard = album("local-album", 30), remoteCard = album("remote-album", 60);
  restored.desktop.widgets = [remoteCard];
  let state = dirty;
  for (const local of [true, false]) {
    swap.run(JSON.stringify(restored));
    const edit = await save(A, state, { widgets: [localCard], config: { ...state.config, city: local ? "重庆" : "杭州" } });
    const { conflict: revision } = await A.syncDesktop(edit);
    assert.equal(revision, state._sync.revision);
    const result = await A.syncDesktop(edit, { local, revision });
    assert.equal(result.notice, "");
    state = result.state;
    assert.deepEqual(state.widgets[0].photoFolders, (local ? localCard : remoteCard).photoFolders);
    b.cookie = cookie(await request("account/login", "", credentials));
    active = b;
    assert.deepEqual((await B.demoApi("state")).widgets[0].photoFolders, state.widgets[0].photoFolders);
    active = a;
    const [version] = await A.listVersions();
    const json = await A.versionFile(version.key);
    assert.ok(!json.includes(id));
    assert.doesNotMatch(json, /photoFolders|local-album|remote-album/);
    const snapshot = A.readUserBackup(json);
    assert.equal(snapshot.desktop.widgets[0].photoInterval, local ? 60 : 30);
    assert.deepEqual(snapshot.desktop.deviceLinks, links);
    assert.equal((await A.restoreUserBackup(snapshot, state)).widgets[0].photoFolders, undefined);
  }
});

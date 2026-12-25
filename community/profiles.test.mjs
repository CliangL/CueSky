import { test } from "node:test";
import assert from "node:assert/strict";
import { backup, DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { openProfiles } from "./profiles.mjs";

test("profile migration, volume reuse and recovery of a consistent SQLite snapshot", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "desktop-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = join(dir, "desktop.json");
  writeFileSync(config, '{"maxProfiles":0}');
  assert.throws(() => openProfiles(dir, dir));
  writeFileSync(config, '{"maxProfiles":6}');
  const store = openProfiles(dir, dir);
  assert.equal(store.settings.maxProfiles, 6);
  store.db.exec(`DROP TABLE owner_desktop; ALTER TABLE members DROP COLUMN role; DROP TABLE music_links;
    INSERT INTO members VALUES ('m','A','','');
    INSERT INTO desktops VALUES ('m',3,'{}');
    DROP TABLE tickets; DROP TABLE shares; PRAGMA user_version=1`);
  store.close();
  const updated = openProfiles(dir);
  assert.equal(
    updated.db.prepare("SELECT COUNT(*) AS n FROM shares").get().n,
    0,
  );
  const file = join(dir, "copy.sqlite");
  await backup(updated.db, file);
  updated.db.exec("DELETE FROM members");
  assert.equal(
    updated.db.prepare("SELECT COUNT(*) AS n FROM desktops").get().n,
    0,
  );
  updated.close();
  const restored = new DatabaseSync(file);
  assert.equal(
    restored.prepare("SELECT revision FROM desktops").get().revision,
    3,
  );
  assert.equal(
    restored.prepare("PRAGMA integrity_check").get().integrity_check,
    "ok",
  );
  restored.close();
  assert.equal(readFileSync(config, "utf8"), '{"maxProfiles":6}');
});

import { traffic, monitor } from "./metrics.mjs";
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
import { inbox } from "./inbox.mjs";
test("ephemeral mailbox enforces audience, expiry and size limits", (t) => {
  let time = 0;
  const box = inbox(() => time);
  t.after(() => box.close());
  const a = { id: "a", name: "A" },
    b = { id: "b", name: "B" };
  const send = (value) => box.handle("send", a, { kind: "text", value }, b);
  const [row] = send("hello").items;
  assert.throws(() => send("a".repeat(65537)));
  assert.equal(box.handle("get", b, row).value, "hello");
  assert.throws(() => box.handle("get", { id: "c" }, row));
  assert.throws(() =>
    box.handle("send", a, { kind: "file", name: "../demo", value: "OA==" }, b),
  );
  time = 900000;
  assert.throws(() => box.handle("get", b, row));
  assert.deepEqual(box.handle("list", a).items, []);
});

import { createCueServer } from "./server.mjs";
import { randomUUID } from "node:crypto";
import { portable } from "../web/desktopBackup.js";
test("member sessions and desktop revisions survive restart without exposing private devices", async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), "members-"));
  let server, origin;
  async function start() {
    server = await createCueServer({
      dataDir,
      accountsEnabled: true,
      weather: false,
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    origin = "http://127.0.0.1:" + server.address().port;
  }
  const stop = () => new Promise((r) => server.close(r));
  t.after(async () => {
    if (server?.listening) await stop();
    rmSync(dataDir, { recursive: true, force: true });
  });
  await start();
  const request = (path, cookie = "", data) =>
    fetch(origin + "/api/" + path, {
      method: data ? "POST" : "GET",
      headers: {
        origin,
        cookie,
        "Content-Type": "application/json",
        "X-CueSky-Action": "account",
      },
      body: data ? JSON.stringify(data) : undefined,
    });
  const cookie = (res) => res.headers.get("set-cookie").split(";")[0];
  const credentials = { password: randomUUID() };
  const first = cookie(
    await request("account/setup", "", credentials),
  );
  const access = await request("account/access", first, { publicHome: true });
  assert.equal(access.status, 200);
  const admin = cookie(access);
  assert.equal((await request("metrics", first)).status, 403);
  assert.equal((await request("metrics", admin)).status, 404);
  assert.equal((await request("containers", admin)).status, 404);
  const auth = { name: "Example", password: "001234", remember: true };
  assert.equal((await request("profile/create", "", auth)).status, 403);
  assert.equal((await request("profile/create", admin, auth)).status, 200);
  const login = await request("profile/login", "", auth);
  const client = cookie(login),
    { user } = await login.json();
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
  const path = "profile/desktop",
    change = { id: user.id, revision: 0, doc };
  const primary = { id: "owner", revision: 0, doc: { ...doc, desktop: { ...doc.desktop, engine: "Bing" } } };
  assert.deepEqual(await (await request(path, admin)).json(), {user:null,owner:true,revision:0,doc:null});
  assert.equal((await request(path, "", primary)).status, 401);
  assert.equal((await request(path, client, primary)).status, 401);
  assert.equal((await request(path, admin, primary)).status, 200);
  assert.equal((await request(path, admin, primary)).status, 409);
  assert.equal((await request(path, client, change)).status, 200);
  await stop();
  await start();
  const relogin = cookie(await request("account/login", "", credentials));
  assert.deepEqual(await (await request(path, relogin)).json(), {user:null,owner:true,revision:1,doc:primary.doc});
  const saved = await (await request(path, client)).json();
  assert.equal(saved.revision, 1);
  assert.deepEqual(saved.doc, doc);
  assert.equal((await request(path, client, change)).status, 409);
  assert.equal((await request(path, admin, change)).status, 401);
  assert.equal(
    (await request("profile/inbox/list", client, { user: user.id })).status,
    404,
  );
  assert.equal((await request("profile/logout", client, {})).status, 200);
  assert.deepEqual(await (await request(path, client)).json(), { user: null });
});

// Run in a separate Node process against a fresh, disposable Unix socket.
// Only the HTTP transport is emulated; use the application's real sync client.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { request } from "node:http";

const prefix = "/app/com-cliang-cuesky";
const origin = "http://example.invalid:16666";

export async function smoke(socketPath, restart) {
  const saved = new Map();
  function stub(key, value) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true });
  }
  const storage = new Map(), cookies = new Map(), calls = [];
  let admin = true, forwardOrigin = false, conflicting = false;
  stub("location", { origin });
  stub("document", { querySelector: sel => sel === 'meta[name="cuesky-prefix"]' ? { content: prefix } : null });
  stub("localStorage", { getItem: k => storage.get(k) ?? null, setItem: (k,v) => storage.set(k,v) });
  stub("fetch", (path, options = {}) => new Promise((resolve, reject) => {
    assert(path.startsWith(prefix + "/"));
    const { method = "GET", signal, headers = {}, body } = options;
    calls.push({ method, path: path.slice(prefix.length), signal, version: headers["X-CueSky-Version"] });
    const req = request({ socketPath, path, signal, method, agent: false, timeout: 15000,
      headers: { ...headers, host: "example.invalid", referer: origin + prefix,
        ...(forwardOrigin && method === "POST" && { origin }),
        ...(conflicting && method === "POST" && {origin: "https://conflict.invalid"}),
        "x-trim-userid": admin ? "1000" : "1001", "x-trim-isadmin": String(admin),
        cookie: [...cookies.values()].join("; ") } }, res => {
      for (const row of res.headers["set-cookie"] ?? []) {
        const pair = row.split(";")[0];
        cookies.set(pair.split("=")[0], pair);
      }
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("error", reject);
      res.on("end", () => resolve(new Response(res.statusCode === 204 ? null : Buffer.concat(chunks),
        { status: res.statusCode, headers: res.headers })));
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(Error("Socket timeout")));
    req.end(body);
  }));
  try {
    const { appPath, postApi } = await import("../web/appPath.js");
    const { galleryThumbnail } = await import("../web/wallpaper.js");
    const image = "a".repeat(64) + ".jpg";
    const wall = "/api/files/" + image;
    const thumbnail = `/runtime/thumb/${image}/960.webp`;
    assert.equal(galleryThumbnail({ thumbnail: "/jiangnan.webp" }), prefix + "/jiangnan.webp");
    assert.equal(galleryThumbnail({ wall, thumbnail }), prefix + thumbnail);
    assert.equal(galleryThumbnail({ wall }), prefix + thumbnail);
    assert.equal(galleryThumbnail({ wall: "" }), prefix + "/lake.png");
    assert.equal(galleryThumbnail({ wall: "blob:local" }), "blob:local");
    const { demoApi, syncDesktop, exportUserBackup, readUserBackup, restoreRoster } = await import("../preview/full/runtime.js");
    const { musicRequest } = await import("../web/musicLibrary.js");
    const api = async (path, body) => {
      const res = body ? await postApi("/api/" + path, body) : await fetch(appPath("/api/" + path));
      assert.equal(res.status, 200, `${path}: HTTP ${res.status}`);
      return res.json();
    };
    assert.equal((await api("account")).initialized, false);
    const secret = () => randomBytes(20).toString("hex");
    const owner = { password: secret() };
    const member = { name: "Smoke", role: "user", password: secret(), remember: true };
    assert.equal((await api("account/setup", owner)).authenticated, true);
    // Use the real prefixed endpoint. A private home must recheck the
    // session even with a valid validator from an earlier authorized read.
    const catalogue = () => fetch(appPath("/catalog.json"));
    const loaded = await catalogue();
    assert.equal(loaded.status, 200);
    const initial = await loaded.json();
    const refs = Object.values(initial.openings ?? {}).flat();
    async function checkOpeningAccess(allowed) {
      if (!refs.length) return;
      const home = await fetch(appPath("/"));
      assert.equal(home.status, allowed ? 200 : 303);
      const hints = ["/catalog.json", "/api/runtime", "/api/desktop-starter"]
        .map(path => `<${prefix}${path}>; rel=preload; as=fetch; crossorigin; fetchpriority=low`)
        .join(", ");
      assert.equal(home.headers.get("link"), allowed ? hints : null);
      if (!allowed) {
        const login = await fetch(appPath("/login"));
        assert.equal(login.status, 200);
        assert.equal(login.headers.get("link"), null);
      }
      const response = await catalogue();
      assert.equal(response.status, allowed ? 200 : 401);
      if (allowed) assert.deepEqual((await response.json()).openings, initial.openings);
      for (const { hash, bytes } of refs) {
        assert.match(hash, /^[a-f0-9]{64}$/);
        const path = appPath("/runtime/opening/" + hash + ".bin");
        const result = await fetch(path, allowed ? {} : {headers: {"If-None-Match": '"' + hash + '"'}});
        assert.equal(result.status, allowed ? 200 : 401);
        if (!allowed) continue;
        assert.match(result.headers.get("cache-control"), /^private, no-cache, must-revalidate$/);
        const data = Buffer.from(await result.arrayBuffer());
        assert.equal(data.length, bytes);
        assert.equal(createHash("sha256").update(data).digest("hex"), hash);
      }
    }
    await checkOpeningAccess(true);
    await api("account/logout", {});
    await checkOpeningAccess(false);
    // Ordinary owner sessions intentionally expire on process restart.
    const login = await api("account/login", { ...owner, remember: true });
    assert(login.admin && login.remember);
    await api("account/access", { publicHome: true });
    if (import.meta.main) {
      const gallery = await postApi("/api/gallery/check", {});
      assert.equal(gallery.status, 409);
      assert.equal((await gallery.json()).error, "服务尚未配置壁纸源");
    }
    const { members } = await api("profile/create", member);
    const id = members[0].id;
    const folders = () => musicRequest("?folders=1");
    const grant = { id: (await folders()).folders[0].id, target: id, enabled: true };
    await musicRequest("/link", grant);
    const primary = await demoApi("state");
    assert.equal(primary._sync.revision, 0);
    assert.equal(primary.syncMode, undefined);
    const backup = readUserBackup(await exportUserBackup(primary));
    assert.deepEqual(backup.members, [{name:member.name,role:"user",disabled:false}]);
    const addition = {name:"Recovered",role:"admin",disabled:false};
    const rows = [{...backup.members[0],role:"admin"}, addition];
    conflicting = true;
    await assert.rejects(restoreRoster(rows));
    conflicting = false;
    assert.equal((await postApi("/api/profile/roster", {members:[addition,addition]})).status,400);
    assert.equal((await postApi("/api/profile/roster", {members:[{...addition,hash:"x"}]})).status,400);
    assert.deepEqual((await api("profile/roster")).members,backup.members);
    assert.deepEqual(await restoreRoster(rows), {added:1,kept:1});
    assert.deepEqual(await restoreRoster(rows), {added:0,kept:2});
    assert.equal((await api("profile")).members.find(m=>m.name===member.name).id,id);
    assert(primary.ownerDesktop && !primary.profileId);
    const modified = await demoApi("state", { ...primary, engine: "Bing" }, "PUT");
    const synced = await syncDesktop(modified);
    assert.equal(synced.notice, "");
    assert.equal(synced.state._sync.revision, 1);
    assert.equal((await api("profile/desktop")).doc.desktop.engine, "Bing");
    const ownerCookies = new Map(cookies);
    cookies.clear();
    admin = false;
    assert.equal((await api("profile/login", member)).user.id, id);
    assert.equal((await folders()).folders.length, 1);
    assert.equal((await postApi("/api/music/link", grant)).status, 403);
    const state = await demoApi("state");
    assert.equal(state.profileId, id);
    assert.equal((await fetch(appPath("/api/profile/roster"))).status,403);
    assert.equal((await postApi("/api/profile/roster",{members:rows})).status,403);
    assert.deepEqual(readUserBackup(await exportUserBackup(state)).members,[]);
    const item = { id: "test1", name: "收藏验收", url: "https://example.com/", lan:"http://nas.local:8080/", group: "QA" };
    let current = state;
    for (const revision of [0, 1]) {
      forwardOrigin = revision === 1;
      const group = revision ? "QA改名" : "QA";
      const feeds = revision ? [] : state.feeds.slice(0, 1);
      assert.equal(feeds.length, 1 - revision);
      const items = [{ ...item, group, name: item.name + revision }];
      if (!revision) items.push({ ...item, id: "test2", name: "待删除" });
      const edited = await demoApi("state", { ...current, groups: [group], items, feeds }, "PUT");
      calls.length = 0;
      const result = await syncDesktop(edited);
      assert.equal(result?.notice, "");
      assert.equal(result.state._sync.revision, revision + 1);
      assert.deepEqual(calls.map(c => c.method + " " + c.path), [
        "GET /api/profile/desktop", "GET /api/gateway/write-token", "POST /api/profile/desktop", "GET /api/profile/desktop",
      ]);
      assert.equal(calls[0].version, id + "." + revision);
      assert(calls[1].signal && calls[1].signal === calls[2].signal);
      if (revision === 0 && restart) {
        await restart();
        const afterRestart = await api("profile/desktop");
        assert.equal(afterRestart.user?.id, id);
        assert.equal(afterRestart.revision, 1);
        await checkOpeningAccess(true);
      }
      await api("profile/logout", {});
      assert.equal((await api("profile/desktop")).user, null);
      await api("profile/login", member);
      storage.clear();
      current = await demoApi("state");
      assert.equal(current._sync.revision, revision + 1);
      assert.equal(current.items[0].name, item.name + revision);
      assert.equal(current.items[0].group, group);
      assert.equal(current.items[0].lan, item.lan);
      assert.equal(current.items.length, items.length);
      assert.deepEqual(current.groups, [group]);
      assert.deepEqual(current.feeds, feeds);
    }
    await api("profile/logout", {});
    admin = true;
    cookies.clear();
    for (const [k,v] of ownerCookies) cookies.set(k,v);
    const ownerSession = await api("account");
    assert(ownerSession.authenticated && ownerSession.remember);
    storage.clear();
    assert.deepEqual((await api("profile/roster")).members,[{...addition, disabled:true}, ...backup.members]);
    const ownerRestored = await demoApi("state");
    assert(ownerRestored.ownerDesktop && !ownerRestored.profileId);
    assert.equal(ownerRestored.engine, "Bing");
    assert.equal(ownerRestored._sync.revision, 1);
    const restoredAdmin = (await api("profile")).members.find(m=>m.name===addition.name);
    assert(restoredAdmin.disabled && restoredAdmin.role === "admin");
    const recovered = {name:addition.name,password:secret()};
    await api("profile/reset",{id:restoredAdmin.id,password:recovered.password});
    await musicRequest("/link", { ...grant, enabled: false });
    if (refs.length) await api("account/access", { publicHome: false });
    await api("account/logout", {});
    cookies.clear();
    admin = false;
    await api("profile/login", recovered);
    assert.equal((await fetch(appPath("/api/profile/roster"))).status,403);
    assert.equal((await postApi("/api/profile/roster",{members:rows})).status,403);
    await api("profile/logout", {});
    await api("profile/login", member);
    assert.equal((await folders()).folders.length, 0);
    await checkOpeningAccess(true);
    await api("profile/logout", {});
    await checkOpeningAccess(false);
    return refs.length;
  } finally {
    for (const [key, old] of saved) {
      if (old) Object.defineProperty(globalThis, key, old);
      else delete globalThis[key];
    }
  }
}

if (import.meta.main) {
  const dir = process.cwd();
  assert.match(dir, /^\/tmp\/cuesky-smoke-[a-zA-Z0-9]+$/);
  assert.equal(process.env.TRIM_APPDEST, dir + "/target");
  assert.equal(process.env.TRIM_PKGVAR, dir + "/var");
  const checked = await smoke(dir + "/target/app.sock", () => {
    for (const op of ["stop", "start", "status"]) execFileSync("./cmd/main", [op]);
  });
  console.log("Opening transfers checked:", checked);
  console.log("PASS: isolated socket, accounts, member permissions, music, desktop sync, restart and re-login");
}

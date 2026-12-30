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
  let uid = "1000", admin = true, forwardOrigin = false, conflicting = false;
  stub("location", { origin });
  stub("document", { querySelector: sel => sel === 'meta[name="cuesky-prefix"]' ? { content: prefix } : null });
  const retired = "cuesky.profile.v1.00000000-0000-4000-8000-000000000001";
  storage.set(retired, "retired");
  storage.set("unrelated", "keep");
  stub("localStorage", {
    get length() { return storage.size; },
    key: i => [...storage.keys()][i] ?? null, removeItem: k => storage.delete(k),
    getItem: k => storage.get(k) ?? null, setItem: (k,v) => storage.set(k,v),
  });
  stub("fetch", (path, options = {}) => new Promise((resolve, reject) => {
    assert(path.startsWith(prefix + "/"));
    const { method = "GET", signal, headers = {}, body } = options;
    calls.push({ method, path: path.slice(prefix.length), signal, version: headers["X-CueSky-Version"] });
    const req = request({ socketPath, path, signal, method, agent: false, timeout: 15000,
      headers: { ...headers, host: "example.invalid", referer: origin + prefix,
        ...(forwardOrigin && method === "POST" && { origin }),
        ...(conflicting && method === "POST" && {origin: "https://preview.invalid"}),
        "x-trim-userid": uid, "x-trim-isadmin": String(admin),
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
    const { demoApi, syncDesktop, exportUserBackup, readUserBackup } = await import("../preview/full/runtime.js");
    const { musicRequest } = await import("../web/musicLibrary.js");
    const api = async (path, body) => {
      const res = body ? await postApi("/api/" + path, body) : await fetch(appPath("/api/" + path));
      assert.equal(res.status, 200, `${path}: HTTP ${res.status}`);
      return res.json();
    };
    assert.equal((await api("account")).initialized, false);
    const secret = () => randomBytes(20).toString("hex");
    const owner = { password: secret() };
    admin = false;
    assert.equal((await api("account")).canSetup, false);
    assert.equal((await postApi("/api/account/setup", owner)).status, 403);
    admin = true;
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
    for (const path of ["profile", "profile/roster", "profile/login", "profile/create"]) {
      assert.equal((await fetch(appPath("/api/" + path))).status, 404);
      await assert.rejects(postApi("/api/" + path, {}), /无效的写入接口/);
    }
    const folders = () => musicRequest("?folders=1");
    const library = await folders();
    assert.equal(library.users, undefined);
    assert.equal(library.folders[0].assigned, undefined);
    const grant = { id: library.folders[0].id, enabled: true };
    conflicting = true;
    assert.equal((await postApi("/api/music/link", grant)).status, 403);
    conflicting = false;
    assert.equal((await folders()).folders[0].active, false);
    await musicRequest("/link", grant);
    assert.equal((await folders()).folders[0].active, true);

    const album = "/api/photos?card=album";
    const roots = await (await fetch(appPath("/api/photos?folders=1"))).json();
    const photoFolders = [{id: roots.folders[0].id}];
    assert.equal((await fetch(appPath(album))).status, 403);
    const state = await demoApi("state");
    assert(state.ownerDesktop && !state.profileId);
    assert.deepEqual(state.feeds.map(f => f.title), ["Solidot", "少数派", "BBC"]);
    assert.equal(storage.has(retired), false);
    assert.equal(storage.get("unrelated"), "keep");
    assert.equal(state._sync.revision, 0);
    assert.equal(state.syncMode, undefined);
    const exported = await exportUserBackup(state);
    assert.deepEqual(Object.keys(JSON.parse(exported)).sort(), ["checksum", "desktop", "format", "icons", "musicFavorites", "scene"]);
    assert.equal(readUserBackup(exported).members, undefined);
    assert(!exported.includes(owner.password));
    const item = { id: "test1", name: "收藏验收", url: "https://example.com/", lan:"http://localhost:8080/", group: "QA" };
    const network = (await api("system")).nativeAccess;
    assert(network.editable);
    let current = state;
    for (const revision of [0, 1]) {
      forwardOrigin = revision === 1;
      const endpoint = { port: network.configuredPort, publicUrl: revision ? "https://example.com/" : "https://example.com/portal/" };
      conflicting = true;
      assert.equal((await postApi("/api/account/network", endpoint)).status, 403);
      conflicting = false;
      assert.equal((await api("account/network", endpoint)).publicUrl, endpoint.publicUrl);
      const group = revision ? "QA改名" : "QA";
      const feeds = revision ? [] : state.feeds.slice(0, 1);
      assert.equal(feeds.length, 1 - revision);
      const items = [{ ...item, group, name: item.name + revision }];
      if (!revision) items.push({ ...item, id: "test2", name: "待删除" });
      const widgets = [...state.widgets, { id: "album", kind: "照片", photoMode: "random",
        ...(!revision && {photoFolders}) }];
      const edited = await demoApi("state", { ...current, engine: "Bing", groups: [group], items, feeds, widgets }, "PUT");
      calls.length = 0;
      const result = await syncDesktop(edited);
      assert.equal(result?.notice, "");
      assert.equal(result.state._sync.revision, revision + 1);
      assert.deepEqual(calls.map(c => c.method + " " + c.path), [
        "GET /api/profile/desktop", "GET /api/gateway/write-token", "POST /api/profile/desktop", "GET /api/profile/desktop",
      ]);
      assert.equal(calls[0].version, revision ? "owner." + revision + "." + current._sync.baseHash : "owner.0");
      assert.match(result.state._sync.baseHash, /^[a-f0-9]{64}$/);
      assert(calls[1].signal && calls[1].signal === calls[2].signal);
      const files = await fetch(appPath(album));
      assert.equal(files.status, revision ? 403 : 200);
      if (!revision) {
        const {photos} = await files.json();
        assert.equal(photos.length, 1);
        assert.equal((await (await fetch(appPath(photos[0].src))).text()), "sample");
      }
      if (revision === 0 && restart) {
        await restart();
        const afterRestart = await api("profile/desktop");
        assert.equal(afterRestart.owner, true);
        assert.equal((await api("account")).remember, true);
        assert.equal((await folders()).folders[0].active, true);
        assert.equal(afterRestart.revision, 1);
        await checkOpeningAccess(true);
      }
      // The cookie alone cannot carry a session across a gateway identity or role change.
      if (revision === 0) uid = "1001";
      else admin = false;
      assert.equal((await api("account")).authenticated, false);
      assert.equal((await postApi("/api/account/network", endpoint)).status, 403);
      assert.deepEqual(await api("profile/desktop"), { user: null });
      assert.equal((await fetch(appPath("/api/music"))).status, 401);
      if (!admin) assert.equal((await postApi("/api/account/login", owner)).status, 403);
      uid = "1000";
      admin = true;
      assert.equal((await api("account")).authenticated, true);
      await api("account/logout", {});
      assert.deepEqual(await api("profile/desktop"), { user: null });
      assert.equal((await postApi("/api/profile/desktop", { id: "owner", revision: revision + 1 })).status, 401);
      assert.equal((await fetch(appPath("/api/music"))).status, 401);
      assert.equal((await postApi("/api/music/link", grant)).status, 401);
      assert.equal((await fetch(appPath(album))).status, 401);
      const guest = await demoApi("state");
      assert(!guest.ownerDesktop && !guest._sync && !guest.items.some(i => i.id === item.id));
      assert.equal((await api("account/login", { ...owner, remember: true })).authenticated, true);
      assert.equal((await api("system")).publicUrl, endpoint.publicUrl);
      storage.clear();
      current = await demoApi("state");
      assert(current.ownerDesktop && !current.profileId);
      assert.equal(current.engine, "Bing");
      const saved = current.widgets.find(w => w.id === "album");
      assert.deepEqual(saved.photoFolders, revision ? undefined : photoFolders);
      const backup = await exportUserBackup(current);
      assert(!backup.includes("photoFolders") && !backup.includes(photoFolders[0].id));
      assert.equal(readUserBackup(backup).desktop.widgets.find(w => w.id === "album").photoMode, "random");
      assert.equal(current._sync.revision, revision + 1);
      assert.equal(current.items[0].name, item.name + revision);
      assert.equal(current.items[0].group, group);
      assert.equal(current.items[0].lan, item.lan);
      assert.equal(current.items.length, items.length);
      assert.deepEqual(current.groups, [group]);
      assert.deepEqual(current.feeds, feeds);
    }
    await api("account/network", {port: network.configuredPort, publicUrl: network.publicUrl});
    await musicRequest("/link", { ...grant, enabled: false });
    assert.equal((await folders()).folders[0].active, false);
    if (refs.length) await api("account/access", { publicHome: false });
    await checkOpeningAccess(true);
    await api("account/logout", {});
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
  console.log("PASS: isolated socket, default user, guest isolation, music, desktop sync, restart and re-login");
}

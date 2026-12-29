import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import {
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  lstat,
  readdir,
  stat,
  writeFile,
  symlink,
  rm,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { join } from "node:path";
import { createCueServer, fnosGateway, network, shareSocket } from "./server.mjs";
import { randomBytes, X509Certificate } from "node:crypto";
import { createServer, get as httpGet, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { checkServerIdentity } from "node:tls";
import { sha } from "./gallery/store.mjs";
import { blockSize } from "./gallery/sealed.mjs";
import { releaseAddress, selectFeed } from "./gallery/sources.mjs";
import { deviceURL } from "../web/deviceLinks.js";

test("device views allow HTTPS and local HTTP without credentials or recursion", () => {
  const home = "https://example.com";
  const publicPage = "https://example.invalid/charts?view=cpu";
  const privatePage = new URL(publicPage);
  privatePage.password = "x";
  assert.equal(deviceURL(publicPage, home), publicPage);
  for (const host of [
    "localhost", "127.0.0.1", "[::1]", "[fd00::1]", [192, 168, 1, 2].join("."),
  ]) {
    const local = "http://" + host + ":9090/";
    assert.equal(deviceURL(local, home), local);
  }
  for (const invalid of [
    null, "javascript:void(0)", "file:///tmp", "//example.invalid/",
    "http://example.invalid", privatePage.href,
    home + "/admin", "https://name@invalid.example",
    publicPage + "&token=x", publicPage + "#access_token=y",
  ]) assert.equal(deviceURL(invalid, home), "");
});

test("release feed is optional, HTTPS only and subordinate to operator settings", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "cuesky-feed-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, "dist");
  const bundle = join(dir, "bundled");
  const file = join(bundle, "feed.json");
  const local = join(dir, "library");
  const url = "https://example.invalid/optional";
  assert.equal(await selectFeed(root), undefined);
  await mkdir(bundle);
  await writeFile(file, JSON.stringify({ url }));
  assert.equal(await selectFeed(root), url + "/");
  assert.equal(await selectFeed(root, "", "self.pub"), undefined);
  assert.equal(await selectFeed(root, "off"), undefined);
  for (const bad of [
    "http://127.0.0.1/",
    "http://example.invalid/",
    "../folder",
    "https://name@invalid.example/",
    url + "?q=1",
    url + "#part",
    url + "\n",
  ])
    assert.throws(() => releaseAddress(bad));
  await writeFile(file, JSON.stringify({ url, unexpected: true }));
  await assert.rejects(selectFeed(root));
  await rm(file);
  await symlink("missing", file);
  await assert.rejects(selectFeed(root));
  await mkdir(local);
  await writeFile(join(local, "release.json"), "{}");
  assert.equal(await selectFeed(root), local);
  assert.equal(await selectFeed(root, "off"), undefined);
  assert.equal(
    await selectFeed(root, "http://127.0.0.1:8080"),
    "http://127.0.0.1:8080/",
  );
});

const name = "runtime/map/" + "8".repeat(64) + "-part6-0.bin";
async function fixture(
  t,
  { weather = false, loadLibrary = async () => null, ...options } = {},
) {
  const work = await mkdtemp(join(tmpdir(), "cuesky-server-"));
  t.after(() => rm(work, { recursive: true, force: true }));
  const root = join(work, "public"),
    dataDir = join(work, "data");
  await mkdir(join(root, "runtime/map"), { recursive: true });
  await mkdir(join(root, "assets"));
  await writeFile(join(root, "index.html"), "CueSky");
  await writeFile(join(root, "catalog.json"), "{}");
  await writeFile(join(root, "lake.png"), "sample");
  await writeFile(join(root, name), "123456");
  await writeFile(
    join(root, "_worker.js"),
    'export default {fetch(req) {return Response.json(Object.fromEntries(new URL(req.url).searchParams),{headers:{"Cache-Control":"public, max-age=180"}})}}',
  );
  await writeFile(join(root, "package.json"), '{"type":"module"}');
  const server = await createCueServer({
    root,
    dataDir,
    weather,
    loadLibrary,
    ...options,
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => new Promise((ok) => server.close(ok)));
  const get = (path, options) =>
    fetch("http://127.0.0.1:" + server.address().port + "/" + path, options);
  return {
    get,
    root,
    work,
    dataDir,
    origin: "http://127.0.0.1:" + server.address().port,
  };
}

test("official gallery hints are visible to guests, but cannot grant installation rights", async (t) => {
  const { get } = await fixture(t, {
    accountsEnabled: true,
    feed: "https://github.com/CliangL/CueSky/releases/download/gallery-v1/",
  });
  const headers = { "x-forwarded-for": "127.0.0.1" };
  const guest = await (await get("api/gallery", { headers })).json();
  assert.deepEqual(guest, { mode: "readonly", installed: [], official: true });
  assert.equal((await get("api/gallery/install", { method: "POST", headers })).status, 401);
  const admin = await (await get("api/gallery")).json();
  assert.equal(admin.official, true);
  assert.equal(admin.configured, true);
});

test("home visibility never grants the installer, system or gallery write privileges", async (t) => {
  const code = randomBytes(32).toString("hex");
  const { get, origin } = await fixture(t, {
    accountsEnabled: true,
    managerToken: code,
    localPort: 9966,
  });
  for (const page of ["", "admin", "setup"])
    assert.equal((await get(page, { redirect: "manual" })).status, 200);
  assert.equal((await get("healthz")).status, 204);
  assert.equal((await get("catalog.json")).status, 200);
  const fresh = await (await get("api/account")).json();
  assert(fresh.publicHome && fresh.canSetup && !fresh.initialized);
  const stranger = await (
    await get("api/account", { headers: { "x-forwarded-for": "127.0.0.1" } })
  ).json();
  assert(!stranger.canSetup && !stranger.admin);
  for (const headers of [
    { host: "example.invalid" },
    { host: "localhost:65536" },
    ["Host", "127.0.0.1", "Host", "example.invalid"],
  ]) {
    const bad = await new Promise((ok, fail) =>
      httpGet(origin + "/admin", { headers }, (r) => {
        r.resume();
        ok(r.statusCode);
      }).on("error", fail),
    );
    assert.equal(bad, 421);
  }
  const setup = await get("api/account/setup", {
    method: "POST",
    headers: {
      origin,
      "Content-Type": "application/json",
      "X-CueSky-Action": "account",
    },
    body: JSON.stringify({
      password: randomBytes(20).toString("hex"),
    }),
  });
  assert.equal(setup.status, 200);
  const initial = setup.headers.get("set-cookie").split(";")[0];
  for (const page of ["", "admin", "setup"]) {
    assert.equal(
      (await get(page, { redirect: "manual" })).headers.get("location"),
      "/login",
    );
  }
  for (const path of [
    "api/system",
    "catalog.json",
    "lake.png",
    "api/gallery",
    "api/weather",
    "account/admin.json",
  ])
    assert.equal((await get(path)).status, 401, path);
  const share = await get("api/account/access", {
    method: "POST",
    headers: {
      origin,
      "Content-Type": "application/json",
      "X-CueSky-Action": "account",
      cookie: initial,
    },
    body: JSON.stringify({ publicHome: true }),
  });
  assert.equal(share.status, 200);
  const cookie = share.headers.get("set-cookie").split(";")[0];
  assert.equal((await get("")).status, 200);
  assert.equal((await get("api/system")).status, 401);
  assert.equal(
    (await (await get("api/system", { headers: { cookie } })).json()).port,
    9966,
  );
  assert.deepEqual(await (await get("api/gallery")).json(), {
    mode: "readonly",
    installed: [],
  });
  assert.equal(
    (await (await get("api/gallery", { headers: { cookie } })).json()).mode,
    "local",
  );
  const write = {
    method: "POST",
    headers: {
      origin,
      "X-CueSky-Action": "gallery",
      authorization: "Bearer " + code,
    },
  };
  assert.equal((await get("api/gallery/rollback", write)).status, 401);
  assert.equal(
    (
      await get("api/gallery/rollback", {
        ...write,
        headers: {
          ...write.headers,
          cookie,
          origin: "https://example.invalid",
        },
      })
    ).status,
    403,
  );
  assert.equal(
    (await get("account/admin.json", { headers: { cookie } })).status,
    404,
  );
});

test("LAN is opt-in, requires a private IPv4 and separately maps the HTTPS port", () => {
  assert.equal(network({}), null);
  for (const ip of ["0.0.0.0", "127.0.0.1", "example.invalid", "1.1.1.1"])
    assert.throws(() => network({ CUESKY_LAN_IP: ip }));
  const ip = [192, 168, 1, 3].join(".");
  for (const port of ["0", "-1", "65536", "1.5", "1e3"])
    assert.throws(() => network({ CUESKY_LAN_IP: ip, CUESKY_LAN_PORT: port }));
  const config = network({ CUESKY_LAN_IP: ip, CUESKY_LAN_PORT: "19899" });
  assert.equal(config.host, ip);
  assert.equal(config.url.port, "19899");
  assert.equal(config.port, 19899);
  assert.equal(
    network({ CUESKY_LAN_IP: ip, CUESKY_CONTAINER: "1" }).port,
    8443,
  );
});

test("HTTP requires local transport even when Host claims loopback", async (t) => {
  if (process.platform === "win32") return t.skip("Needs POSIX sockets");
  const root = await mkdtemp(join(tmpdir(), "cuesky-http-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const server = await createCueServer({
    root,
    dataDir: join(root, "data"),
    weather: false,
    accountsEnabled: true,
    loadLibrary: async () => null,
  });
  const socketPath = join(root, "test.sock");
  await once(server.listen(socketPath), "listening");
  t.after(() => new Promise((ok) => server.close(ok)));
  for (const path of [
    "/api/account",
    "/api/account/login",
    "/api/account/setup",
  ]) {
    const status = await new Promise((resolve, reject) => {
      const method = path === "/api/account" ? "GET" : "POST";
      httpRequest(
        { socketPath, path, method, headers: { host: "127.0.0.1:18080" } },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      )
        .on("error", reject)
        .end();
    });
    assert.equal(status, 421);
  }
});

test("NAS HTTPS certificate, guest access, local setup and paired owner", async (t) => {
  const script = join(import.meta.dirname, "lan-https.sh");
  // The slim Docker build stage deliberately excludes operator scripts.
  if (
    process.platform === "win32" ||
    !existsSync(script) ||
    spawnSync("openssl", ["version"]).status !== 0
  )
    return t.skip("Needs the POSIX source kit and OpenSSL");
  const home = await mkdtemp(join(tmpdir(), "cuesky-lan-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const issue = (address) =>
    spawnSync("sh", [script, address], {
      env: { PATH: process.env.PATH, HOME: home },
      encoding: "utf8",
    });
  const ip = [172, 31, 20, 4].join(".");
  for (const bad of [
    "",
    "0.0.0.0",
    "127.0.0.1",
    "8.8.8.8",
    "::1",
    ip + "\n",
    [172, 32, 1, 2].join("."),
    [10, 0, 1, 256].join("."),
    ip + ":443",
  ])
    assert.notEqual(issue(bad).status, 0);
  const first = issue(ip);
  assert.equal(first.status, 0, first.stderr);
  const folder = join(home, ".cuesky-tls-" + ip);
  const credential = async (name) => ({
    cert: await readFile(join(folder, name + ".crt")),
    key: await readFile(join(folder, name + ".key")),
  });
  const tls = await credential("server");
  const leaf = new X509Certificate(tls.cert);
  assert.equal(leaf.ca, false);
  assert.equal(leaf.checkIP(ip), ip);
  assert(first.stdout.includes(leaf.fingerprint256));
  assert.equal((await stat(folder)).mode & 0o077, 0);
  assert.equal((await stat(join(folder, "server.key"))).mode & 0o077, 0);
  assert.notEqual(issue(ip).status, 0);
  assert((await readFile(join(folder, "server.crt"))).equals(tls.cert));
  const lan = network({ CUESKY_LAN_IP: ip });
  lan.tls = tls;
  await assert.rejects(
    createCueServer({
      accountsEnabled: true,
      lan: { ...lan, url: new URL("https://127.0.0.1/") },
    }),
    /CUESKY_LAN_IP/,
  );
  // Authenticate the IP and exercise TLS without binding a LAN interface.
  const socketPath = join(home, "test.sock");
  const ownerResult = spawnSync(
    "openssl",
    [
      "req",
      "-new",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-subj",
      "/CN=CueSky-test",
      "-keyout",
      "owner.key",
      "-out",
      "owner.crt",
    ],
    { cwd: folder },
  );
  assert.equal(ownerResult.status, 0);
  const owner = await credential("owner");
  const { get, origin } = await fixture(t, {
    accountsEnabled: true,
    lan: { ...lan, ownerCert: owner.cert, host: undefined, port: socketPath },
  });
  function visit(path, { identity, host = lan.url.host, body } = {}) {
    return new Promise((resolve, reject) => {
      const req = httpsRequest(
        {
          socketPath,
          hostname: ip,
          ca: tls.cert,
          agent: false,
          path,
          checkServerIdentity: (_, cert) => checkServerIdentity(ip, cert),
          ...identity,
          method: body ? "POST" : "GET",
          headers: {
            host,
            origin: lan.url.origin,
            "Content-Type": "application/json",
            "X-CueSky-Action": "account",
          },
        },
        async (response) => {
          let data = "";
          for await (const chunk of response) data += chunk;
          resolve({
            status: response.statusCode,
            headers: response.headers,
            data,
          });
        },
      );
      req.on("error", reject).end(body);
    });
  }
  const status = async (identity) =>
    JSON.parse((await visit("/api/account", { identity })).data);
  assert.equal((await visit("/")).status, 200);
  assert.equal((await visit("/api/system")).status, 401);
  for (const host of ["localhost", "127.0.0.1", ip, ip + ":8080"])
    assert.equal((await visit("/", { host })).status, 421);
  const guest = await status();
  assert(guest.secure && guest.publicHome && !guest.canSetup && !guest.admin);
  assert((await status(owner)).canSetup);
  const body = JSON.stringify({ password: randomBytes(16).toString("hex") });
  assert.equal((await visit("/api/account/setup", { body })).status, 403);
  const setup = await get("api/account/setup", {
    method: "POST",
    headers: {
      origin,
      "Content-Type": "application/json",
      "X-CueSky-Action": "account",
    },
    body,
  });
  assert.equal(setup.status, 200);
  assert.equal((await visit("/")).headers.location, "/login");
  assert.equal((await status(owner)).admin, false);
  const login = await visit("/api/account/login", { body });
  assert.equal(login.status, 200);
  assert.match(
    login.headers["set-cookie"][0],
    /^__Host-CueSky_\d+=.*; Secure$/,
  );
});

test("standalone server serves only public UI and confines file reads", async (t) => {
  const { get, root, work } = await fixture(t);
  const page = await get("");
  assert.equal(await page.text(), "CueSky");
  assert.match(
    page.headers.get("content-security-policy"),
    /connect-src 'self'/,
  );
  assert.match(page.headers.get("content-security-policy"), /frame-src https: http:;/);
  assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
  assert.equal(page.headers.get("cross-origin-resource-policy"), "same-origin");
  assert.equal((await get("healthz")).status, 204);
  assert.equal((await get("healthz", { method: "POST" })).status, 405);
  assert.equal((await get("api/weather")).status, 503);
  await writeFile(join(work, "private.js"), "secret");
  if (process.platform !== "win32")
    await symlink(join(work, "private.js"), join(root, "assets/link.js"));
  if (process.platform !== "win32")
    await symlink(join(root, "_worker.js"), join(root, "assets/worker.js"));
  for (const path of [
    "assets/worker.js",
    "community/publisher.pub",
    "data/sample.cuesky",
    "api/state",
    "api/login",
    "api/backup",
    "assets/link.js",
    "package.json",
    "_worker.js",
    "gallery-v1/state.json",
    ".env",
    "assets/%2e%2e%2fpackage.json",
    "runtime/map/script.js",
  ])
    assert.equal((await get(path)).status, 404, path);
});

test("weather reaches only the packaged worker and preserves its cache policy", async (t) => {
  const { get } = await fixture(t, { weather: true });
  const res = await get("api/weather?lat=1&lon=2");
  assert.deepEqual(await res.json(), { lat: "1", lon: "2" });
  assert.equal(res.headers.get("cache-control"), "public, max-age=180");
  assert.equal((await get("api/weather", { method: "POST" })).status, 405);
});

test("4K asset delivery supports range resume without reusing stale catalogues", async (t) => {
  const { get } = await fixture(t);
  for (const path of ["catalog.json", "lake.png?v=1"]) {
    const res = await get(path, { method: "HEAD" });
    assert.equal(res.headers.get("cache-control"), "no-cache");
    assert.equal(
      (
        await get(path, {
          headers: { "If-None-Match": res.headers.get("etag") },
        })
      ).status,
      304,
    );
  }
  const head = await get(name, { method: "HEAD" });
  assert.equal(head.headers.get("content-length"), "6");
  assert.match(head.headers.get("cache-control"), /immutable/);
  assert.equal(await head.text(), "");
  for (const [range, expected] of [
    ["bytes=2-", "3456"],
    ["bytes=2-4", "345"],
    ["bytes=-3", "456"],
  ]) {
    const res = await get(name, { headers: { Range: range } });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get("content-type"), "application/octet-stream");
    assert.equal(res.headers.get("content-length"), String(expected.length));
    const start = "123456".indexOf(expected);
    assert.equal(
      res.headers.get("content-range"),
      "bytes " + start + "-" + (start + expected.length - 1) + "/6",
    );
    assert.equal(await res.text(), expected);
  }
  const bad = await get(name, { headers: { Range: "bytes=7-" } });
  assert.equal(bad.status, 416);
  assert.equal(bad.headers.get("content-range"), "bytes */6");
  const stale = await get(name, {
    headers: { Range: "bytes=1-", "If-Range": '"old"' },
  });
  assert.equal(await stale.text(), "123456");
});

test("mounted catalogue and ranges remain private, constrained and independently readable", async (t) => {
  const bytes = Buffer.alloc(blockSize + 6, 3);
  bytes.write("inside", blockSize);
  const reads = [];
  let closed = 0;
  const asset = {
    bytes: bytes.length,
    sha256: sha(bytes),
    async read(start, end) {
      reads.push([start, end]);
      return bytes.subarray(start, end + 1);
    },
  };
  const library = {
    catalog: { subscribed: true },
    files: new Map([
      ["/lake.png", asset],
      ["/_worker.js", asset],
      ["/index.html", asset],
      [
        "/" + name,
        {
          ...asset,
          async read() {
            throw Error("bad block");
          },
        },
      ],
    ]),
    async close() {
      closed++;
    },
  };
  const { get } = await fixture(t, { loadLibrary: async () => library });
  t.after(() => assert.equal(closed, 1));
  const catalogue = await get("catalog.json");
  assert.deepEqual(await catalogue.json(), library.catalog);
  assert.equal(catalogue.headers.get("cache-control"), "private, no-store");
  assert.equal((await get("_worker.js")).status, 404);
  assert.equal(await (await get("")).text(), "CueSky");
  assert.equal((await get("lake.png?v=wrong")).status, 404);
  assert.equal((await get(name)).status, 503);
  const head = await get("lake.png?v=" + asset.sha256, { method: "HEAD" });
  assert.equal(head.headers.get("etag"), '"' + asset.sha256 + '"');
  assert.equal(head.headers.get("content-length"), String(bytes.length));
  assert.deepEqual(reads, []);
  const range = await get("lake.png", {
    headers: {
      Range: "bytes=" + (blockSize - 2) + "-" + (blockSize + 3),
      "If-Range": head.headers.get("etag"),
    },
  });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(
    Buffer.from(await range.arrayBuffer()),
    bytes.subarray(blockSize - 2, blockSize + 4),
  );
  assert.deepEqual(reads, [
    [blockSize - 2, blockSize - 1],
    [blockSize, blockSize + 3],
  ]);
  const whole = await get("lake.png");
  assert.deepEqual(Buffer.from(await whole.arrayBuffer()), bytes);
  assert.equal(whole.headers.get("cache-control"), "private, no-store");
});

test("license and scope are served as text while source directories remain private", async (t) => {
  const { get, root } = await fixture(t);
  for (const name of ["LICENSE.txt", "NOTICE.txt"]) {
    await writeFile(join(root, name), "MPL-2.0");
    const r = await get(name);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), /^text\/plain/);
    assert.equal(await r.text(), "MPL-2.0");
  }
  assert.equal((await get("community/rights/audit.mjs")).status, 404);
});

test("IP card shows only the direct connection and cannot be cached", async t => {
  const { get } = await fixture(t);
  const r = await get("api/ip", {headers: {"X-Forwarded-For": "example.invalid"}});
  assert.match(r.headers.get("cache-control"), /no-store/);
  assert.deepEqual(await r.json(), {ip:"127.0.0.1"});
});

test("preview serves the shared desktop without account or gallery writes", async t => {
  const server = await createCueServer({previewOnly:true,weather:false});
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>server.close());
  const request=(path,method="GET")=>fetch("http://127.0.0.1:"+server.address().port+path,{method});
  assert.equal((await request("/")).status,200);
  assert.equal((await (await request("/api/runtime")).json()).previewOnly,true);
  for(const path of ["/api/account","/api/profile/desktop","/api/gallery","/api/metrics","/admin"]){
    assert.equal((await request(path)).status,404);
    assert.equal((await request(path,"POST")).status,405);
  }
  await assert.rejects(createCueServer({accountsEnabled:true,previewOnly:true}));
});

test("operator shortcuts are opt-in and never part of public settings",async t=>{
  const {extensions}=await import("./extensions.mjs");
  const folder=await mkdtemp(join(tmpdir(),"cuesky-config-"));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const file=join(folder,"services.json");
  assert.deepEqual(await extensions(folder),{});
  for (const data of [{unknown:"x"},{music:"https://example.invalid/?a=b"},{monitor:"javascript:alert()"}]){
    await writeFile(file,JSON.stringify(data));
    await assert.rejects(extensions(folder),/services.json/);
  }
  const links={monitor:"https://example.invalid/",music:"http://localhost:4800/"};
  await writeFile(file,JSON.stringify(links));
  const {origin,get}=await fixture(t,{accountsEnabled:true,configDir:folder});
  assert.equal((await get("api/services")).status,403);
  const set=await get("api/account/setup",{method:"POST",
    headers:{origin,"Content-Type":"application/json","X-CueSky-Action":"account"},
    body:JSON.stringify({password:randomBytes(20).toString("hex")})});
  const cookie=set.headers.get("set-cookie").split(";")[0];
  const response=await get("api/services",{headers:{cookie}});
  assert.equal(response.headers.get("cache-control"),"no-store");
  assert.deepEqual(await response.json(),links);
  assert.equal((await get("api/services")).status,403);
});

test("fnOS gateway mode is opt-in and validates its environment", () => {
  assert.equal(fnosGateway({}), null);
  assert.deepEqual(fnosGateway({ CUESKY_FNOS_SOCKET: "/fnos/app.sock" }), {
    socket: "/fnos/app.sock",
    prefix: "/app/cuesky",
  });
  assert.throws(() => fnosGateway({ CUESKY_FNOS_SOCKET: "app.sock" }));
  assert.throws(() =>
    fnosGateway({ CUESKY_FNOS_SOCKET: "/fnos/app.sock", CUESKY_FNOS_PREFIX: "/app/" }),
  );
});

test("native fnOS defaults to only the socket, with the registered hyphenated gateway path", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "cuesky-native-"));
  const socket = join(dir, "app.sock");
  const prefix = "/app/com-cliang-cuesky";
  const env = { CUESKY_FNOS_SOCKET: socket, CUESKY_FNOS_PREFIX: prefix };
  assert.equal(fnosGateway(env).prefix, prefix);
  assert.throws(() => fnosGateway({ ...env, CUESKY_FNOS_PREFIX: "/app/com.cliang.cuesky" }));
  assert.throws(() => fnosGateway({ ...env, CUESKY_FNOS_PREFIX: "/app/../other" }));
  await writeFile(join(dir, "index.html"), '<head></head>CueSky');
  const service = await createCueServer({
    root: dir, dataDir: join(dir, "data"), weather: false,
    accountsEnabled: true, loadLibrary: async () => null,
    fnosOnly: true, fnosSocket: socket, fnosPrefix: prefix,
  });
  t.after(async () => {
    await new Promise((ok) => service.close(ok));
    await rm(dir, { recursive: true, force: true });
  });
  assert.equal(await service.gatewayReady, 0o666);
  assert.equal(typeof service.address(), "string");
  const body = await new Promise((resolve, reject) => {
    httpRequest({socketPath: socket, path: prefix + "/"}, res => {
      let html = "";
      res.on("data", data => { html += data; });
      res.on("end", () => resolve(html));
    }).on("error", reject).end();
  });
  assert.ok(body.includes(`name="cuesky-prefix" content="${prefix}"`));
});

test("fnOS: optional LAN sign-in is separate from the socket and shares the saved desktop", async t => {
  const root = await mkdtemp(join(tmpdir(), "cue-port-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const socketPath = join(root, "app.sock"), prefix = "/app/com-cliang-cuesky";
  const host = "127.0.0.1", probe = createServer();
  probe.listen(0, host);
  await once(probe, "listening");
  const port = probe.address().port, origin = "http://" + host + ":" + port;
  await new Promise(done => probe.close(done));
  const options = { root, dataDir: join(root, "data"), accountsEnabled: true, weather: false,
    loadLibrary: async () => null, fnosOnly: true, fnosSocket: socketPath, fnosPrefix: prefix,
    fnosHttp: { host, port } };
  await assert.rejects(createCueServer({...options, fnosOnly:false}), /原生版/);
  await assert.rejects(createCueServer({...options, fnosHttp:{host, port: 80}}), /1024/);
  const service = await createCueServer(options);
  t.after(() => new Promise(done => service.close(done)));
  await service.gatewayReady;
  const owner = {password: randomBytes(20).toString("hex")};
  const identity = {"x-trim-userid":"1000", "x-trim-isadmin":"true"};
  const gateway = (path, cookie = "", body) => new Promise((resolve, reject) => {
    const req = httpRequest({socketPath, agent:false, path:prefix + path,
      method: body ? "POST" : "GET", headers:{...identity, host:"example.invalid:5666",
        origin:"http://example.invalid:5666", cookie, "X-CueSky-Action":"account",
        "Content-Type":"application/json"}}, res => {
      let text = "";
      res.on("data", chunk => text += chunk);
      res.on("end", () => resolve({status:res.statusCode, headers:res.headers, text}));
    });
    req.on("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
  const { postApi, gatewayLabels } = await import("../web/appPath.js");
  const { portable } = await import("../web/desktopBackup.js");
  const direct = globalThis.fetch;
  let cookie = "", page = origin;
  t.mock.method(globalThis, "fetch", async (path, options) => {
    assert(path.startsWith("/api/") && !path.startsWith("/api/gateway/"));
    return direct(origin + path, {...options, headers:{...options.headers, ...identity, cookie,
      ...(page && {origin:page})}});
  });
  assert.equal((await postApi("/api/account/setup", owner)).status, 403);
  const setup = await gateway("/api/account/setup", "", owner);
  assert.equal(setup.status, 200);
  const gwCookie = setup.headers["set-cookie"][0].split(";")[0];
  const account = async () => (await direct(origin + "/api/account", {headers:{...identity, cookie}})).json();
  cookie = gwCookie;
  assert.equal((await account()).authenticated, false);
  assert.equal((await direct(origin + "/api/music", {headers:{cookie}})).status, 401);
  for (page of ["", "http://" + host + ":1", "http://example.invalid"]) {
    assert.equal((await postApi("/api/account/login", owner)).status, 403);
  }
  page = origin;
  const login = async () => {
    const response = await postApi("/api/account/login", owner);
    assert.equal(response.status, 200);
    cookie = response.headers.get("set-cookie").split(";")[0];
    assert(cookie.startsWith("CueSky_" + port + "="));
  };
  await login();
  assert.equal(JSON.parse((await gateway("/api/account", cookie)).text).authenticated, false);
  const info = await (await direct(origin + "/api/system", {headers:{cookie}})).json();
  assert.equal(info.lanUrl, origin);
  assert.equal(info.port, port);
  assert.equal(gatewayLabels(info.scope).network, "飞牛局域网 HTTP");
  const path = "/api/profile/desktop";
  const doc = portable({groups:["Desk"], items:[], engine:"Google", feeds:[], widgets:[], grids:{}, config:{city:"成都", lat:30.6, lon:104.1}});
  assert.equal((await postApi(path, {id:"owner", revision:0, doc})).status, 200);
  assert.equal((await postApi("/api/account/logout", {})).status, 200);
  assert.equal((await account()).authenticated, false);
  await login();
  const stored = await (await direct(origin + path, {headers:{cookie}})).json();
  assert.equal(stored.revision, 1);
  assert.deepEqual(JSON.parse((await gateway(path, gwCookie)).text), stored);
  const wrongHost = await new Promise((ok, fail) => {
    httpRequest({host,port,path,headers:{host, cookie}}, res => {
      res.resume();
      ok(res.statusCode);
    }).on("error",fail).end();
  });
  assert.equal(wrongHost, 421);
});

test("fnOS unified gateway serves under the prefix and only trusts fnOS admins", async (t) => {
  const work = await mkdtemp(join(tmpdir(), "cuesky-fnos-"));
  t.after(() => rm(work, { recursive: true, force: true }));
  const root = join(work, "public");
  await mkdir(root);
  await writeFile(
    join(root, "index.html"),
    '<head><link rel="icon" href="/mark.svg" /></head>CueSky',
  );
  await writeFile(join(root, "mark.svg"), "<svg/>");
  const socketPath = join(work, "app.sock");
  const musicRoot = join(await realpath(work), "music");
  await mkdir(join(musicRoot, "set"), { recursive: true });
  const server = await createCueServer({
    root,
    musicRoots: [musicRoot],
    dataDir: join(work, "data"),
    weather: false,
    loadLibrary: async () => null,
    accountsEnabled: true,
    fnosSocket: socketPath,
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => new Promise((ok) => server.close(ok)));
  // The socket's mode is known once binding and chmod have both finished.
  assert.equal(await server.gatewayReady, 0o666);
  assert.equal((await stat(socketPath)).mode & 0o777, 0o666);

  const via = (path, { method = "GET", headers = {}, body } = {}) =>
    new Promise((ok, fail) => {
      const req = httpRequest(
        { socketPath, path, method, headers: { host: "invalid.example", ...headers } },
        (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () =>
            ok({
              status: res.statusCode,
              headers: res.headers,
              body: Buffer.concat(chunks).toString(),
            }),
          );
        },
      );
      req.on("error", fail);
      req.end(body);
    });
  const user = { "x-trim-userid": "1001", "x-trim-isadmin": "false" };
  const admin = { "x-trim-userid": "1000", "x-trim-isadmin": "true" };

  const legacy = await via("/app/cuesky/admin?manage=1", { headers: user });
  assert.equal(legacy.headers.location, "/app/cuesky/?panel=management");
  const home = await via("/app/cuesky/", { headers: user });
  assert.equal(home.status, 200);
  assert.match(home.headers["content-security-policy"], /frame-ancestors 'self'/);
  assert.match(home.body, /<meta name="cuesky-prefix" content="\/app\/cuesky" \/>/);
  assert.match(home.body, /href="\/app\/cuesky\/mark\.svg"/);
  assert.equal((await via("/app/cuesky/mark.svg", { headers: user })).status, 200);
  assert.equal((await via("/other", { headers: user })).status, 404);
  assert.equal((await via("/app/cuesky2/", { headers: user })).status, 404);

  const guest = JSON.parse(
    (await via("/app/cuesky/api/account", { headers: user })).body,
  );
  assert.equal(guest.canSetup, false);
  assert.equal(guest.admin, false);

  const password = "001234";
  const setup = (headers, origin) =>
    via("/app/cuesky/api/account/setup", {
      method: "POST",
      headers: {
        ...headers,
        origin,
        "Content-Type": "application/json",
        "X-CueSky-Action": "account",
      },
      body: JSON.stringify({ password }),
    });
  assert.equal((await setup(user, "http://invalid.example")).status, 403);
  const created = await setup(admin, "https://invalid.example");
  assert.equal(created.status, 200);
  const cookie = created.headers["set-cookie"][0];
  assert.match(cookie, /^CueSky_gateway=/);
  assert.match(cookie, /; Path=\/app\/cuesky;/);
  assert.match(cookie, /; Secure/);

  const system = await via("/app/cuesky/api/system", {
    headers: { ...admin, cookie: cookie.split(";")[0] },
  });
  assert.equal(system.status, 200);
  assert.equal(JSON.parse(system.body).scope, "fnos");

  const ownerCookie = cookie.split(";")[0];
  for (const headers of [
    {}, user, { ...admin, "x-trim-isadmin": "false" },
    { ...admin, "x-trim-userid": "1002" },
  ]) {
    const mixed = { ...headers, cookie: ownerCookie };
    const current = JSON.parse((await via("/app/cuesky/api/account", {headers:mixed})).body);
    assert.equal(current.authenticated, false);
    assert.equal(current.admin, false);
    for (const route of ["system", "music", "profile/desktop"])
      assert.equal((await via("/app/cuesky/api/" + route, {headers:mixed})).status, 401, route);
  }
  const mixed = await via("/app/cuesky/api/account", {
    headers: {...admin, cookie: ownerCookie + "; cue_member=stale", "x-forwarded-proto":"https"},
  });
  assert.equal(JSON.parse(mixed.body).authenticated, true);
  assert.deepEqual(mixed.headers["set-cookie"],
    ["cue_member=; Path=/app/cuesky; Max-Age=0; HttpOnly; SameSite=Strict; Secure"]);
  const music = await via("/app/cuesky/api/music", {headers:{...admin,cookie:ownerCookie}});
  assert.equal(JSON.parse(music.body).fnos, true);
  assert.equal(JSON.parse(music.body).runtime, "fnos");
  const browse = "/app/cuesky/api/music?folders=1&browse=1&root=" + JSON.parse(music.body).folders[0].id;
  const browser = { ...admin, cookie:ownerCookie, referer:"https://invalid.example:9876/app/cuesky/" };
  assert.deepEqual(JSON.parse((await via(browse, {headers:browser})).body), {directories:["set"], truncated:false});
  assert.equal((await via(browse, {headers:{...browser, ...user}})).status, 401);
  assert.equal((await via(browse, {headers:{...browser,origin:"https://example.invalid"}})).status, 403);
  const host = "nas.home.arpa:9876";
  const local = new URL("https://example.com/app/cuesky/?ignored=yes");
  local.host = host;
  await via("/app/cuesky/api/account", { headers: { ...admin, host, cookie:ownerCookie, referer:local.href } });
  await via("/app/cuesky/api/account", { headers: { ...admin, host, cookie:ownerCookie, referer:"https://example.com/app/cuesky/" } });
  const observed = await via("/app/cuesky/api/system", {headers:{...admin,cookie:ownerCookie}});
  assert.equal(JSON.parse(observed.body).lanUrl, local.origin + "/app/cuesky/");
  assert.equal(JSON.parse(observed.body).publicUrl, null);
  assert.notEqual((await via("/app/cuesky/api/system", {headers:user})).status, 200);

  // The fnOS application centre owns the program; nothing here may offer it.
  const managed = await via("/app/cuesky/api/system-update", {
    headers: { ...admin, cookie: cookie.split(";")[0] },
  });
  assert.equal(managed.status, 200);
  assert.equal(JSON.parse(managed.body).managed, "fnos");
  assert.equal(JSON.parse(managed.body).enabled, false);
  assert.equal(JSON.parse(managed.body).latest, null);
  const refused = await via("/app/cuesky/api/system-update", {
    method: "POST",
    headers: {
      ...admin,
      cookie: cookie.split(";")[0],
      origin: "https://invalid.example",
      "Content-Type": "application/json",
      "X-CueSky-Action": "system-update",
    },
    body: JSON.stringify({ action: "check" }),
  });
  assert.equal(refused.status, 409);
  const source = await via("/app/cuesky/api/ip", {
    headers: { ...admin, cookie: cookie.split(";")[0] },
  });
  assert.equal(source.status, 503);
  assert.equal(JSON.parse(source.body).error, "飞牛网关不提供来源地址");

  const redirect = await via("/app/cuesky/", { headers: user });
  assert.equal(redirect.status, 303);
  assert.equal(redirect.headers.location, "/app/cuesky/login");

  // Identity headers on a plain TCP request are client-supplied: a
  // non-loopback Host is rejected outright, gateway headers or not.
  const spoof = await new Promise((ok, fail) =>
    httpGet(
      "http://127.0.0.1:" + server.address().port + "/api/account",
      { headers: { host: "invalid.example", ...admin } },
      (res) => {
        res.resume();
        res.on("end", () => ok(res.statusCode));
      },
    ).on("error", fail),
  );
  assert.equal(spoof, 421);
  const tcp = await fetch(
    "http://127.0.0.1:" + server.address().port + "/",
    { redirect: "manual" },
  );
  assert.match(
    tcp.headers.get("content-security-policy"),
    /frame-ancestors 'none'/,
  );
});

test("socket permission is judged by the resulting mode, not by whether chmod worked", async (t) => {
  const lines = [];
  t.mock.method(console, "error", (line) => lines.push(line));
  const ok = { mode: 0o100666 };
  const denied = Object.assign(new Error("bad"), { code: "EPERM" });
  const refused = Object.assign(new Error("bad"), { code: "EINVAL" });
  assert.equal(await shareSocket("/fnos/.app.sock.ab", async () => {}, async () => ok), 0o666);
  // A file system that refuses chmod but created the socket as 666 is fine.
  assert.equal(
    await shareSocket("/fnos/.app.sock.ab", async () => { throw refused; }, async () => ok),
    0o666,
  );
  assert.deepEqual(lines, []);
  // The label names the published path, never the private one.
  assert.equal(
    await shareSocket("/fnos/.app.sock.ab", async () => {}, async () => ({ mode: 0o100755 }), "/fnos/app.sock"),
    0o755,
  );
  assert.equal(
    await shareSocket("/fnos/.app.sock.ab", async () => { throw denied; }, async () => ({ mode: 0o100755 }), "/fnos/app.sock"),
    0o755,
  );
  assert.equal(
    await shareSocket("/fnos/.app.sock.ab", async () => {}, async () => { throw denied; }, "/fnos/app.sock"),
    null,
  );
  assert.equal(lines.length, 3);
  for (const line of lines) {
    assert.match(line, /\/fnos\/app\.sock/);
    assert.doesNotMatch(line, /\.app\.sock\.ab/);
    assert.match(line, /666/);
    assert.match(line, /应用可能打不开/);
  }
  assert.match(lines[0], /实际权限为 755/);
  assert.match(lines[1], /EPERM/);
  assert.match(lines[2], /EPERM/);
});

test("an overlapping old instance never removes the socket of the new one", async (t) => {
  const work = await mkdtemp(join(tmpdir(), "cuesky-fnos-"));
  t.after(() => rm(work, { recursive: true, force: true }));
  await mkdir(join(work, "public"));
  await writeFile(join(work, "public", "index.html"), "<head></head>CueSky");
  const socketPath = join(work, "app.sock");
  const opened = [];
  t.after(() =>
    Promise.all(
      opened.map(
        (server) => new Promise((ok) => server.close(() => ok())),
      ),
    ),
  );
  const make = async () => {
    const server = await createCueServer({
      root: join(work, "public"),
      dataDir: join(work, "data"),
      weather: false,
      loadLibrary: async () => null,
      accountsEnabled: true,
      fnosSocket: socketPath,
    });
    opened.push(server);
    await once(server.listen(0, "127.0.0.1"), "listening");
    assert.equal(await server.gatewayReady, 0o666);
    return server;
  };
  // A new connection per request, as a gateway retry would open after the
  // instance it was talking to has gone away.
  const via = () =>
    new Promise((ok) => {
      const req = httpRequest(
        {
          socketPath,
          path: "/app/cuesky/",
          headers: { host: "invalid.example" },
          agent: false,
        },
        (res) => {
          res.resume();
          res.on("end", () => ok(res.statusCode));
        },
      );
      req.on("error", (e) => ok("ERR " + e.code));
      req.end();
    });
  const leftovers = async () =>
    (await readdir(work)).filter((name) => name.startsWith(".app.sock."));

  const old = await make();
  assert.equal(await via(), 200);
  assert.equal((await leftovers()).length, 1);

  // The new instance takes the path over while the old one still runs.
  const fresh = await make();
  assert.equal(await via(), 200);
  assert.equal((await leftovers()).length, 1);

  // Stopping the old instance must not delete the file the new one owns.
  await new Promise((ok) => old.close(ok));
  assert.equal((await stat(socketPath)).isSocket(), true);
  assert.equal(await via(), 200);

  // The published name stays until the next start replaces it: a socket
  // (hard link) or a link to the closed instance's name (symbolic link).
  await new Promise((ok) => fresh.close(ok));
  const left = await lstat(socketPath).catch(() => null);
  assert(left && (left.isSocket() || left.isSymbolicLink()));
  assert.deepEqual(await leftovers(), []);
  const again = await make();
  assert.equal(await via(), 200);
  assert.equal((await leftovers()).length, 1);
});

test("a socket path removed by an instance of an older version is published again", async (t) => {
  const work = await mkdtemp(join(tmpdir(), "cuesky-fnos-"));
  t.after(() => rm(work, { recursive: true, force: true }));
  await mkdir(join(work, "public"));
  await writeFile(join(work, "public", "index.html"), "<head></head>CueSky");
  const socketPath = join(work, "app.sock");
  const via = () =>
    new Promise((ok) => {
      const req = httpRequest(
        { socketPath, path: "/app/cuesky/", headers: { host: "invalid.example" }, agent: false },
        (res) => {
          res.resume();
          res.on("end", () => ok(res.statusCode));
        },
      );
      req.on("error", (e) => ok("ERR " + e.code));
      req.end();
    });
  // Version 1.0.0 bound the published path itself.
  const legacy = createServer((req, res) => res.end("legacy"));
  await once(legacy.listen(socketPath), "listening");
  const server = await createCueServer({
    root: join(work, "public"),
    dataDir: join(work, "data"),
    weather: false,
    loadLibrary: async () => null,
    accountsEnabled: true,
    fnosSocket: socketPath,
  });
  t.after(() => new Promise((ok) => server.close(ok)));
  await once(server.listen(0, "127.0.0.1"), "listening");
  assert.equal(await server.gatewayReady, 0o666);
  assert.equal(await via(), 200);
  // Closing it removes the path it was bound to, which is now this instance's.
  await new Promise((ok) => legacy.close(ok));
  let status = await via();
  for (let i = 0; status !== 200 && i < 50; i++) {
    await sleep(100);
    status = await via();
  }
  assert.equal(status, 200);
});

test("a path that is not a socket is refused and leaves the file alone", async (t) => {
  const work = await mkdtemp(join(tmpdir(), "cuesky-fnos-"));
  t.after(() => rm(work, { recursive: true, force: true }));
  await mkdir(join(work, "public"));
  await writeFile(join(work, "public", "index.html"), "<head></head>CueSky");
  const socketPath = join(work, "app.sock");
  await writeFile(socketPath, "not a socket");
  const server = await createCueServer({
    root: join(work, "public"),
    dataDir: join(work, "data"),
    weather: false,
    loadLibrary: async () => null,
    accountsEnabled: true,
    fnosSocket: socketPath,
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  await assert.rejects(server.gatewayReady, /不是 Socket/);
  assert.equal(await readFile(socketPath, "utf8"), "not a socket");
  await new Promise((ok) => server.close(ok));
});

test("fnOS: gateway without Origin uses a write proof and keeps role checks", async t => {
  const tmp = await mkdtemp(join(tmpdir(), "cue-qa-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const socketPath = join(tmp, "app.sock"), prefix = "/app/com-cliang-cuesky";
  const root = join(tmp, "public");
  await mkdir(root);
  await writeFile(join(root, "index.html"), "<head></head>");
  const server = await createCueServer({ root, dataDir: join(tmp, "data"),
    accountsEnabled: true, loadLibrary: async () => null, weather: false,
    fnosOnly: true, fnosPrefix: prefix, fnosSocket: socketPath });
  t.after(() => new Promise(done => server.close(done)));
  await server.gatewayReady;
  const page = { "x-cuesky-origin": "http://example.invalid:5666" };
  const admin = { ...page, "x-trim-userid": "1000", "x-trim-isadmin": "true" };
  const user = { ...page, "x-trim-userid": "1001", "x-trim-isadmin": "false" };
  const setup = { password: randomBytes(16).toString("hex") };
  const send = (headers, body, path = body ? "account/setup" : "gateway/write-token") =>
    new Promise((ok, fail) => {
      const r = httpRequest({socketPath, path: prefix + "/api/" + path,
        method: body ? "POST" : "GET", headers: {host:"example.invalid:5666",
          "Content-Type":"application/json", "X-CueSky-Action":"account", ...headers}}, res => {
        let text = "";
        res.on("data", chunk => text += chunk);
        res.on("end", () => ok({code: res.statusCode, text, headers: res.headers}));
      });
      r.on("error", fail);
      r.end(body ? JSON.stringify(body) : undefined);
    });
  const write = async (headers, action = "account") => {
    const h = { ...headers, "X-CueSky-Action": action };
    const res = await send(h);
    assert.equal(res.code, 200);
    assert.match(res.headers["cache-control"], /no-store/);
    return {...h,"x-cuesky-csrf": JSON.parse(res.text).token};
  };
  assert.equal((await send({})).code, 403);
  assert.equal((await send(admin, setup)).code, 403);
  // Do not downgrade a partial new-style request to the legacy Origin path.
  assert.equal((await send({...admin, origin: page["x-cuesky-origin"]}, setup)).code, 403);
  const proof = await write(admin);
  for (const extra of [ {origin:"null"}, {origin:"https://example.invalid"},
    {"sec-fetch-site":"cross-site"}, {"x-trim-userid":"1002"},
    {"x-trim-isadmin":"false"}, {host:"example.invalid:5667"} ]) {
    assert.equal((await send({...proof, ...extra},setup)).code,403);
  }
  assert.equal((await send(await write(user),setup)).code,403);
  assert.equal((await send(await write(admin,"music"),setup)).code,403);
  assert.equal((await send(proof,setup)).code,200);
  // Even a valid write proof and the correct CueSky password do not elevate a guest.
  assert.equal((await send(await write(user),setup,"account/login")).code,403);
  assert.equal((await send(await write(admin),{},"account/logout")).code,200);
  assert.equal((await send(await write(admin),setup,"account/login")).code,200);
});


test("fnOS: preserve the browser port when the gateway drops it from Host", async t => {
  const tmp = await mkdtemp(join(tmpdir(), "cue-port-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const socketPath = join(tmp, "app.sock"), prefix = "/app/com-cliang-cuesky";
  const root = join(tmp, "public");
  await mkdir(root);
  await writeFile(join(root, "index.html"), "<head></head>");
  const server = await createCueServer({ root, dataDir: join(tmp, "data"),
    accountsEnabled: true, loadLibrary: async () => null, weather: false,
    fnosOnly: true, fnosPrefix: prefix, fnosSocket: socketPath });
  t.after(() => new Promise(done => server.close(done)));
  await server.gatewayReady;
  const origin = "http://example.invalid:16666";
  const admin = {host: "example.invalid", "x-trim-userid":"1000", "x-trim-isadmin":"true",
    "x-cuesky-action":"account", "x-cuesky-origin":origin, referer:origin + prefix};
  const send = (headers, path = "gateway/write-token", data) => new Promise((ok, fail) => {
    const req = httpRequest({socketPath, path: prefix + "/api/" + path,
      method: data ? "POST" : "GET", headers: {"content-type":"application/json", ...headers}}, res => {
      let text = "";
      res.on("data", chunk => text += chunk);
      res.on("end", () => ok({status:res.statusCode, headers:res.headers, text}));
    });
    req.on("error", fail);
    req.end(data ? JSON.stringify(data) : undefined);
  });
  for (const bad of [{host:"example.invalid:9988"}, {origin:"null"},
      {referer: origin + prefix + "-other"}, {referer:"https://invalid.example" + prefix},
      {"x-cuesky-origin": origin + "/admin"}, {"x-cuesky-origin":"https://invalid.example"}])
    assert.equal((await send({...admin, ...bad})).status, 403);
  const proof = JSON.parse((await send(admin)).text).token;
  const post = {...admin, origin, "x-cuesky-csrf": proof};
  const data = {password:randomBytes(18).toString("hex")};
  const setup = headers => send(headers, "account/setup", data);
  assert.equal((await setup({...admin, origin})).status, 403);
  const other = "http://example.invalid:16667";
  for (const bad of [{origin:other}, {origin:"null"}, {referer:other + prefix},
      {origin:other, "x-cuesky-origin":other, referer:other + prefix},
      {"sec-fetch-site":"same-site"}, {"x-cuesky-action":"music"}, {"x-cuesky-csrf":""}])
    assert.equal((await setup({...post, ...bad})).status, 403);
  const created = await setup(post);
  assert.equal(created.status, 200);
  const session = created.headers["set-cookie"][0];
  assert.doesNotMatch(session, /; Secure/);
  const cookie = session.split(";")[0];
  await send({...admin, cookie}, "account");
  const system = await send({...admin, cookie}, "system");
  assert.equal(JSON.parse(system.text).publicUrl, origin + prefix + "/");
  const direct = {...admin, "x-cuesky-origin":"https://example.invalid:14443"};
  delete direct.referer;
  const token = JSON.parse((await send(direct)).text).token;
  const login = await send({...direct, "x-cuesky-csrf":token}, "account/login", data);
  assert.equal(login.status, 200);
  assert.match(login.headers["set-cookie"][0], /; Secure/);
});

test("fnOS: write proof survives a minute boundary, not expiry or a server restart", async t => {
  const { gatewayProof } = await import("./accounts.mjs");
  const proof = gatewayProof();
  const req = { cueskyGateway: true, cueskyPrefix: "/app/com-cliang-cuesky", headers: {
    host: "example.invalid", "x-trim-userid": "1000", "x-trim-isadmin": "true",
    "x-cuesky-action": "account", "x-cuesky-origin": "https://example.invalid:16666",
  }};
  let now = 119999;
  t.mock.method(Date, "now", () => now);
  req.headers["x-cuesky-csrf"] = proof.token(req);
  now++;
  assert(proof.valid(req));
  assert(!gatewayProof().valid(req));
  assert(!proof.valid({ ...req, cueskyPrefix: "/app/other" }));
  now += 60000;
  assert(!proof.valid(req));
});

test("only active signed opening bytes are served; neither raw inputs nor dist can fill gaps", async t => {
  const bytes = Buffer.from("scene-wire"), hash = sha(bytes);
  const path = "runtime/opening/" + hash + ".bin";
  const other = "runtime/opening/" + sha("stale") + ".bin";
  const asset = { bytes: bytes.length, sha256: hash,
    read: async (start, end) => bytes.subarray(start, end + 1) };
  const library = {
    catalog: { wallpapers: [] }, openings: { [sha("active")]: [{ hash, bytes: bytes.length }] },
    files: new Map([["/" + path, asset], ["/" + other, asset]]), async close() {},
  };
  const { get, root } = await fixture(t, { loadLibrary: async () => library });
  await mkdir(join(root, "runtime/opening"));
  await writeFile(join(root, other), "stale");
  assert.deepEqual((await (await get("catalog.json")).json()).openings, library.openings);
  assert(!("openings" in library.catalog));
  const result = await get(path);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("cache-control"), "private, no-cache, must-revalidate");
  assert.equal(result.headers.get("content-type"), "application/octet-stream");
  assert.equal(await result.text(), "scene-wire");
  const headers = { "If-None-Match": result.headers.get("etag") };
  assert.equal((await get(path, { headers })).status, 304);
  assert.equal((await get(path, { method: "HEAD" })).headers.get("content-length"), String(bytes.length));
  assert.equal(await (await get(path, { headers: { range: "bytes=1-3" } })).text(), "cen");
  for (const missing of [other, path.replace(".bin", ".json"), "runtime/startup/" + hash + ".cells"])
    assert.equal((await get(missing, { headers })).status, 404);
  assert.equal((await get(path, { method: "POST" })).status, 405);
});

test("only an authorized opening-enabled home hints the three existing bootstrap reads", async (t) => {
  const hash = sha("optional");
  const library = {
    catalog: { wallpapers: [] },
    openings: { [sha("scene")]: [{ hash }] },
    files: new Map([[`/runtime/opening/${hash}.bin`, {}]]),
    async close() {},
  };
  const { get } = await fixture(t, { accountsEnabled: true, loadLibrary: async () => library });
  const hints = ["/catalog.json", "/api/runtime", "/api/desktop-starter"]
    .map(path => `<${path}>; rel=preload; as=fetch; crossorigin; fetchpriority=low`)
    .join(", ");
  for (const path of ["", "index.html?from=home"]) {
    const response = await get(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("link"), hints);
  }
  for (const path of ["setup", "admin", "api/runtime", "catalog.json", "missing"])
    assert.equal((await get(path, { redirect: "manual" })).headers.get("link"), null);
  assert.equal((await get("", { method: "HEAD" })).headers.get("link"), null);
  assert.equal((await get("", { headers: { Range: "bytes=0-1" } })).headers.get("link"), null);
  const legacy = await fixture(t);
  assert.equal((await legacy.get("")).headers.get("link"), null);
});

test("a site gateway keeps its own update owner and never enables program actions", async t => {
  const dir = await mkdtemp(join(tmpdir(), "cs-site-"));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const socketPath = join(dir,"app.sock");
  const options = {root:dir, dataDir:join(dir,"data"), accountsEnabled:true,
    fnosSocket:socketPath, fnosPrefix:"/desktop", gatewayHost:"site",
    weather:false, loadLibrary:async()=>null};
  const server = await createCueServer(options);
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => new Promise(ok => server.close(ok)));
  await server.gatewayReady;
  let cookie = "";
  const call = (name, action, body) => new Promise((ok, fail) => {
    const req = httpRequest({socketPath, path:"/desktop/api/"+name, method:action?"POST":"GET",
      headers:{host:"invalid.example", origin:"https://invalid.example", cookie,
        "x-trim-userid":"1000","x-trim-isadmin":"true", "Content-Type":"application/json",
        ...(action?{"X-CueSky-Action":action}:{})}}, res=>{
      let data=""; res.on("data",part=>{data+=part;});
      res.on("end",()=>ok({status:res.statusCode,headers:res.headers,data}));
    });
    req.on("error",fail).end(body && JSON.stringify(body));
  });
  assert.equal((await call("system-update")).status,403);
  const setup=await call("account/setup","account",{password:"001234"});
  assert.equal(setup.status,200);
  cookie=setup.headers["set-cookie"][0].split(";")[0];
  const update=JSON.parse((await call("system-update")).data);
  assert.equal(update.managed,"site");
  assert.equal(update.enabled,false);
  assert.equal(JSON.parse((await call("system")).data).scope,"site");
  const music=JSON.parse((await call("music")).data);
  assert.equal(music.fnos,false);
  assert.equal(music.host,"site");
  assert.equal(music.runtime,"owner");
  assert.equal(JSON.parse((await call("ip")).data).error,"站点网关不提供来源地址");
  for (const action of ["check","install","resume"])
    assert.equal((await call("system-update","system-update",{action})).status,409);
  const {gatewayLabels}=await import("../web/appPath.js");
  assert.match(gatewayLabels(update.managed).status,/站点/);
  assert.match(gatewayLabels(music.host).music,/站点/);
  assert.match(gatewayLabels("fnos").status,/飞牛/);
  assert.equal(gatewayLabels("local"),null);
  for(const invalid of [{fnosOnly:true},{fnosSocket:null},{gatewayHost:"other"}])
    await assert.rejects(createCueServer({...options,...invalid}),/托管/);
});

test("native direct socket fallback keeps the wallpaper library alive", async t => {
  const { default: fs } = await import("node:fs/promises");
  const { syncBuiltinESMExports } = await import("node:module");
  const root = await mkdtemp(join(tmpdir(), "cue-bind-"));
  t.after(() => rm(root, {recursive:true, force:true}));
  const refuse = async () => { throw Object.assign(Error("no links"), {code: "EPERM"}); };
  let closed = 0;
  const link = t.mock.method(fs,"link",refuse), symlink = t.mock.method(fs,"symlink",refuse);
  try {
    syncBuiltinESMExports();
    const service = await createCueServer({
      root, dataDir: join(root,"data"), accountsEnabled:true, weather:false, fnosOnly:true, fnosSocket:join(root,"app.sock"),
      fnosPrefix:"/app/com-cliang-cuesky",
      loadLibrary: async () => ({catalog:{},entries:[],close:async () => { closed++; }}),
    });
    try {
      await service.gatewayReady;
      assert.equal(symlink.mock.callCount(),1);
      assert.equal(closed,0);
    } finally {
      await new Promise(done => service.close(done));
    }
    assert.equal(closed,1);
  } finally {
    link.mock.restore();
    symlink.mock.restore();
    syncBuiltinESMExports();
  }
});

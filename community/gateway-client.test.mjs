import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectClient } from "./gateway-check.mjs";
import { smoke } from "../fnos/smoke.mjs";
import { sha } from "./gallery/store.mjs";
import { createCueServer } from "./server.mjs";

test("fnOS: sync the default desktop through the socket with and without Origin, port omitted", async t => {
  const tmp = await mkdtemp(join(tmpdir(), "cue-sync-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const root = join(tmp, "public"), music = join(tmp, "music"), socketPath = join(tmp, "app.sock");
  await mkdir(root);
  await mkdir(music);
  await writeFile(join(music, "frame.jpg"), "sample");
  await writeFile(join(root, "index.html"), "<head></head>");
  await writeFile(join(root, "catalog.json"), JSON.stringify({ wallpapers: [] }));
  const data = Buffer.from("opening"), hash = sha(data), path = "/runtime/opening/" + hash + ".bin";
  const library = {
    catalog: { wallpapers: [] }, openings: { [sha("current")]: [{ hash, bytes: data.length }] },
    files: new Map([[path, { sha256: hash, bytes: data.length, read: async () => data }]]),
    async close() {},
  };
  const start = async () => createCueServer({ root, dataDir: join(tmp, "data"), musicRoots: [await realpath(music)], photoRoots: [await realpath(music)],
    accountsEnabled: true, loadLibrary: async () => library, weather: false,
    fnosOnly: true, fnosPrefix: "/app/com-cliang-cuesky", fnosSocket: socketPath });
  let server = await start();
  const stop = () => new Promise(done => server.close(done));
  t.after(stop);
  await server.gatewayReady;
  const checked = await smoke(socketPath, async () => {
    await stop();
    server = await start();
    await server.gatewayReady;
  });
  assert.equal(checked, 1);
});

test("fnOS: lint blocks the old desktop write, dynamic options and hand-written proof headers", () => {
  const inspect = source => inspectClient("preview/full/runtime.js", source);
  for (const source of [
    `fetch(desktopPath, {headers, ...(body && {method:"POST",body:JSON.stringify(body)})})`,
    `fetch(path,{method:'put'})`, `window.fetch(url,opts)`, `fetch(url,opts)`,
    `fetch(url,{[key]:value})`, `fetch(url,{method})`, `fetch(new Request(url, options))`,
    `const f=fetch; f(url,{method:'PATCH'})`, `navigator.sendBeacon(url, body)`,
    `const headers={"X-CueSky-Action":"account"}`, `headers.set('x-cuesky-csrf', proof)`,
    'headers[`X-CueSky-Origin`]=location.origin', `new XMLHttpRequest()`, `fetch(`,
  ]) assert(inspect(source).length, source);
  for (const source of ["fetch(url)", "fetch(url,{signal,method:'HEAD'})", "postApi(path, body)",
    `demoApi('state', data, 'PUT')`]) assert.deepEqual(inspect(source), []);
});

test("standalone: no proof fetch; uploads and gallery authorization stay in the app", async t => {
  const { postApi } = await import("../web/appPath.js?standalone");
  const calls = [];
  t.mock.method(globalThis, "fetch", (path, init) => calls.push({ path, ...init }));
  const file = new Blob(["file"]);
  await postApi("/api/gallery/import", file, { token: "test" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body, file);
  assert.equal(calls[0].headers["Content-Type"], "application/octet-stream");
  assert.equal(calls[0].headers.Authorization, "Bearer test");
  assert.equal(calls[0].headers["X-CueSky-Action"], "gallery");
  assert.equal(calls[0].redirect, "error");
  assert.equal(calls[0].mode, "same-origin");
  for (const path of ["//example.invalid/api/profile", "https://example.invalid/api/profile", "/api/profile/../music", "/api/profile", "/api/profile/login", "/api/profile/roster", "/api/unknown", "/api/gallery/%2e%2e"])
    await assert.rejects(postApi(path, {}));
  await assert.rejects(postApi("/api/profile/desktop", {}, {token: "test"}));
  assert.equal(calls.length, 1);
});

test("fnOS: a rejected proof request never falls back to a direct POST", async t => {
  const previous = ["location", "document"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  t.after(() => {
    for (const [key, old] of previous) {
      if (old) Object.defineProperty(globalThis, key, old);
      else delete globalThis[key];
    }
  });
  globalThis.location = { origin: "https://example.invalid:16666" };
  globalThis.document = { querySelector: () => ({ content: "/app/com-cliang-cuesky" }) };
  const { postApi } = await import("../web/appPath.js?failure");
  const calls = [];
  t.mock.method(globalThis, "fetch", (path, options) => {
    calls.push([path, options.method ?? "GET"]);
    return Response.json({}, { status: 403 });
  });
  await assert.rejects(postApi("/api/profile/desktop", {}), /网关登录状态/);
  assert.deepEqual(calls, [["/app/com-cliang-cuesky/api/gateway/write-token", "GET"]]);
  // Consent was revoked while the requester was waiting for a valid proof.
  let enabled = true;
  t.mock.method(globalThis, "fetch", (path, options) => {
    calls.push([path, options.method ?? "GET"]);
    enabled = false;
    return Response.json({token:"a".repeat(64)});
  });
  await assert.rejects(postApi("/api/profile/desktop", {}, {beforeSend:()=>enabled}), /同步状态/);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], calls[0]);
});

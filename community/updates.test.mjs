// SPDX-License-Identifier: MPL-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createUpdates, newerVersion, summary } from "./updates.mjs";
test("first stable follows all published previews and never reoffers them", () => {
  for (const n of [1,2,3,4,5]) {
    const beta = `0.2.0-beta.${n}`;
    assert.equal(newerVersion("0.1.0", beta), "0.1.0");
    assert.equal(newerVersion(beta, "0.1.0"), null);
    assert.equal(newerVersion(beta, "0.1.0-beta.3"), beta);
  }
  assert.equal(newerVersion("0.1.0", "0.1.1"), null);
  assert.equal(newerVersion("0.1.0", "0.2.0-beta.6"), null);
});
test("new versions and wallpaper notices exclude unverified and private data", () => {
  assert.equal(newerVersion("0.2.0", "0.2.0-beta.3"), "0.2.0");
  for (const v of ["0.1.0", "0.2.0-beta.4", "0.2.0", "bad"])
    assert.equal(newerVersion(v, "0.2.0"), null);
  const rows = {
    checkedAt: 123,
    additions: [{ hash: "a" }, { hash: "b" }],
    updates: [{ hash: "c" }],
  };
  const s = summary(rows);
  assert.equal(s.additions, 2);
  assert.equal(s.updates, 1);
  assert.deepEqual(Object.keys(s), ["additions", "updates", "marker"]);
  assert.equal(summary({ ...rows, failed: true }), null);
  rows.updates[0].hash = "d";
  assert.notEqual(summary(rows).marker, s.marker);
});
test("one shared GET only, no identifiers or reports even with legacy options", async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), "cue-updates-"));
  const requests = [];
  let program = { version: "0.2.1" };
  const server = createServer((req, res) => {
    requests.push({
      method: req.method,
      path: req.url,
      agent: req.headers["user-agent"],
      cookie: req.headers.cookie,
    });
    res.end(JSON.stringify({ schema: "cuesky-updates-v1", program }));
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const base = "http://127.0.0.1:" + server.address().port + "/";
  const opts = {
    base,
    version: "0.2.0",
    dataDir,
    stats: "active",
    count: () => assert.fail(),
    activity: () => assert.fail(),
  };
  const u = createUpdates(opts);
  t.after(async () => {
    u.stop();
    server.close();
    server.closeAllConnections();
    await rm(dataDir, { recursive: true, force: true });
  });
  assert.equal(u.feed, base + "wallpapers/");
  u.start();
  u.start();
  await Promise.all([u.check(), u.check()]);
  assert.equal(u.version(), "0.2.1");
  assert.deepEqual(requests, [
    {
      method: "GET",
      path: "/updates.json",
      agent: "CueSky/0.2.0",
      cookie: undefined,
    },
  ]);
  assert.deepEqual(await readdir(dataDir), []);
  program = null;
  await u.check();
  assert.equal(u.version(), null);
  u.stop();
  u.start();
  await u.check();
  await createUpdates({ ...opts, hours: 0 }).check();
  await createUpdates({ ...opts, base: undefined }).check();
  assert.equal(requests.length, 2);
  for (const url of [
    "http://github.com",
    "file:///tmp",
    "https://github.com/?query",
  ])
    assert.throws(() => createUpdates({ ...opts, base: url }));
});
test("bad or offline update metadata cannot replace or execute a release", async (t) => {
  const u = createUpdates({
    base: "https://example.invalid/",
    version: "0.2.0",
  });
  let response;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "error");
    if (!response) throw Error("offline");
    return response;
  });
  for (response of [
    new Response("not json"),
    Response.redirect("https://invalid.example/"),
    new Response(JSON.stringify({ program: { version: "0.3.0" } })),
    new Response(
      JSON.stringify({
        schema: "cuesky-updates-v1",
        program: { version: "0.3.0" },
        extra: "x".repeat(16400),
      }),
    ),
    null,
  ]) {
    await u.check();
    assert.equal(u.version(), null);
  }
  u.stop();
});

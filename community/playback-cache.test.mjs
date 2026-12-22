import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createCueServer } from "./server.mjs";

async function fixture(t, files = new Map()) {
  const dir = await mkdtemp(join(tmpdir(), "cue-playback-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, "public");
  await mkdir(root);
  const server = await createCueServer({
    root, dataDir: join(dir, "data"), weather: false, accountsEnabled: true,
    builtinFile: null, loadLibrary: async () => ({ files, catalog: {}, async close() {} }),
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => new Promise(ok => server.close(ok)));
  const origin = "http://127.0.0.1:" + server.address().port;
  return { root, origin, get: (url, headers) => fetch(origin + url, { headers }) };
}

test("full images, seasonal slices and icons revalidate before reading, including after access changes", async t => {
  const body = Buffer.from("unaltered image");
  const hash = createHash("sha256").update(body).digest("hex");
  const version = "/lake.png?v=" + hash;
  let reads = 0;
  const entry = { bytes: body.length, sha256: hash, async read(a, b) {
    reads++;
    return body.subarray(a, b + 1);
  } };
  const manifest = "/runtime/season/" + hash + ".json";
  const paths = ["/lake.png", "/api/files/" + hash + ".png", "/runtime/map/" + hash + "-part6-0.bin",
    "/runtime/map/" + hash + ".png", "/runtime/still/" + hash + "/G2/day.webp"];
  const files = new Map([...paths, manifest].map(p => [p, entry]));
  const { get, origin } = await fixture(t, files);
  const check = { "If-None-Match": '"' + hash + '"' };
  for (const url of [version, ...paths.slice(1)]) {
    const full = await get(url);
    assert.equal(full.headers.get("cache-control"), "private, no-cache, must-revalidate");
    assert.equal(full.headers.get("etag"), check["If-None-Match"]);
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), body);
    const prev = reads;
    assert.equal((await get(url, check)).status, 304);
    assert.equal(reads, prev);
  }
  const partial = await get(version, { Range: "bytes=1-4" });
  assert.equal(partial.status, 206);
  assert.equal(await partial.text(), body.toString().slice(1,5));
  assert.match(partial.headers.get("cache-control"), /no-store/);
  for (const url of ["/lake.png", manifest, "/catalog.json", "/api/desktop-starter"])
    assert.match((await get(url)).headers.get("cache-control"), /no-store/);
  assert.equal((await get("/lake.png?v=wrong", check)).status, 404);
  assert.equal((await get(version, {"If-None-Match": '"older"'})).status, 200);
  const items = await (await get("/api/desktop-starter")).json();
  assert.equal(items.length, 9);
  const icon = items[0].icon;
  const iconTag = (await get(icon)).headers.get("etag");
  const seenIcon = { "If-None-Match": iconTag };
  assert.equal((await get(icon, seenIcon)).status, 304);
  const setup = await fetch(origin + "/api/account/setup", {
    method: "POST",
    headers: { origin, "Content-Type": "application/json", "X-CueSky-Action": "account" },
    body: JSON.stringify({ password: randomBytes(24).toString("hex") }),
  });
  assert.equal(setup.status, 200);
  assert.equal((await get(icon, seenIcon)).status, 401);
  assert.equal((await get(version, check)).status, 401);
  const cookie = setup.headers.get("set-cookie").split(";")[0];
  assert.equal((await get(version, { ...check, cookie })).status, 304);
  files.delete(paths[1]);
  assert.equal((await get(paths[1], { ...check, cookie })).status, 404);
});

test("compress public bundles on request, without altering ranges or identity bytes", async t => {
  const { get, root } = await fixture(t);
  const path = "/assets/script.js";
  const text = "const app = 1;".repeat(1024);
  await mkdir(join(root, "assets"));
  await writeFile(join(root, path), text);
  const plain = await get(path, { "Accept-Encoding": "gzip;q=0, identity" });
  assert.equal(plain.headers.get("content-encoding"), null);
  assert.equal(await plain.text(), text);
  const zip = await get(path, { "Accept-Encoding": "gzip, deflate" });
  assert.equal(zip.headers.get("content-encoding"), "gzip");
  assert.equal(zip.headers.get("vary"), "Accept-Encoding");
  assert.notEqual(zip.headers.get("etag"), plain.headers.get("etag"));
  assert.equal(await zip.text(), text);
  const part = await get(path, { Range: "bytes=0-4" });
  assert.equal(part.headers.get("content-encoding"), null);
  assert.equal(await part.text(), "const");
});

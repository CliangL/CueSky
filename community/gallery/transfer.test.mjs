import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  link,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { sha } from "./store.mjs";
import {
  downloadParts,
  partBytes,
  partName,
  validateParts,
} from "./transfer.mjs";

function describe(parts) {
  const sum = createHash("sha256");
  let bytes = 0;
  for (const part of parts) {
    sum.update(part);
    bytes += part.length;
  }
  return { bytes, hash: sum.digest("hex"), parts: parts.map(sha) };
}

async function fixture(t) {
  const folder = await mkdtemp(join(tmpdir(), "cue-parts-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const objects = join(folder, "objects");
  await mkdir(objects);
  const state = join(folder, "state.json");
  const active = Buffer.from("unchanged active package");
  const previous = join(objects, sha(active) + ".cuesky");
  await writeFile(previous, active);
  await writeFile(state, "original installation");
  const responses = new Map(),
    requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    const respond = responses.get(req.url);
    if (!respond) return res.writeHead(404).end();
    if (typeof respond === "function") return respond(res);
    res.end(respond);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const source = "http://127.0.0.1:" + server.address().port;
  return {
    folder,
    objects,
    requests,
    responses,
    download: (entry, progress) => downloadParts({ folder, source, entry, progress }),
    target: (entry) => join(objects, entry.hash + ".cuesky"),
    pending: async () =>
      (await readdir(folder)).filter((n) => n.startsWith(".partial-")),
    unchanged: async () => {
      assert.deepEqual(await readFile(previous), active);
      assert.equal(await readFile(state, "utf8"), "original installation");
    },
  };
}

test("chunk names and count are derived from bounded signed lengths", () => {
  const hash = sha("sample");
  assert.equal(partBytes, 16 * 1024 ** 2);
  assert.equal(partName(hash), "parts/" + hash + ".bin");
  validateParts({ bytes: partBytes, parts: [hash] });
  validateParts({ bytes: partBytes * 2, parts: [hash, hash] });
  for (const bad of [
    hash.toUpperCase(),
    hash.slice(1),
    "../" + hash,
    [hash],
    null,
  ]) {
    assert.throws(() => partName(bad));
    assert.throws(() => validateParts({ bytes: 1, parts: [bad] }));
  }
  for (const entry of [
    null,
    { bytes: 1 },
    { bytes: 0, parts: [] },
    { bytes: 1.5, parts: [hash] },
    { bytes: 1, parts: new Array(1) },
    { bytes: 1, parts: [hash, hash] },
    { bytes: partBytes + 1, parts: [hash] },
    { bytes: partBytes * 300, parts: Array(300).fill(hash) },
  ])
    assert.throws(() => validateParts(entry));
});

test("interrupted transfers resume valid chunks, reject short or corrupt responses and do not refetch a cached object", async (t) => {
  const { requests, responses, download, target, pending, folder, unchanged } =
    await fixture(t);
  const a = Buffer.alloc(partBytes, 75),
    b = Buffer.from("short final chunk");
  const item = describe([a, b]);
  const [first, last] = item.parts.map((h) => "/" + partName(h));
  responses.set(first, a);
  responses.set(last, (res) => {
    res.writeHead(200, { "Content-Length": b.length });
    res.write(b.subarray(0, 1));
    res.socket.destroy();
  });
  const events = [];
  await assert.rejects(download(item, n => events.push(n)));
  assert(events.some(n => n > 0 && n < a.length));
  assert(events.every(n => n <= item.bytes));
  assert.deepEqual(requests, [first, last]);
  const stages = await pending();
  assert.equal(stages.length, 1);
  assert.equal((await stat(join(folder, stages[0]))).size, a.length);
  await assert.rejects(stat(target(item)), { code: "ENOENT" });
  for (const bad of [
    b.subarray(1),
    Buffer.alloc(b.length),
    Buffer.alloc(b.length + 1),
  ]) {
    responses.set(last, bad);
    await assert.rejects(download(item));
    await unchanged();
  }
  // Simulate a crash partway through a local write.
  await writeFile(join(folder, stages[0]), b.subarray(0, 3), { flag: "a" });
  responses.set(last, b);
  events.length = 0;
  assert.deepEqual(await download(item, n => events.push(n)), {
    received: b.length,
    reused: a.length,
    resumed: a.length,
  });
  assert.equal(events[0],a.length);
  assert.equal(events.at(-1),item.bytes);
  assert.deepEqual(await pending(), []);
  assert.equal(sha(await readFile(target(item))), item.hash);
  assert.deepEqual(await download(item), {
    received: 0,
    reused: item.bytes,
    resumed: 0,
  });
  assert.deepEqual(requests, [first, last, last, last, last, last]);
  await unchanged();
});

test("resume repairs a damaged earlier chunk without discarding a valid later chunk", async (t) => {
  const { folder, requests, responses, download, target, pending, unchanged } =
    await fixture(t);
  const a = Buffer.alloc(partBytes, 66),
    b = Buffer.alloc(partBytes, 67),
    tail = Buffer.from("tail");
  const item = describe([a, b, tail]);
  const [first, second, last] = item.parts.map((h) => "/" + partName(h));
  responses.set(first, a);
  responses.set(second, b);
  await assert.rejects(download(item));
  const stage = await open(join(folder, (await pending())[0]), "r+");
  try {
    await stage.write(Buffer.from("wrong"), 0, 5, 11);
  } finally {
    await stage.close();
  }
  responses.set(last, tail);
  responses.delete(second);
  assert.deepEqual(await download(item), {
    received: a.length + tail.length,
    reused: b.length,
    resumed: b.length,
  });
  assert.deepEqual(requests, [first, second, last, first, last]);
  assert.equal(sha(await readFile(target(item))), item.hash);
  await unchanged();
});

test("repeated chunks transfer once, whole-file mismatch fails atomically, another selection replaces the partial", async (t) => {
  const { download, target, pending, requests, responses, unchanged } =
    await fixture(t);
  const a = Buffer.alloc(partBytes, 76),
    item = describe([a, a]);
  const url = "/" + partName(item.parts[0]);
  responses.set(url, a);
  const broken = { ...item, hash: sha("different") };
  await assert.rejects(download(broken), /摘要/);
  await assert.rejects(stat(target(broken)), { code: "ENOENT" });
  assert.equal((await pending()).length, 1);
  assert.deepEqual(requests, [url]);
  await unchanged();
  assert.deepEqual(await download(item), {
    received: a.length,
    reused: a.length,
    resumed: 0,
  });
  assert.deepEqual(requests, [url, url]);
  assert.deepEqual(await pending(), []);
  assert.equal(sha(await readFile(target(item))), item.hash);
});

test("fragment staging refuses unsafe paths, linked files and directories", async (t) => {
  const { folder, objects, requests, download, target, unchanged } =
    await fixture(t);
  const item = describe([Buffer.from("test object")]);
  const sentinel = join(folder, "sentinel");
  await writeFile(sentinel, "safe");
  const stage = join(folder, ".partial-" + item.hash);
  await assert.rejects(download({ ...item, hash: "../sentinel" }));
  await assert.rejects(download({ ...item, parts: ["../sentinel"] }));
  for (const file of [stage, target(item)]) {
    for (const operation of [symlink, link]) {
      await operation(sentinel, file);
      await assert.rejects(download(item), /独立文件/);
      await rm(file);
    }
  }
  await unchanged();
  await rm(objects, { recursive: true });
  await symlink(folder, objects, "dir");
  await assert.rejects(download(item), /目录/);
  assert.equal(await readFile(sentinel, "utf8"), "safe");
  assert.deepEqual(requests, []);
});

import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fetchCover } from "./channel.mjs";
import { get, releaseAddress } from "./sources.mjs";
import { sha } from "./store.mjs";
import { downloadParts, partName } from "./transfer.mjs";

const root = "https://github.com/CliangL/CueSky/releases/download/gallery-v1/";
const cdn = "https://release-assets.githubusercontent.com";
const route =
  "/github-production-release-asset/1506393502/00000000-0000-4000-8000-000000000000";
const hash = sha("part");
const attachment = (filename) =>
  cdn +
  route +
  "?" +
  new URLSearchParams({
    sig: "fixture",
    "response-content-disposition": "attachment; filename=" + filename,
  });

test("the official release uses flat names, one anonymous redirect and the original timeout", async (t) => {
  assert.equal(releaseAddress(root), root);
  const mock = t.mock.method(globalThis, "fetch");
  for (const [resource, filename] of [
    ["release.json", "release.json"],
    [partName(hash), hash + ".bin"],
    ["objects/" + hash + ".cuesky", hash + ".cuesky"],
  ]) {
    const requests = [];
    mock.mock.mockImplementation(async (url, options) => {
      requests.push({ url, options });
      return requests.length === 1
        ? Response.redirect(attachment(filename), 302)
        : new Response("payload");
    });
    assert.equal(String(await get(root, resource, 7)), "payload");
    assert.equal(requests.length, 2);
    const [first, second] = requests;
    assert.equal(first.url.href, root + filename);
    assert.equal(second.url.href, attachment(filename));
    assert.equal(first.options.redirect, "manual");
    assert.equal(second.options.redirect, "error");
    assert.equal(first.options.signal, second.options.signal);
    for (const { options } of requests) {
      assert.equal(options.credentials, "omit");
      assert.equal(options.referrerPolicy, "no-referrer");
      assert.equal(options.headers, undefined);
      assert.equal(
        options.cache,
        resource === "release.json" ? "no-store" : undefined,
      );
    }
  }
});

test("other directories keep nested names and cannot follow any redirect", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    return Response.redirect(attachment(hash + ".bin"));
  });
  for (const source of [
    "https://example.invalid/",
    root.replace("CueSky", "Another"),
    root.replace("gallery-v1", "gallery-v2"),
    root + "nested/",
  ]) {
    const before = calls.length;
    await assert.rejects(get(source, partName(hash), 20));
    assert.equal(calls.length, before + 1);
    assert.equal(calls.at(-1).url.href, source + partName(hash));
    assert.equal(calls.at(-1).options.redirect, "error");
  }
});

test("reject malformed paths, credentials and disguised feed addresses before a request", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", () => assert.fail());
  for (const source of [
    "https://name@invalid.example/",
    root + "other/../",
    root + "?query",
    root + "#fragment",
  ])
    await assert.rejects(get(source, "release.json", 20));
  for (const resource of [
    "https://example.invalid/",
    "../release.json",
    "release.json?x",
    "parts/../release.json",
    "parts/%2e%2e/" + hash + ".bin",
    hash + ".bin",
    "objects/" + hash + ".bin",
    "parts/" + hash.toUpperCase() + ".bin",
    ["release.json"],
  ])
    await assert.rejects(get(root, resource, 20));
  assert.equal(mock.mock.callCount(), 0);
});

test("reject unexpected hosts, userinfo, non-asset paths, missing signatures and mismatched filenames", async (t) => {
  const ok = attachment("release.json");
  let location;
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(null, { status: 302, headers: { Location: location } }),
  );
  for (location of [
    ok.replace("https:", "http:"),
    ok.replace(cdn, "https://example.invalid"),
    ok.replace("https://", "https://" + "user@"),
    ok.replace(cdn, cdn + ":443"),
    ok.replace(route, "/other"),
    ok.replace("1506393502", "123456789"),
    ok + "&access_token=test",
    ok.replace(route, "/x/.." + route),
    ok.replace("sig=fixture", "sig="),
    ok + "&sig=second",
    ok + "#fragment",
    attachment("other.bin"),
    "/release.json",
  ]) {
    const before = mock.mock.callCount();
    await assert.rejects(
      get(root, "release.json", 10),
      /^Error: GitHub 发行附件地址无效$/,
    );
    assert.equal(mock.mock.callCount(), before + 1);
  }
});

test("reject a second hop, non-302 redirects and oversized downloads", async (t) => {
  const first = () => Response.redirect(attachment("release.json"));
  let status = 301,
    final;
  const mock = t.mock.method(globalThis, "fetch", async (_url, options) =>
    options.redirect === "manual"
      ? Response.redirect(attachment("release.json"), status)
      : final(),
  );
  await assert.rejects(get(root, "release.json", 5));
  assert.equal(mock.mock.callCount(), 1);
  status = 302;
  for (final of [
    first,
    () => new Response("one", { headers: { "Content-Length": "99" } }),
    () => new Response("overflow"),
  ]) {
    const before = mock.mock.callCount();
    await assert.rejects(get(root, "release.json", 5));
    assert.equal(mock.mock.callCount(), before + 2);
  }
});

test("cover and part validation still reject corrupted bytes after a GitHub redirect", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "cue-github-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await mkdir(join(folder, "objects"));
  const data = Buffer.from("RIFF....WEBP");
  data.writeUInt32LE(data.length - 8, 4);
  const metadata = { hash: sha(data), bytes: data.length };
  const filename = metadata.hash + ".bin";
  const download = () =>
    downloadParts({
      folder,
      source: root,
      entry: { ...metadata, parts: [metadata.hash] },
    });
  let payload = Buffer.alloc(data.length);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (options.redirect === "manual") {
      assert.equal(url.href, root + filename);
      return Response.redirect(attachment(filename));
    }
    return new Response(payload);
  });
  await assert.rejects(fetchCover(root, metadata), /预览图校验失败/);
  await assert.rejects(download(), /分片长度或摘要不符/);
  payload = data;
  assert.deepEqual(await fetchCover(root, metadata), data);
  assert.equal((await download()).received, data.length);
  assert.deepEqual(
    await readFile(join(folder, "objects", metadata.hash + ".cuesky")),
    data,
  );
});

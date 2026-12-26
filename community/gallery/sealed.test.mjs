import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSealed } from "./sealed.mjs";
import { sha } from "./store.mjs";
import {
  sampleBytes,
  sampleKey,
  sampleFile,
  picture,
  mask,
  baseCatalog,
  otherRow,
} from "./samples.mjs";

async function setup(t, name = "base") {
  const root = await mkdtemp(join(tmpdir(), "cue-read-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const publicKey = await sampleKey(root);
  const file = await sampleFile(root, name);
  return { root, file, publicKey };
}

test("portable package reads aliases without sidecars or unpacked files", async (t) => {
  const options = await setup(t);
  const before = await readdir(options.root);
  const pack = await openSealed(options);
  try {
    assert.equal(pack.revision, 1);
    assert.deepEqual(pack.catalog, baseCatalog);
    await pack.verifyAll();
    assert.deepEqual(await pack.read("/lake.png"), picture);
    assert.deepEqual(
      await pack.read("/runtime/map/" + sha(picture) + ".png"),
      picture,
    );
  } finally {
    await pack.close();
  }
  await assert.rejects(pack.read("/lake.png"), /关闭/);
  assert.deepEqual(await readdir(options.root), before);
});

test("seasonal files and inclusive authenticated byte ranges", async (t) => {
  const pack = await openSealed(await setup(t, "other"));
  try {
    assert.deepEqual(pack.catalog.wallpapers, [otherRow]);
    await pack.verifyAll();
    for (const [name, { bytes }] of pack.files) {
      const full = await pack.read(name);
      for (const [a, b] of [
        [0, 0],
        [1, bytes - 2],
        [bytes - 1, bytes - 1],
      ])
        assert.deepEqual(await pack.read(name, a, b), full.subarray(a, b + 1));
      for (const [a, b] of [
        [-1, 2],
        [4, 3],
        [0, bytes],
        [NaN, 2],
        [1.5, 2],
      ])
        await assert.rejects(pack.read(name, a, b), /范围/);
    }
    await assert.rejects(pack.read("/missing"), /未登记/);
  } finally {
    await pack.close();
  }
});

test("wrong issuer and modified header, index or signature are rejected", async (t) => {
  const options = await setup(t);
  await assert.rejects(
    openSealed({
      ...options,
      publicKey: join(import.meta.dirname, "../publisher.pub"),
    }),
    /签名/,
  );
  const raw = sampleBytes("base");
  for (const offset of [
    0,
    7,
    13,
    raw.length - 120,
    raw.length - 70,
    raw.length - 1,
  ]) {
    const copy = Buffer.from(raw);
    copy[offset] ^= 1;
    await writeFile(options.file, copy);
    await assert.rejects(openSealed(options));
  }
});

test("legacy independent playback credentials are required and checked", async (t) => {
  const options = await setup(t, "locked");
  await assert.rejects(openSealed(options), /凭证/);
  options.credential = join(options.root, "test-only");
  for (const wrong of [Buffer.alloc(31), Buffer.alloc(32, 1)]) {
    await writeFile(options.credential, wrong);
    await assert.rejects(openSealed(options));
  }
  await writeFile(options.credential, Buffer.alloc(32));
  const pack = await openSealed(options);
  try {
    await pack.verifyAll();
    assert.deepEqual(await pack.read("/lake.png"), picture);
  } finally {
    await pack.close();
  }
});

test("damage to one resource cannot silently change an unrelated resource", async (t) => {
  const options = await setup(t, "locked");
  options.credential = join(options.root, "test-only");
  await writeFile(options.credential, Buffer.alloc(32));
  const raw = sampleBytes("locked");
  raw[24 + 128] ^= 1;
  await writeFile(options.file, raw);
  const pack = await openSealed(options);
  try {
    assert.deepEqual(
      await pack.read("/runtime/map/" + sha(mask) + ".png"),
      mask,
    );
    await assert.rejects(pack.read("/lake.png", 1, 2), /块摘要/);
    await assert.rejects(pack.verifyAll(), /块摘要/);
  } finally {
    await pack.close();
  }
});

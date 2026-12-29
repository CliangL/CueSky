import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile, rm, readdir, open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  baseCatalog,
  otherRow,
  picture,
  sampleBytes,
  sampleFile,
  sampleKey,
} from "./gallery/samples.mjs";
import {
  mount,
  openLibrary,
  validatePacks,
  prepareLibrary,
  packagedAlpine,
} from "./mount.mjs";

test("挂载单文件不展开明文，拒绝重复及损坏的挂载", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "cuesky-import-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = await sampleFile(dir, "base");
  const publicKey = await sampleKey(dir);
  const spec = { file, publicKey };
  const previous = { ...process.env };
  t.after(() => {
    for (const k of ["CUESKY_PACKS", "CUESKY_TRUST"]) {
      if (previous[k] === undefined) delete process.env[k];
      else process.env[k] = previous[k];
    }
  });
  process.env.CUESKY_PACKS = dir;
  process.env.CUESKY_TRUST = publicKey;
  const lib = await mount();
  try {
    assert.deepEqual(lib.catalog, baseCatalog);
    assert.equal(lib.files.size, 2);
    assert.deepEqual(
      await lib.files.get("/lake.png").read(3, 30),
      picture.subarray(3, 31),
    );
    assert.deepEqual((await readdir(dir)).sort(), [
      "base.cuesky",
      "public.pem",
    ]);
    await assert.rejects(openLibrary([spec, spec]), /重复/);
  } finally {
    await lib.close();
  }
  const fd = await open(file, "r+");
  try {
    const b = Buffer.alloc(1);
    await fd.read(b, 0, 1, 80);
    b[0] ^= 1;
    await fd.write(b, 0, 1, 80);
  } finally {
    await fd.close();
  }
  await assert.rejects(validatePacks([spec]), /块摘要/);
  await assert.rejects(mount(), /块摘要/);
});

test("内置首套优先，旧版独立挂载保留，增删可选包不改变默认素材", async (t) => {
  const work = await mkdtemp(join(tmpdir(), "cuesky-default-"));
  t.after(() => rm(work, { force: true, recursive: true }));
  const packsDir = join(work, "mounted"),
    root = join(work, "dist");
  await mkdir(packsDir);
  const publicKey = await sampleKey(work);
  const file = join(work, "bundled", "alpine.cuesky");
  assert.equal(await packagedAlpine(root), null);
  await mkdir(join(work, "bundled"));
  await assert.rejects(packagedAlpine(root), /缺少内置/);
  await writeFile(file, sampleBytes("base"));
  const release = await packagedAlpine(root);
  assert.equal(release.file, file);
  // The official issuer is fixed, not set by the optional source's publicKey.
  await assert.rejects(
    mount(null, { root, packsDir, publicKey }),
    /发行签名无效/,
  );
  await sampleFile(packsDir, "base2");
  const builtinFile = { file, publicKey };
  const lib = await mount(null, { root, packsDir, publicKey, builtinFile });
  try {
    assert.equal(lib.catalog.title, baseCatalog.title);
    assert.equal(lib.entries.length, 1);
    assert.equal(lib.entries[0].builtin, true);
    assert.equal(lib.entries[0].hash, undefined);
    assert.equal(lib.mounted, false);
    assert.deepEqual(await readdir(packsDir), ["base2.cuesky"]);
  } finally {
    await lib.close();
  }

  const otherFile = await sampleFile(work, "other");
  const addon = { file: otherFile, publicKey, hash: "1".repeat(64) };
  await assert.rejects(
    prepareLibrary([], { builtinFile: addon }),
    /不是默认壁纸/,
  );
  const combined = await prepareLibrary([addon], { check: false, builtinFile });
  try {
    assert.deepEqual(
      combined.entries.map((x) => x.id),
      ["alpine", "other"],
    );
    assert.equal(combined.entries[1].hash, addon.hash);
    assert.deepEqual(combined.catalog.wallpapers, [otherRow]);
    assert(combined.files.has("/lake.png"));
    assert(combined.files.has(otherRow.wall));
  } finally {
    await combined.close();
  }
  const remaining = await prepareLibrary([], { builtinFile: file, publicKey });
  try {
    assert.equal(remaining.catalog.title, baseCatalog.title);
    assert(!remaining.files.has(otherRow.wall));
    assert.equal(
      remaining.files.get("/lake.png").sha256,
      baseCatalog.alpine.hash,
    );
  } finally {
    await remaining.close();
  }
});

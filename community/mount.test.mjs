import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, readFile, rm, readdir, open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keygen } from "./gallery/sources.mjs";
import { seal } from "./gallery/sealed.mjs";
import { directoryFiles } from "./validate.mjs";
import {
  mount,
  openLibrary,
  validatePacks,
  prepareLibrary,
  packagedAlpine,
} from "./mount.mjs";
import { existsSync } from "node:fs";

const sample =
  process.env.CUESKY_TEST_SAMPLE || join(import.meta.dirname, "../web/sample");
test(
  "挂载单文件不展开明文，拒绝重复及损坏的挂载",
  { skip: !existsSync(join(sample, "catalog.json")) },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "cuesky-import-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const keys = join(dir, "keys");
    await keygen(keys);
    const file = join(dir, "test.cuesky"),
      publicKey = join(keys, "public.pem");
    const spec = { file, publicKey };
    const files = await directoryFiles(sample);
    const catalog = JSON.parse(await readFile(files.get("/catalog.json").path));
    files.delete("/catalog.json");
    await seal({
      output: file,
      privateKey: join(keys, "private.pem"),
      files,
      catalog,
      revision: 1,
    });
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
      assert.deepEqual(lib.catalog, catalog);
      assert.equal(lib.files.size, files.size);
      assert.deepEqual(
        await lib.files.get("/lake.png").read(3, 30),
        (await readFile(join(sample, "lake.png"))).subarray(3, 31),
      );
      assert.deepEqual((await readdir(dir)).sort(), ["keys", "test.cuesky"]);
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
    await assert.rejects(validatePacks([spec]));
    await assert.rejects(mount());
  },
);

test("内置首套优先，旧版独立挂载保留，增删可选包不改变默认素材", async (t) => {
  const work = await mkdtemp(join(tmpdir(), "cuesky-default-"));
  t.after(() => rm(work, { force: true, recursive: true }));
  const keys = join(work, "keys"),
    packsDir = join(work, "mounted"),
    root = join(work, "dist");
  await keygen(keys);
  await mkdir(packsDir);
  const publicKey = join(keys, "public.pem"),
    privateKey = join(keys, "private.pem");
  const files = await directoryFiles(sample);
  const catalog = JSON.parse(await readFile(files.get("/catalog.json").path));
  files.delete("/catalog.json");
  const file = join(work, "bundled", "alpine.cuesky");
  assert.equal(await packagedAlpine(root), null);
  await mkdir(join(work, "bundled"));
  await assert.rejects(packagedAlpine(root), /缺少内置/);
  await seal({
    output: file,
    files,
    privateKey,
    catalog: { ...catalog, title: "首套" },
    revision: 1,
  });
  const release = await packagedAlpine(root);
  assert.equal(release.file, file);
  // The official issuer is fixed, not set by the optional source's publicKey.
  await assert.rejects(
    mount(null, { root, packsDir, publicKey }),
    /发行签名无效/,
  );
  const old = join(packsDir, "old.cuesky");
  await seal({
    output: old,
    files,
    privateKey,
    catalog: { ...catalog, title: "旧版" },
    revision: 2,
  });
  const builtinFile = { file, publicKey };
  const lib = await mount(null, { root, packsDir, publicKey, builtinFile });
  try {
    assert.equal(lib.catalog.title, "首套");
    assert.equal(lib.entries.length, 1);
    assert.equal(lib.entries[0].builtin, true);
    assert.equal(lib.entries[0].hash, undefined);
    assert.equal(lib.mounted, false);
    assert.deepEqual(await readdir(packsDir), ["old.cuesky"]);
  } finally {
    await lib.close();
  }

  const otherFile = join(work, "extra.cuesky");
  const photo = files.get("/lake.png"),
    extra = new Map(files);
  extra.delete("/lake.png");
  const wall = "/api/files/" + photo.sha256 + ".png";
  extra.set(wall, photo);
  const row = {
    id: "extra",
    title: "后续壁纸",
    wall,
    wallSky: { seasonId: "season" },
  };
  await seal({
    output: otherFile,
    files: extra,
    privateKey,
    catalog: { wallpapers: [row] },
    revision: 1,
  });
  const addon = { file: otherFile, publicKey, hash: "1".repeat(64) };
  await assert.rejects(
    prepareLibrary([], { builtinFile: addon }),
    /不是默认壁纸/,
  );
  const combined = await prepareLibrary([addon], { check: false, builtinFile });
  try {
    assert.deepEqual(
      combined.entries.map((x) => x.id),
      ["alpine", "extra"],
    );
    assert.equal(combined.entries[1].hash, addon.hash);
    assert.deepEqual(combined.catalog.wallpapers, [row]);
    assert(combined.files.has("/lake.png"));
  } finally {
    await combined.close();
  }
  const remaining = await prepareLibrary([], { builtinFile: file, publicKey });
  try {
    assert.equal(remaining.catalog.title, "首套");
    assert(!remaining.files.has(wall));
    assert.equal(remaining.files.get("/lake.png").sha256, photo.sha256);
  } finally {
    await remaining.close();
  }
});

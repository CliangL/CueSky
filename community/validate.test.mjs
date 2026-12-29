import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { sceneManifest } from "../sky/manifest.js";
import { requiredMaps } from "../sky/maps.js";
import { sha } from "./gallery/store.mjs";
import { directoryFiles, selectFiles, validateCatalog } from "./validate.mjs";

function memory(body) {
  const b = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  return { bytes: b.length, sha256: sha(b), read: async () => b };
}

function chunk(id, payload = Buffer.alloc(0)) {
  const b = Buffer.alloc(12 + payload.length);
  b.writeUInt32BE(payload.length);
  b.write(id, 4);
  payload.copy(b, 8);
  b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length - 4);
  return b;
}

// One synthetic all-black RGB image can be referenced by several roles.
// No external files or authoring tools are needed by the standalone tests.
function fixture() {
  const width = 3840,
    height = 2160;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const photo = Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk(
      "IDAT",
      deflateSync(Buffer.alloc((width * 3 + 1) * height), { level: 1 }),
    ),
    chunk("IEND"),
  ]);
  const hash = sha(photo),
    url = "/runtime/map/" + hash + ".png";
  const maps = Object.fromEntries(
    requiredMaps.map((k) => [k, { hash, width, height, bytes: photo.length }]),
  );
  const resources = {
    version: 2,
    maps,
    camera: { bearing: 0, fov: 90, horizon: 0.5, relief: 0.1 },
  };
  const alpine = {
    v: 1,
    source: "template",
    native: true,
    width,
    height,
    hash,
    revision: sha("v1"),
    rows: 2,
    cols: 2,
    runs: [0, 2],
    regions: { mountain: [2, 2] },
    resources,
  };
  alpine.manifest = sceneManifest(alpine, resources);
  const catalog = { title: "Test", alpine, wallpapers: [] };
  const files = new Map([
    ["/catalog.json", memory(catalog)],
    ["/lake.png", memory(photo)],
    [url, memory(photo)],
  ]);
  return { catalog, files, url };
}

test("完整目录与没有目录文件的单场景均可验证，重复贴图只读取一次", async () => {
  const { catalog, files, url } = fixture();
  let reads = 0;
  const entry = files.get(url);
  files.set(url, {
    ...entry,
    read: async () => {
      reads++;
      return entry.read();
    },
  });
  await validateCatalog(catalog, files);
  assert.equal(reads, 1);
  files.delete("/catalog.json");
  await assert.rejects(validateCatalog(catalog, files), /缺少清单/);
  await validateCatalog(catalog, files, { single: true });
});

test("未登记文件、路径注入、清单替换与伪造摘要均被拒绝", async () => {
  const { catalog, files, url } = fixture();
  for (const extra of [
    "/app.js",
    "/runtime/map/../../tmp.png",
    "/runtime/map/" + sha("extra") + ".png",
  ]) {
    await assert.rejects(
      validateCatalog(catalog, new Map(files).set(extra, memory("unknown"))),
    );
  }
  await assert.rejects(
    validateCatalog({ ...catalog, title: "Test 2" }, files),
    /目录内容/,
  );
  files.delete("/catalog.json");
  const verify = () => validateCatalog(catalog, files, { single: true });
  for (const text of [
    "file:///private/source",
    "<script>",
    "C:\\photos\\source",
    "../image",
  ]) {
    await assert.rejects(
      validateCatalog({ ...catalog, title: text }, files, { single: true }),
      /私有路径/,
    );
  }
  const entry = files.get(url),
    b = Buffer.from(await entry.read());
  b[48] ^= 1;
  files.set(url, { ...entry, read: async () => b });
  await assert.rejects(verify(), /内容与摘要/);
  files.set(url, memory(b));
  await assert.rejects(verify(), /重组摘要/);
  files.delete(url);
  await assert.rejects(verify(), /文件缺失/);
});

test("拒绝低分辨率、无效分区、外部资源描述与伪造能力", async () => {
  const { catalog, files } = fixture();
  files.delete("/catalog.json");
  for (const mutate of [
    (a) => (a.width = 1920),
    (a) => (a.regions.mountain = [2, 3]),
    (a) => (a.resources.maps.albedo.extra = "unlisted"),
    (a) => (a.manifest.capabilities.water = true),
  ]) {
    const copy = structuredClone(catalog);
    mutate(copy.alpine);
    await assert.rejects(validateCatalog(copy, files, { single: true }));
  }
});

test("目录索引无链接，验证时重新核对原文件", async (t) => {
  const { catalog, files } = fixture();
  const root = await mkdtemp(join(tmpdir(), "catalog-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const index = join(root, "catalog.json");
  await writeFile(index, JSON.stringify(catalog));
  const [entry] = (await directoryFiles(root)).values();
  files.set("/catalog.json", entry);
  await validateCatalog(catalog, files);
  await writeFile(index, "{}");
  await assert.rejects(validateCatalog(catalog, files), /内容与摘要/);
  // Directory junctions work on Windows without Developer Mode.
  await symlink(
    root,
    join(root, "runtime"),
    process.platform === "win32" ? "junction" : "dir",
  );
  await assert.rejects(directoryFiles(root), /链接/);
});

test("仅打包端可从完整目录取单图，接收端仍拒绝多余文件", async () => {
  const { catalog, files, url } = fixture();
  const extra = "/runtime/map/" + sha("other") + ".png";
  files.set(extra, memory("other"));
  const chosen = await selectFiles(catalog, files);
  assert.deepEqual([...chosen.keys()], ["/lake.png", url]);
  await validateCatalog(catalog, chosen, { single: true });
  await assert.rejects(
    validateCatalog(catalog, files, { single: true, project: true }),
    /未登记/,
  );
});

const dir = process.env.CUESKY_TEST_CATALOG;
if (dir)
  test("本机指定目录逐文件验收，并独立读取季节包", async () => {
    const files = await directoryFiles(dir),
      catalog = JSON.parse(await readFile(files.get("/catalog.json").path));
    await validateCatalog(catalog, files);
    if (catalog.wallpapers.length !== 1) return;
    const single = { wallpapers: catalog.wallpapers };
    const selected = await selectFiles(single, files);
    assert(!selected.has("/catalog.json") && !selected.has("/lake.png"));
    for (const [name, { path, bytes, sha256 }] of selected) {
      selected.set(name, { bytes, sha256, read: () => readFile(path) });
    }
    const verify = () => validateCatalog(single, selected, { single: true });
    await verify();
    const key =
      "/runtime/season/" + single.wallpapers[0].wallSky.seasonId + ".json";
    const item = selected.get(key);
    for (const mutate of [
      (s) => (s.pack.revision = sha("foreign")),
      (s) => s.stills.pop(),
      (s) => (s.stills[0].phase = s.stills[1].phase),
    ]) {
      const copy = JSON.parse(await item.read());
      mutate(copy);
      selected.set(key, memory(copy));
      await assert.rejects(verify());
    }
    selected.set(key, item);
    selected.delete(
      Array.from(selected.keys()).find((k) =>
        k.endsWith("/_default/night.webp"),
      ),
    );
    await assert.rejects(verify(), /文件缺失/);
  });

test("startup envelope is explicit, per-pack and separate from the native catalog", async () => {
  const { startupContext } = await import("./startup.mjs");
  const { catalog, files } = fixture();
  const native = new Map(files);
  const scene = startupContext(catalog.alpine, null);
  const entry = memory({
    v: 1,
    reader: 1,
    scene,
    mode: "none",
    reason: "no-safe-cell",
    regions: [],
    roles: [],
  });
  const url = "/runtime/startup/" + entry.sha256 + ".json";
  files.set(url, entry);
  const verify = (inventory, format = 1, single = true) =>
    validateCatalog(catalog, inventory, { single, startupFormat: format });
  await assert.rejects(verify(native));
  await assert.rejects(verify(files, 0));
  await assert.rejects(verify(files, 2));
  await assert.rejects(verify(files, 1, false));
  const plan = await verify(files);
  assert.equal(plan.scene.binding, scene.binding);
  assert.deepEqual([...files.keys()], [...native.keys(), url]);
  for (const bad of [
    { ...entry, bytes: 1048577 },
    { ...entry, sha256: sha("foreign") },
    { ...entry, read: async () => Buffer.from("bad") },
  ])
    await assert.rejects(verify(new Map(files).set(url, bad)));
  const cross = memory({
    v: 1,
    reader: 1,
    scene: { ...scene, revision: sha("unknown") },
    mode: "none",
    reason: "no-safe-cell",
    regions: [],
    roles: [],
  });
  await assert.rejects(
    verify(
      new Map(native).set("/runtime/startup/" + cross.sha256 + ".json", cross),
    ),
  );
});

test("openings are a closed, revision-bound inventory, not loose gallery files", async () => {
  const { readOpeningIndex } = await import("./validate.mjs");
  const { isGalleryPath } = await import("./gallery/store.mjs");
  const {
    catalog: { alpine: map },
  } = fixture();
  const body = memory(Buffer.from("wire"));
  const ref = {
    photo: null,
    phase: "day",
    hash: body.sha256,
    bytes: body.bytes,
    raw: 512,
    binding: sha("grid"),
  };
  const index = { v: 1, revision: map.revision, refs: [ref] };
  const url = "/runtime/opening/" + ref.hash + ".bin";
  function inventory(input, file = body) {
    const entry = memory(input);
    return new Map([
      [url, file],
      ["/runtime/opening/" + entry.sha256 + ".json", entry],
    ]);
  }
  assert.equal(isGalleryPath(url), false);
  assert.equal(await readOpeningIndex(map, new Map()), undefined);
  const files = inventory(index, {
    ...body,
    read: () => assert.fail("eager transfer"),
  });
  assert.deepEqual(await readOpeningIndex(map, files), [ref]);
  for (const bad of [
    { v: 2 },
    { revision: sha("foreign") },
    { refs: [] },
    { refs: [ref, ref] },
    ...[
      { raw: 1048576 },
      { photo: "unknown" },
      { phase: "night" },
      { bytes: 1 },
      { binding: "" },
      { hash: sha("other") },
      { path: "/lake.png" },
    ].map((change) => ({ refs: [{ ...ref, ...change }] })),
  ])
    await assert.rejects(
      readOpeningIndex(map, inventory({ ...index, ...bad })),
    );
  const missing = inventory(index);
  missing.delete(url);
  await assert.rejects(readOpeningIndex(map, missing));
  await assert.rejects(readOpeningIndex(map, new Map([[url, body]])));
  await assert.rejects(
    readOpeningIndex(map, inventory(index, { ...body, sha256: sha("other") })),
  );
});

// Exercise the real single-pack reader. A valid synthetic v2 scene has one
// annual layer and no dependence on city names or bundled artwork.
function singleSeason() {
  const { catalog: { alpine }, files } = fixture();
  const { hash, revision, width, height, resources } = alpine;
  const id = sha("group");
  const filename = hash + ".png", wall = "/api/files/" + filename;
  const prefix = "/runtime/thumb/" + filename + "/";
  const map = { ...alpine, path: wall, seasonId: id };
  map.manifest = sceneManifest(map, resources, false, 2);
  const catalog = { wallpapers: [{
    id: "w-" + hash.slice(0, 12), title: "Fixture", wall,
    wallSize: { path: wall, width, height }, wallSky: map,
    thumbnail: prefix + "960.webp",
  }] };
  files.set(wall, files.get("/lake.png"));
  files.delete("/lake.png");
  files.delete("/catalog.json");
  function frame(w) {
    const b = Buffer.alloc(30);
    b.write("RIFF");
    b.writeUInt32LE(22, 4);
    b.write("WEBPVP8L", 8);
    b.writeUInt32LE(10, 16);
    b[20] = 47;
    b.writeUInt32LE(w - 1 + (Math.round(w * height / width) - 1) * 16384, 21);
    return memory(b);
  }
  for (const w of [960, 1600, 2560, 3840]) files.set(prefix + w + ".webp", frame(w));
  const common = { source: hash, revision, version: sha("photo"), width, height };
  const layer = { id: "main", purpose: "display", structure: "fixed" };
  const season = {
    id, context: { ...common, approved: [{ ...layer, sha256: hash }] },
    pack: {
      v: 2, ...common, coordinates: "top-left-pixel-centers", colorSpace: "sRGB",
      defaultPhoto: layer.id, winterPhotos: [],
      seasonRoutes: [{ stage: "all", from: 0, to: 1, boundary: "[)", when: "progress", photo: layer.id }],
      layers: [{ ...layer, source: hash, rect: null, aux: {}, photo: {
        ...resources.maps.albedo, encoding: "RGB8", matrix: [1, 0, 0, 0, 1, 0],
      } }],
    },
    stills: ["day", "twilight", "night"].map(phase => {
      const f = frame(width);
      for (const name of [layer.id, "_default"])
        files.set("/runtime/still/" + id + "/" + name + "/" + phase + ".webp", f);
      return { photo: layer.id, phase, hash: f.sha256, bytes: f.bytes };
    }),
  };
  function read() {
    files.set("/runtime/season/" + id + ".json", memory(season));
    return validateCatalog(catalog, files, { single: true });
  }
  function numeric(data) {
    const h = Buffer.alloc(13);
    h.writeUInt32BE(data.length / 4);
    h.writeUInt32BE(1, 4);
    h[8] = 8;
    h[9] = 6;
    const f = memory(Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", h),
      chunk("IDAT", deflateSync(Buffer.concat([Buffer.alloc(1), data]))), chunk("IEND"),
    ]));
    files.set("/runtime/map/" + f.sha256 + ".png", f);
    return { hash: f.sha256, width: data.length / 4, height: 1, bytes: f.bytes, encoding: "RGBA8" };
  }
  return { read, numeric, season, files, map, base: {
    source: hash, revision, seasonId: id, width, height, count: 1,
  } };
}

test("single-scene install validates decoded v1, v2 and every declared atlas", async () => {
  const { read, numeric, season, files, base } = singleSeason();
  await read();
  const old = Buffer.alloc(768 * 4);
  old.set([0, 0, 0, 0, 1, 1, 1]);
  season.lights = { ...base, version: 1, texture: numeric(old), raw: sha(old) };
  await read();
  files.delete("/runtime/map/" + season.lights.texture.hash + ".png");
  const table = Buffer.alloc(1024 * 4);
  table.set([2, 0, 0, 0, 1, 0, 1]);
  table.set([1, 0, 1], 12);
  const pixels = Buffer.from([250, 60, 20, 255, 0, 0, 0, 0]);
  const lamp = { ...base, version: 2, texture: numeric(table), raw: sha(table),
    atlas: numeric(pixels), atlasRaw: sha(pixels) };
  season.lights = lamp;
  await read();
  for (const patch of [
    { source: base.revision }, { seasonId: null }, { version: 3 }, { extra: 1 },
    { raw: sha("other") }, { atlasRaw: sha("other") }, { atlas: undefined },
    { atlas: { ...lamp.atlas, hash: sha("missing") } },
  ]) {
    season.lights = { ...lamp, ...patch };
    await assert.rejects(read);
  }
  // Both digests are authentic, but the second texel has no owner.
  files.delete("/runtime/map/" + lamp.atlas.hash + ".png");
  pixels[7] = 1;
  season.lights = { ...lamp, atlas: numeric(pixels), atlasRaw: sha(pixels) };
  await assert.rejects(read, /catalogue/);
});

test("a display-only pack binds the full-size WebP and excludes the source photograph", async () => {
  const { map, files, read } = singleSeason();
  const photo = files.get(map.path);
  const thumb = map.path.replace("/api/files/", "/runtime/thumb/");
  const display = files.get(thumb + "/3840.webp");
  files.delete(map.path);
  map.displayHash = display.sha256;
  const key = "/api/files/" + map.displayHash + ".webp";
  files.set(key, display);
  await read();
  files.set(map.path, photo);
  await assert.rejects(read(), /夹带/);
  files.delete(map.path);
  files.set(key, files.get(thumb + "/960.webp"));
  await assert.rejects(read(), /摘要/);
  files.delete(key);
  map.displayHash = "invalid";
  await assert.rejects(read(), /显示图/);
});

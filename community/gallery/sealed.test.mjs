import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  rm,
  writeFile,
  readFile,
  readdir,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSync } from "node:crypto";
import { openSealed, seal } from "./sealed.mjs";
import { sha } from "./store.mjs";

const size = 1024 ** 2;
const picture = Buffer.concat([
  Buffer.alloc(size, 77),
  Buffer.alloc(size, 11),
  Buffer.from("last-plaintext-chunk"),
]);
const map = Buffer.from("mask-data-fixture");
const mapURL = "/runtime/map/" + sha(map) + ".png";
async function setup(t, seasonal = false) {
  const tmp = await mkdtemp(join(tmpdir(), "cue-seal-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const path = (name) => join(tmp, name);
  const keys = generateKeyPairSync("ed25519");
  const privateKey = path("private.pem"),
    publicKey = path("public.pem");
  await writeFile(
    privateKey,
    keys.privateKey.export({ type: "pkcs8", format: "pem" }),
  );
  await writeFile(
    publicKey,
    keys.publicKey.export({ type: "spki", format: "pem" }),
  );
  const url = seasonal ? "/api/files/" + sha(picture) + ".png" : "/lake.png";
  const files = new Map();
  const add = async (name, data) => {
    const input = path(sha(data));
    await writeFile(input, data);
    files.set(name, { bytes: data.length, sha256: sha(data), path: input });
  };
  await add(url, picture);
  await add(mapURL, map);
  const title = "Package test secret label";
  const catalog = seasonal
    ? { title, wallpapers: [{ id: "one" }] }
    : { title, alpine: { hash: sha(picture) }, wallpapers: [] };
  if (seasonal) {
    const prefix = "/runtime/still/" + sha("season") + "/";
    await add(prefix + "_default/day.webp", map);
    await add(prefix + "A/day.webp", map);
  }
  const output = path("test.cuesky"),
    credential = path("playback.key");
  const inputs = {
    catalog,
    revision: 1,
    files,
    output,
    credential,
    privateKey,
  };
  const options = { file: output, credential, publicKey };
  return { tmp, path, url, inputs, options };
}
for (const seasonal of [false, true])
  test(
    "single " +
      (seasonal ? "seasonal" : "builtin") +
      " round trip, aliases and authenticated ranges",
    async (t) => {
      const { tmp, path, url, inputs, options } = await setup(t, seasonal);
      const result = await seal(inputs);
      assert.equal(result.objects, 2);
      assert.equal(result.bytes, (await stat(options.file)).size);
      assert.equal((await stat(options.credential)).size, 32);
      if (process.platform !== "win32")
        assert.equal((await stat(options.credential)).mode & 511, 0o600);
      const raw = await readFile(options.file);
      for (const text of [
        map,
        inputs.catalog.title,
        mapURL,
        "last-plaintext-chunk",
        "wallpapers",
        await readFile(options.credential),
      ])
        assert(!raw.includes(text));
      const before = await readdir(tmp);
      const pack = await openSealed(options);
      try {
        assert.equal(pack.revision, 1);
        assert.deepEqual(pack.catalog, inputs.catalog);
        assert.equal(pack.files.size, inputs.files.size);
        await pack.verifyAll();
        for (const [name, file] of inputs.files)
          assert.deepEqual(await pack.read(name), await readFile(file.path));
        for (const [a, b] of [
          [0, 0],
          [size - 1, size],
          [size - 2, 2 * size + 5],
          [picture.length - 1, picture.length - 1],
        ]) {
          assert.deepEqual(
            await pack.read(url, a, b),
            picture.subarray(a, b + 1),
          );
        }
        for (const [start, end] of [
          [-1, 2],
          [4, 3],
          [0, picture.length],
          [NaN, 2],
          [1.5, 2],
        ])
          await assert.rejects(pack.read(url, start, end), /范围/);
        await assert.rejects(pack.read("/unknown"), /未登记/);
        assert.deepEqual(await readdir(tmp), before);
      } finally {
        await pack.close();
      }
      await assert.rejects(pack.read(url), /关闭/);
      const credential = path("another.key");
      await seal({ ...inputs, output: path("another.cuesky"), credential });
      assert(!(await readFile(path("another.cuesky"))).equals(raw));
      await assert.rejects(openSealed({ ...options, credential }), /认证无效/);
    },
  );

test("misordered or damaged blocks fail independently, index header and publisher are bound", async (t) => {
  const { path, url, inputs, options } = await setup(t);
  await seal(inputs);
  const raw = await readFile(options.file),
    file = path("copy.cuesky");
  const header = 24,
    step = size + 16;
  const swizzled = Buffer.from(raw);
  raw.copy(swizzled, header, header + step, header + 2 * step);
  raw.copy(swizzled, header + step, header, header + step);
  await writeFile(file, swizzled);
  const pack = await openSealed({ ...options, file });
  try {
    assert.deepEqual(await pack.read(mapURL), map);
    await assert.rejects(pack.read(url, 1, 2), /块摘要/);
    await assert.rejects(pack.verifyAll(), /块摘要/);
  } finally {
    await pack.close();
  }
  for (const offset of [0, 7, 13, raw.length - 70, raw.length - 1]) {
    const copy = Buffer.from(raw);
    copy[offset] ^= 1;
    await writeFile(file, copy);
    await assert.rejects(openSealed({ ...options, file }), /格式|签名/);
  }
  for (const bytes of [
    raw.subarray(0, -1),
    Buffer.concat([raw, Buffer.from([1])]),
    Buffer.concat([raw.subarray(0, 80), raw.subarray(81)]),
  ]) {
    await writeFile(file, bytes);
    await assert.rejects(openSealed({ ...options, file }));
  }
  const other = (await setup(t)).options.publicKey;
  await assert.rejects(
    openSealed({ ...options, publicKey: other }),
    /发行签名/,
  );
});

test("failed sealing never overwrites existing credentials or accepts mixed selections", async (t) => {
  const { tmp, path, inputs } = await setup(t);
  const before = await readdir(tmp);
  await assert.rejects(
    seal({ ...inputs, catalog: { ...inputs.catalog, wallpapers: [{}] } }),
    /一套/,
  );
  await assert.rejects(seal({ ...inputs, revision: 0 }), /版本/);
  await assert.rejects(
    seal({
      ...inputs,
      files: new Map([...inputs.files, ["/user.js", inputs.files.get(mapURL)]]),
    }),
    /路径/,
  );
  await assert.rejects(
    seal({
      ...inputs,
      files: new Map([
        ...inputs.files,
        ["/api/files/" + sha("p") + ".png", inputs.files.get(mapURL)],
      ]),
    }),
    /夹带/,
  );
  assert.deepEqual(await readdir(tmp), before);
  await writeFile(inputs.credential, "preserve");
  await assert.rejects(seal(inputs), /EEXIST/);
  assert.equal(await readFile(inputs.credential, "utf8"), "preserve");
  await assert.rejects(stat(inputs.output), /ENOENT/);
  await writeFile(inputs.files.get(mapURL).path, Buffer.alloc(map.length));
  await assert.rejects(
    seal({ ...inputs, credential: path("new.key") }),
    /已变化/,
  );
  await assert.rejects(stat(inputs.output), /ENOENT/);
});

test("one-file public playback has no sidecar and still requires the trusted issuer", async (t) => {
  const { tmp, inputs, options, url } = await setup(t);
  const before = await readdir(tmp);
  delete inputs.credential;
  delete options.credential;
  await seal(inputs);
  const raw = await readFile(options.file);
  assert.deepEqual(
    (await readdir(tmp)).filter((x) => !before.includes(x)),
    ["test.cuesky"],
  );
  for (const value of [
    map,
    inputs.catalog.title,
    mapURL,
    "last-plaintext-chunk",
    "wallpapers",
  ])
    assert(!raw.includes(value));
  const pack = await openSealed(options);
  try {
    await pack.verifyAll();
    assert.deepEqual(await pack.read(url), picture);
  } finally {
    await pack.close();
  }
  await assert.rejects(
    openSealed({ ...options, publicKey: (await setup(t)).options.publicKey }),
    /签名/,
  );
  raw[25] ^= 1;
  await writeFile(options.file, raw);
  await assert.rejects(openSealed(options), /签名/);
});

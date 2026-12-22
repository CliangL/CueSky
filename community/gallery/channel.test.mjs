import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  readdir,
  stat,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { sign } from "node:crypto";
import { once } from "node:events";
import {
  browseChannel,
  installed,
  pickChannel,
  runChannel,
} from "./channel.mjs";
import { seal, openSealed } from "./sealed.mjs";
import { sha } from "./store.mjs";

async function validate(packs) {
  const ids = new Set();
  for (const desc of packs) {
    const pack = await openSealed(desc);
    try {
      await pack.verifyAll();
      const id = pack.catalog.alpine ? "alpine" : pack.catalog.wallpapers[0].id;
      assert(!ids.has(id));
      ids.add(id);
    } finally {
      await pack.close();
    }
  }
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "cue-feed-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const data = join(root, "data"),
    input = join(root, "input"),
    feed = join(root, "public");
  const keys = join(root, "keys"),
    priv = join(keys, "private.pem"),
    pub = join(keys, "public.pem");
  const run = (...args) => runChannel(args, data, validate, pub);
  const publish = (rev) =>
    run("publish", input, feed, priv, String(rev), "--allow-distribution");
  await run("keygen", keys);
  await mkdir(input);
  const build = async (id, rev = 1, extra = {}) => {
    const content = "sample secret image " + id + rev;
    const source = join(root, "photo");
    const file = join(input, id + rev + ".cuesky");
    await writeFile(source, content);
    const hash = sha(content);
    const meta = { bytes: content.length, sha256: hash, path: source };
    const catalog =
      id === "base"
        ? { title: "雪山湖泊", alpine: {}, wallpapers: [] }
        : { wallpapers: [{ id, title: "场景 " + id }] };
    await seal({
      catalog,
      files: new Map([
        [catalog.alpine ? "/lake.png" : "/api/files/" + hash + ".png", meta],
        ["/runtime/map/" + hash + ".png", meta],
      ]),
      output: file,
      privateKey: priv,
      revision: rev,
      ...extra,
    });
    return file;
  };
  const options = { dataDir: data, publicKey: pub };
  const browse = (source = feed) => browseChannel({ source, ...options });
  const pick = (hash, overrides) =>
    pickChannel({
      ...options,
      source: feed,
      validatePacks: validate,
      hash,
      ...overrides,
    });
  const manifest = join(feed, "release.json");
  // Issue an authentic but inconsistent release, or emulate an old publisher.
  const reissue = async (edit) => {
    const { release } = JSON.parse(await readFile(manifest));
    edit(release);
    const bytes = Buffer.from(
      "CueSky portable channel v1\n" + JSON.stringify(release),
    );
    const signature = sign(null, bytes, await readFile(priv)).toString("hex");
    await writeFile(manifest, JSON.stringify({ release, signature }));
  };
  return {
    root,
    data,
    input,
    feed,
    run,
    build,
    publish,
    split: (rev, flag = "--local-preview") =>
      run("publish-parts", input, feed, priv, String(rev), flag),
    pub,
    browse,
    pick,
    manifest,
    reissue,
  };
}

test("manual files can coexist and only explicitly newer versions replace their own scene", async (t) => {
  const { run, data, build, root, pub } = await fixture(t);
  const base = await build("base"),
    other = await build("other"),
    newer = await build("other", 2);
  assert.equal(await installed(data), null);
  const userData = join(data, "preferences.json");
  await run("install", base);
  await writeFile(userData, "local");
  assert.equal((await run("install", other)).objects, 2);
  const current = await installed(data);
  assert.equal(current.packs.length, 2);
  await validate(current.packs.map((p) => ({ ...p, publicKey: pub })));
  assert.equal((await run("install", other)).received, 0);
  assert.equal((await installed(data)).token, current.token);
  await assert.rejects(run("install", other, newer), /多次/);
  await run("install", newer);
  await assert.rejects(run("install", other), /版本/);
  assert.equal((await installed(data)).packs[0].file, current.packs[0].file);
  await run("rollback");
  assert.equal((await installed(data)).token, current.token);
  await assert.rejects(
    run(
      "install",
      await build("private", 1, { credential: join(root, "key") }),
    ),
    /凭证/,
  );
  assert.equal(await readFile(userData, "utf8"), "local");
});

test("signed feeds contain only portable packages, reuse identical bytes and refuse replay", async (t) => {
  const { run, data, feed, build, publish, pub } = await fixture(t);
  const base = await build("base");
  const v1 = await publish(1);
  const manifest = join(feed, "release.json");
  const original = await readFile(manifest);
  assert(!original.includes("base"));
  assert.deepEqual((await readdir(feed)).sort(), ["objects", "release.json"]);
  await run("subscribe", feed);
  assert.equal((await run("check")).estimatedNewBytes, v1.received);
  assert.equal((await run("sync")).received, (await stat(base)).size);
  const current = await installed(data);
  assert.equal((await run("sync")).received, 0);
  const other = await build("other");
  const bytes = (await stat(other)).size;
  assert.equal((await publish(2)).received, bytes);
  assert.equal((await run("check")).estimatedNewBytes, bytes);
  const updated = await readFile(manifest);
  const files = JSON.parse(updated).release.files;
  const object = join(
    feed,
    "objects",
    files.find(({ bytes: b }) => b === bytes).hash + ".cuesky",
  );
  const raw = await readFile(object);
  await writeFile(object, Buffer.alloc(raw.length));
  await assert.rejects(run("sync"), /摘要/);
  assert.equal((await installed(data)).token, current.token);
  await writeFile(object, raw);
  await assert.rejects(
    runChannel(
      ["sync"],
      data,
      async () => {
        throw Error("semantic");
      },
      pub,
    ),
    /semantic/,
  );
  assert.equal((await installed(data)).token, current.token);
  assert.equal((await run("sync")).received, 0);
  await writeFile(manifest, original);
  await assert.rejects(run("check"), /重放/);
  const forged = JSON.parse(updated);
  forged.release.revision++;
  await writeFile(manifest, JSON.stringify(forged));
  await assert.rejects(run("sync"), /签名/);
  await writeFile(manifest, updated);
  await run("rollback");
  await assert.rejects(run("sync"), /订阅/);
  await run("subscribe", feed);
  await assert.rejects(run("sync"), /重放/);
  assert.equal((await installed(data)).token, current.token);
  for (const name of await readdir(join(feed, "objects"))) {
    assert.match(name, /^[0-9a-f]{64}\.cuesky$/);
    assert(
      !(await readFile(join(feed, "objects", name))).includes(
        "sample secret image",
      ),
    );
  }
});

test("rejects unauthorized distribution, unknown signers, plaintext, symlinks and bad source URLs", async (t) => {
  const { run, data, build, input, publish, root } = await fixture(t);
  for (const url of [
    "http://example.com/",
    "file:///tmp",
    "https://name@invalid.example/",
    "https://invalid.example/?token=x",
  ])
    await assert.rejects(run("subscribe", url), /HTTPS/);
  const other = await fixture(t);
  await assert.rejects(run("install", await other.build("base")), /签名/);
  assert.equal(await installed(data), null);
  const bad = join(input, "image.png");
  await writeFile(bad, "fake");
  await assert.rejects(publish(1), /cuesky/);
  await rm(bad);
  const first = await build("base");
  const alias = join(input, "alias.cuesky");
  await symlink(first, alias);
  await assert.rejects(publish(1), /cuesky/);
  await rm(alias);
  await build("other", 1, { credential: join(root, "key") });
  await assert.rejects(publish(1), /免凭证/);
  await assert.rejects(
    run("publish", input, "out", "private", "1", "no"),
    /分发许可/,
  );
});

async function serve(t, feed) {
  const requests = [];
  const server = createServer(async (req, res) => {
    requests.push(req.url);
    if (!/^\/(release\.json|objects\/[a-f0-9]{64}\.cuesky)$/.test(req.url)) {
      res.writeHead(400).end();
      return;
    }
    res.end(await readFile(join(feed, req.url)));
  });
  t.after(() => server.close());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { source: "http://127.0.0.1:" + server.address().port, requests };
}

test("loopback client fetches changed packs only, disable sends no requests", async (t) => {
  const { run, feed, build, publish } = await fixture(t);
  await build("base");
  await publish(1);
  const { source, requests } = await serve(t, feed);
  await run("subscribe", source);
  await run("sync");
  await run("sync");
  await build("other");
  await publish(2);
  await run("sync");
  assert.equal(
    requests.filter((path) => path.startsWith("/objects/")).length,
    2,
  );
  const before = requests.length;
  await run("disable");
  await assert.rejects(run("sync"), /订阅/);
  assert.equal(requests.length, before);
});

test("browse fetches only a manifest, picking one item preserves manual installs and other picks", async (t) => {
  const { data, run, feed, build, publish, browse, pick } = await fixture(t);
  const first = await build("base");
  const old = await build("other");
  await publish(1);
  const { source, requests } = await serve(t, feed);
  const { revision, files } = await browse(source);
  assert.equal(revision, 1);
  const [alpine, other] = files;
  assert.deepEqual(alpine, {
    hash: sha(await readFile(first)),
    bytes: (await stat(first)).size,
    id: "alpine",
    title: "雪山湖泊",
    revision: 1,
  });
  assert.equal(other.title, "场景 other");
  assert.deepEqual(requests, ["/release.json"]);
  assert.equal(await installed(data), null);
  await assert.rejects(pick(sha("missing"), { source }), /清单/);
  assert.equal((await pick(alpine.hash, { source })).received, alpine.bytes);
  assert.equal((await pick(alpine.hash, { source })).received, 0);
  assert.equal((await installed(data)).packs.length, 1);
  const local = await build("local");
  await run("install", local);
  await rm(local);
  const current = await installed(data);
  assert.equal((await pick(other.hash, { source })).received, other.bytes);
  const combined = await installed(data);
  assert.equal(combined.packs.length, 3);
  assert.deepEqual(combined.packs.slice(0, 2), current.packs);
  await rm(old);
  await build("other", 2);
  await publish(2);
  await assert.rejects(pick(other.hash, { source }), /清单/);
  const updated = (await browse(source)).files.find(
    (item) => item.id === other.id,
  );
  assert.equal(updated.revision, 2);
  assert.equal((await pick(updated.hash, { source })).received, updated.bytes);
  assert.deepEqual((await installed(data)).packs.slice(0, 2), current.packs);
  assert.deepEqual(
    requests.filter((path) => path.startsWith("/objects/")),
    [alpine, other, updated].map((f) => "/objects/" + f.hash + ".cuesky"),
  );
  await run("rollback");
  assert.equal((await installed(data)).token, combined.token);
});

test("selective install checks signed identities, preserves the active set on failure and blocks replay", async (t) => {
  const { data, feed, build, publish, browse, pick, reissue, manifest, run } =
    await fixture(t);
  await build("base");
  await publish(1);
  const first = await readFile(manifest);
  const base = (await browse()).files[0];
  await pick(base.hash);
  const original = await installed(data);
  const other = await build("other");
  await publish(2);
  const second = await readFile(manifest);
  const item = (await browse()).files[1];
  await reissue((r) => {
    r.files[0].bytes--;
  });
  await assert.rejects(pick(base.hash), /长度不一致/);
  await writeFile(manifest, second);
  const forged = JSON.parse(second);
  forged.release.files[1].title = "forged";
  await writeFile(manifest, JSON.stringify(forged));
  await assert.rejects(browse(), /签名/);
  await assert.rejects(pick(item.hash), /签名/);
  await writeFile(manifest, second);
  await reissue((r) => {
    r.files[1].id = r.files[0].id;
  });
  await assert.rejects(browse(), /唯一编号/);
  await writeFile(manifest, second);
  const path = join(feed, "objects", item.hash + ".cuesky");
  await writeFile(path, Buffer.alloc(item.bytes));
  await assert.rejects(pick(item.hash), /摘要/);
  await writeFile(path, await readFile(other));
  for (const edit of [{ id: "new" }, { title: "other" }, { revision: 99 }]) {
    await reissue((r) => Object.assign(r.files[1], edit));
    await assert.rejects(pick(item.hash), /身份/);
    await writeFile(manifest, second);
  }
  await assert.rejects(
    pick(item.hash, {
      validatePacks: async () => {
        throw Error("semantic");
      },
    }),
    /semantic/,
  );
  assert.equal((await installed(data)).token, original.token);
  assert.equal((await pick(item.hash)).received, 0);
  const updated = await installed(data);
  await reissue((r) => {
    r.files.pop();
  });
  await assert.rejects(browse(), /重放/);
  await writeFile(manifest, first);
  await assert.rejects(pick(base.hash), /重放/);
  await run("subscribe", feed);
  await assert.rejects(run("sync"), /重放/);
  assert.equal((await installed(data)).token, updated.token);
});

test("a newer feed cannot replace an independently imported newer or same version", async (t) => {
  const { data, run, build, publish, browse, pick } = await fixture(t);
  const first = await build("base");
  await publish(1);
  const file = (await browse()).files[0];
  await rm(first);
  await run("install", await build("base"));
  await assert.rejects(pick(file.hash), /版本/);
  await run("install", await build("base", 2));
  const current = await installed(data);
  await assert.rejects(pick(file.hash), /版本/);
  assert.equal((await installed(data)).token, current.token);
  await assert.rejects(publish(2), /唯一编号/);
});

test("v1 hash-only feeds still work in the CLI but cannot advertise unverified titles", async (t) => {
  const { feed, run, build, publish, browse, reissue } = await fixture(t);
  await build("base");
  await publish(1);
  await reissue((r) => {
    r.files = r.files.map(({ hash, bytes }) => ({ hash, bytes }));
  });
  await assert.rejects(browse(), /更新发行清单/);
  await run("subscribe", feed);
  assert.equal((await run("sync")).objects, 1);
  assert.equal((await run("check")).changed, false);
});

test("分片发布对旧清单隔离，单选和整组订阅还原同一成品", async (t) => {
  const { build, feed, input, manifest, split, run, browse, pick, root, pub } =
    await fixture(t);
  const file = await build("base");
  const orig = await readFile(file);
  await assert.rejects(split(1, ""), /许可/);
  const first = await split(1);
  assert.equal(first.received, orig.length);
  assert.deepEqual(await readdir(join(feed, "objects")), []);
  const { release } = JSON.parse(await readFile(manifest));
  assert.equal(release.localPreview, true);
  assert.deepEqual(release.files[0].parts, [sha(orig)]);
  const [item] = (await browse()).files;
  assert.equal((await pick(item.hash)).received, orig.length);
  const otherData = join(root, "otherData");
  const cli = (...args) => runChannel(args, otherData, validate, pub);
  await cli("subscribe", feed);
  assert.equal((await cli("sync")).received, orig.length);
  const current = await installed(otherData);
  assert.deepEqual(await readFile(current.packs[0].file), orig);
  const second = await split(2);
  assert.equal(second.reused, orig.length);
  assert.equal((await cli("sync")).received, 0);
  await assert.rejects(split(3, "--allow-distribution"), /独立目录/);
  await assert.rejects(
    run(
      "publish",
      input,
      feed,
      join(root, "keys", "private.pem"),
      "3",
      "--allow-distribution",
    ),
    /独立/,
  );
  await rm(file);
  await build("base", 1);
  await assert.rejects(split(3), /递增该套/);
  assert.equal((await browse()).revision, 2);
});
test("分片清单必须有完整摘要，破损对象不得激活", async (t) => {
  const { build, feed, manifest, split, reissue, browse, pick, data } =
    await fixture(t);
  await build("base");
  await split(1);
  const { release } = JSON.parse(await readFile(manifest));
  const item = release.files[0];
  const target = join(feed, "parts", item.parts[0] + ".bin");
  await writeFile(target, Buffer.alloc(item.bytes));
  await assert.rejects(pick(item.hash), /分片/);
  assert.equal(await installed(data), null);
  await reissue((r) => {
    r.files[0].parts = [];
  });
  await assert.rejects(browse(), /分片/);
});

test("分发预检仅列签名对象，核对试用标记、单片与重组结果", async (t) => {
  const { build, feed, run, split, manifest, reissue } = await fixture(t);
  await build("base");
  await split(1);
  const plan = () => run("plan-parts", feed, "--local-preview");
  await writeFile(join(feed, "parts", "private.txt"), "never ship");
  const result = await plan();
  assert.equal(result.parts.length, 1);
  const item = result.parts[0];
  assert.equal(item.key, "parts/" + item.sha256 + ".bin");
  assert.match(item.cacheControl, /immutable/);
  assert.equal(result.activateLast.key, "release.json");
  assert.equal(result.activateLast.sha256, sha(await readFile(manifest)));
  await assert.rejects(
    run("plan-parts", feed, "--allow-distribution"),
    /不可混用/,
  );
  const saved = await readFile(manifest);
  await reissue((r) => {
    r.files[0].hash = "f".repeat(64);
  });
  await assert.rejects(plan(), /重组文件/);
  await writeFile(manifest, saved);
  await writeFile(join(feed, item.key), Buffer.alloc(item.bytes));
  await assert.rejects(plan(), /分片内容/);
  await rm(join(feed, item.key));
  await assert.rejects(plan(), /ENOENT/);
});

test("删除受管壁纸时清理自身历史、保留其他作品及其回退和输入原件", async (t) => {
  const { data, run, build, pub } = await fixture(t);
  const lake = await build("base"),
    newLake = await build("base", 2);
  const scenes = [
    await build("spring"),
    await build("spring", 2),
    await build("spring", 3),
  ];
  await run("install", lake, scenes[0]);
  await run("install", scenes[1]);
  await run("install", scenes[2]);
  await run("install", newLake);
  const [preserve, remove] = (await installed(data)).packs;
  const reader = await openSealed({ ...remove, publicKey: pub });
  t.after(() => reader.close());
  const result = await run("remove", remove.hash);
  assert.equal(result.objects, 1);
  assert.equal(result.removedVersions, 3);
  assert.equal(result.cleanupPending, false);
  assert.equal(
    result.removedBytes,
    (await Promise.all(scenes.map(async (x) => (await stat(x)).size))).reduce(
      (a, b) => a + b,
      0,
    ),
  );
  assert.deepEqual((await installed(data)).packs, [preserve]);
  assert.equal((await readdir(join(data, "sealed-v1", "objects"))).length, 2);
  await reader.verifyAll();
  await run("rollback");
  assert.deepEqual(
    (await installed(data)).packs.map((x) => x.hash),
    [sha(await readFile(lake))],
  );
  await assert.rejects(run("rollback"), /没有可回退/);
});

test("删除最后一套调用空清单校验，保留查新信任，可按同版重新下载", async (t) => {
  const { data, run, build, publish, browse, pick, pub, feed } =
    await fixture(t);
  await build("spring");
  await publish(1);
  const [item] = (await browse()).files;
  await run("subscribe", feed);
  await run("sync");
  const current = await installed(data);
  const release = join(feed, "objects", item.hash + ".cuesky");
  assert.equal((await readFile(release)).length, item.bytes);
  const result = await runChannel(
    ["remove", item.hash],
    data,
    async (packs) => {
      assert.deepEqual(packs, []);
      assert.equal((await installed(data)).token, current.token);
    },
    pub,
  );
  assert.equal(result.enabled, false);
  assert.equal(result.installed, null);
  assert.equal(result.previous, null);
  assert.equal(result.removedBytes, item.bytes);
  assert.equal(await installed(data), null);
  assert.deepEqual(await readdir(join(data, "sealed-v1", "objects")), []);
  await assert.rejects(run("sync"), /请先订阅/);
  assert.equal((await pick(item.hash)).received, item.bytes);
  assert.equal(sha(await readFile(release)), item.hash);
  await assert.rejects(run("rollback"), /没有可回退/);
});

test("删除拒绝失效选择、目录越界、链接、并发及候选校验失败", async (t) => {
  const { data, run, build, pub } = await fixture(t);
  const a = await build("base"),
    b = await build("spring");
  await run("install", a, b);
  const old = await installed(data);
  await run("install", await build("spring", 2));
  const current = await installed(data);
  const [x, y] = current.packs;
  const stateFile = join(data, "sealed-v1", "state.json");
  const before = await readFile(stateFile, "utf8");
  for (const bad of ["../../outside", old.packs[1].hash, "0".repeat(64), null])
    await assert.rejects(run("remove", bad), /已变更/);
  await assert.rejects(
    runChannel(
      ["remove", y.hash],
      data,
      async (packs) => {
        assert.equal(packs[0].hash, x.hash);
        await assert.rejects(run("remove", x.hash), /EEXIST/);
        throw Error("invalid candidate");
      },
      pub,
    ),
    /invalid candidate/,
  );
  assert.equal(sha(await readFile(y.file)), y.hash);
  assert.equal(sha(await readFile(old.packs[1].file)), old.packs[1].hash);
  await rm(x.file);
  await symlink(a, x.file);
  await assert.rejects(run("remove", x.hash), /异常/);
  assert.equal(await readFile(stateFile, "utf8"), before);
  assert.equal(sha(await readFile(a)), x.hash);
});

test("删除不会清理切换期间被替换的文件，并明确报告未清理", async (t) => {
  const { data, run, build, pub } = await fixture(t);
  await run("install", await build("spring"));
  const [one] = (await installed(data)).packs;
  const result = await runChannel(
    ["remove", one.hash],
    data,
    async () => {
      await writeFile(one.file, "replaced");
    },
    pub,
  );
  assert.equal(result.cleanupPending, true);
  assert.equal(result.removedBytes, 0);
  assert.equal(await readFile(one.file, "utf8"), "replaced");
  assert.equal(await installed(data), null);
});

test("签名预览需匹配摘要、体积和格式，分发预检拒绝错片或越界引用", async (t) => {
  const { build, feed, run, split, reissue, browse } = await fixture(t);
  await build("more");
  await split(1);
  const { release } = JSON.parse(await readFile(join(feed, "release.json")));
  const file = release.files[0];
  const checkPlan = () => run("plan-parts", feed, "--local-preview");
  await reissue(
    (r) => (r.files[0].cover = { hash: file.parts[0], bytes: file.bytes }),
  );
  await assert.rejects(checkPlan(), /预览图校验失败/);
  for (const cover of [
    { hash: "../oops", bytes: 20 },
    { hash: file.hash, bytes: 0 },
    { hash: file.hash, bytes: 1024 ** 2 + 1 },
  ]) {
    await reissue((r) => (r.files[0].cover = cover));
    await assert.rejects(browse(), /预览图/);
  }
});

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createCueServer } from "../server.mjs";
import { directoryFiles } from "../validate.mjs";
import { runChannel } from "./channel.mjs";
import { seal } from "./sealed.mjs";
import { keygen } from "./sources.mjs";

const root = join(import.meta.dirname, "../../web/sample");

async function fixture(
  t,
  { protectedMode = false, mounted = false, builtin = false, updateHours = 0, loadLibrary } = {},
) {
  const work = await mkdtemp(join(tmpdir(), "cue-manager-"));
  t.after(() => rm(work, { recursive: true, force: true }));
  const keys = join(work, "keys");
  await keygen(keys);
  const publicKey = join(keys, "public.pem");
  const privateKey = join(keys, "private.pem");
  const dataDir = join(work, "data");
  const packsDir = join(work, "mounted");
  const feed = join(work, "signed-feed");
  const input = join(work, "input");
  await mkdir(packsDir);
  await mkdir(input);
  const files = await directoryFiles(root);
  const catalog = JSON.parse(await readFile(files.get("/catalog.json").path));
  files.delete("/catalog.json");
  async function pack(revision, folder = work) {
    const output = join(folder, revision + ".cuesky");
    await seal({
      files,
      output,
      privateKey,
      revision,
      catalog: { ...catalog, title: "校验场景 " + revision },
    });
    return readFile(output);
  }
  if (mounted) await pack(1, packsDir);
  if (builtin) await pack(1);
  const managerToken = protectedMode ? randomBytes(24).toString("hex") : "";
  const server = await createCueServer({
    root,
    loadLibrary,
    builtinFile: builtin ? join(work, "1.cuesky") : undefined,
    dataDir,
    packsDir,
    publicKey,
    feed,
    managerToken,
    updateHours,
    weather: false,
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => new Promise((done) => server.close(done)));
  const origin = "http://127.0.0.1:" + server.address().port;
  const api = origin + "/api/gallery";
  const get = async () => (await fetch(api)).json();
  const title = async () =>
    (await (await fetch(origin + "/catalog.json")).json()).title;
  async function post(command, body = {}, extra = {}, expected = 200) {
    const binary = Buffer.isBuffer(body);
    const headers = new Headers({
      Origin: origin,
      "X-CueSky-Action": "gallery",
      "Content-Type": binary ? "application/octet-stream" : "application/json",
    });
    if (managerToken) headers.set("Authorization", "Bearer " + managerToken);
    for (const [key, value] of Object.entries(extra)) {
      if (value == null) headers.delete(key);
      else headers.set(key, value);
    }
    const response = await fetch(api + "/" + command, {
      method: "POST",
      headers,
      body: binary ? body : JSON.stringify(body),
    });
    const text = await response.text();
    assert.ok(!text.includes(work) && !text.includes("private.pem"));
    if (managerToken) assert.ok(!text.includes(managerToken));
    if (expected === "invalid")
      assert.ok(response.status >= 400 && response.status < 500);
    else assert.equal(response.status, expected, command);
    const result = JSON.parse(text);
    if (!response.ok) assert.equal(typeof result.error, "string");
    return result;
  }
  return {
    get,
    post,
    title,
    pack,
    catalog,
    input,
    feed,
    files,
    privateKey,
    origin,
  };
}

test("只有同源、带操作标头和正确管理码的请求能写入受保护的壁纸库", async (t) => {
  const { get, post, pack } = await fixture(t, { protectedMode: true });
  assert.equal((await get()).mode, "token");
  for (const headers of [
    { Origin: "https://example.invalid" },
    { Origin: null },
    { "X-CueSky-Action": null },
    { Authorization: null },
    { Authorization: "Bearer " + randomBytes(24).toString("hex") },
  ]) {
    await post("import", Buffer.from("invalid"), headers, 403);
  }
  assert.deepEqual((await get()).installed, []);
  const installed = await post("import", await pack(1));
  assert.equal(installed.installed[0].revision, 1);
});

test("本机导入和回退立即切换目录，损坏的更新不会替换在用场景", async (t) => {
  const { get, post, title, pack, catalog } = await fixture(t);
  assert.equal((await get()).mode, "local");
  assert.equal(await title(), catalog.title);
  await post("import", await pack(1));
  assert.equal(await title(), "校验场景 1");
  const newer = await pack(2);
  const corrupt = Buffer.from(newer);
  corrupt[corrupt.length - 1] ^= 1;
  await post("import", corrupt, {}, "invalid");
  assert.equal(await title(), "校验场景 1");
  assert.equal((await get()).rollback, false);
  const updated = await post("import", newer);
  assert.equal(updated.rollback, true);
  assert.equal(await title(), "校验场景 2");
  const restored = await post("rollback");
  assert.equal(restored.installed[0].revision, 1);
  assert.equal(restored.rollback, false);
  assert.equal(await title(), "校验场景 1");
});

test("检查签名源不安装文件，按摘要只取选中的场景", async (t) => {
  const { get, post, title, pack, catalog, input, feed, files, privateKey, origin } =
    await fixture(t);
  const sample = await pack(1, input);
  // A second signed object is intentionally unavailable after publishing.
  // Picking alpine must neither fetch nor activate the rest of the feed.
  const image = files.get("/lake.png");
  const other = new Map(files);
  other.delete("/lake.png");
  other.set("/api/files/" + image.sha256 + ".png", image);
  await seal({
    output: join(input, "other.cuesky"),
    files: other,
    privateKey,
    revision: 1,
    catalog: {
      wallpapers: [{ id: "w-" + image.sha256.slice(0, 12), title: "其他场景" }],
    },
  });
  await runChannel([
    "publish",
    input,
    feed,
    privateKey,
    "1",
    "--allow-distribution",
  ]);
  const { release } = JSON.parse(await readFile(join(feed, "release.json")));
  const skipped = release.files.find((entry) => entry.id !== "alpine");
  await rm(join(feed, "objects", skipped.hash + ".cuesky"));
  assert.equal((await get()).configured, true);
  const checked = await post("check");
  assert.equal(checked.files.length, 2);
  assert.equal(await title(), catalog.title);
  const selected = checked.files.find((entry) => entry.id === "alpine");
  assert.equal(selected.bytes, sample.length);
  await post("install", { hash: "0".repeat(64) }, {}, "invalid");
  assert.deepEqual((await get()).installed, []);
  const progress = async headers => (await fetch(origin+"/api/gallery/progress", {headers})).json();
  assert.equal((await progress()).latest.phase, "failed");
  // Keep a real installer open while a second browser reopens Settings.
  let writer;
  const body = new ReadableStream({start(controller) { writer = controller; controller.enqueue(Buffer.from('{')); }});
  const pending = fetch(origin + "/api/gallery/install", {
    method: "POST", headers: {Origin:origin, "X-CueSky-Action":"gallery", "Content-Type":"application/json"},
    body, duplex:"half",
  });
  let active;
  try {
    for (let i = 0; !active && i < 40; i++) {
      active = (await progress()).operation;
      if (!active) await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.equal(active?.action,"install");
    assert.equal((await get()).operation.key,active.key);
    assert.equal((await post("check",{}, {},409)).operation.key,active.key);
    assert.equal((await progress({"X-Forwarded-Proto":"https"})).operation,null);
  } finally {
    writer.enqueue(Buffer.from(JSON.stringify({hash:selected.hash}).slice(1)));
    writer.close();
  }
  const response = await pending;
  assert.equal(response.status,200);
  const result = await response.json();
  const { operation, latest } = await progress();
  assert.equal(operation,null);
  assert.equal(latest.phase,"complete");
  assert.equal(latest.key,active.key);
  assert.equal(latest.id,selected.id);
  assert.equal(latest.done,sample.length);
  assert.equal(latest.total,sample.length);
  assert.deepEqual(await progress({"X-Forwarded-Proto":"https"}),{operation:null, latest:null});
  assert.equal(result.received, sample.length);
  assert.deepEqual(
    result.installed.map((entry) => entry.id),
    ["alpine"],
  );
  assert.equal(await title(), "校验场景 1");
});

test("优先挂载目录时禁用写入，保留挂载场景", async (t) => {
  const { get, post, title } = await fixture(t, { mounted: true });
  assert.equal((await get()).mode, "mounted");
  await post("import", Buffer.from("invalid"), {}, 403);
  assert.equal(await title(), "校验场景 1");
});

test("经代理转发时不继承本机管理权限", async (t) => {
  const { origin, post } = await fixture(t);
  const headers = { "X-Forwarded-Proto": "https" };
  const response = await fetch(origin + "/api/gallery", { headers });
  assert.equal((await response.json()).mode, "readonly");
  await post("rollback", {}, headers, 403);
  await post(
    "import",
    Buffer.from("invalid"),
    { "Sec-Fetch-Site": "cross-site" },
    403,
  );
});

test(
  "正在传输的分段继续读旧文件，下一次请求使用新版",
  { timeout: 5000 },
  async (t) => {
    const entered = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const retired = Promise.withResolvers();
    const asset = {
      bytes: 6,
      sha256: "9".repeat(64),
      async read(start, end) {
        entered.resolve();
        await resume.promise;
        return Buffer.from("before").subarray(start, end + 1);
      },
    };
    const { origin, pack, post, title } = await fixture(t, {
      loadLibrary: async () => ({
        catalog: { title: "old" },
        files: new Map([["/lake.png", asset]]),
        async close() {
          retired.resolve();
        },
      }),
    });
    const reading = fetch(origin + "/lake.png", {
      headers: { Range: "bytes=1-4" },
    });
    try {
      await entered.promise;
      await post("import", await pack(1));
      assert.equal(await title(), "校验场景 1");
      assert.equal(
        await Promise.race([
          retired.promise.then(() => true),
          new Promise((r) => setImmediate(() => r(false))),
        ]),
        false,
      );
    } finally {
      resume.resolve();
    }
    const response = await reading;
    assert.equal(response.status, 206);
    assert.equal(await response.text(), "efor");
    await retired.promise;
  },
);

test("网页删除需授权且精确匹配已装文件，拒绝删除挂载和内置内容", async (t) => {
  const { get, post, title, pack, catalog } = await fixture(t, {
    protectedMode: true,
  });
  const a = await post("import", await pack(1));
  const hash = a.installed[0].hash;
  assert.match(hash, /^[a-f0-9]{64}$/);
  await post("remove", { hash }, { Authorization: null }, 403);
  await post("remove", { hash: "../objects" }, {}, 409);
  await post("remove", { hash: "a".repeat(64) }, {}, 409);
  assert.equal((await get()).installed.length, 1);
  const r = await post("remove", { hash });
  assert.equal(r.installed.length, 0);
  assert.equal(r.removedBytes, a.installed[0].bytes);
  assert.equal(r.cleanupPending, false);
  assert.equal(await title(), catalog.title);
  await post("remove", { hash }, {}, 409);
  const mounted = await fixture(t, { mounted: true });
  await mounted.post("remove", { hash }, {}, 403);
  const built = await fixture(t, { builtin: true });
  const before = await built.get();
  assert.equal(before.installed[0].builtin, true);
  await built.post("remove", { hash }, {}, 409);
  await built.post("import", await built.pack(2), {}, 422);
  assert.deepEqual((await built.get()).installed, before.installed);
});

test("内置首套与可选下载分离，缩略图地址不能用作读取成品的入口", async (t) => {
  const { get, post, pack, input, feed, privateKey, origin } = await fixture(
    t,
    { builtin: true },
  );
  await pack(2, input);
  await runChannel([
    "publish-parts",
    input,
    feed,
    privateKey,
    "1",
    "--local-preview",
  ]);
  const { release } = JSON.parse(await readFile(join(feed, "release.json")));
  const item = release.files[0];
  assert.deepEqual((await post("check")).files, []);
  await post("install", { hash: item.hash }, {}, 422);
  await post("cover", { hash: item.parts[0] }, {}, 404);
  assert.equal((await fetch(origin + "/bundled/alpine.cuesky")).status, 404);
  assert.equal((await get()).installed[0].builtin, true);
});

test("签名目录区分新作品与已安装更新，撤回后不提示，桌面保持原版", async (t) => {
  const { get, post, title, pack, input, feed, privateKey, origin } =
    await fixture(t, { updateHours: 6 });
  await pack(2, input);
  await runChannel(["publish", input, feed, privateKey, "1", "--allow-distribution"]);
  const notice = async () => (await (await fetch(origin + "/api/updates")).json()).wallpapers;
  assert.equal(await notice(), null);
  await post("check");
  const first = await notice();
  assert.equal(first.additions, 1);
  assert.equal(first.updates, 0);
  assert.equal((await get()).installed.length, 0);
  await post("import", await pack(1));
  const second = await notice();
  assert.equal(second.additions, 0);
  assert.equal(second.updates, 1);
  assert.notEqual(first.marker, second.marker);
  await rm(join(feed,"release.json"));
  await post("check", {}, {}, "invalid");
  assert.equal(await notice(), null);
  assert.equal(await title(), "校验场景 1");
});

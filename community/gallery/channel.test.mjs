import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  browseChannel,
  galleryEntries,
  installed,
  officialInstall,
  pickChannel,
  runChannel,
} from "./channel.mjs";
import { openSealed } from "./sealed.mjs";
import { officialCenter } from "./sources.mjs";
import { sampleBytes, sampleFeed, sampleFile, sampleKey } from "./samples.mjs";
import { sha } from "./store.mjs";

async function validate(packs) {
  for (const spec of packs) {
    const pack = await openSealed(spec);
    try {
      await pack.verifyAll();
    } finally {
      await pack.close();
    }
  }
}

const hash = (name) => sha(sampleBytes(name));
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "cue-reader-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const data = join(root, "data"),
    source = join(root, "feed");
  const pub = await sampleKey(root);
  const options = { source, dataDir: data, publicKey: pub };
  const run = (...args) => runChannel(args, data, validate, pub);
  const file = (name) => sampleFile(root, name);
  const feed = (name) => sampleFeed(source, name);
  const browse = () => browseChannel(options);
  const pick = (name, extra) =>
    pickChannel({
      ...options,
      validatePacks: validate,
      hash: hash(name),
      ...extra,
    });
  const token = async () => (await installed(data))?.token;
  const active = async () =>
    (await installed(data))?.packs.map((p) => p.hash).sort() ?? [];
  return {
    root,
    source,
    data,
    pub,
    run,
    file,
    feed,
    browse,
    pick,
    token,
    active,
  };
}

test("manual imports cannot replace a scene without a higher revision", async (t) => {
  const { run, file, active } = await fixture(t);
  const first = await file("base");
  await run("install", first, await file("other"));
  assert.equal((await run("install", first)).received, 0);
  await assert.rejects(run("install", await file("same")), /版本/);
  await run("install", await file("base2"));
  await assert.rejects(run("install", first), /版本/);
  assert.deepEqual(await active(), [hash("base2"), hash("other")].sort());
});

test("a failed import leaves the entire installation unchanged", async (t) => {
  const { run, file, token, root } = await fixture(t);
  await run("install", await file("base"));
  const original = await token();
  await assert.rejects(
    run("install", await file("other"), await file("other2")),
    /多次/,
  );
  await assert.rejects(run("install", await file("locked")), /凭证/);
  const linked = join(root, "link.cuesky");
  await symlink(await file("other"), linked);
  await assert.rejects(run("install", linked));
  assert.equal(await token(), original);
});

test("checking a subscription reads only the signed manifest", async (t) => {
  const { run, feed, source, active } = await fixture(t);
  await feed("base");
  await rm(join(source, "objects"), { recursive: true });
  await run("subscribe", source);
  const check = await run("check");
  assert.equal(check.estimatedNewBytes, sampleBytes("base").length);
  assert.deepEqual(await active(), []);
  await assert.rejects(run("sync"));
});

test("sync reuses unchanged files and refuses older and rewritten releases", async (t) => {
  const { run, feed, source, token } = await fixture(t);
  await feed("base");
  await run("subscribe", source);
  await run("sync");
  await feed("added");
  assert.equal((await run("sync")).received, sampleBytes("other").length);
  const original = await token();
  for (const name of ["base", "replay"]) {
    await feed(name);
    await assert.rejects(run("sync"), /重放/);
    assert.equal(await token(), original);
  }
});

test("rollback keeps one valid previous set and suspends automatic updates", async (t) => {
  const { run, feed, source, token } = await fixture(t);
  await feed("base");
  await run("subscribe", source);
  await run("sync");
  const original = await token();
  await feed("newer");
  await run("sync");
  assert.equal((await run("rollback")).enabled, false);
  assert.equal(await token(), original);
  await assert.rejects(run("rollback"), /没有/);
  await assert.rejects(run("check"), /订阅/);
});

test("legacy hash-only feeds still sync without exposing unverifiable names", async (t) => {
  const { run, feed, source, browse, active } = await fixture(t);
  await feed("legacy");
  await assert.rejects(browse(), /目录/);
  await run("subscribe", source);
  await run("sync");
  assert.deepEqual(await active(), [hash("base")]);
});

test("selection preserves manual installs without fetching unrelated items", async (t) => {
  const { run, file, feed, source, browse, pick, active } = await fixture(t);
  await run("install", await file("local"));
  await feed("both");
  await rm(join(source, "objects", hash("base") + ".cuesky"));
  assert.equal((await browse()).files.length, 2);
  await pick("other");
  assert.deepEqual(await active(), [hash("other"), hash("local")].sort());
  await assert.rejects(pick("other2"), /不在/);
});

test("verified selections must match the ID, title, version and length", async (t) => {
  const { feed, pick, token } = await fixture(t);
  for (const name of ["wrongId", "wrongTitle", "wrongRevision", "wrongBytes"]) {
    await feed(name);
    await assert.rejects(pick(name === "wrongBytes" ? "base" : "other"));
    assert.equal(await token(), undefined);
  }
});

test("a newer catalogue cannot downgrade a manually installed version", async (t) => {
  const { feed, run, pick, file, token } = await fixture(t);
  await run("install", await file("other3"));
  const original = await token();
  await feed("newer");
  await assert.rejects(pick("other2"), /版本/);
  assert.equal(await token(), original);
});

test("the manifest signature binds every title and the complete list", async (t) => {
  const { source, feed, browse } = await fixture(t);
  await feed("duplicate");
  await assert.rejects(browse(), /目录/);
  await feed("both");
  const path = join(source, "release.json");
  const doc = JSON.parse(await readFile(path));
  doc.release.files[0].title = "changed";
  await writeFile(path, JSON.stringify(doc));
  await assert.rejects(browse(), /签名/);
});

test("invalid part lists and cover metadata are rejected before transfer", async (t) => {
  const { feed, browse } = await fixture(t);
  for (const name of [
    "missingParts",
    "badCoverPath",
    "emptyCover",
    "largeCover",
  ]) {
    await feed(name);
    await assert.rejects(browse(), /分片|预览图/);
  }
});

test("segmented selection and subscription yield identical package bytes", async (t) => {
  const { feed, source, pick, run, active } = await fixture(t);
  await feed("parts");
  await pick("base");
  assert.deepEqual(await active(), [hash("base")]);
  await feed("parts2");
  await run("subscribe", source);
  assert.equal((await run("sync")).received, 0);
  assert.deepEqual(await active(), [hash("base")]);
});

test("interrupted or damaged parts cannot replace the selected wallpaper", async (t) => {
  const { run, file, feed, source, token, pick } = await fixture(t);
  await run("install", await file("local"));
  const original = await token();
  await feed("parts");
  await writeFile(
    join(source, "parts", hash("base") + ".bin"),
    Buffer.alloc(sampleBytes("base").length),
  );
  await assert.rejects(pick("base"));
  assert.equal(await token(), original);
});

test("removing one selection retains the other scene and its rollback", async (t) => {
  const { run, file, active } = await fixture(t);
  await run("install", await file("base"), await file("other"));
  await run("install", await file("other2"));
  await run("remove", hash("base"));
  assert.deepEqual(await active(), [hash("other2")]);
  await run("rollback");
  assert.deepEqual(await active(), [hash("other")]);
});

test("removing the final scene allows reinstall from the same signed feed", async (t) => {
  const { run, feed, pick, active } = await fixture(t);
  await feed("other");
  await pick("other");
  await run("remove", hash("other"));
  assert.deepEqual(await active(), []);
  await pick("other");
  assert.deepEqual(await active(), [hash("other")]);
});

test("invalid selection, validation failure and concurrent updates preserve the active set", async (t) => {
  const { run, data, pub, file, token } = await fixture(t);
  await run("install", await file("base"), await file("other"));
  const original = await token();
  await assert.rejects(run("remove", hash("other2")));
  await assert.rejects(
    runChannel(
      ["remove", hash("base")],
      data,
      () => {
        throw Error("test refusal");
      },
      pub,
    ),
    /test refusal/,
  );
  await mkdir(join(data, "sealed-v1", ".updating"));
  await assert.rejects(run("remove", hash("base")));
  assert.equal(await token(), original);
});

test("minimum version gates discovery, automatic additions match one exact release", () => {
  const old = { id: "other", title: "示例", revision: 2, bytes: 1, hash: sha("old") };
  const next = { ...old, id: "new", hash: sha("new"), minPlayer: "0.1.10", autoInstallWith: "0.1.10" };
  const feed = { revision: 4, files: [old, next] };
  assert.deepEqual(galleryEntries(feed, "0.1.9"), [old]);
  assert.deepEqual(galleryEntries(feed, "0.1.10"), [old, next]);
  const { autoInstallWith, ...manual } = next;
  assert.deepEqual(galleryEntries(feed, "0.1.11"), [old, manual]);
  assert.deepEqual(galleryEntries({ ...feed, files: [manual] }, "0.1.10"), [manual]);
  for (const minPlayer of ["v0.1.10", "01.1.10", "0.1", 10, null, "0.1.10-beta.1"])
    assert.throws(() => galleryEntries({ ...feed, files: [{ ...old, minPlayer }] }), /最低播放器/);
  for (const minPlayer of [undefined, "0.1.9"])
    assert.throws(() => galleryEntries({ ...feed, files: [{ ...old, autoInstallWith,
      ...(minPlayer && { minPlayer }) }] }), /自动安装/);
});

test("automatic selection requires the official center and built-in trust, with no overrides", () => {
  const options = { source: officialCenter + "wallpapers/", relayParts: true };
  assert.equal(officialInstall(options), !process.env.CUESKY_TRUST);
  for (const change of [{ source: "https://example.invalid/" }, { publicKey: "custom" }, { relayParts: false }])
    assert.equal(officialInstall({ ...options, ...change }), false);
});

test("a preinstalled revision rejects older picks, removal suppresses automatic reinstall only", async (t) => {
  const { feed, pick, run, data, browse, active } = await fixture(t);
  await feed("both");
  const row = (await browse()).files.find(item => item.id === "other");
  const presets = [{ id: row.id, revision: row.revision }];
  await assert.rejects(pick("other", { presets }), /替换需更高/);
  await assert.rejects(pick("other", { automatic: true }), /自动安装/);
  assert.deepEqual(await active(), []);
  await pick("other");
  await run("remove", row.hash);
  const state = JSON.parse(await readFile(join(data, "sealed-v1", "state.json")));
  const version = state.automatic.version;
  const entry = { ...row, minPlayer: version, autoInstallWith: version };
  const release = { revision: 5, files: [entry] };
  assert.equal(galleryEntries(release, version, state)[0].autoInstallWith, undefined);
  await pick("other");
  assert.deepEqual(await active(), [row.hash]);
});

test("final editions retire old packages, upgrade installed art and respect removal", () => {
  const id = "w-f67db774d480";
  const old = { id, title: "江南", revision: 4, bytes: 1, hash: "ba60925b90e1c9ad10ccafe00c4ebb472810fc2e2b261c37bcd715cd9d2102d0" };
  const item = { ...old, revision: 5, hash: sha("approved"), minPlayer: "0.1.6" };
  const get = (row, version, state) => galleryEntries({ revision: 16, files: [row] }, version, state);
  assert.deepEqual(get(old, "0.1.6"), []);
  assert.deepEqual(get(item, "0.1.5"), []);
  assert.deepEqual(get(item, "0.1.6"), [item]);
  assert.equal(get(item, "0.1.7", {active:{files:[old]}})[0].autoInstallWith, "0.1.7");
  const next = {...item, autoInstallWith: item.minPlayer};
  assert.equal(get(next, "0.1.7")[0].autoInstallWith, "0.1.7");
  assert.deepEqual(get(next, "0.1.7", {declined:[id]}), [item]);
});

test("old removals survive a different scene's update and a fresh reader", async t => {
  const { run, data, file } = await fixture(t);
  await run("install", await file("base"));
  const path = join(data, "sealed-v1", "state.json");
  const state = JSON.parse(await readFile(path));
  const bay = "w-792d0d50d902";
  delete state.declined;
  delete state.choicesVersion;
  state.automatic = {version:"0.1.5", ids:[bay]};
  await writeFile(path, JSON.stringify(state));
  await run("install", await file("other"));
  await run("remove", hash("other"));
  const saved = JSON.parse(await readFile(path));
  assert(saved.declined.includes(bay));
  assert(!saved.automatic.ids.includes(bay));
  const next = {id:bay, title:"江湾", bytes:1, hash:sha("current"), revision:8,
    minPlayer:"0.1.6", autoInstallWith:"0.1.6"};
  for (const v of ["0.1.6","0.1.7"])
    assert.equal(galleryEntries({revision:5,files:[next]},v,saved)[0].autoInstallWith,undefined);
});
test("all known Jiangnan revisions offer the current signed edition", () => {
  const id = "w-f67db774d480";
  const entry = {id, title:"江南", bytes:1, hash:sha("current"), revision:5, minPlayer:"0.1.6"};
  const state = {active:{files:[{hash:"668cf0308c276922bbb262f8f1df902205ff9fc91248deec426bf593850d3f2d"}]}};
  assert.equal(galleryEntries({revision:5,files:[entry]},"0.1.6",state)[0].autoInstallWith,"0.1.6");
});

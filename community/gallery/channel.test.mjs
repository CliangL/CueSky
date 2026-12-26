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
  installed,
  pickChannel,
  runChannel,
} from "./channel.mjs";
import { openSealed } from "./sealed.mjs";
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

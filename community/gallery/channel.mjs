// Public installer. Publisher trust comes only from the app or the operator,
// never from a downloaded feed, a package or the writable installation state.
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomUUID,
  sign,
  verify,
} from "node:crypto";
import { createWriteStream, createReadStream } from "node:fs";
import {
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  unlink,
} from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import {
  pem,
  atomic,
  exclusive,
  keygen,
  sourceRoot,
  get,
  streamSource,
} from "./sources.mjs";
import {
  infoOrNull,
  publicKey,
  readState,
  regularBytes,
  requireValue as check,
  sha,
} from "./store.mjs";
import { openSealed, inspectSealed } from "./sealed.mjs";

import {
  downloadParts,
  partBytes,
  partName,
  validateParts,
} from "./transfer.mjs";

const trustFile = () =>
  resolve(
    process.env.CUESKY_TRUST ||
      fileURLToPath(new URL("../publisher.pub", import.meta.url)),
  );
export const maxPackage = 4 * 1024 ** 3 + 17 * 1024 ** 2;
const maxManifest = 256 * 1024;
const limit = 128;
const hashPattern = /^[a-f0-9]{64}$/;
const validRevision = (revision) =>
  Number.isSafeInteger(revision) && revision > 0;
const objectName = (hash) => "objects/" + hash + ".cuesky";
const signed = (release) =>
  Buffer.from("CueSky portable channel v1\n" + JSON.stringify(release));

function folderOf(dataDir) {
  check(typeof dataDir === "string" && dataDir.trim(), "请设置 CUESKY_DATA");
  return resolve(dataDir, "sealed-v1");
}

function validSet(set) {
  check(
    validRevision(set?.revision) &&
      Array.isArray(set.files) &&
      set.files.length > 0 &&
      set.files.length <= limit,
    "壁纸目录版本或数量无效",
  );
  const seen = new Set();
  let total = 0;
  for (const entry of set.files) {
    const { hash, bytes } = entry;
    if (Object.hasOwn(entry, "parts")) validateParts(entry);
    check(
      typeof hash === "string" && hashPattern.test(hash) && !seen.has(hash),
      "壁纸摘要无效或重复",
    );
    check(
      Number.isSafeInteger(bytes) &&
        bytes > 0 &&
        bytes <= maxPackage &&
        (total += bytes) <= 16 * 1024 ** 3,
      "壁纸包体积过大或不正确",
    );
    seen.add(hash);
  }
  return set;
}

function descriptors(folder, set, pub) {
  return validSet(set).files.map(({ hash }) => ({
    hash,
    file: join(folder, objectName(hash)),
    publicKey: pub,
  }));
}

export async function installed(dataDir) {
  if (!dataDir) return null;
  const folder = folderOf(dataDir);
  const state = await readState(folder);
  if (!state?.active) return null;
  check(
    (await infoOrNull(folder))?.isDirectory() &&
      (await infoOrNull(join(folder, "objects")))?.isDirectory(),
    "壁纸目录无效",
  );
  const pub = trustFile();
  return {
    token: sha(JSON.stringify([folder, pub, state.active])),
    revision: state.active.revision,
    packs: descriptors(folder, state.active, pub),
  };
}

function verifyManifest(raw, key) {
  const { release, signature } = JSON.parse(raw);
  check(
    release?.schema === "cuesky-channel-v1" &&
      typeof signature === "string" &&
      /^[a-f0-9]{128}$/.test(signature) &&
      verify(null, signed(release), key, Buffer.from(signature, "hex")),
    "订阅签名无效",
  );
  return validSet(release);
}

// Pre-gallery v1 manifests contain only hash and bytes. They remain usable by
// the whole-feed CLI. A selective install needs a signed name and stable ID.
const coverLimit = 1024 * 1024;
function validCover(cover) {
  check(
    cover &&
      typeof cover.hash === "string" &&
      hashPattern.test(cover.hash) &&
      Number.isSafeInteger(cover.bytes) &&
      cover.bytes > 0 &&
      cover.bytes <= coverLimit,
    "预览图信息无效",
  );
}
function verifiedCover(data, cover) {
  validCover(cover);
  check(
    data.length === cover.bytes &&
      sha(data) === cover.hash &&
      data.toString("ascii", 0, 4) === "RIFF" &&
      data.toString("ascii", 8, 12) === "WEBP" &&
      data.readUInt32LE(4) + 8 === data.length,
    "预览图校验失败",
  );
  return data;
}
export async function fetchCover(source, cover) {
  validCover(cover);
  return verifiedCover(
    await get(source, partName(cover.hash), cover.bytes),
    cover,
  );
}
function galleryEntries(release) {
  const seen = new Set();
  return release.files.map(({ id, title, revision, hash, bytes, cover }) => {
    check(
      typeof id === "string" &&
        /^[a-zA-Z0-9_-]{1,64}$/.test(id) &&
        !seen.has(id) &&
        typeof title === "string" &&
        title.trim() &&
        title.length <= 160 &&
        !/[<>:\/\\\x00-\x1f@]/u.test(title) &&
        validRevision(revision),
      "壁纸目录缺少有效的唯一编号、标题或版本，请更新发行清单",
    );
    seen.add(id);
    if (cover !== undefined) validCover(cover);
    return {
      id,
      title,
      revision,
      hash,
      bytes,
      ...(cover ? { cover: { hash: cover.hash, bytes: cover.bytes } } : {}),
    };
  });
}

async function trust(state, pub) {
  const verifier = publicKey((await regularBytes(pub, 8192)).toString());
  const fingerprint = sha(verifier.export(pem));
  check(
    !state.fingerprint || state.fingerprint === fingerprint,
    "公钥已固定，切换发行者请另建数据目录",
  );
  return { verifier, fingerprint };
}

async function readRelease(source, state, verifier) {
  check(
    typeof source === "string" && source.trim() && source.length <= 4096,
    "需要有效的壁纸源",
  );
  const release = verifyManifest(
    await get(source, "release.json", maxManifest),
    verifier,
  );
  if (release.localPreview) {
    const root = sourceRoot(source);
    check(
      !/^https?:/.test(root) ||
        ["127.0.0.1", "[::1]"].includes(new URL(root).hostname),
      "本机试用清单不可用于公开下载站",
    );
  }
  // A subset can differ from the original release. Pin the signed manifest
  // separately so another pick from that release is safe after a manual import.
  const pin = {
    revision: release.revision,
    hash: sha(JSON.stringify(release)),
  };
  const highest = Math.max(state.pin?.revision ?? 0, state.highest ?? 0);
  check(
    pin.revision > highest ||
      (pin.revision === highest &&
        (state.pin?.revision === highest
          ? pin.hash === state.pin.hash
          : JSON.stringify(release) === JSON.stringify(state.active))),
    "拒绝重放、回退或同版本替换的订阅",
  );
  return { release, pin };
}

export async function browseChannel({
  source,
  dataDir,
  publicKey: pub = trustFile(),
}) {
  const state = (await readState(folderOf(dataDir))) ?? {};
  const { verifier } = await trust(state, pub);
  const { release } = await readRelease(source, state, verifier);
  return { revision: release.revision, files: galleryEntries(release) };
}

async function digest(file, max) {
  const hasher = createHash("sha256");
  let bytes = 0;
  for await (const chunk of createReadStream(file)) {
    check((bytes += chunk.length) <= max, "文件长度超出范围");
    hasher.update(chunk);
  }
  return { hash: hasher.digest("hex"), bytes };
}

async function describe(file) {
  const stat = await infoOrNull(file);
  check(
    file.endsWith(".cuesky") &&
      stat?.isFile() &&
      stat.size > 0 &&
      stat.size <= maxPackage,
    "请提供本地 .cuesky 文件",
  );
  return digest(file, stat.size);
}

// Stage each package separately. Keep immutable objects available to existing
// readers and verify every byte before reusing or atomically replacing one.
async function transfer(folder, set, load, segmented, tracking) {
  let resumed = 0;
  let received = 0,
    reused = 0;
  for (const entry of validSet(set).files) {
    const { hash, bytes } = entry;
    const progress = hash === tracking?.hash ? tracking.report : undefined;
    const remote = segmented?.get(hash);
    if (remote) {
      const result = await downloadParts({ folder, ...remote, progress });
      received += result.received;
      reused += result.reused;
      resumed += result.resumed ?? 0;
      continue;
    }
    const file = join(folder, objectName(hash));
    const old = await infoOrNull(file);
    if (
      old?.isFile() &&
      old.size === bytes &&
      (await digest(file, bytes)).hash === hash
    ) {
      reused += bytes;
      progress?.(bytes);
      continue;
    }
    check(load, "旧版文件不完整，保留当前版");
    const stage = join(folder, ".pack-" + randomUUID());
    const sum = createHash("sha256");
    let count = 0;
    try {
      await pipeline(
        load(entry),
        async function* (source) {
          for await (const chunk of source) {
            check((count += chunk.length) <= bytes, "壁纸文件过大");
            sum.update(chunk);
            progress?.(count);
            yield chunk;
          }
        },
        createWriteStream(stage, { flags: "wx", mode: 0o600, flush: true }),
      );
      check(
        count === bytes && sum.digest("hex") === hash,
        "壁纸长度或摘要不符",
      );
      await rename(stage, file);
      received += bytes;
    } finally {
      await unlink(stage).catch(() => {});
    }
  }
  return {
    received,
    reused,
    objects: set.files.length,
    ...(resumed ? { resumed } : {}),
  };
}

// The transport operates only on the original signed, encrypted bytes.
// Individual objects are immutable across retries and publication revisions.
async function splitPackages(root, out, release, sources, verifier) {
  const directory = join(out, "parts");
  await mkdir(directory, { recursive: true });
  check(
    (await infoOrNull(directory))?.isDirectory() &&
      (await readdir(directory, { withFileTypes: true })).every(
        (n) => n.isFile() && /^[0-9a-f]{64}\.bin$/.test(n.name),
      ),
    "请使用独立的分片目录",
  );
  const buffer = Buffer.allocUnsafe(partBytes);
  let received = 0,
    reused = 0,
    objects = 0;
  for (const entry of release.files) {
    const path = join(root, sources.get(entry.hash));
    // Publish just the existing, authenticated 960px thumbnail. Never expose
    // the base photo, other textures, or the full package for browsing.
    if (entry.id !== "alpine") {
      const scene = await openSealed({ file: path, publicKey: verifier });
      try {
        const row = scene.catalog.wallpapers[0];
        const url = row.thumbnail;
        if (url) {
          check(
            /^\/runtime\/thumb\/[0-9a-f]{64}\.(jpg|webp|png|gif)\/960\.webp$/.test(
              url,
            ),
            "缩略图路径错误",
          );
          const info = scene.files.get(url);
          const cover = { bytes: info?.bytes, hash: info?.sha256 };
          validCover(cover);
          const data = verifiedCover(await scene.read(url), cover);
          await atomic(join(out, partName(cover.hash)), data);
          entry.cover = cover;
        }
      } finally {
        await scene.close();
      }
    }
    const file = await open(path, "r");
    const full = createHash("sha256");
    entry.parts = [];
    try {
      for (let offset = 0; offset < entry.bytes; offset += partBytes) {
        const part = buffer.subarray(
          0,
          Math.min(partBytes, entry.bytes - offset),
        );
        let done = 0;
        while (done < part.length) {
          const { bytesRead } = await file.read(
            part,
            done,
            part.length - done,
            offset + done,
          );
          check(bytesRead > 0, "分片时输入包发生变化");
          done += bytesRead;
        }
        full.update(part);
        const hash = sha(part),
          target = join(out, partName(hash));
        const stat = await infoOrNull(target);
        if (
          stat?.isFile() &&
          stat.size === part.length &&
          (await digest(target, part.length)).hash === hash
        )
          reused += part.length;
        else {
          await atomic(target, part);
          received += part.length;
        }
        objects++;
        entry.parts.push(hash);
      }
      check(
        (await file.stat()).size === entry.bytes &&
          full.digest("hex") === entry.hash,
        "分片时输入包发生变化",
      );
      validateParts(entry);
    } finally {
      await file.close();
    }
  }
  return { received, reused, objects };
}

// Build only from a verified manifest. Never include adjacent files or stale
// objects left over from a previous revision in a publishing plan.
async function deliveryPlan(root, pub, preview) {
  const raw = await regularBytes(join(root, "release.json"), maxManifest);
  const { verifier } = await trust({}, pub);
  const release = verifyManifest(raw, verifier);
  check((release.localPreview ?? false) === preview, "试用与正式清单不可混用");
  galleryEntries(release);
  check((await infoOrNull(join(root, "parts")))?.isDirectory(), "缺少分片目录");
  const objects = new Map();
  for (const entry of release.files) {
    validateParts(entry);
    if (entry.cover) {
      await fetchCover(root, entry.cover);
      const { hash, bytes } = entry.cover;
      objects.set(hash, {
        key: partName(hash),
        bytes,
        sha256: hash,
        contentType: "image/webp",
        cacheControl: "public, max-age=31536000, immutable",
      });
    }
    const full = createHash("sha256");
    for (const [i, hash] of entry.parts.entries()) {
      const key = partName(hash);
      const bytes = Math.min(partBytes, entry.bytes - i * partBytes);
      const part = await regularBytes(join(root, key), bytes);
      check(part.length === bytes && sha(part) === hash, "分片内容与清单不符");
      full.update(part);
      objects.set(hash, {
        key,
        bytes,
        sha256: hash,
        contentType: "application/octet-stream",
        cacheControl: "public, max-age=31536000, immutable",
      });
    }
    check(full.digest("hex") === entry.hash, "重组文件与清单不符");
  }
  return {
    localPreview: preview,
    revision: release.revision,
    parts: [...objects.values()],
    activateLast: {
      key: "release.json",
      bytes: raw.length,
      sha256: sha(raw),
      contentType: "application/json",
      cacheControl: "no-cache, must-revalidate",
    },
  };
}

async function publish(
  input,
  dest,
  keyFile,
  revision,
  split = false,
  localPreview = false,
) {
  const root = await realpath(input);
  const key = createPrivateKey(await regularBytes(keyFile, 8192));
  check(key.asymmetricKeyType === "ed25519", "需要 Ed25519 发行私钥");
  const verifier = createPublicKey(key);
  const files = [],
    sources = new Map();
  const names = (await readdir(root)).sort();
  check(
    names.length > 0 && names.length <= limit,
    "请单独准备一至 128 套可分发的壁纸",
  );
  for (const name of names) {
    const file = join(root, name);
    const entry = await describe(file);
    const { portable } = await inspectSealed(file, verifier);
    check(portable, "公开订阅仅接受免凭证单文件壁纸");
    files.push({ ...entry, ...(await identity(file, verifier)) });
    sources.set(entry.hash, name);
  }
  const release = validSet({ schema: "cuesky-channel-v1", revision, files });
  galleryEntries(release);
  return exclusive(dest, async () => {
    const out = await realpath(dest);
    check(
      out !== root &&
        !out.startsWith(root + sep) &&
        !root.startsWith(out + sep) &&
        !(await realpath(keyFile)).startsWith(out + sep),
      "签名私钥、输入和分发目录须分开",
    );
    check(
      (await readdir(out)).every((n) =>
        [
          "objects",
          "release.json",
          ".updating",
          ...(split ? ["parts"] : []),
        ].includes(n),
      ) &&
        (await readdir(join(out, "objects"))).every((n) =>
          /^[a-f0-9]{64}\.cuesky$/.test(n),
        ),
      "请使用独立的壁纸分发目录",
    );
    const manifest = join(out, "release.json");
    if (await infoOrNull(manifest)) {
      const previous = verifyManifest(
        await regularBytes(manifest, maxManifest),
        verifier,
      );
      check(
        !!previous.localPreview === localPreview &&
          previous.files.every((row) => !!row.parts === split),
        "试用、整包与分片渠道请分别使用独立目录",
      );
      check(revision > previous.revision, "请递增发行版本");
      if (split) {
        for (const item of files) {
          const old = previous.files.find((p) => p.id === item.id);
          check(
            !old || old.hash === item.hash || item.revision > old.revision,
            "内容变化时请递增该套壁纸的版本",
          );
        }
      }
    }
    if (localPreview) release.localPreview = true;
    const counts = split
      ? await splitPackages(root, out, release, sources, verifier)
      : await transfer(out, release, ({ hash, bytes }) =>
          streamSource(root, sources.get(hash), bytes),
        );
    const raw = JSON.stringify({
      release,
      signature: sign(null, signed(release), key).toString("hex"),
    });
    check(Buffer.byteLength(raw) <= maxManifest, "订阅清单过大");
    await atomic(manifest, raw);
    return { revision, ...counts };
  });
}

async function identity(file, pub) {
  const pack = await openSealed({ file, publicKey: pub });
  try {
    const { alpine, wallpapers } = pack.catalog;
    const id = alpine ? "alpine" : wallpapers[0].id;
    const title = alpine ? pack.catalog.title : wallpapers[0].title;
    check(
      typeof id === "string" && id && (alpine || id !== "alpine"),
      "壁纸编号无效",
    );
    return { id, title, revision: pack.revision };
  } finally {
    await pack.close();
  }
}

async function merge(folder, active, additions, pub, segmented, tracking) {
  const slots = new Map(),
    sources = new Map(),
    added = new Set();
  for (const item of active?.files ?? []) {
    const meta = await identity(join(folder, objectName(item.hash)), pub);
    slots.set(meta.id, { ...meta, item });
  }
  for (const { item, meta, load } of additions) {
    check(!added.has(meta.id), "多次选择同一壁纸");
    added.add(meta.id);
    const old = slots.get(meta.id);
    check(
      !old || old.item.hash === item.hash || meta.revision > old.revision,
      "同套替换需更高的壁纸版本",
    );
    check(
      old?.item.hash !== item.hash || old.item.bytes === item.bytes,
      "同一壁纸摘要的文件长度不一致",
    );
    if (old?.item.hash !== item.hash) slots.set(meta.id, { ...meta, item });
    sources.set(item.hash, load);
  }
  const set = validSet({
    revision: (active?.revision ?? 0) + 1,
    files: [...slots.values()].map((x) => x.item),
  });
  const counts = await transfer(
    folder,
    set,
    ({ hash }) => {
      const load = sources.get(hash);
      check(load, "已安装壁纸损坏，请一同重新导入");
      return load();
    },
    segmented,
    tracking,
  );
  return { set, counts };
}

// Only consider ordinary files owned by this installation. Older copies can
// outlive the one-step rollback list. Match their signed identity, not a title
// or a path supplied by an HTTP client.
async function removalPlan(folder, active, previous, hash, verifier) {
  const target = active?.files.find((item) => item.hash === hash);
  check(
    typeof hash === "string" && hashPattern.test(hash) && target,
    "壁纸已变更，请刷新后再删除",
  );
  check(
    !(await infoOrNull(join(folder, "release.json"))),
    "不可从发行目录删除",
  );
  const path = join(folder, objectName(hash));
  const stat = await infoOrNull(path);
  check(
    stat?.isFile() && stat.nlink === 1 && stat.size === target.bytes,
    "待删除文件异常",
  );
  const { id } = await identity(path, verifier);
  check((await digest(path, target.bytes)).hash === hash, "待删除文件摘要不符");
  const trash = new Map([[hash, { path, stat }]]);
  const files = active.files.filter((item) => item !== target);
  const kept = new Set(files.map((item) => item.hash));
  const known = new Set(kept);
  for (const name of await readdir(join(folder, "objects"))) {
    const other = /^([a-f0-9]{64})\.cuesky$/.exec(name)?.[1];
    if (!other || other === hash || kept.has(other)) continue;
    const path = join(folder, objectName(other));
    const stat = await infoOrNull(path);
    if (!stat?.isFile() || stat.nlink !== 1) continue;
    const meta = await identity(path, verifier).catch(() => null);
    if (!meta) continue;
    if (meta.id !== id) known.add(other);
    else if ((await digest(path, stat.size)).hash === other)
      trash.set(other, { path, stat });
  }
  // Keep unrelated rollback choices only when every retained pack can be
  // identified. Unknown files are left untouched and never reactivated here.
  let prior = null;
  if (files.length && previous) {
    const rest = validSet(previous).files.filter(
      (item) => !trash.has(item.hash),
    );
    if (
      rest.length &&
      rest.every((item) => known.has(item.hash)) &&
      (rest.length !== files.length ||
        rest.some((item) => !kept.has(item.hash)))
    ) {
      prior = { revision: previous.revision, files: rest };
    }
  }
  return {
    active: files.length
      ? validSet({ revision: active.revision + 1, files })
      : null,
    previous: prior,
    trash,
  };
}

// Commit the new catalogue before unlinking any old file. Open readers keep
// their handles. Do not remove a replacement file or report a failed cleanup
// as a failed catalogue switch after the switch has already succeeded.
async function reclaim(trash) {
  let removedBytes = 0,
    removedVersions = 0;
  for (const { path, stat } of trash.values()) {
    try {
      const now = await infoOrNull(path);
      if (
        !now?.isFile() ||
        now.nlink !== 1 ||
        now.dev !== stat.dev ||
        now.ino !== stat.ino ||
        now.size !== stat.size ||
        now.ctimeMs !== stat.ctimeMs
      )
        continue;
      await unlink(path);
      removedBytes += now.size;
      removedVersions++;
    } catch {
      // Leave files in use by another process alone.
    }
  }
  return {
    removedBytes,
    removedVersions,
    cleanupPending: removedVersions !== trash.size,
  };
}

const summary = (state) => ({
  enabled: state?.enabled === true,
  installed: state?.active?.revision ?? null,
  previous: state?.previous?.revision ?? null,
  objects: state?.active?.files?.length ?? 0,
  fingerprint: state?.fingerprint ?? null,
});

async function client(command, args, folder, validatePacks, pub, hasBuiltin, progress) {
  const state = (await readState(folder)) ?? {};
  if (command === "status") return summary(state);
  const { active, previous, highest = 0 } = state;
  if (active) validSet(active);
  const commit = async (changes) => {
    const next = { ...state, ...changes };
    await atomic(join(folder, "state.json"), JSON.stringify(next));
    return summary(next);
  };
  if (command === "disable") return commit({ enabled: false });
  const { verifier, fingerprint } = await trust(state, pub);
  const validate = async (set) => validatePacks(descriptors(folder, set, pub));
  if (command === "subscribe") {
    const source = sourceRoot(args[0]);
    check(source.length <= 4096, "地址太长");
    return commit({ enabled: true, source, fingerprint });
  }
  if (command === "remove") {
    const plan = await removalPlan(folder, active, previous, args[0], verifier);
    if (plan.active) await validate(plan.active);
    else await validatePacks([]);
    const result = await commit({
      enabled: false,
      active: plan.active,
      previous: plan.previous,
    });
    return { ...result, ...(await reclaim(plan.trash)) };
  }
  if (command === "rollback") {
    check(previous, "没有可回退版本");
    await transfer(folder, previous, null);
    await validate(previous);
    return commit({ enabled: false, active: previous, previous: null });
  }
  if (command === "install" || command === "pick") {
    const additions = [];
    let selected, pin, segmented;
    if (command === "pick") {
      const [source, hash, relayParts] = args;
      const remote = await readRelease(source, state, verifier);
      selected = galleryEntries(remote.release).find((x) => x.hash === hash);
      check(selected, "所选壁纸不在当前签名清单中，请重新检查更新");
      pin = remote.pin;
      const entry = remote.release.files.find((f) => f.hash === hash);
      if (entry.parts)
        segmented = new Map([[hash, { source, entry, relayParts }]]);
      const { bytes } = selected;
      progress?.({ phase: "download", id: selected.id, title: selected.title, total: bytes, done: 0 });
      additions.push({
        item: { hash, bytes },
        meta: selected,
        load: () => streamSource(source, objectName(hash), bytes),
      });
    } else {
      for (const path of args) {
        const file = resolve(path);
        const item = await describe(file);
        additions.push({
          item,
          meta: await identity(file, verifier),
          load: () => streamSource(dirname(file), basename(file), item.bytes),
        });
      }
    }
    check(
      !hasBuiltin || !additions.some((a) => a.meta.id === "alpine"),
      "默认壁纸已随程序安装",
    );
    const { set, counts } = await merge(
      folder,
      active,
      additions,
      verifier,
      segmented,
      selected && progress && { hash: selected.hash, report: done => progress({ done }) },
    );
    if (selected) {
      progress?.({ phase: "verify", done: selected.bytes });
      const meta = await identity(
        join(folder, objectName(selected.hash)),
        verifier,
      );
      check(
        meta.id === selected.id &&
          meta.title === selected.title &&
          meta.revision === selected.revision,
        "壁纸身份与签名目录不符",
      );
    }
    await validate(set);
    const same = JSON.stringify(active?.files) === JSON.stringify(set.files);
    const result =
      same && !pin
        ? summary(state)
        : await commit({
            enabled: false,
            fingerprint,
            ...(pin && { pin }),
            ...(!same && { active: set, previous: active }),
          });
    return { ...result, ...counts };
  }
  check(state.enabled && state.source, "请先订阅");
  const { release: set, pin } = await readRelease(
    state.source,
    state,
    verifier,
  );
  const same =
    set.revision === highest && JSON.stringify(set) === JSON.stringify(active);
  check(set.revision > highest || same, "拒绝重放、回退或同版本替换的订阅");
  if (command === "check") {
    let totalBytes = 0,
      estimatedNewBytes = 0;
    for (const { hash, bytes } of set.files) {
      totalBytes += bytes;
      const old = await infoOrNull(join(folder, objectName(hash)));
      if (!old?.isFile() || old.size !== bytes) estimatedNewBytes += bytes;
    }
    return {
      ...summary(state),
      available: set.revision,
      changed: !same,
      totalBytes,
      estimatedNewBytes,
    };
  }
  const counts = await transfer(
    folder,
    set,
    ({ hash, bytes }) => streamSource(state.source, objectName(hash), bytes),
    new Map(
      set.files
        .filter((f) => f.parts)
        .map((entry) => [entry.hash, { source: state.source, entry }]),
    ),
  );
  await validate(set);
  const result = same
    ? summary(state)
    : await commit({
        highest: set.revision,
        pin,
        previous: active,
        active: set,
      });
  return { ...result, ...counts };
}

export async function pickChannel({
  source,
  relayParts = false,
  dataDir,
  publicKey: pub = trustFile(),
  hash,
  hasBuiltin,
  validatePacks,
  progress,
}) {
  check(
    typeof hash === "string" && hashPattern.test(hash),
    "需要有效的壁纸摘要",
  );
  const folder = folderOf(dataDir);
  return exclusive(folder, () =>
    client(
      "pick",
      [source, hash, relayParts],
      folder,
      validatePacks,
      pub,
      hasBuiltin,
      progress,
    ),
  );
}

const arity = {
  keygen: 1,
  publish: 5,
  "publish-parts": 5,
  "plan-parts": 2,
  subscribe: 1,
  status: 0,
  check: 0,
  sync: 0,
  remove: 1,
  rollback: 0,
  disable: 0,
};
export async function runChannel(
  argv,
  dataDir,
  validatePacks,
  pub = trustFile(),
  hasBuiltin = false,
) {
  const [command, ...args] = argv;
  check(
    command === "install"
      ? args.length > 0 && args.length <= limit
      : Object.hasOwn(arity, command) && args.length === arity[command],
    "请查阅 community/gallery/README.md 中的单文件命令",
  );
  if (command === "plan-parts") {
    check(
      ["--local-preview", "--allow-distribution"].includes(args[1]),
      "请明确试用或正式分发",
    );
    return deliveryPlan(resolve(args[0]), pub, args[1] === "--local-preview");
  }
  if (command === "keygen") return keygen(args[0]);
  if (command === "publish" || command === "publish-parts") {
    const split = command === "publish-parts";
    const localPreview = split && args[4] === "--local-preview";
    check(
      localPreview || args[4] === "--allow-distribution",
      "请先确认分发许可",
    );
    return publish(
      args[0],
      resolve(args[1]),
      args[2],
      Number(args[3]),
      split,
      localPreview,
    );
  }
  const folder = folderOf(dataDir);
  const perform = () =>
    client(command, args, folder, validatePacks, pub, hasBuiltin);
  return command === "status" || command === "check"
    ? perform()
    : exclusive(folder, perform);
}

if (import.meta.main) {
  try {
    const result = await runChannel(
      process.argv.slice(2),
      process.env.CUESKY_DATA,
      async (packs) =>
        packs.length
          ? (await import("../mount.mjs")).validatePacks(packs)
          : null,
    );
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error("CueSky", error.message);
    process.exitCode = 1;
  }
}

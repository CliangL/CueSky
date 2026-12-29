// Public installer. Publisher trust comes only from the app or the operator,
// never from a downloaded feed, a package or the writable installation state.
import {
  createHash,
  randomUUID,
  verify,
} from "node:crypto";
import { createWriteStream, createReadStream } from "node:fs";
import {
  readdir,
  rename,
  unlink,
} from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import {
  pem,
  atomic,
  exclusive,
  sourceRoot,
  officialCenter,
  playerVersion,
  releaseVersion,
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
import { newerVersion } from "../updates.mjs";
import { openSealed } from "./sealed.mjs";

import {
  downloadParts,
  partName,
  validateParts,
} from "./transfer.mjs";

const publisher = fileURLToPath(new URL("../publisher.pub", import.meta.url));
const trustFile = () => resolve(process.env.CUESKY_TRUST || publisher);
export function officialInstall({ source, publicKey: pub = trustFile(), relayParts }) {
  return relayParts === true && source === officialCenter + "wallpapers/" &&
    !process.env.CUESKY_TRUST && pub === publisher;
}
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

// A signature authenticates bytes, not the approved edition. Keep an already
// mounted library readable until replacement, without offering old downloads,
// re-import, or rollback. These IDs are the only official migration targets.
const retired = new Map(Object.entries({
  "668cf0308c276922bbb262f8f1df902205ff9fc91248deec426bf593850d3f2d": "w-f67db774d480",
  "efd031fdc379aea54ccb1a8db03644b4ae541b7977d199b95cc99b4434c3e7b4": "w-f67db774d480",
  "e2cd2f552a66a8c7d1c4298682c5c05598f9da8d37f95b27898d520b8427bd79": "w-792d0d50d902",
  "14d58930670c0d5e4f04ede5bef93da6064a93e6df1247cb0f41941d5ad1e703": "w-f67db774d480",
  "08fa9205dd679c7335ce49b6c46e13bfe78fb5e4e8765b371c66d540db9d7735": "w-792d0d50d902",
  "ba60925b90e1c9ad10ccafe00c4ebb472810fc2e2b261c37bcd715cd9d2102d0": "w-f67db774d480"
}));
const generation = new Map([["w-f67db774d480", 5], ["w-792d0d50d902", 8]]);
function allowed({hash, id, revision}) {
  return !retired.has(hash) && (!generation.has(id) || revision >= generation.get(id));
}
function offer(state, version, id, minPlayer, automatic) {
  if (state.declined?.includes(id)) return false;
  if (!generation.has(id)) return automatic === version && !handled(state, version).includes(id);
  if (!minPlayer || newerVersion(minPlayer, version) || newerVersion("0.1.6", minPlayer)) return false;
  // Replace installed R1/R3/R4 even for an optional scene. Preserve explicit
  // removal across later player releases and never change the desktop choice.
  if (state.active?.files?.some(file => retired.get(file.hash) === id)) return true;
  return !!automatic && !state.automatic?.ids?.includes(id);
}

function compatible(entry, version) {
  return allowed(entry) && (!generation.has(entry.id) || (entry.minPlayer && !newerVersion("0.1.6", entry.minPlayer))) &&
    (!entry.minPlayer || (releaseVersion(version) && !newerVersion(entry.minPlayer, version)));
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
    if (Object.hasOwn(entry, "minPlayer"))
      check(releaseVersion(entry.minPlayer), "最低播放器版本无效");
    if (Object.hasOwn(entry, "autoInstallWith"))
      check(releaseVersion(entry.autoInstallWith) &&
        entry.autoInstallWith === entry.minPlayer, "自动安装版本与最低播放器版本不符");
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
export async function fetchCover(source, cover, version) {
  validCover(cover);
  return verifiedCover(
    await get(source, partName(cover.hash), cover.bytes, version),
    cover,
  );
}
// Receipts live in the same atomic state as the installed library. A later
// removal or rollback must not silently reinstall a declined wallpaper.
function handled(state, version) {
  return state.automatic?.version === version && Array.isArray(state.automatic.ids)
    ? state.automatic.ids : [];
}
function receipt(state, version, id) {
  return { version, ids: [...new Set([...handled(state, version), id])] };
}

export function galleryEntries(release, version = playerVersion, state = {}) {
  const seen = new Set();
  return validSet(release).files.map(({ id, title, revision, hash, bytes, cover, minPlayer, autoInstallWith }) => {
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
      ...(minPlayer && { minPlayer }),
      ...(offer(state, version, id, minPlayer, autoInstallWith) && { autoInstallWith: version }),
    };
  }).filter(entry => compatible(entry, version));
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

async function readRelease(source, state, verifier, version) {
  check(
    typeof source === "string" && source.trim() && source.length <= 4096,
    "需要有效的壁纸源",
  );
  const release = verifyManifest(
    await get(source, "release.json", maxManifest, version),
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
  version = playerVersion,
  dataDir,
  publicKey: pub = trustFile(),
}) {
  const state = (await readState(folderOf(dataDir))) ?? {};
  const { verifier } = await trust(state, pub);
  await migrateChoices(state, folderOf(dataDir), verifier);
  const { release } = await readRelease(source, state, verifier, version);
  return { revision: release.revision, files: galleryEntries(release, version, state) };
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

// Old receipts combined successful automatic installs and explicit removals.
// Resolve IDs from the authenticated packages before the next receipt replaces them.
async function migrateChoices(state, folder, verifier) {
  if (state.choicesVersion === 1) return;
  const prior = new Set(state.declined ?? []);
  const unknown = new Set(state.automatic?.ids ?? []);
  for (const file of state.active?.files ?? []) {
    if (!unknown.size) break;
    const oldId = retired.get(file.hash);
    if (oldId) unknown.delete(oldId);
    else {
      try {
        const pack = await identity(join(folder, objectName(file.hash)), verifier);
        unknown.delete(pack.id);
      } catch { /* A damaged package must not opt the user back in. */ }
    }
  }
  state.declined = [...new Set([...prior, ...unknown])];
  state.choicesVersion = 1;
}

// A local manifest may only contain hash and size. Read the signed identity
// before activating a previous set or a whole subscription.
async function checkEditions(folder, set, verifier) {
  for (const item of validSet(set).files) {
    const meta = await identity(join(folder, objectName(item.hash)), verifier);
    check(allowed({ ...meta, hash: item.hash }), "旧清单含已撤回的壁纸，请安装最新定稿");
    if (item.id !== undefined)
      check(item.id === meta.id && item.revision === meta.revision, "壁纸身份与签名目录不符");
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
    id,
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
  previous: state?.previous?.files?.every(allowed) ? state.previous.revision : null,
  objects: state?.active?.files?.length ?? 0,
  fingerprint: state?.fingerprint ?? null,
});

async function client(command, args, folder, validatePacks, pub, hasBuiltin, {
  progress, version = playerVersion, automatic = false, presets = [],
} = {}) {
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
  if (["remove", "install", "pick", "rollback", "sync"].includes(command))
    await migrateChoices(state, folder, verifier);
  if (command === "remove") {
    const plan = await removalPlan(folder, active, previous, args[0], verifier);
    if (plan.active) await validate(plan.active);
    else await validatePacks([]);
    const result = await commit({
      enabled: false,
      active: plan.active,
      previous: plan.previous,
      automatic: receipt(state, version, plan.id),
      declined: [...new Set([...(state.declined ?? []), plan.id])],
    });
    return { ...result, ...(await reclaim(plan.trash)) };
  }
  if (command === "rollback") {
    check(previous, "没有可回退版本");
    check(previous.files.every(allowed), "旧清单含已撤回的壁纸，请安装最新定稿");
    await transfer(folder, previous, null);
    await checkEditions(folder, previous, verifier);
    await validate(previous);
    return commit({ enabled: false, active: previous, previous: null });
  }
  if (command === "install" || command === "pick") {
    const additions = [];
    let selected, pin, segmented;
    if (command === "pick") {
      const [source, hash, relayParts] = args;
      const remote = await readRelease(source, state, verifier, version);
      selected = galleryEntries(remote.release, version, state).find((x) => x.hash === hash);
      check(selected, "所选壁纸不在当前签名清单中，请重新检查更新");
      if (automatic) {
        // Recheck under the writer lock: a second signed release may have
        // withdrawn the automatic flag between discovery and download.
        check(officialInstall({ source, relayParts, publicKey: pub }) &&
          selected.autoInstallWith === version && selected.id !== "alpine",
          "此壁纸不适用于本次自动安装");
      }
      pin = remote.pin;
      const entry = remote.release.files.find((f) => f.hash === hash);
      if (entry.parts)
        segmented = new Map([[hash, { source, entry, relayParts, version }]]);
      const { bytes } = selected;
      progress?.({ phase: "download", id: selected.id, title: selected.title, total: bytes, done: 0 });
      additions.push({
        item: { hash, bytes },
        meta: selected,
        load: () => streamSource(source, objectName(hash), bytes, false, version),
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
    for (const { meta, item } of additions) {
      check(allowed({ ...meta, hash: item.hash }), "该壁纸已撤回，请安装最新定稿");
      const preset = presets.find(item => item.id === meta.id);
      check(!preset || meta.revision > preset.revision, "同套替换需更高的壁纸版本");
    }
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
            ...(automatic
              ? { automatic: receipt(state, version, selected.id) }
              : { declined: state.declined.filter(id => !additions.some(a => a.meta.id === id)) }),
            ...(!same && { active: set, previous: active }),
          });
    return { ...result, ...counts };
  }
  check(state.enabled && state.source, "请先订阅");
  const { release: set, pin } = await readRelease(
    state.source,
    state,
    verifier,
    version,
  );
  // The whole-feed CLI must never drop local scenes by applying a subset.
  check(set.files.every(entry => compatible(entry, version)), "订阅含需升级播放器的壁纸");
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
  await checkEditions(folder, set, verifier);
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
  version = playerVersion,
  automatic = false,
  presets = [],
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
      { progress, version, automatic, presets },
    ),
  );
}

const arity = {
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
  { version = playerVersion, presets = [] } = {},
) {
  const [command, ...args] = argv;
  check(
    command === "install"
      ? args.length > 0 && args.length <= limit
      : Object.hasOwn(arity, command) && args.length === arity[command],
    "请查阅 community/gallery/README.md 中的单文件命令",
  );
  const folder = folderOf(dataDir);
  const perform = () =>
    client(command, args, folder, validatePacks, pub, hasBuiltin, { version, presets });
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

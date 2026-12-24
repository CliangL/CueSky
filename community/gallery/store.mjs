// This file is also used by the public server. It has no network or publisher dependency.
import { createHash, createPublicKey, verify } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

export const manifestLimit = 4 * 1024 ** 2;
const limit = 48 * 1024 ** 2;
const stateLimit = manifestLimit * 2 + 65536;
export const sha = (data) => createHash("sha256").update(data).digest("hex");
export const signedBytes = (release) =>
  Buffer.from("CueSky Gallery v1\n" + JSON.stringify(release));

export function requireValue(value, message) {
  if (!value) throw Error(message);
}

export function directory(root) {
  requireValue(
    typeof root === "string" && root.trim(),
    "请设置独立的 CUESKY_DATA 数据目录",
  );
  return resolve(root, "gallery-v1");
}

export function objectPath(folder, hash) {
  requireValue(
    typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash),
    "内容摘要不正确",
  );
  return join(folder, "objects", hash);
}

// Paths use portable, canonical URL spellings. An installed pack never supplies
// executable files, arbitrary JSON, server endpoints or HTML.
const names = [
  /^\/(catalog\.json|lake\.png)$/,
  /^\/api\/files\/[a-f0-9]{64}\.(png|jpg|webp|gif)$/,
  /^\/runtime\/map\/[a-f0-9]{64}(\.png|-part6-[0-7]\.bin)$/,
  /^\/runtime\/still\/[a-f0-9]{64}\/[a-zA-Z0-9_-]{1,64}\/(day|twilight|night)(\.webp|-part6-[0-7]\.bin)$/,
  /^\/runtime\/season\/[a-f0-9]{64}\.json$/,
  /^\/runtime\/thumb\/[a-f0-9]{64}\.(png|jpg|webp|gif)\/(960|1600|2560|3840)\.webp$/,
];

// Only valid inside a signed, startup-capable single-scene package.
// Do not grant loose gallery or static-file access to this namespace.
export function isOpeningPath(url) {
  return typeof url === "string" && /^\/runtime\/opening\/[a-f0-9]{64}\.(bin|json)$/.test(url);
}

export function isGalleryPath(url) {
  return typeof url === "string" && names.some((re) => re.test(url));
}

export function indexRelease(release, folder) {
  requireValue(
    release?.schema === 1 &&
      Number.isSafeInteger(release.revision) &&
      release.revision > 0 &&
      Array.isArray(release.files) &&
      release.files.length <= 10000,
    "目录版本或文件数超出范围",
  );
  const seen = new Set(),
    result = new Map();
  let total = 0;
  for (const { url, bytes, sha256 } of release.files) {
    requireValue(
      isGalleryPath(url) && !seen.has(url.toLowerCase()),
      "路径重复或不属于壁纸资源",
    );
    requireValue(
      Number.isSafeInteger(bytes) &&
        bytes > 0 &&
        bytes <= limit &&
        (total += bytes) <= 4 * 1024 ** 3,
      "资源体积超出范围",
    );
    result.set(url, { bytes, sha256, path: objectPath(folder, sha256) });
    seen.add(url.toLowerCase());
  }
  requireValue(
    result.has("/lake.png") && result.has("/catalog.json"),
    "缺少目录或默认壁纸",
  );
  return result;
}

export function publicKey(pem) {
  requireValue(
    typeof pem === "string" && pem.startsWith("-----BEGIN PUBLIC KEY-----"),
    "需要可信的公钥文件",
  );
  const key = createPublicKey(pem);
  requireValue(key.asymmetricKeyType === "ed25519", "需要 Ed25519 公钥");
  return key;
}

export function verified(envelope, pem, folder) {
  const key = publicKey(pem);
  requireValue(
    typeof envelope?.signature === "string" &&
      /^[a-f0-9]{128}$/.test(envelope.signature) &&
      verify(
        null,
        signedBytes(envelope.release),
        key,
        Buffer.from(envelope.signature, "hex"),
      ),
    "订阅签名无效",
  );
  return indexRelease(envelope.release, folder);
}

export async function infoOrNull(name) {
  try {
    return await lstat(name);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

export async function regularBytes(path, max) {
  const stat = await lstat(path);
  requireValue(
    stat.isFile() && stat.size > 0 && stat.size <= max,
    "文件类型或大小不符",
  );
  const data = await readFile(path);
  requireValue(data.byteLength === stat.size, "读取时文件发生变化");
  return data;
}

export async function readState(folder) {
  const file = join(folder, "state.json");
  if (!(await infoOrNull(file))) return null;
  return JSON.parse(await regularBytes(file, stateLimit));
}

// The writer publishes the complete switch by renaming a single state file.
// Do not reread an entire content index or rehash all 4K maps on each request.
let cached;
function stamp(s) {
  return [s.ino, s.size, s.mtimeMs, s.ctimeMs].join("-");
}

async function snapshot(folder) {
  const state = await infoOrNull(join(folder, "state.json"));
  if (!state) return null;
  const token = folder + ":" + stamp(state);
  if (cached?.token === token) return cached;
  requireValue(
    (await lstat(folder)).isDirectory() &&
      (await lstat(join(folder, "objects"))).isDirectory(),
    "订阅目录无效",
  );
  const { active, previous, key } = await readState(folder);
  if (!active) return null;
  const index = verified(active, key, folder);
  // An open tab may still be reading old immutable files during an update.
  // Never answer a mutable catalog or lake request from the previous version.
  if (previous) {
    for (const [url, meta] of verified(previous, key, folder)) {
      if (!index.has(url) && url !== "/catalog.json" && url !== "/lake.png")
        index.set(url, meta);
    }
  }
  cached = { token, index, checked: new Map() };
  return cached;
}

// null = bundled fallback, false = active gallery has no such resource.
// All returned paths point to a content-addressed blob, not the request path.
export async function resolveGallery(dataDir, name) {
  if (!dataDir) return null;
  const state = await snapshot(directory(dataDir));
  if (!state) return null;
  const item = state.index.get("/" + name);
  if (!item) return false;
  const { path, sha256: hash, bytes } = item;
  const file = await lstat(path);
  requireValue(file.isFile() && file.size === bytes, "已装壁纸文件不完整");
  if (state.checked.get(hash) !== stamp(file)) {
    requireValue(
      sha(await regularBytes(path, bytes)) === hash,
      "已装壁纸摘要不符",
    );
    state.checked.set(hash, stamp(file));
  }
  return { path, hash, bytes };
}

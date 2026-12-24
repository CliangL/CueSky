// CueSky pack v1. The encrypted index commits to every ciphertext block in
// order. Signatures authenticate the publisher independently of playback keys.
// File layout: magic | random id | [public playback key] | sealed blocks | sealed index | uint32be
// index size | body hash | Ed25519 signature. Every GCM tag is 16 bytes, including index.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  KeyObject,
  randomBytes,
  sign,
  verify,
} from "node:crypto";
import { open, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import {
  infoOrNull,
  isGalleryPath,
  isOpeningPath,
  publicKey as parsePublicKey,
  regularBytes,
  sha,
  requireValue as check,
} from "./store.mjs";

import { startupPath, startupEntries } from "../startup.mjs";

const magic = Buffer.from([67, 117, 101, 83, 107, 121, 0, 1]);
// Public mode is an anti-casual-copy container, not DRM. The independently
// pinned signing key authenticates all data including the playback key.
const embedded = Buffer.from([67, 117, 101, 83, 107, 121, 0, 2]);
const domain = Buffer.from("CueSky sealed v1\n");
const headerBytes = magic.length + 16;
export const blockSize = 1024 ** 2;
const tagSize = 16;
const trailerSize = 4 + 32 + 64;
const maxIndex = 16 * blockSize;
const maxPayload = 4 * 1024 ** 3;
const hashPattern = /^[a-f0-9]{64}$/;
const validDigest = (value) =>
  typeof value === "string" && hashPattern.test(value);
const isObject = (value) =>
  value && typeof value === "object" && !Array.isArray(value);

function u32(value) {
  const data = Buffer.alloc(4);
  data.writeUInt32BE(value);
  return data;
}

// Each pack gets an independent random key. Counter zero is reserved for
// the encrypted index, then increasing counters across all unique resources.
function nonce(header, ordinal) {
  return Buffer.concat([
    header.subarray(magic.length, magic.length + 8),
    u32(ordinal),
  ]);
}
function encrypt(key, header, ordinal, data) {
  const cipher = createCipheriv("aes-256-gcm", key, nonce(header, ordinal), {
    authTagLength: tagSize,
  });
  cipher.setAAD(header);
  return Buffer.concat([
    cipher.update(data),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}
function decrypt(key, header, ordinal, data) {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    nonce(header, ordinal),
    { authTagLength: tagSize },
  );
  decipher.setAAD(header);
  decipher.setAuthTag(data.subarray(-tagSize));
  try {
    return Buffer.concat([
      decipher.update(data.subarray(0, -tagSize)),
      decipher.final(),
    ]);
  } catch {
    throw Error("播放凭证或内容认证无效");
  }
}

function layout(manifest, headSize) {
  const { catalog, revision, entries } = manifest;
  const startupFormat = Object.hasOwn(manifest,"startupFormat") ? manifest.startupFormat : 0;
  check(!Object.hasOwn(manifest,"startupFormat") || startupFormat === 1, "启动附件版本不支持");
  check(Number.isSafeInteger(revision) && revision > 0, "密封版本无效");
  check(
    isObject(catalog) &&
      Object.keys(catalog).every((k) =>
        ["title", "alpine", "wallpapers"].includes(k),
      ) &&
      Array.isArray(catalog.wallpapers) &&
      (catalog.title === undefined || typeof catalog.title === "string"),
    "壁纸目录无效",
  );
  const builtin = isObject(catalog.alpine) && catalog.wallpapers.length === 0;
  const seasonal =
    !Object.hasOwn(catalog, "alpine") &&
    catalog.wallpapers.length === 1 &&
    isObject(catalog.wallpapers[0]);
  check(builtin || seasonal, "每个密封包仅限一套壁纸");
  check(
    Array.isArray(entries) && entries.length > 0 && entries.length <= 10000,
    "密封包条目数量无效",
  );
  const paths = new Map(),
    objects = new Map(),
    seen = new Set();
  let total = 0,
    offset = headSize,
    count = 0,
    maps = 0,
    originals = 0;
  for (const { url, sha256, bytes } of entries) {
    check(
      (isGalleryPath(url) || (startupFormat === 1 && (startupPath(url) || isOpeningPath(url)))) &&
        url !== "/catalog.json" &&
        !seen.has(url.toLowerCase()),
      "密封资源路径无效",
    );
    check(
      validDigest(sha256) &&
        Number.isSafeInteger(bytes) &&
        bytes > 0 &&
        bytes <= 48 * blockSize &&
        (total += bytes) <= maxPayload,
      "密封资源描述无效",
    );
    if (url.startsWith("/runtime/map/")) maps++;
    if (url.startsWith("/api/files/")) originals++;
    if (builtin)
      check(
        url === "/lake.png" || url.startsWith("/runtime/map/") || startupPath(url) || isOpeningPath(url),
        "内置场景夹带其他壁纸",
      );
    let resource = objects.get(sha256);
    if (!resource) {
      resource = { url, bytes, sha256, offset, start: count };
      const blocks = Math.ceil(bytes / blockSize);
      offset += bytes + blocks * tagSize;
      count += blocks;
      objects.set(sha256, resource);
    }
    check(resource.bytes === bytes, "相同内容长度冲突");
    paths.set(url, resource);
    seen.add(url.toLowerCase());
  }
  check(
    maps > 0 &&
      (builtin
        ? paths.has("/lake.png")
        : !paths.has("/lake.png") && originals === 1),
    "单套壁纸资源不完整",
  );
  startupEntries(startupFormat, paths);
  return { paths, objects, offset, count, startupFormat };
}

async function writeBytes(handle, buffer) {
  let saved = 0;
  while (saved < buffer.length) {
    const { bytesWritten } = await handle.write(
      buffer,
      saved,
      buffer.length - saved,
    );
    check(bytesWritten > 0, "写入密封包时中断");
    saved += bytesWritten;
  }
}
async function readBytes(handle, offset, length) {
  const buffer = Buffer.alloc(length);
  let received = 0;
  while (received < length) {
    const { bytesRead } = await handle.read(
      buffer,
      received,
      length - received,
      offset + received,
    );
    check(bytesRead > 0, "密封包被截断");
    received += bytesRead;
  }
  return buffer;
}

export async function seal({
  files,
  catalog,
  output,
  credential,
  privateKey,
  revision,
}) {
  check(
    files instanceof Map &&
      typeof output === "string" &&
      output.endsWith(".cuesky") &&
      (credential === undefined || resolve(output) !== resolve(credential)),
    "需要独立的 .cuesky 文件",
  );
  const entries = [];
  for (const [url, { bytes, sha256, path }] of files) {
    if (url === "/catalog.json") {
      const data = await regularBytes(path, maxIndex);
      check(
        data.length === bytes &&
          sha(data) === sha256 &&
          JSON.stringify(JSON.parse(data)) === JSON.stringify(catalog),
        "目录与输入不符",
      );
    } else entries.push({ url, bytes, sha256 });
  }
  entries.sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
  const manifest = { catalog, revision, entries, blocks: [] };
  const portable = credential === undefined;
  const { objects, offset } = layout(
    manifest,
    headerBytes + (portable ? 32 : 0),
  );
  const signingKey = createPrivateKey(await regularBytes(privateKey, 8192));
  check(signingKey.asymmetricKeyType === "ed25519", "发行密钥类型错误");
  const key = randomBytes(32);
  const header = portable
    ? Buffer.concat([embedded, randomBytes(16), key])
    : Buffer.concat([magic, randomBytes(16)]);
  let packageCreated = false,
    credentialCreated = false;
  try {
    const target = await open(output, "wx", 0o600);
    packageCreated = true;
    try {
      await writeBytes(target, header);
      const checksum = createHash("sha256");
      for (const { url, sha256, bytes } of objects.values()) {
        const data = await regularBytes(files.get(url).path, bytes);
        check(
          data.length === bytes && sha(data) === sha256,
          "封装时源文件已变化",
        );
        for (let i = 0; i < bytes; i += blockSize) {
          const encrypted = encrypt(
            key,
            header,
            manifest.blocks.length + 1,
            data.subarray(i, i + blockSize),
          );
          manifest.blocks.push(sha(encrypted));
          checksum.update(encrypted);
          await writeBytes(target, encrypted);
        }
      }
      const encoded = Buffer.from(JSON.stringify(manifest));
      check(encoded.length + tagSize <= maxIndex, "密封索引过大");
      const index = encrypt(key, header, 0, encoded);
      const length = Buffer.concat([u32(index.length), checksum.digest()]);
      const signature = sign(
        null,
        Buffer.concat([domain, header, index, length]),
        signingKey,
      );
      await writeBytes(target, Buffer.concat([index, length, signature]));
      await target.sync();
      check(
        (await target.stat()).size === offset + index.length + trailerSize,
        "封装长度不符",
      );
    } finally {
      await target.close();
    }
    if (!portable) {
      const out = await open(credential, "wx", 0o600);
      credentialCreated = true;
      try {
        await out.chmod(0o600);
        await writeBytes(out, key);
        await out.sync();
      } finally {
        await out.close();
      }
    }
    return {
      revision,
      objects: objects.size,
      bytes: (await infoOrNull(output)).size,
    };
  } catch (error) {
    if (packageCreated) await unlink(output).catch(() => {});
    if (credentialCreated) await unlink(credential).catch(() => {});
    throw error;
  } finally {
    key.fill(0);
    header.fill(0);
  }
}

async function readEnvelope(input, verifier) {
  const { size } = await input.stat();
  check(
    size > headerBytes + trailerSize + tagSize &&
      size <= maxPayload + maxIndex + blockSize,
    "密封包总长度不符",
  );
  const format = await readBytes(input, 0, magic.length);
  const portable = format.equals(embedded);
  check(portable || format.equals(magic), "未知密封包格式或版本");
  const header = await readBytes(input, 0, headerBytes + (portable ? 32 : 0));
  const trailer = await readBytes(input, size - trailerSize, trailerSize);
  const length = trailer.readUInt32BE(0),
    indexOffset = size - trailerSize - length;
  check(
    length > tagSize && length <= maxIndex && indexOffset > header.length,
    "密封索引长度无效",
  );
  const index = await readBytes(input, indexOffset, length);
  check(
    verify(
      null,
      Buffer.concat([domain, header, index, trailer.subarray(0, 36)]),
      verifier,
      trailer.subarray(36),
    ),
    "发行签名无效",
  );

  return { header, index, indexOffset, bodyHash: trailer.subarray(4, 36) };
}

// No credentials are needed at the feed host. Attest that all bytes are from
// the trusted publisher before allowing opaque content into a signed feed.
export async function inspectSealed(file, verifier) {
  const input = await open(file, "r");
  try {
    const { indexOffset, bodyHash, header } = await readEnvelope(
      input,
      verifier,
    );
    const checksum = createHash("sha256");
    for (let pos = header.length; pos < indexOffset; pos += blockSize)
      checksum.update(
        await readBytes(input, pos, Math.min(blockSize, indexOffset - pos)),
      );
    check(checksum.digest().equals(bodyHash), "密封包内容摘要不符");
    return { portable: header.length > headerBytes };
  } finally {
    await input.close();
  }
}

// Verify the signed index before parsing. Read only the authenticated blocks
// intersecting an inclusive byte range. For installation, call verifyAll()
// first to ensure every block is present, intact and decryptable.
export async function openSealed({ file, credential, publicKey }) {
  // The publisher can supply the public key derived in memory from its signer.
  const verifier =
    publicKey instanceof KeyObject
      ? publicKey
      : parsePublicKey((await regularBytes(publicKey, 8192)).toString());
  check(
    verifier.type === "public" && verifier.asymmetricKeyType === "ed25519",
    "需要 Ed25519 发行公钥",
  );
  check((await infoOrNull(file))?.isFile(), "需要本地密封包文件");
  const input = await open(file, "r");
  let key,
    closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    key?.fill(0);
    await input.close();
  }
  try {
    const { header, index, indexOffset } = await readEnvelope(input, verifier);
    if (header.length > headerBytes) key = header.subarray(headerBytes);
    else {
      check(credential, "此密封包需独立播放凭证");
      key = await regularBytes(credential, 32);
    }
    check(key.length === 32, "播放凭证长度错误");
    const manifest = JSON.parse(decrypt(key, header, 0, index));
    const { catalog, revision, blocks } = manifest;
    const { paths, objects, offset, count, startupFormat } = layout(manifest, header.length);
    check(
      offset === indexOffset &&
        Array.isArray(blocks) &&
        blocks.length === count &&
        blocks.every(validDigest),
      "密封块位置或数量错误",
    );
    async function block(resource, n) {
      check(!closed, "密封包已关闭");
      const pos = resource.offset + n * (blockSize + tagSize);
      const size =
        Math.min(blockSize, resource.bytes - n * blockSize) + tagSize;
      const data = await readBytes(input, pos, size);
      check(
        !closed && sha(data) === blocks[resource.start + n],
        "密封数据块摘要错误",
      );
      return decrypt(key, header, resource.start + n + 1, data);
    }
    async function read(url, start = 0, end) {
      const resource = paths.get(url);
      check(resource, "未登记的壁纸资源");
      if (end === undefined) end = resource.bytes - 1;
      check(
        Number.isSafeInteger(start) &&
          Number.isSafeInteger(end) &&
          start >= 0 &&
          end >= start &&
          end < resource.bytes,
        "密封读取范围错误",
      );
      const out = Buffer.alloc(end - start + 1);
      for (
        let n = Math.floor(start / blockSize);
        n <= Math.floor(end / blockSize);
        n++
      ) {
        const bytes = await block(resource, n);
        const position = n * blockSize;
        bytes.copy(
          out,
          Math.max(0, position - start),
          Math.max(0, start - position),
          Math.min(bytes.length, end - position + 1),
        );
      }
      return out;
    }
    async function verifyAll() {
      for (const resource of objects.values()) {
        const hasher = createHash("sha256");
        for (let i = 0; i < Math.ceil(resource.bytes / blockSize); i++)
          hasher.update(await block(resource, i));
        check(hasher.digest("hex") === resource.sha256, "密封资源校验失败");
      }
    }
    const files = new Map(
      [...paths].map(([url, { sha256, bytes }]) => [url, { bytes, sha256 }]),
    );
    return { catalog, revision, files, read, verifyAll, close, startupFormat };
  } catch (error) {
    await close();
    throw error;
  }
}

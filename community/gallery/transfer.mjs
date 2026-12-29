// The caller verifies the signed manifest and holds the sealed-v1 update lock.
// One private staging file is enough. Its length is never proof of progress.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, readdir, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { streamSource, officialCenter, githubRelease } from "./sources.mjs";
import { infoOrNull, requireValue as check, sha } from "./store.mjs";

export const partBytes = 16 * 1024 ** 2;
const maxBytes = 4 * 1024 ** 3 + 17 * 1024 ** 2;
const isHash = (hash) =>
  typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash);

export function partName(hash) {
  check(isHash(hash), "分片摘要无效");
  return "parts/" + hash + ".bin";
}

export function validateParts(entry) {
  check(
    Number.isSafeInteger(entry?.bytes) &&
      entry.bytes > 0 &&
      entry.bytes <= maxBytes &&
      Array.isArray(entry.parts) &&
      entry.parts.length === Math.ceil(entry.bytes / partBytes),
    "分片目录数量或长度无效",
  );
  for (const hash of entry.parts) check(isHash(hash), "分片摘要无效");
}

function regular(stat) {
  check(stat?.isFile() && stat.nlink === 1, "壁纸下载路径不是独立文件");
  return stat;
}

async function openExisting(path, prior, writable = false) {
  regular(prior);
  const file = await open(
    path,
    (writable ? constants.O_RDWR : constants.O_RDONLY) |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0),
  );
  try {
    const stat = regular(await file.stat());
    check(
      stat.dev === prior.dev && stat.ino === prior.ino,
      "壁纸下载文件已变化",
    );
    return file;
  } catch (err) {
    await file.close();
    throw err;
  }
}

async function at(file, buffer, start, write = false) {
  let n = 0;
  while (n < buffer.length) {
    const size = buffer.length - n;
    const step = write
      ? (await file.write(buffer, n, size, start + n)).bytesWritten
      : (await file.read(buffer, n, size, start + n)).bytesRead;
    check(step, "分片读写不完整");
    n += step;
  }
}

async function matches(file, entry, scratch) {
  const stat = regular(await file.stat());
  if (stat.size !== entry.bytes) return false;
  const hash = createHash("sha256");
  for (let start = 0; start < stat.size; start += partBytes) {
    const part = scratch.subarray(0, stat.size - start);
    await at(file, part, start);
    hash.update(part);
  }
  return hash.digest("hex") === entry.hash;
}

async function fetchPart(source, hash, part, relayParts, report, version) {
  let size = 0;
  for await (const chunk of streamSource(
    source,
    partName(hash),
    part.length,
    relayParts,
    version,
  )) {
    check(size + chunk.length <= part.length, "分片过大");
    part.set(chunk, size);
    size += chunk.length;
    report(size);
  }
  check(size === part.length && sha(part) === hash, "分片长度或摘要不符");
}

async function staging(folder, path) {
  for (const name of await readdir(folder)) {
    const other = join(folder, name);
    if (other !== path && /^\.partial-[a-f0-9]{64}$/.test(name)) {
      regular(await infoOrNull(other));
      await unlink(other);
    }
  }
  const old = await infoOrNull(path);
  return old ? openExisting(path, old, true) : open(path, "wx+", 0o600);
}

export async function downloadParts({
  folder,
  source,
  entry,
  relayParts = false,
  version,
  progress,
}) {
  validateParts(entry);
  check(isHash(entry.hash), "壁纸摘要无效");
  const objects = join(folder, "objects");
  check(
    (await infoOrNull(folder))?.isDirectory() &&
      (await infoOrNull(objects))?.isDirectory(),
    "壁纸下载目录无效",
  );
  const target = join(objects, entry.hash + ".cuesky");
  const path = join(folder, ".partial-" + entry.hash);
  const scratch = Buffer.allocUnsafe(Math.min(partBytes, entry.bytes));
  const old = await infoOrNull(target);
  if (old) {
    const stored = await openExisting(target, old);
    try {
      if (await matches(stored, entry, scratch)) {
        progress?.(entry.bytes);
        return { received: 0, reused: entry.bytes, resumed: 0 };
      }
    } finally {
      await stored.close();
    }
  }

  const stage = await staging(folder, path);
  let received = 0,
    resumed = 0;
  try {
    const { size } = regular(await stage.stat());
    check(size <= entry.bytes, "断点文件过大");
    const offsets = new Map();
    for (const [i, hash] of entry.parts.entries()) {
      const start = i * partBytes;
      const part = scratch.subarray(0, entry.bytes - start);
      // Retries replace the same part, never add the failed attempt twice.
      const report = size => progress?.(start + size);
      if (start + part.length <= size) {
        await at(stage, part, start);
        if (sha(part) === hash) {
          resumed += part.length;
          report(part.length);
          offsets.set(hash, start);
          continue;
        }
      }

      // Wait for a complete, valid part before touching its slot. An interrupted
      // repair must leave valid later chunks available for the next attempt.
      if (offsets.has(hash)) {
        await at(stage, part, offsets.get(hash));
        check(sha(part) === hash, "本地分片内容已变化");
      } else {
        try {
          try {
            await fetchPart(source, hash, part, relayParts, report, version);
          } catch (err) {
            // A response can stall after HTTP 200. Discard the partial buffer
            // and read the same immutable part once with a fresh deadline.
            if (!relayParts || source !== officialCenter + "wallpapers/" ||
                !(err?.name === "TimeoutError" ||
                  ["UND_ERR_SOCKET", "UND_ERR_BODY_TIMEOUT", "ECONNRESET"].includes(err?.cause?.code)))
              throw err;
            await fetchPart(source, hash, part, relayParts, report, version);
          }
        } catch (error) {
          // Only signed, immutable gallery-v1 parts have a known secondary origin.
          // Never override withdrawal (404), an integrity failure or a custom feed.
          if (!relayParts || source !== officialCenter + "wallpapers/" ||
              entry.minPlayer || entry.revision !== 1 || !error?.retryAtMirror) throw error;
          await fetchPart(githubRelease, hash, part, false, report);
        }
        received += part.length;
      }
      await at(stage, part, start, true);
      report(part.length);
      offsets.set(hash, start);
    }
    await stage.sync();
    check(await matches(stage, entry, scratch), "壁纸长度或摘要不符");
    const actual = regular(await infoOrNull(path));
    const held = regular(await stage.stat());
    check(actual.dev === held.dev && actual.ino === held.ino, "断点文件已变化");
  } finally {
    await stage.close();
  }
  await rename(path, target);
  return { received, reused: entry.bytes - received, resumed };
}

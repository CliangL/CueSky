import { activeRevision, localAsset } from "../wallpaperCache.js";
import { checkImageBytes } from "./assets.js";
import { appPath } from "../appPath.js";

const limit = 1024 ** 2 - 65536;
function requireValid(ok) {
  if (!ok) throw Error("Invalid opening");
}
function bound(bytes) {
  return Number.isSafeInteger(bytes) && bytes > 0 && bytes <= limit;
}
const digest = /^[a-f0-9]{64}$/;
async function exact(stream, length, signal) {
  requireValid(bound(length));
  const result = new Uint8Array(length),
    reader = stream.getReader();
  let offset = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      result.set(value, offset);
      offset += value.length;
    }
    requireValid(offset === length);
    return result;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
export async function decodeOpening(bytes, ref, map, photo, phase, signal) {
  requireValid(
    bound(ref.bytes) &&
      bound(ref.raw) &&
      ref.photo === photo &&
      ref.phase === phase &&
      ["day", "twilight", "night"].includes(phase) &&
      digest.test(ref.binding),
  );
  await checkImageBytes(ref, bytes, signal);
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  const raw = await exact(stream, ref.raw, signal);
  const end = raw.indexOf(10);
  requireValid(end > 0 && end < 2048);
  const h = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(raw.subarray(0, end)),
  );
  const { scene, width, height } = h;
  requireValid(
    h.v === 1 &&
      h.photo === photo &&
      h.phase === phase &&
      scene.source === map.hash &&
      scene.id === map.manifest.id &&
      scene.revision === map.revision &&
      scene.seasonId === (map.seasonId ?? null) &&
      scene.binding === ref.binding &&
      scene.width === map.width &&
      scene.height === map.height &&
      scene.coordinates === map.manifest.coordinates &&
      width === Math.min(1920, map.width) &&
      height === Math.round((map.height * width) / map.width) &&
      (map.seasonId
        ? !!photo && digest.test(h.base)
        : photo === null && phase === "day" && h.base === map.hash),
  );
  const size = 32 + Math.ceil(map.width / 4) * Math.ceil(map.height / 4);
  const body = raw.subarray(end + 1, end + 1 + size);
  await checkImageBytes({ hash: h.grid, bytes: size }, body, signal);
  for (let i = 0; i < 32; i++)
    requireValid(
      body[i] === parseInt(scene.binding.slice(2 * i, 2 * i + 2), 16),
    );
  const cells = body.subarray(32);
  const { water, sky, river: flow } = map.manifest.capabilities;
  for (const v of cells)
    requireValid(v === 0 || (v === 1 && sky) || (v === 2 && water));
  let start = end + 1 + size,
    river;
  if (h.current !== null) {
    const spec = map.resources.maps.river;
    requireValid(flow && spec.hash === h.current);
    river = raw.subarray(start, start + spec.bytes);
    await checkImageBytes(spec, river, signal);
    start += spec.bytes;
  } else requireValid(!flow || !cells.includes(2));
  const plate = raw.subarray(start);
  // The producer emits one opaque, lossily encoded WebP (VP8, not
  // animated or extended). Reject a size mismatch before bitmap allocation.
  requireValid(plate.length > 30);
  const view = new DataView(plate.buffer, plate.byteOffset, plate.length);
  requireValid(
    view.getUint32(0) === 0x52494646 &&
      view.getUint32(4, true) === plate.length - 8 &&
      view.getUint32(8) === 0x57454250 &&
      view.getUint32(12) === 0x56503820 &&
      Math.ceil(view.getUint32(16, true) / 2) * 2 === plate.length - 20 &&
      (view.getUint32(22) & 0xffffff) === 0x9d012a &&
      view.getUint16(26, true) === width &&
      view.getUint16(28, true) === height,
  );
  return { cells, river, plate, width, height, base: h.base };
}
export async function fetchOpening(ref, map, photo, phase, signal) {
  requireValid(digest.test(ref.hash) && bound(ref.bytes) && bound(ref.raw));
  const verify = data => decodeOpening(data, ref, map, photo, phase, signal);
  const read = shared => readOpening(ref, shared);
  return activeRevision(map.revision)
    ? localAsset(ref, signal, verify, read)
    : verify(await read(signal));
}

async function readOpening(ref, signal) {
  const response = await fetch(
    appPath("/runtime/opening/" + ref.hash + ".bin"),
    {
      signal,
      priority: "high",
      mode: "same-origin",
      redirect: "error",
      credentials: "same-origin",
    },
  );
  requireValid(response.status === 200);
  return exact(response.body, ref.bytes, signal);
}

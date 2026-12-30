import { sha256 } from "@noble/hashes/sha2.js";
import { withOrderedDepth } from "./photo-surfaces/sightline.js";
import { winterNeeded } from "./winter.js";
import { bitmapSupport, mapPixels } from "./mapPixels.js";
import { mapDescriptors, mapParts } from "../../sky/maps.js";
import { checkPacket } from "../../sky/manifest.js";
import { mapPartPath } from "../appPath.js";
import { cachedMap, localAsset } from "../wallpaperCache.js";

const idleMs = 45_000;
const parallel = 2;
const pending = new Map();
const waiting = [];
let active = 0;

export function planMapLoads(resources, registration) {
  // Validate each role before combining equal transfers. Aliases still count
  // separately towards the decoded pixel and file limits.
  const maps = mapDescriptors(resources, registration);
  const unique = new Map();
  for (const [slot, { hash, width, height, bytes }] of Object.entries(maps)) {
    const existing = pending.get(hash)?.spec;
    if (
      existing &&
      (width !== existing.width ||
        height !== existing.height ||
        bytes !== existing.bytes ||
        existing.names.includes("river") !== (slot === "river"))
    )
      throw Error("相同贴图的规格不一致");
    if (!unique.has(hash))
      unique.set(hash, { hash, width, height, bytes, names: [] });
    unique.get(hash).names.push(slot);
  }
  return [...unique.values()];
}

// Per season player, never shared between logins or persisted. Keep at most
// one partial compressed part (less than 6 MiB), not the full backing array.
export function interruptedPart() {
  let prefix, timer;
  let closed = false;
  function clear() {
    clearTimeout(timer);
    prefix = undefined;
  }
  return {
    close() {
      closed = true;
      clear();
    },
    remember(key, bytes) {
      if (closed) return;
      clear();
      prefix = { key, bytes: bytes.slice(), expires: Date.now() + 90000 };
      timer = setTimeout(clear, 90000);
    },
    copy(key, target) {
      if (prefix?.key !== key || Date.now() >= prefix.expires) return 0;
      const { bytes } = prefix;
      target.set(bytes);
      clear();
      return bytes.length;
    },
  };
}

async function readPart(path, part, bytes, signal, cursor, progress) {
  const saved = cursor.offset;
  const res = await fetch(mapPartPath(path, part), {
    method: "GET",
    mode: "same-origin",
    credentials: "same-origin",
    redirect: "error",
    // The tail belongs only to this transfer. Never cache it as a full map.
    cache: saved ? "no-store" : "default",
    signal,
    headers: {
      Accept: part.type,
      ...(saved && { Range: "bytes=" + saved + "-" }),
      ...(saved && cursor.tag && { "If-Range": cursor.tag }),
    },
  });
  // Origins without Range support return a whole 200. Do not append it to
  // the prefix. The caller authenticates the entire assembled PNG in all cases.
  const partial = res.status === 206 && saved > 0;
  const tag = res.headers.get("etag");
  const range = res.headers.get("content-range");
  // Content-Length describes the wire representation, not a decoded body.
  const encoding = res.headers.get("content-encoding");
  const length =
    encoding && encoding !== "identity"
      ? null
      : res.headers.get("content-length");
  if (
    (res.status !== 200 && !partial) ||
    range !==
      (partial ? `bytes ${saved}-${bytes.length - 1}/${bytes.length}` : null) ||
    (partial && encoding && encoding !== "identity") ||
    (partial && cursor.tag && tag !== cursor.tag) ||
    res.redirected ||
    !res.body ||
    res.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
      part.type ||
    (length !== null &&
      Number(length) !== bytes.byteLength - (partial ? saved : 0))
  ) {
    res.body?.cancel().catch(() => {});
    throw Object.assign(Error("场景贴图响应无效"), { status: res.status });
  }
  if (!partial) cursor.offset = 0;
  cursor.tag = /^"[a-f0-9]{64}"$/.test(tag) ? tag : null;
  // Never buffer an unbounded body, even with a missing Content-Length.
  const reader = res.body.getReader();
  const cancel = () => reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      if (!value.byteLength) continue;
      if (cursor.offset + value.byteLength > bytes.length)
        throw Error("场景贴图过大");
      bytes.set(value, cursor.offset);
      cursor.offset += value.byteLength;
      progress();
    }
    signal.throwIfAborted();
    if (cursor.offset !== bytes.length)
      throw new DOMException("场景贴图不完整", "NetworkError");
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
  signal.throwIfAborted();
}

// Retry only this shared transfer once. Authentication, byte validation and
// image decoding failures must never cause a second fetch of the package.
export async function download(
  spec,
  signal,
  resume,
  path = "/api/scene-map/" + spec.hash,
) {
  signal.throwIfAborted();
  if (path === "/api/scene-map/" + spec.hash && cachedMap(spec.hash))
    return localAsset(spec, signal, data => checkImageBytes(spec, data, signal),
      shared => transferMap(spec, shared, resume, path));
  return checkImageBytes(spec, await transferMap(spec, signal, resume, path), signal);
}

async function transferMap(spec, signal, resume, path) {
  const parts = mapParts(spec.bytes);
  const bytes = new Uint8Array(spec.bytes);
  // Prefix bytes live in the final array. Only the cursor is retained across
  // a retry, so ordinary (unpartitioned) maps can resume without another copy.
  const cursor = { offset: 0, tag: null };
  let next = 0;
  async function attempt() {
    signal.throwIfAborted();
    const controller = new AbortController();
    const cancel = () => controller.abort(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
    let timer;
    const stalled = () =>
      controller.abort(new DOMException("场景贴图超时", "TimeoutError"));
    function progress() {
      clearTimeout(timer);
      timer = setTimeout(stalled, idleMs);
    }
    try {
      // A transient failure on part N must not restart parts 0..N-1.
      for (; next < parts.length; next++) {
        controller.signal.throwIfAborted();
        const part = parts[next];
        const buffer = bytes.subarray(part.start, part.end + 1);
        const key = path + part.query + ":" + buffer.length;
        if (cursor.offset === 0 && part.query && resume)
          cursor.offset = resume.copy(key, buffer);
        progress();
        try {
          await readPart(
            path,
            part,
            buffer,
            controller.signal,
            cursor,
            progress,
          );
        } catch (error) {
          // Preserve the season player's existing explicit switch-back path.
          if (
            signal.aborted &&
            part.query &&
            cursor.offset &&
            cursor.offset < buffer.length
          )
            resume?.remember(key, buffer.subarray(0, cursor.offset));
          // Never request a range starting past the end after a late failure.
          if (cursor.offset === buffer.length) cursor.offset = 0;
          throw error;
        }
        cursor.offset = 0;
        cursor.tag = null;
      }
    } catch (error) {
      // Some stream readers report AbortError even for our timed abort.
      controller.signal.throwIfAborted();
      throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
    }
  }
  try {
    await attempt();
  } catch (error) {
    signal.throwIfAborted();
    if (
      !(error instanceof TypeError) &&
      error.name !== "TimeoutError" &&
      error.name !== "NetworkError" &&
      ![408, 500, 502, 503, 504].includes(error.status)
    )
      throw error;
    await new Promise((resolve) => {
      const timer = setTimeout(done, 400);
      function done() {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      }
      signal.addEventListener("abort", done, { once: true });
    });
    await attempt();
  }
  return bytes;
}

export async function checkImageBytes(spec, bytes, signal) {
  signal.throwIfAborted();
  if (bytes.byteLength !== spec.bytes) throw Error("场景贴图大小不符");
  // WebCrypto is unavailable on plain HTTP NAS origins. Verify the same
  // bytes against the signed manifest regardless of the page's origin.
  const subtle = globalThis.crypto?.subtle;
  const digest = subtle
    ? new Uint8Array(await subtle.digest("SHA-256", bytes))
    : sha256(bytes);
  signal.throwIfAborted();
  const hash = Array.from(digest, (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
  if (spec.hash !== hash) throw Error("场景贴图校验失败");
  return bytes;
}

// Inspect IHDR before allocating any pixels. Keep the original compressed
// samples and CRCs, omitting colour profiles, EXIF orientation and metadata.
export function mapPngParts(data, spec) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u32 = (i) => view.getUint32(i);
  if (
    u32(0) !== 0x89504e47 ||
    u32(4) !== 0x0d0a1a0a ||
    u32(8) !== 13 ||
    u32(12) !== 0x49484452 ||
    u32(16) !== spec.width ||
    u32(20) !== spec.height ||
    data[24] !== 8 ||
    ![2, 6].includes(data[25]) ||
    (spec.names.includes("river") && data[25] !== 6) ||
    data[26] !== 0 ||
    data[27] !== 0 ||
    data[28] > 1
  )
    throw Error("需要尺寸匹配的 8 位 RGB 或 RGBA PNG");
  const parts = [data.subarray(0, 33)];
  let at = 33;
  while (at + 12 <= data.length && parts.length <= 8192) {
    const end = at + 12 + u32(at);
    if (end > data.length) break;
    const kind = String.fromCharCode(...data.subarray(at + 4, at + 8));
    if (kind === "IEND") {
      if (end !== data.length || end !== at + 12 || parts.length === 1) break;
      parts.push(data.subarray(at));
      return parts;
    }
    if (kind === "IDAT") parts.push(data.subarray(at, end));
    else if (
      kind === "acTL" ||
      kind === "tRNS" ||
      (kind !== "PLTE" && !(data[at + 4] & 32))
    )
      break;
    at = end;
  }
  throw Error("场景贴图 PNG 结构无效");
}

async function decode(spec, signal, support) {
  const [data, native] = await Promise.all([download(spec, signal), support]);
  signal.throwIfAborted();
  const bitmap = await mapPixels(mapPngParts(data, spec), spec, signal, native);
  if (
    signal.aborted ||
    bitmap.width !== spec.width ||
    bitmap.height !== spec.height
  ) {
    bitmap.close();
    signal.throwIfAborted();
    throw Error("场景贴图解码尺寸不匹配");
  }
  return bitmap;
}

// Bound both network and decode work across rapid wallpaper changes.
function pump() {
  while (active < parallel && waiting.length) {
    const job = waiting.shift();
    active++;
    decode(job.spec, job.controller.signal, job.support)
      .then((bitmap) => {
        if (!job.users) bitmap.close();
        else job.bitmap = bitmap;
        job.resolve(bitmap);
      }, job.reject)
      .finally(() => {
        active--;
        if (pending.get(job.spec.hash) === job) pending.delete(job.spec.hash);
        pump();
      });
  }
}

function acquire(spec, support) {
  const shared = pending.get(spec.hash);
  if (shared) {
    shared.users++;
    return shared;
  }
  const job = { spec, support, controller: new AbortController(), users: 1 };
  job.ready = new Promise((resolve, reject) =>
    Object.assign(job, { resolve, reject }),
  );
  pending.set(spec.hash, job);
  waiting.push(job);
  pump();
  return job;
}

function release(job) {
  if (--job.users) return;
  if (pending.get(job.spec.hash) === job) pending.delete(job.spec.hash);
  if (job.bitmap) return job.bitmap.close();
  job.controller.abort();
  const i = waiting.indexOf(job);
  if (i >= 0) {
    waiting.splice(i, 1);
    job.reject(job.controller.signal.reason);
  }
}

// A later cold spell borrows the same bounded, authenticated decoder as
// startup. Never retain decoded CPU bytes once the GL upload has finished.
function winterRequest(spec, support) {
  return async (signal) => {
    signal.throwIfAborted();
    const current = pending.get(spec.hash)?.spec;
    if (current && (current.width !== spec.width || current.height !== spec.height ||
        current.bytes !== spec.bytes || current.names.includes("river")))
      throw Error("Conflicting winter descriptor");
    const job = acquire(spec, support);
    const stop = () => release(job);
    signal.addEventListener("abort", stop, { once: true });
    try {
      const bitmap = await job.ready;
      signal.throwIfAborted();
      return { bitmap, close: stop };
    } catch (error) {
      if (!signal.aborted) stop();
      throw error;
    } finally {
      signal.removeEventListener("abort", stop);
    }
  };
}

// Keep the current scene bound until every map has arrived. The new GPU
// takes each texture exactly once, or close() drops it on cancellation.
function stageTexture(gl, bitmap) {
  const tx = gl.TEXTURE_2D;
  const previous = gl.getParameter(gl.TEXTURE_BINDING_2D);
  let texture = gl.createTexture();
  if (!texture) throw Error("Insufficient graphics resources");
  const { width, height } = bitmap;
  try {
    gl.bindTexture(tx, texture);
    for (const mode of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(tx, mode, gl.CLAMP_TO_EDGE);
    gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(tx, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (bitmap.pixels)
      gl.texImage2D(
        tx,
        0,
        gl.RGBA,
        width,
        height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        bitmap.pixels,
      );
    else gl.texImage2D(tx, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    if (gl.getError() !== gl.NO_ERROR || gl.isContextLost())
      throw Error("Could not upload scene map");
  } catch (error) {
    gl.deleteTexture(texture);
    throw error;
  } finally {
    gl.bindTexture(tx, previous);
  }
  return {
    width,
    height,
    takeTexture(context) {
      if (context !== gl || !texture) throw Error("Invalid scene map transfer");
      const result = texture;
      texture = null;
      return result;
    },
    discard() {
      if (texture) gl.deleteTexture(texture);
      texture = null;
    },
  };
}

// A manifest is atomic. A bad map must not mix scenes or leave half a set
// resident. After upload, release the set via close(), not individual maps.
export async function loadMaps(resources, { signal, gl } = {}) {
  signal?.throwIfAborted();
  const registration = resources?.registration;
  const river =
    resources?.maps?.river ||
    registration?.water ||
    registration?.manifest?.capabilities?.river;
  if (
    river ||
    registration?.smoke ||
    registration?.manifest?.capabilities?.smoke
  ) {
    // A texture-only call cannot opt in. The viewport can narrow the cloud
    // profile, but it cannot swap a single layer from another revision.
    const expected = registration?.resources?.maps;
    if (
      (river &&
        (registration?.manifest?.capabilities?.river !== true ||
          !resources?.maps?.river ||
          !expected?.river)) ||
      !expected ||
      !resources?.maps ||
      Object.keys(expected).length !== Object.keys(resources.maps).length ||
      Object.entries(expected).some(
        ([role, spec]) =>
          spec?.hash !== resources.maps[role]?.hash ||
          spec?.bytes !== resources.maps[role]?.bytes,
      )
    )
      throw Error(
        river
          ? "Missing registered river data"
          : "Missing registered smoke data",
      );
    checkPacket(registration);
  }
  // Validate the complete descriptor set (including the deferred role)
  // before splitting. A hash shared with an essential role still loads once.
  const specs = planMapLoads(resources, registration);
  const support = bitmapSupport(gl);
  const demand = resources.demand;
  let winterSource;
  if (registration?.manifest?.version === 1 && demand?.flags?.winterAtlas &&
      registration.manifest.capabilities?.winter && resources.maps.winter) {
    const index = specs.findIndex((spec) => spec.names.includes("winter"));
    const spec = specs[index];
    winterSource = winterRequest({ ...spec, names: ["winter"] }, support);
    if (demand.climate && !winterNeeded(demand.climate, demand.weather)) {
      spec.names = spec.names.filter((role) => role !== "winter");
      if (!spec.names.length) specs.splice(index, 1);
    }
  }
  const depthSource = resources.particleDepthSource;
  // Retain one byte of elevation per upright surface sample for the
  // registered river. Drop CPU surface bytes after the usual upload.
  const heights = resources.maps.river && resources.riverHeightSource;
  const jobs = specs.map((spec) =>
    acquire(
      spec,
      (depthSource && spec.names.includes("depth")) ||
        (heights && spec.names.includes("surface")) ? false : support,
    ),
  );
  let occlusion, rangePatch, riverHeight;
  const relief = heights && specs.findIndex(spec => spec.names.includes("surface"));
  function retainDepth(i, bitmap) {
    // Borrow the same decoded bytes before staging drops its CPU copy.
    // RGB images and already shared native bitmaps keep the GPU sampler.
    if (depthSource && specs[i].names.includes("depth") && bitmap.pixels)
      occlusion = depthSource(bitmap.pixels);
  }
  const stage = gl && resources.maps.river;
  const maps = {};
  function close() {
    for (const job of jobs.splice(0)) if (job) release(job);
    if (stage) {
      signal?.removeEventListener("abort", close);
      for (const map of Object.values(maps)) map.discard?.();
    }
  }
  // Transfer each hash before pump starts the next decode. Roles sharing
  // a bitmap need independent textures for later seasonal writes.
  async function transfer(job, i) {
    const bitmap = await job.ready;
    if (!jobs[i]) return;
    signal?.throwIfAborted();
    // Elevation can finish after depth (cached parts or parallel decode).
    // Await only the existing surface transfer. Never hold its RGBA map.
    if (heights && specs[i].names.includes("depth") && relief !== i && jobs[relief]) {
      await jobs[relief].ready;
      if (!jobs[i]) return;
      signal?.throwIfAborted();
    }
    if (heights && i === relief && bitmap.pixels)
      riverHeight = heights(bitmap.pixels);
    for (const slot of specs[i].names) {
      const upload = (original) => {
        if (slot === "depth") {
          retainDepth(i, bitmap);
          if (occlusion?.range) rangePatch = original;
        }
        maps[slot] = stageTexture(gl, bitmap);
      };
      if (slot === "depth" && registration?.windowWeather && bitmap.pixels &&
          registration.manifest?.version === 2)
        withOrderedDepth(bitmap.pixels, bitmap.width, bitmap.height, upload, riverHeight);
      else upload();
    }
    jobs[i] = null;
    release(job);
  }
  let cancel;
  try {
    const ready = Promise.all(jobs.map(stage ? transfer : (job) => job.ready));
    if (signal) {
      const stopped = new Promise((_, reject) => {
        cancel = () => reject(signal.reason);
        signal.addEventListener("abort", cancel, { once: true });
        if (signal.aborted) cancel();
      });
      await Promise.race([ready, stopped]);
      signal.throwIfAborted();
    } else await ready;
    // A scene change can also interrupt the wait for optional sky assets.
    if (stage) signal?.addEventListener("abort", close, { once: true });
    else
      for (const [i, spec] of specs.entries()) {
        retainDepth(i, jobs[i].bitmap);
        for (const slot of spec.names) maps[slot] = jobs[i].bitmap;
      }
    return { maps, close, occlusion, winterSource, rangePatch, riverHeight };
  } catch (error) {
    close();
    throw error;
  } finally {
    if (cancel) signal.removeEventListener("abort", cancel);
  }
}

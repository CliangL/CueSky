import { bindWindowWeather } from "../sky/window-weather.js";
import { validateTraffic } from "../sky/road-survey.js";
import { checkGeometry } from "../sky/surface-contract.js";
import { bindLights, checkLightSamples, checkLightAtlas } from "../sky/light-catalog.js";
import { decodeRows } from "../web/landscape/numeric.js";
import { bindSurfaces, bindFinish } from "../sky/surface-contract.js";
// Shared by the local gallery publisher, subscriber and single-scene reader.
// The surrounding envelope authenticates the publisher. This layer verifies
// the public data contract and exact payloads, never authorship or licensing.
import { createHash } from "node:crypto";
import { lstat, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { crc32, gunzipSync } from "node:zlib";
import { readStartup, startupEntries, startupPath } from "./startup.mjs";
import { checkPacket } from "../sky/manifest.js";
import {
  digest,
  MAP_LIMIT,
  mapParts,
  pngSize,
  resourcesFor,
} from "../sky/maps.js";
import { validateSeason } from "../sky/season.js";
import { verifyStands } from "../sky/season-stands.js";
import {
  isGalleryPath,
  isOpeningPath,
  manifestLimit,
  regularBytes,
  requireValue as check,
  sha,
} from "./gallery/store.mjs";

const phases = ["day", "twilight", "night"];
const maxBytes = 4 * 1024 ** 3;
const validHash = (s) => typeof s === "string" && digest.test(s);
const exact = (value, expected, message) =>
  check(isDeepStrictEqual(value, expected), message);
function allowed(obj, keys) {
  check(
    obj &&
      Object.getPrototypeOf(obj) === Object.prototype &&
      Object.keys(obj).every((k) => keys.includes(k)),
    "发现非公开字段",
  );
}
function publicData(data, depth = 0) {
  check(depth <= 24, "清单层级过深");
  if (typeof data === "string") {
    check(
      data.length <= 160 &&
        (!/[<>:\/\\\x00-\x1f@]/u.test(data) || isGalleryPath(data)),
      "清单含私有路径或不安全文本",
    );
  } else if (Array.isArray(data)) {
    for (const value of data) publicData(value, depth + 1);
  } else if (data && typeof data === "object") {
    for (const [key, value] of Object.entries(data)) {
      check(
        /^[a-zA-Z0-9_-]{1,64}$/.test(key) &&
          !["constructor", "prototype", "__proto__"].includes(key),
        "清单字段非法",
      );
      publicData(value, depth + 1);
    }
  } else
    check(
      data === null || typeof data === "boolean" || Number.isFinite(data),
      "清单数值非法",
    );
}

export async function directoryFiles(dir, { startupFormat = 0 } = {}) {
  const files = new Map();
  let total = 0;
  async function visit(root, prefix, depth) {
    check(
      depth <= 5 && (await lstat(root)).isDirectory(),
      "壁纸目录不能使用链接或多余层级",
    );
    const entries = await readdir(root, { withFileTypes: true });
    check(entries.length > 0, "壁纸目录有空目录");
    for (const entry of entries) {
      const path = join(root, entry.name),
        url = prefix + "/" + entry.name;
      if (entry.isDirectory()) {
        await visit(path, url, depth + 1);
        continue;
      }
      check(
        (isGalleryPath(url) ||
          (startupFormat === 1 && (startupPath(url) || isOpeningPath(url)))) &&
          entry.isFile() &&
          files.size < 10000,
        "存在未知路径、链接或超量文件",
      );
      const stat = await lstat(path);
      check(
        stat.nlink === 1 && (total += stat.size) <= maxBytes,
        "存在硬链接或资源过大",
      );
      const bytes = await regularBytes(path, MAP_LIMIT);
      files.set(url, { bytes: bytes.length, sha256: sha(bytes), path });
    }
  }
  await visit(resolve(dir), "", 0);
  return files;
}

function size({ width, height }, spec) {
  check(width === spec.width && height === spec.height, "图像像素尺寸不匹配");
}

// Ordinary maps only need container checks. For authenticated lamp data
// collect the bounded IDAT stream during the same CRC pass.
function png(buffer, spec, role, numeric = false) {
  const payload = numeric && Buffer.allocUnsafe(buffer.length);
  let length = 0;
  size(pngSize(buffer, role), spec);
  if (spec.encoding)
    check(
      spec.encoding === (buffer[25] === 6 ? "RGBA8" : "RGB8"),
      "贴图通道不匹配",
    );
  let profile=false;
  let offset = 8,
    pixels = false;
  while (offset + 12 <= buffer.length) {
    const n = buffer.readUInt32BE(offset),
      end = offset + 8 + n;
    const tag = buffer.toString("latin1", offset + 4, offset + 8);
    check(
      end + 4 <= buffer.length &&
        crc32(buffer.subarray(offset + 4, end)) === buffer.readUInt32BE(end),
      "PNG 区块校验失败",
    );
    if (tag === "IEND") {
      check(pixels && n === 0 && end + 4 === buffer.length, "PNG 末尾数据异常");
      if (payload) return payload.subarray(0, length);
      return;
    }
    // Only the reviewed CC0 sRGB colour profile on an original photograph.
    // No private text, arbitrary ICC payloads or 16-bit numeric maps.
    const srgb = tag==="iCCP" && role==="master" && !pixels && !profile &&
      n===319 && sha(buffer.subarray(offset+8,end))===
        "94c813dfb08c3b525f18a326f895dd45f7314b17b7325711857b6997a81b4927";
    if (srgb) profile=true;
    check(
      offset === 8
        ? tag === "IHDR"
        : srgb || ["IDAT", "pHYs", "gAMA", "cHRM", "sRGB"].includes(tag),
      "PNG 含未登记元数据或区块",
    );
    if (tag === "IDAT" && n) {
      pixels = true;
      if (payload) length += buffer.copy(payload, length, offset + 8, end);
    } else if (numeric && tag !== "IHDR" && tag !== "IDAT") {
      const sizes = { pHYs: 9, gAMA: 4, cHRM: 32, sRGB: 1 };
      check(!pixels && sizes[tag] === n, "数值图包含非法附加数据");
    }
    offset = end + 4;
  }
  throw Error("PNG 不完整");
}

function webp(head, bytes, spec, lossless) {
  check(
    head.length >= 30 &&
      head.toString("latin1", 0, 4) === "RIFF" &&
      head.readUInt32LE(4) + 8 === bytes &&
      head.toString("latin1", 8, 12) === "WEBP",
    "WebP 文件头不匹配",
  );
  const codec = head.toString("latin1", 12, 16),
    n = head.readUInt32LE(16);
  check(n + 20 + (n % 2) === bytes, "WebP 夹带额外内容或被截断");
  if (codec === "VP8L") {
    const d = head.readUInt32LE(21);
    check(head[20] === 47 && d >>> 29 === 0, "无损 WebP 无效");
    size({ width: (d & 16383) + 1, height: ((d >>> 14) & 16383) + 1 }, spec);
  } else {
    check(
      !lossless && codec === "VP8 " && head.readUIntBE(23, 3) === 0x9d012a,
      "需要无损备用图或有效的 WebP 缩略图",
    );
    size(
      {
        width: head.readUInt16LE(26) & 16383,
        height: head.readUInt16LE(28) & 16383,
      },
      spec,
    );
  }
}

function original(url, b, spec, fixed=false) {
  if (url.endsWith(".png")) return png(b, spec, fixed ? "master" : undefined);
  if (url.endsWith(".webp")) return webp(b, b.length, spec, false);
  check(
    url.endsWith(".jpg") &&
      b.readUInt16BE(0) === 0xffd8 &&
      b.readUInt16BE(b.length - 2) === 0xffd9,
    "原图格式不支持或不完整",
  );
  let frame = false;
  for (let i = 2; i + 4 < b.length && b[i] === 255;) {
    const marker = b[i + 1],
      n = b.readUInt16BE(i + 2);
    check(n >= 2 && i + n + 2 <= b.length, "JPEG 区块无效");
    check(
      marker !== 254 && !(marker >= 225 && marker <= 239),
      "JPEG 包含未登记元数据",
    );
    if ([192, 193, 194].includes(marker)) {
      size(
        { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) },
        spec,
      );
      frame = true;
    }
    if (marker === 218 && frame) return;
    i += 2 + n;
  }
  throw Error("JPEG 缺少尺寸或扫描数据");
}

function packet(map, version) {
  const { width, height, hash, rows, cols } = map;
  allowed(map, [
    "v",
    "source",
    "type",
    "width",
    "height",
    "rows",
    "cols",
    "runs",
    "regions",
    "vegetation",
    "waterType",
    "lightFrom",
    "shore",
    "water",
    "smoke",
    "foliage",
    "hash",
    "native",
    "manifest",
    "revision",
    "resources",
    "audit",
    "panorama",
    ...(version === 2 ? ["path", "seasonId", "windowWeather", "displayHash"] : []),
  ]);
  check(
    map.v === 1 &&
      map.source === "template" &&
      map.manifest?.version === version &&
      map.native === true &&
      validHash(hash) &&
      validHash(map.revision) &&
      width >= 3840 &&
      height >= 2160,
    "需要完整的原尺寸 4K 主包",
  );
  check(
    [rows, cols].every((n) => Number.isInteger(n) && n >= 2 && n <= 1024) &&
      rows * cols <= 262144,
    "分区网格无效",
  );
  allowed(map.regions, [
    "water",
    "trees",
    "mountain",
    "window",
    "snow",
    "mist",
    "protected",
  ]);
  for (const runs of [map.runs, ...Object.values(map.regions)]) {
    check(Array.isArray(runs) && runs.length % 2 === 0, "分区长度无效");
    let end = 0;
    for (let i = 0; i < runs.length; i += 2) {
      const start = runs[i],
        count = runs[i + 1];
      check(
        Number.isInteger(start) &&
          Number.isInteger(count) &&
          start >= end &&
          count > 0 &&
          start + count <= rows * cols,
        "分区越界",
      );
      end = start + count;
    }
  }
  checkPacket(map);
  exact(resourcesFor(map), map.resources, "素材描述含额外字段");
}

// The small index is a signed pack object, not a public file. On restart read
// just this object; the selected transfer is authenticated on demand. Admission
// additionally checks every transfer against the full scene and season below.
const wireLimit = 1024 ** 2 - 65536;
async function loadAttachment(entry) {
  const body = entry.path
    ? await regularBytes(entry.path, entry.bytes)
    : await entry.read();
  check(
    Buffer.isBuffer(body) &&
      body.length === entry.bytes &&
      sha(body) === entry.sha256,
    "启动附件字节或摘要不符",
  );
  return body;
}
export async function readOpeningIndex(map, files) {
  let index;
  const transfers = new Map();
  for (const [url, entry] of files) {
    if (!isOpeningPath(url)) continue;
    check(
      validHash(entry.sha256) &&
        url.startsWith("/runtime/opening/" + entry.sha256 + ".") &&
        Number.isSafeInteger(entry.bytes) &&
        entry.bytes > 0,
      "开场附件摘要或长度不符",
    );
    if (url.endsWith(".json")) {
      check(!index && entry.bytes <= 65536, "开场索引重复或过大");
      index = entry;
    } else {
      check(entry.bytes <= wireLimit && transfers.size < 128, "开场附件超限");
      transfers.set(entry.sha256, entry);
    }
  }
  if (!index && !transfers.size) return;
  check(index && transfers.size, "开场索引或附件缺失");
  const bytes = await loadAttachment(index);
  const { refs } = JSON.parse(bytes);
  check(
    validHash(map.revision) &&
      Array.isArray(refs) &&
      refs.length === transfers.size &&
      bytes.equals(
        Buffer.from(JSON.stringify({ v: 1, revision: map.revision, refs })),
      ),
    "开场索引不匹配",
  );
  const seen = new Set();
  for (const ref of refs) {
    const { photo, phase, hash, bytes, raw, binding } = ref;
    exact(ref, { photo, phase, hash, bytes, raw, binding }, "开场字段无效");
    const selection = photo + ":" + phase;
    check(
      (map.seasonId
        ? typeof photo === "string" &&
          /^[a-zA-Z0-9_-]{1,64}$/.test(photo) &&
          phases.includes(phase)
        : photo === null && phase === "day") &&
        !seen.has(selection) &&
        validHash(binding) &&
        binding === refs[0].binding &&
        Number.isSafeInteger(raw) &&
        raw > 0 &&
        raw <= wireLimit &&
        validHash(hash) &&
        transfers.has(hash) &&
        transfers.get(hash).bytes === bytes,
      "开场选择或资源不匹配",
    );
    seen.add(selection);
    transfers.delete(hash);
  }
  return refs;
}

async function validateOpenings(map, season, plan, files) {
  const refs = await readOpeningIndex(map, files);
  check(season?.presentation !== "dynamic" || !refs, "动态首帧包不允许附带分时开场");
  if (!refs) return; // Older packages do not carry the web transport.
  const stills = season?.stills ?? [null];
  check(
    plan.mode === "derived" && refs.length === stills.length,
    "开场季相不完整",
  );
  const [cells, river] = plan.roles;
  const width = Math.min(1920, map.width),
    height = Math.round((map.height * width) / map.width);
  for (const [i, ref] of refs.entries()) {
    const still = stills[i],
      photo = still?.photo ?? null,
      phase = still?.phase ?? "day";
    check(
      ref.photo === photo &&
        ref.phase === phase &&
        ref.binding === plan.scene.binding,
      "开场场景或季相不匹配",
    );
    const encoded = await loadAttachment(
      files.get("/runtime/opening/" + ref.hash + ".bin"),
    );
    const raw = gunzipSync(encoded, { maxOutputLength: ref.raw });
    const header = Buffer.from(
      JSON.stringify({
        v: 1,
        scene: plan.scene,
        photo,
        phase,
        base: still?.hash ?? map.hash,
        width,
        height,
        grid: cells.hash,
        current: river?.hash ?? null,
      }) + "\n",
    );
    check(
      raw.length === ref.raw &&
        header.length <= 2048 &&
        raw.subarray(0, header.length).equals(header),
      "开场头不匹配",
    );
    let offset = header.length;
    for (const role of plan.roles) {
      check(
        sha(raw.subarray(offset, offset + role.bytes)) === role.hash,
        "开场材质不匹配",
      );
      offset += role.bytes;
    }
    const plate = raw.subarray(offset);
    check(
      plate.length > 30 &&
        plate.toString("latin1", 12, 16) === "VP8 " &&
        plate.readUInt16LE(26) === width &&
        plate.readUInt16LE(28) === height,
      "开场底图无效",
    );
    webp(plate, plate.length, { width, height }, false);
  }
}

// For a previously verified installation, defer reading optional bytes until
// this exact scene is selected. Never combine inventories from other packages.
export async function readPackStartup(
  catalog,
  files,
  startupFormat,
  admit = false,
) {
  const subset = startupEntries(startupFormat, files);
  if (!startupFormat) return null;
  const map = catalog.alpine ?? catalog.wallpapers[0].wallSky;
  const input = new Map();
  for (const [url, entry] of subset)
    input.set(url, await loadAttachment(entry));
  let season = null;
  if (map.seasonId) {
    const entry = files.get("/runtime/season/" + map.seasonId + ".json");
    check(entry?.bytes <= manifestLimit, "缺少启动对应季相");
    season = JSON.parse(await loadAttachment(entry));
  }
  const plan = readStartup(map, season, {
    format: startupFormat,
    required: true,
    files: input,
  });
  if (admit) await validateOpenings(map, season, plan, files);
  return plan;
}

export async function validateCatalog(
  catalog,
  files,
  { single = false, startupFormat = 0 } = {},
) {
  if (startupFormat === 0)
    return void (await inspect(catalog, files, single, false));
  check(
    single && files instanceof Map && files.size <= 10000,
    "启动声明必须与单包核对",
  );
  const extra = startupEntries(startupFormat, files);
  const native = new Map(files);
  for (const url of extra.keys()) native.delete(url);
  for (const url of native.keys()) if (isOpeningPath(url)) native.delete(url);
  await inspect(catalog, native, true, false);
  return readPackStartup(catalog, files, startupFormat, true);
}

// Author-side projection only. Never use this to validate a received pack:
// installation always requires an exact match with the signed inventory.
export async function selectFiles(catalog, files) {
  const used = await inspect(catalog, files, true, true);
  return new Map(Array.from(used, (key) => [key, files.get(key)]));
}

async function inspect(catalog, files, single, project) {
  check(files instanceof Map && files.size <= 10000, "文件清单无效");
  const used = new Set(),
    names = new Set(),
    rasters = new Map();
  let total = 0;
  for (const [url, entry] of files) {
    check(
      isGalleryPath(url) && !names.has(url.toLowerCase()),
      "路径不安全或重复",
    );
    names.add(url.toLowerCase());
    check(
      validHash(entry.sha256) &&
        Number.isSafeInteger(entry.bytes) &&
        entry.bytes > 0 &&
        entry.bytes <= MAP_LIMIT &&
        (total += entry.bytes) <= maxBytes,
      "资源大小或摘要无效",
    );
  }
  async function read(url, expected, hash) {
    const item = files.get(url);
    check(
      item &&
        (!expected || item.bytes === expected) &&
        (!hash || item.sha256 === hash),
      "文件缺失、字节数或绑定摘要不符 " + url,
    );
    const b = item.path
      ? await regularBytes(item.path, item.bytes)
      : await item.read();
    check(
      Buffer.isBuffer(b) && b.length === item.bytes && sha(b) === item.sha256,
      "文件内容与摘要不一致 " + url,
    );
    used.add(url);
    return b;
  }
  async function json(url) {
    check(files.get(url)?.bytes <= manifestLimit, "缺少清单或清单过大");
    const data = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(await read(url)),
    );
    publicData(data);
    return data;
  }
  // Read transfer parts in order. Reuse a single bounded scratch area for
  // multi-part PNG checks. WebP frames need only their first 32 bytes.
  let scratch;
  async function raster(spec, role, still, raw, length) {
    const { hash, bytes, width, height, encoding } = spec;
    check(validHash(hash), "像素资源摘要无效");
    const prefix = still || "/runtime/map/" + hash;
    if (rasters.has(prefix)) {
      const old = rasters.get(prefix);
      exact({ hash, bytes, width, height }, old.spec, "同一路径描述冲突");
      if (role === "river" || encoding === "RGBA8")
        check(old.alpha, "贴图缺透明通道");
      if (encoding === "RGB8") check(!old.alpha, "照片通道不匹配");
      // Content may have been validated in another season or as an
      // ordinary raster. Always recheck the current table/atlas binding.
      if (!raw) return;
    }
    const aggregate = createHash("sha256");
    let header, buffer;
    for (const p of mapParts(bytes)) {
      const suffix = p.query
        ? "-part6-" + p.query.slice(-1) + ".bin"
        : still
          ? ".webp"
          : ".png";
      const b = await read(prefix + suffix, p.end - p.start + 1);
      aggregate.update(b);
      if (!header) header = Buffer.from(b.subarray(0, 32));
      if (!still) {
        if (!p.query) buffer = b;
        else {
          scratch ??= Buffer.allocUnsafe(MAP_LIMIT);
          buffer ??= scratch.subarray(0, bytes);
          b.copy(buffer, p.start);
        }
      }
    }
    check(aggregate.digest("hex") === hash, "分片重组摘要不符");
    if (still) webp(header, bytes, spec, true);
    else if (raw) {
      const compressed = png(buffer, spec, role, true);
      const samples = await decodeRows(compressed, width, height, buffer[28] === 1);
      const usedLength = length ?? samples.length;
      check(sha(samples.subarray(0,usedLength)) === raw, "数值层摘要不符");
      check(!samples.subarray(usedLength).some(Boolean), "数值图填充不为空");
      rasters.set(prefix, { spec: { hash, bytes, width, height }, alpha: true });
      return samples;
    } else png(buffer, spec, role);
    rasters.set(prefix, {
      spec: { hash, bytes, width, height },
      alpha: header[25] === 6,
    });
  }
  async function maps(map) {
    for (const [role, spec] of Object.entries(map.resources.maps))
      await raster(spec, role);
  }
  async function lighting(group,map,seasonId) {
    const lights=bindLights(group.lights,map,seasonId);
    const table=await raster(lights.texture,"surface",undefined,lights.raw);
    if (lights.version===2) {
      const atlas=await raster(lights.atlas,"surface",undefined,lights.atlasRaw);
      checkLightAtlas(lights,atlas,table);
      if (Object.hasOwn(group,"trails")) validateTraffic(group.trails,lights,table,atlas);
    } else {
      check(!Object.hasOwn(group,"trails"),"车流需要分区灯表");
      checkLightSamples(lights,table);
    }
  }
  // A fixed master is a separate signed variant. It cannot assert seasonal
  // approval or override the native scene's registered camera and resources.
  async function fixedScene(group,map) {
    allowed(group,["version","source","revision","spec","grade","river","planes","lights","trails"]);
    const {spec,grade,river,planes}=group;
    const {hash,revision,width,height,manifest:{capabilities:caps}}=map;
    const bound=x=>x.source===hash && x.revision===revision && x.width===width && x.height===height;
    check(group.version===1 && group.source===hash && group.revision===revision &&
      caps.seasonPack===false && caps.materials && caps.window && caps.river &&
      !map.resources.maps.winter && [spec,grade,river].every(bound),"单母版与场景不符");
    allowed(spec,["source","revision","version","width","height","geometry","context","calibration","files"]);
    allowed(grade,["source","revision","version","width","height","files","space","size","x","y","w","h","input"]);
    allowed(river,["source","revision","width","height","atlas","maps","mode","layout"]);
    checkGeometry(spec.geometry);
    check(spec.version===1 && grade.version===1 && grade.space==="srgb" &&
      grade.size===33 && [grade.x,grade.y,grade.w,grade.h].every(Number.isSafeInteger) &&
      grade.x>=0 && grade.y>=0 && grade.w>0 && grade.h>0 &&
      grade.x+grade.w<=width && grade.y+grade.h<=height &&
      river.maps.zones===map.resources.maps.zones.hash && river.maps.response===map.resources.maps.response.hash &&
      river.mode==="master-river-diagnostic","材质附件无效");
    const fixed=["optics","plane","zones","transfer"], context=spec.context;
    allowed(context,["version","source","revision","files","inputs"]);
    check(context.version===1 && context.source===hash && context.revision===revision,"室内附件不符");
    allowed(context.files,["behind","room","return"]);
    allowed(spec.files,fixed);
    allowed(grade.files,["mask","lowSun","day"]);
    const expected={};
    for (const k of fixed) expected[k]=[spec.files[k],width*height*4,width];
    for (const [k,v] of Object.entries(context.files)) expected[k]=[v.sha256,v.bytes,v.width];
    expected.river=[river.atlas.sha256,river.atlas.bytes,width];
    for (const k of ["day","lowSun","mask"])
      expected[k]=[grade.files[k],k==="mask"?grade.w*grade.h:grade.size**3*4];
    allowed(planes,Object.keys(expected));
    for (const [key,[hash,length,w]] of Object.entries(expected)) {
      const plane=planes[key];
      allowed(plane,["texture","length","raw"]);
      const t=plane.texture;
      allowed(t,["hash","bytes","width","height","encoding"]);
      check(validHash(hash) && plane.raw===hash && plane.length===length &&
        Number.isSafeInteger(length) && length>0 && t.encoding==="RGBA8" &&
        Number.isSafeInteger(t.width) && t.width>0 && t.width<=4096 && (!w||w===t.width) &&
        t.height===Math.ceil(length/(4*t.width)) && t.height<=4096 && validHash(t.hash) &&
        Number.isSafeInteger(t.bytes)&&t.bytes>0&&t.bytes<=MAP_LIMIT,"数值层尺寸或摘要不符 "+key);
      await raster(t,"surface",undefined,hash,length);
    }
    await lighting(group,map,null);
  }
  async function seasonal(map) {
    const { seasonId, width, height, revision, hash } = map;
    const season = await json("/runtime/season/" + seasonId + ".json");
    allowed(season, ["id", "pack", "context", "stands", "stills", "presentation", "surfaces", "finish", "lights", "trails"]);
    const { pack, context, stands, stills } = season;
    const dynamic = season.presentation === "dynamic";
    check(!Object.hasOwn(season, "presentation") || dynamic, "不支持的开场模式");
    allowed(context, [
      "source",
      "revision",
      "version",
      "width",
      "height",
      "approved",
      "noDormancy",
      "masterDisplay",
    ]);
    check(
      season.id === seasonId &&
        pack.source === hash &&
        pack.revision === revision &&
        pack.width === width &&
        pack.height === height,
      "季节附件与主包不符",
    );
    validateSeason(pack, context);
    for (const entry of context.approved)
      allowed(entry, ["id", "purpose", "structure", "sha256"]);
    exact(context.noDormancy, pack.noDormancy, "全年规则与主包不符");
    const caps = map.manifest.capabilities;
    if (stands || caps.maxFalling) verifyStands(pack, stands);
    if (Object.hasOwn(season,"lights") || Object.hasOwn(season,"trails")) {
      check(validHash(seasonId), "灯表缺少有效季节标识");
      await lighting(season,map,seasonId);
    }
    if (Object.hasOwn(season,"surfaces")) {
      const {textures}=bindSurfaces(season.surfaces,map,seasonId);
      for(const texture of Object.values(textures)) await raster(texture,"surface");
    }
    if (Object.hasOwn(season,"finish")) {
      check(!!season.surfaces, "季节调色缺少实景材质");
      const river=bindFinish(season.finish,map,pack);
      await raster(river,"riverOptics",undefined,season.finish.riverRaw);
      for(const {texture,raw,length} of Object.values(season.finish.planes))
        await raster(texture,"surface",undefined,raw,length);
    }
    check(!pack.riverOptics || caps.river, "河面附件缺少主包能力");
    check(
      dynamic
        ? !Object.hasOwn(season, "stills")
        : Array.isArray(stills) && stills.length === pack.layers.length * phases.length,
      dynamic ? "动态首帧包不允许附带备用图" : "缺少逐季三时段备用图",
    );
    const prefix = "/runtime/still/" + seasonId + "/";
    const seen = new Set(["_default"]);
    for (const layer of pack.layers) {
      const { id, photo, aux } = layer;
      check(
        /^[a-zA-Z0-9_-]{1,64}$/.test(id) && !seen.has(id.toLowerCase()),
        "季节照片路径冲突",
      );
      seen.add(id.toLowerCase());
      check(["fixed", "motion"].includes(layer.structure), "不支持的季节图层");
      await raster(photo, "photo");
      for (const [role, spec] of Object.entries(aux)) await raster(spec, role);
      if (dynamic) continue;
      for (const phase of phases) {
        const rows = stills.filter((r) => r.photo === id && r.phase === phase);
        check(rows.length === 1, "备用图缺少绑定或重复");
        const [row] = rows;
        allowed(row, ["photo", "phase", "hash", "bytes"]);
        await raster(
          { ...row, width, height },
          "still",
          prefix + id + "/" + phase,
        );
        if (id === pack.defaultPhoto)
          await read(
            prefix + "_default/" + phase + ".webp",
            row.bytes,
            row.hash,
          );
      }
    }
    return !!season.finish;
  }

  allowed(catalog, ["title", "alpine", "wallpapers"]);
  publicData(catalog);
  const { title, alpine, wallpapers } = catalog;
  check(
    Array.isArray(wallpapers) &&
      (single ? Number(!!alpine) + wallpapers.length === 1 : !!alpine),
    "壁纸数量不符",
  );
  if (!project && (!single || files.has("/catalog.json")))
    exact(await json("/catalog.json"), catalog, "目录内容不一致");
  const ids = new Set(),
    groups = new Set();
  if (alpine) {
    check(typeof title === "string" && title.trim(), "缺少默认壁纸标题");
    packet(alpine, 1);
    original(
      "/lake.png",
      await read("/lake.png", undefined, alpine.hash),
      alpine,
    );
    await maps(alpine);
  }
  for (const wallpaper of wallpapers) {
    allowed(wallpaper, [
      "id",
      "title",
      "category",
      "wall",
      "wallSize",
      "wallSky",
      "thumbnail",
      "sceneEffects",
    ]);
    const { id, wall, wallSize, wallSky: map, thumbnail } = wallpaper;
    packet(map, 2);
    if (Object.hasOwn(map, "windowWeather")) bindWindowWeather(map.windowWeather, map);
    const fixed=Object.hasOwn(wallpaper,"sceneEffects");
    check(
      typeof wallpaper.title === "string" &&
        wallpaper.title.trim() &&
        wallpaper.title.length <= 60 &&
        (wallpaper.category === undefined ||
          (typeof wallpaper.category === "string" &&
            wallpaper.category.trim() &&
            wallpaper.category.length <= 16 &&
            wallpaper.category.trim() !== "全部")),
      "缺少壁纸名称或类别",
    );
    check(
      id === "w-" + map.hash.slice(0, 12) &&
        !ids.has(id) &&
        (fixed ? !Object.hasOwn(map,"seasonId") : validHash(map.seasonId) && !groups.has(map.seasonId)),
      "场景或季节编号冲突",
    );
    ids.add(id);
    if (!fixed) groups.add(map.seasonId);
    check(
      isGalleryPath(wall) &&
        wall.startsWith("/api/files/" + map.hash + ".") &&
        map.path === wall,
      "原图路径与主包不符",
    );
    exact(
      wallSize,
      { path: wall, width: map.width, height: map.height },
      "壁纸尺寸登记不符",
    );
    const thumb = "/runtime/thumb/" + wall.slice("/api/files/".length) + "/";
    check(thumbnail === thumb + "960.webp", "缩略图路径不符");

    for (const width of [960, 1600, 2560, 3840]) {
      const b = await read(thumb + width + ".webp");
      webp(
        b,
        b.length,
        { width, height: Math.round((width * map.height) / map.width) },
        false,
      );
    }
    await maps(map);
    if (fixed) await fixedScene(wallpaper.sceneEffects,map);
    const calibrated = !fixed && (await seasonal(map));
    if (Object.hasOwn(map, "displayHash")) {
      const hash = map.displayHash;
      check(validHash(hash) && hash !== map.hash && !files.has(wall),
        "显示图摘要无效或夹带母版");
      const bytes = await read("/api/files/" + hash + ".webp", undefined, hash);
      check(bytes.length <= 5_000_000, "显示图超出 5 MB");
      webp(bytes, bytes.length, map, true);
    } else {
      original(wall, await read(wall, undefined, map.hash), map, fixed || calibrated);
    }
  }
  if (!project) check(used.size === files.size, "目录有未登记文件");
  return used;
}

// A small, independent inventory inside ONE verified wallpaper package.
// Call after validating the full scene, season pack and its native map inventory.
// No URLs, downloads or fallback from an invalid new inventory to a legacy one.
import { createHash } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import { digest, PIXEL_LIMIT } from "../sky/maps.js";
import { coordinates } from "../sky/manifest.js";

export const startupLimit = 1024 ** 2;
const sha = (b) => createHash("sha256").update(b).digest("hex");
const validHash = (h) => typeof h === "string" && digest.test(h);
function check(ok, reason) {
  if (!ok) throw Error("Startup: " + reason);
}
function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, canonical(v[k])]),
    );
  return v;
}
// This projection intentionally excludes paths, display names and packaging
// metadata. Identity includes the actual crop and calibration, not just a label.
export function startupContext(map, season) {
  const {
    hash,
    revision,
    width,
    height,
    manifest,
    resources,
    seasonId = null,
  } = map;
  check(
    validHash(hash) &&
      validHash(revision) &&
      manifest?.id === hash &&
      [1, 2].includes(manifest.version) &&
      manifest.coordinates === coordinates,
    "identity",
  );
  check(
    [width, height].every((n) => Number.isSafeInteger(n) && n > 0) &&
      width * height <= PIXEL_LIMIT,
    "size",
  );
  check(
    resources?.camera && resources.maps && manifest.capabilities,
    "geometry",
  );
  const pack = season?.pack;
  if (seasonId === null) check(season == null, "unexpected season");
  else {
    check(
      validHash(seasonId) &&
        season?.id === seasonId &&
        pack?.source === hash &&
        pack.revision === revision &&
        pack.width === width &&
        pack.height === height &&
        Array.isArray(pack.layers) &&
        pack.layers.length > 0,
      "season",
    );
    for (const { id, rect } of pack.layers) {
      check(typeof id === "string" && id.length > 0, "layer");
      if (!rect) continue;
      const [x, y, w, h] = rect;
      check(
        rect.length === 4 &&
          rect.every(Number.isSafeInteger) &&
          x >= 0 &&
          y >= 0 &&
          w > 0 &&
          h > 0 &&
          x + w <= width &&
          y + h <= height,
        "crop",
      );
    }
  }
  const scene = {
    id: manifest.id,
    source: hash,
    revision,
    width,
    height,
    coordinates,
    seasonId,
  };
  const { runs, regions, shore, waterType, water, panorama, cols, rows } = map;
  const binding = sha(
    JSON.stringify(
      canonical({
        scene,
        manifest,
        resources,
        runs,
        regions,
        shore,
        waterType,
        water,
        panorama,
        cols,
        rows,
        pack,
        profile: "interior-u8-v1",
      }),
    ),
  );
  return { ...scene, binding };
}
function inspectCells(body, map, season, scene) {
  const { width, height } = map,
    cols = Math.ceil(width / 4),
    rows = Math.ceil(height / 4);
  check(
    body?.length === 32 + cols * rows &&
      body.subarray(0, 32).toString("hex") === scene.binding,
    "cells binding or dimensions",
  );
  const data = body.subarray(32);
  for (let i = 0; i < data.length; i++) {
    if (!data[i]) continue;
    check(
      data[i] <= 2 &&
        ((i % cols) + 1) * 4 <= width &&
        (Math.floor(i / cols) + 1) * 4 <= height,
      "partial or invalid cell",
    );
  }
  for (const { rect } of season?.pack.layers ?? []) {
    if (!rect) continue;
    const [x, y, w, h] = rect;
    for (let j = Math.floor(y / 4); j < Math.ceil((y + h) / 4); j++)
      for (let i = Math.floor(x / 4); i < Math.ceil((x + w) / 4); i++)
        check(!data[j * cols + i], "season overlap");
  }
  return {
    id: "cells",
    format: "interior-u8-v1",
    width: cols,
    height: rows,
    bytes: body.length,
    hash: sha(body),
    matrix: [4, 0, 0, 0, 4, 0],
    needs: [],
  };
}
export function readStartup(
  map,
  season,
  { format, files, required = false, embeddedBytes = 0 },
) {
  check(
    files instanceof Map &&
      files.size <= 2 &&
      Number.isSafeInteger(embeddedBytes) &&
      embeddedBytes >= 0 &&
      embeddedBytes <= startupLimit,
    "inventory",
  );
  if (format === 0) {
    check(
      !required && !files.size && !embeddedBytes,
      "missing or unexpected startup data",
    );
    return { mode: "legacy", bytes: 0, regions: [] };
  }
  check(format === 1, "unsupported envelope");
  let bytes = embeddedBytes,
    json,
    body;
  for (const [name, b] of files) {
    check(
      Buffer.isBuffer(b) && b.length > 0 && (bytes += b.length) <= startupLimit,
      "budget",
    );
    const prefix = "/runtime/startup/" + sha(b);
    if (name === prefix + ".json" && !json && b.length <= 16384) json = b;
    else if (name === prefix + ".cells" && !body) body = b;
    else check(false, "inventory name, digest or length");
  }
  check(json, "missing declaration");
  const spec = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(json),
  );
  check(
    json.equals(Buffer.from(JSON.stringify(spec))) &&
      spec?.v === 1 &&
      spec.reader === 1,
    "encoding or version",
  );
  const { mode, reason, regions } = spec,
    scene = startupContext(map, season);
  const caps = map.manifest.capabilities;
  const supported = [
    ...(caps.sky ? ["sky"] : []),
    ...(caps.water ? [caps.river ? "river" : "water"] : []),
  ];
  const roles = [];
  let decoded = 0,
    gpu = 0,
    reused = 0;
  if (mode === "none") {
    check(
      !body &&
        equal(regions, []) &&
        reason ===
          (caps.window
            ? "window-depth"
            : !supported.length
              ? "no-region"
              : "no-safe-cell"),
      "static reason",
    );
  } else {
    check(
      !caps.window &&
        reason === null &&
        Array.isArray(regions) &&
        regions.length &&
        equal(
          regions,
          supported.filter((r) => regions.includes(r)),
        ),
      "regions",
    );
    const needs = [];
    if (mode === "derived") {
      const cells = inspectCells(body, map, season, scene);
      roles.push(cells);
      const data = body.subarray(32);
      check(
        regions.includes("sky") === data.includes(1) &&
          regions.some((k) => k !== "sky") === data.includes(2),
        "region contents",
      );
      decoded = gpu = data.length;
    } else {
      check(mode === "reuse" && !body, "mode");
      needs.push("zones", "details");
      if (regions.some((k) => k !== "sky")) needs.push("response");
    }
    if (regions.includes("river")) needs.push("river");
    const seen = new Map();
    for (const id of needs) {
      const ref = map.resources.maps[id];
      check(
        ref &&
          validHash(ref.hash) &&
          Number.isSafeInteger(ref.bytes) &&
          ref.bytes > 0,
        "native map",
      );
      const { hash, width, height, bytes } = ref,
        scale = id === "river" ? 4 : 1;
      check(
        width === Math.ceil(map.width / scale) &&
          height === Math.ceil(map.height / scale),
        "native dimensions",
      );
      roles.push({
        id,
        format: "map-rgba8",
        width,
        height,
        hash,
        bytes,
        needs: mode === "derived" ? ["cells"] : [],
      });
      const size = width * height * 4;
      gpu += size;
      if (!seen.has(hash)) {
        reused += bytes;
        decoded += size;
        seen.set(hash, ref);
      } else check(equal(seen.get(hash), ref), "shared map mismatch");
    }
  }
  // The role graph is closed and acyclic by construction. Accepting arbitrary
  // edges here would allow undeclared dependencies or unverified resource IDs.
  check(
    equal(spec, { v: 1, reader: 1, scene, mode, reason, regions, roles }),
    "declaration mismatch",
  );
  return {
    ...spec,
    bytes,
    reused,
    decoded,
    gpu,
    layers: season?.pack.layers.map((l) => l.id) ?? [],
  };
}
export function eligibleMotion(plan, state) {
  if (
    !plan.regions.length ||
    state.binding !== plan.scene.binding ||
    state.baseReady !== true ||
    state.lightReady !== true ||
    state.windReady !== true
  )
    return [];
  if (
    plan.layers.length
      ? !plan.layers.includes(state.layer)
      : state.layer != null
  )
    return [];
  return plan.regions.filter((r) => r === "sky" || state.ice === 0);
}

// Separate namespace: never permit these paths as gallery images, thumbnails,
// season maps, catalog fields or arbitrary files in an unversioned package.
export function startupPath(url) {
  return (
    typeof url === "string" &&
    /^\/runtime\/startup\/[a-f0-9]{64}\.(json|cells)$/.test(url)
  );
}
export function startupEntries(format, files) {
  check(format === 0 || format === 1, "unsupported envelope");
  let descriptor = false,
    grid = false,
    total = 0;
  const subset = new Map();
  for (const [url, entry] of files) {
    if (!startupPath(url)) continue;
    const { bytes, sha256 } = entry;
    check(
      format === 1 &&
        validHash(sha256) &&
        url.startsWith("/runtime/startup/" + sha256 + ".") &&
        Number.isSafeInteger(bytes) &&
        bytes > 0 &&
        (total += bytes) <= startupLimit,
      "invalid startup entry",
    );
    if (url.endsWith(".json")) {
      check(!descriptor && bytes <= 16384, "invalid declaration");
      descriptor = true;
    } else {
      check(!grid, "duplicate cells");
      grid = true;
    }
    subset.set(url, entry);
  }
  check(descriptor === (format === 1), "missing declaration");
  return subset;
}

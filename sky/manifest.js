// The offline author, installed reader and browser use the same contract.
// Resource inventory lives in resources.maps, never in a second list of URLs.
// Bump a contract only when its interpretation changes, independently of Home.
import { registeredShore } from "./scene.js";
import { smokeTexel, validateExtensions } from "./calibration.js";
import { digest, requireNative, resourcesFor, riverEnabled } from "./maps.js";

// The logical selection and geometry use the author's source identity.
// A separately signed display image uses its own content-addressed URL.
export function displayPath(map, path) {
  return map?.path === path && map?.native && typeof map.displayHash === "string" &&
    digest.test(map.displayHash) ? "/api/files/" + map.displayHash + ".webp" : path;
}

// Default remains the shipped contract, including the built-in wallpaper.
// A manifest version does not select a resource layout, shader or climate API.
export const SCENE_VERSION = 1;
export const NEXT_MANIFEST_VERSION = 2;
export const extensions = Object.freeze({
  seasonPack: "season",
  river: "river",
  smoke: "smoke",
  maxFalling: "leaves",
});
export const manifestFields = Object.freeze({
  1: Object.freeze([
    "sky",
    "water",
    "trees",
    "mountain",
    "window",
    "snow",
    "mist",
    "protected",
    "lakeIce",
    "materials",
    "optics",
    "winter",
    "clouds",
    "projection",
    "basin",
    "opticalAtlas",
  ]),
  2: Object.freeze(Object.keys(extensions)),
});
export function manifestKeys(version) {
  if (version === 1) return manifestFields[1];
  if (version === 2) return [...manifestFields[1], ...manifestFields[2]];
  mismatch("manifest.version");
}
export const RENDERER_VERSION = 1;
export const coordinates = "upright-top-left-xy-0..1";
const regions = manifestFields[1].slice(0, 7);

// Extensions require usable, non-empty masks. In particular, two
// numbers alone (e.g. a zero-length run) cannot enable a new GPU pass.
function requireRegion(map, kind) {
  const runs = kind === "sky" ? map.runs : map.regions?.[kind];
  if (!Array.isArray(runs) || !runs.length || runs.length % 2)
    throw Error("Missing " + kind + " region");
  let end = 0;
  for (let i = 0; i < runs.length; i += 2) {
    const start = runs[i],
      count = runs[i + 1];
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(count) ||
      start < end ||
      count <= 0 ||
      start + count > map.cols * map.rows
    )
      throw Error("Invalid " + kind + " region");
    end = start + count;
  }
}

// Recheck the advertised bank after subtracting protected and sky pixels.
// This is the same bounded polygon grid used for foreground rain contacts.
function validatePhotoBasin(map) {
  const { cols, rows, shore } = map;
  if (
    ![cols, rows].every((n) => Number.isInteger(n) && n >= 2 && n <= 1024) ||
    cols * rows > 262144
  )
    throw Error("Invalid lake geometry");
  const surface = new Uint8Array(cols * rows);
  for (const kind of ["water", "sky", "protected"]) {
    const runs = kind === "sky" ? map.runs : map.regions?.[kind];
    if (kind === "protected" && !runs?.length) continue;
    requireRegion(map, kind);
    const value = kind === "water" ? 1 : kind === "sky" ? 2 : 0;
    for (let i = 0; i < runs.length; i += 2)
      surface.fill(value, runs[i], runs[i] + runs[i + 1]);
  }
  if (
    !surface.includes(2) ||
    !registeredShore(cols, rows, shore, (i) => surface[i] === 1)
  )
    throw Error("Lake basin requires visible sky and aligned far shore");
}

function validateRiver(map, resources) {
  requireRegion(map, "water");
  const { centerline, drops = [], reflection = [] } = map.water.flow;
  const above = ([, y]) => y / 1000 <= resources.camera.horizon;
  if (centerline.some(above) || drops.some(above) || reflection.some(above))
    throw Error("River control point above horizon");
  // This renderer supports only single-bank, same-column projection.
  const columns = new Set();
  for (const [x, y, u, v] of reflection) {
    const column = Math.min(map.width - 1, Math.floor((x * map.width) / 1000));
    if (x !== u || v >= y || columns.has(column))
      throw Error("Invalid river reflection columns");
    columns.add(column);
  }
  if (columns.size === 1)
    throw Error("Need two distinct river reflection columns");
}

export function regionCapabilities(map) {
  const result = {};
  for (const kind of regions) {
    const runs = kind === "sky" ? map?.runs : map?.regions?.[kind];
    result[kind] = Array.isArray(runs) && runs.length >= 2;
  }
  return result;
}

export function sceneManifest(
  map,
  resources,
  draft = false,
  version = SCENE_VERSION,
) {
  const keys = manifestKeys(version);
  const { foliage, smoke } = validateExtensions(map, version);
  const river = riverEnabled(map, resources?.maps, version, draft);
  const active = regionCapabilities(map);
  const photoBasin =
    version === 2 &&
    !!resources?.calibration?.hydrology &&
    !resources.maps?.optics;
  if (river || foliage || smoke || photoBasin) {
    if (draft || resources?.version !== 2 || !resources.maps)
      throw Error("Scene extensions require audited native maps");
    requireNative({ ...map, manifest: { version }, resources });
    if (river) validateRiver(map, resources);
    if (foliage) requireRegion(map, "trees");
    if (smoke) {
      if (map.type === "interior") requireRegion(map, "window");
      else if (map.type !== "outdoor") throw Error("Missing smoke exterior");
      const sites = smoke.points.map((point) => smokeTexel(map, point));
      if (new Set(sites).size !== sites.length)
        throw Error("Duplicate smoke source texel");
    }
  }
  const lakeIce = active.water && map.waterType === "lake";
  const calibration = resources?.calibration;
  const basin = !!calibration?.hydrology;
  if (
    basin &&
    !(
      lakeIce &&
      active.sky &&
      map.type === "outdoor" &&
      map.shore > 0 &&
      map.shore < 1 &&
      (photoBasin || resources?.maps.optics)
    )
  )
    throw Error(
      "Lake basin requires outdoor sky, lake, registered shore and V1 optics or V2 native maps",
    );
  if (photoBasin) validatePhotoBasin(map);
  if (version === 2 && (resources?.maps?.winter || active.snow))
    mismatch("legacy-winter");
  const values = {
    ...active,
    protected: !!map.regions?.protected?.length,
    lakeIce,
    materials: !!resources,
    optics: !!resources?.maps.optics,
    winter: !!resources?.maps.winter,
    clouds:
      !!resources?.clouds &&
      active.sky &&
      (map.type !== "interior" || active.window),
    projection: !!calibration?.projection,
    basin,
    opticalAtlas: !!calibration?.optics,
    river,
    smoke: smoke?.points.some((p) => p.strength > 0),
    // The capability advertises the control, even when its limit is zero.
    maxFalling: !!foliage,
  };
  const capabilities = {};
  for (const key of keys) capabilities[key] = values[key] ?? false;
  return {
    version,
    id: map.hash,
    renderer: RENDERER_VERSION,
    environment: 1,
    coordinates,
    quality: draft ? "draft" : resources ? "native-audit-v1" : "geometry",

    capabilities,
  };
}

// Only expose known field names in status messages, never paths or parser errors.
function mismatch(field) {
  throw Object.assign(Error("Incompatible scene " + field), {
    sceneIssue: "incompatible-" + field,
  });
}

function match(actual, expected, label) {
  if (!actual || typeof actual !== "object" || Array.isArray(actual))
    mismatch(label);
  for (const [key, value] of Object.entries(expected)) {
    if (key === "capabilities") match(actual[key], value, key);
    else if (actual[key] !== value) mismatch(label + "." + key);
  }
  if (Object.keys(actual).length !== Object.keys(expected).length)
    mismatch(label);
}

// No manifest means the existing V1/V2 contract. Never reinterpret an
// explicitly newer package as an old one. No I/O or image allocation here.
export function validateManifest(map, resources, draft = false) {
  if (map.manifest === undefined) return;
  if (typeof map.hash !== "string" || !digest.test(map.hash) || map.v !== 1)
    mismatch("identity");
  if (
    ![map.width, map.height, map.cols, map.rows].every(
      (n) => Number.isInteger(n) && n > 0,
    ) ||
    map.width * map.height > 64000000 ||
    map.cols * map.rows > 262144 ||
    !Array.isArray(map.runs) ||
    !map.regions ||
    Array.isArray(map.regions) ||
    typeof map.regions !== "object"
  )
    mismatch("geometry");
  const version = map.manifest?.version;
  if (version !== SCENE_VERSION && version !== NEXT_MANIFEST_VERSION)
    mismatch("manifest.version");
  const expected = sceneManifest(map, resources, draft, version);
  match(map.manifest, expected, "manifest");
  return expected;
}

export function checkPacket(map) {
  if (map?.manifest === undefined) {
    if (map) {
      validateExtensions(map, 1);
      riverEnabled(map, map.resources?.maps, 1);
    }
    return;
  }
  const resources = map.resources === undefined ? undefined : resourcesFor(map);
  if (resources && !map.draft) requireNative({ ...map, resources });
  if (resources && !map.native) throw Error("Missing native registration");
  validateManifest(map, resources, map.draft === true);
}

// Shared by the offline packer and the installed scene reader. Raster maps
// carry channel data, so never transcode or colour-correct their bytes.
import { cloudProfile } from "./cloud-profile.js";
import { sceneCalibration } from "./calibration.js";
export const MAP_LIMIT = 48 * 1024 ** 2;
// Some browsers skip large HTTP cache entries. Partition only the transfer,
// never the image. The client authenticates each request and verifies the
// reassembled PNG against the same content digest before decoding.
export function mapParts(bytes) {
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > MAP_LIMIT)
    throw Error("Invalid map size");
  const step = 6 * 1024 ** 2;
  return Array.from({ length: Math.ceil(bytes / step) }, (_, i) => ({
    start: i * step,
    end: Math.min(bytes, (i + 1) * step) - 1,
    query: bytes > step ? "?part6=" + i : "",
    type: bytes > step ? "application/octet-stream" : "image/png",
  }));
}
export const PIXEL_LIMIT = 12_000_000;
export const digest = /^[a-f0-9]{64}$/;
// The optional native winter atlas has its own single-map allocation (≤12 MP).
// All other roles continue to share the original 256 MiB decoded budget.
export function basePixels(role, width, height) {
  return role === "winter" ? 0 : width * height;
}
export const requiredMaps = [
  "albedo",
  "zones",
  "surface",
  "depth",
  "response",
  "details",
];
export const cameraBounds = {
  bearing: [0, 360],
  fov: [15, 180],
  horizon: [0, 1],
  relief: [0.005, 1],
};

export function mapEntries(maps, manifestVersion = 1) {
  if (![1, 2].includes(manifestVersion))
    throw Error("Unsupported scene manifest");
  if (
    !maps ||
    typeof maps !== "object" ||
    Array.isArray(maps) ||
    !Object.hasOwn(maps, "surface") ||
    (Object.hasOwn(maps, "winter") && !Object.hasOwn(maps, "optics")) ||
    Object.keys(maps).some(
      (name) =>
        name !== "optics" &&
        name !== "winter" &&
        !(manifestVersion === 2 && name === "river") &&
        !requiredMaps.includes(name),
    )
  )
    throw Error("Expected surface and only supported scene map names");
  return Object.entries(maps);
}

// waterType alone remains a legacy water surface. Both the calibration
// and its raster must be present before a manifest can enable the new path.
export function riverEnabled(scene, maps, version, draft = false) {
  const declared = Object.hasOwn(scene, "water");
  const raster = !!maps && Object.hasOwn(maps, "river");
  if (!declared && !raster) return false;
  if (
    version !== 2 ||
    draft ||
    scene.waterType !== "river" ||
    !scene.water?.flow ||
    !raster
  )
    throw Error("Expected an audited manifest 2 river with flow and map");
  return true;
}

// Read IHDR before any decoder can expand palette/greyscale to RGBA.
export function pngSize(bytes, role) {
  if (
    bytes.length < 33 ||
    bytes.toString("hex", 0, 16) !== "89504e470d0a1a0a0000000d49484452" ||
    (bytes[24] !== 8 && !(role === "master" && bytes[24] === 16 && bytes[25] === 2)) ||
    ![2, 6].includes(bytes[25]) ||
    bytes[26] !== 0 ||
    bytes[27] !== 0 ||
    bytes[28] > 1
  )
    throw Error("Expected an 8-bit RGB or RGBA PNG or a registered 16-bit RGB master");
  if (role === "river" && bytes[25] !== 6)
    throw Error("RGBA required for river");
  const width = bytes.readUInt32BE(16),
    height = bytes.readUInt32BE(20);
  checkSize(width, height);
  return { width, height };
}

function checkSize(width, height) {
  if (
    ![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 4096) ||
    width * height > PIXEL_LIMIT
  )
    throw Error("Scene map exceeds 4096 or 12 MP");
}

// Texture dimensions depend on the manifest contract, not the material
// version. The latter is already 2 for legacy full-size packages.
export function riverSize(width, height) {
  checkSize(width, height);
  return { width: Math.ceil(width / 4), height: Math.ceil(height / 4) };
}

// Top-left, upright *source* pixel centres. The same UV samples both
// grids, even when the last quarter texel is rounded up. Visibility still
// belongs to the full-resolution shoreline and obstacle masks (T8).
export function riverUV(x, y, width, height) {
  checkSize(width, height);
  if (
    !Number.isInteger(x) ||
    x < 0 ||
    x >= width ||
    !Number.isInteger(y) ||
    y < 0 ||
    y >= height
  )
    throw Error("Pixel outside river source");
  return [(x + 0.5) / width, (y + 0.5) / height];
}

function checkRole(role, map, width, height, version) {
  if (role === "river") {
    if (version !== 2) throw Error("River requires manifest 2");
    const size = riverSize(width, height);
    if (map?.width !== size.width || map?.height !== size.height)
      throw Error("Quarter-size scene map required for river");
  } else if (map?.width !== width || map?.height !== height)
    throw Error("Native-size scene map required for " + role);
}

// Shared descriptor preflight, including the browser before any request.
// Old direct texture-only calls have no registration or manifest.
export function mapDescriptors(resources, registration) {
  if (resources?.version !== 2) throw Error("Unsupported scene resources");
  const { width: w, height: h, manifest } = registration ?? {};
  const version = manifest?.version ?? 1;
  const maps = {};
  const seen = new Map();
  let total = 0,
    pixels = 0;
  for (const [role, m] of mapEntries(resources.maps, version)) {
    const { hash, width, height, bytes } = m ?? {};
    checkSize(width, height);
    if (
      typeof hash !== "string" ||
      !digest.test(hash) ||
      !Number.isInteger(bytes) ||
      bytes < 57 ||
      bytes > MAP_LIMIT
    )
      throw Error("Invalid scene map digest or file size");
    if (version === 2) checkRole(role, m, w, h, version);
    // Only legacy draft maps may differ in size with half-pixel rounding.
    else if (
      registration &&
      (Math.sign(w - h) !== Math.sign(width - height) ||
        Math.abs(width * h - height * w) > Math.max(w, h) / 2)
    )
      throw Error("Scene map must match the upright original's aspect ratio");
    total += bytes;
    pixels += basePixels(role, width, height);
    if (total > 256 * 1024 ** 2 || pixels > 67108864)
      throw Error(
        "Combined scene maps exceed 256 MiB stored or base decode budget",
      );
    const old = seen.get(hash);
    if (
      old &&
      (old.width !== width || old.height !== height || old.bytes !== bytes)
    )
      throw Error("Conflicting scene map descriptors");
    maps[role] = { hash, width, height, bytes };
    seen.set(hash, maps[role]);
  }
  return maps;
}

// Rebuild the public descriptor from allowed fields only. A manifest cannot
// direct the browser or the server to a path supplied by the author.
export function resourcesFor(packet) {
  const { resources } = packet;
  const maps = mapDescriptors(resources, packet);
  const clouds = cloudProfile(resources.clouds, resources.camera);
  const calibration = sceneCalibration(
    resources.calibration,
    resources.camera,
    maps,
    packet.manifest?.version,
  );
  if (resources.camera === undefined) return { version: 2, maps };
  if (
    !resources.camera ||
    typeof resources.camera !== "object" ||
    Array.isArray(resources.camera)
  )
    throw Error("Invalid scene camera");
  const camera = {};
  for (const [key, value] of Object.entries(resources.camera)) {
    if (
      !Object.hasOwn(cameraBounds, key) ||
      !Number.isFinite(value) ||
      value < cameraBounds[key][0] ||
      value > cameraBounds[key][1]
    )
      throw Error("Invalid scene camera");
    camera[key] = value;
  }
  return {
    version: 2,
    maps,
    camera,
    ...(clouds && { clouds }),
    ...(calibration && { calibration }),
  };
}

// Every production map needs an exact role-specific size and registration.
export function requireNative({ width, height, resources, manifest }) {
  for (const key of new Set([
    ...requiredMaps,
    ...Object.keys(resources.maps),
  ])) {
    checkRole(key, resources.maps[key], width, height, manifest?.version);
  }
  if (
    !Object.keys(cameraBounds).every((k) =>
      Number.isFinite(resources.camera?.[k]),
    )
  )
    throw Error("Incomplete camera geometry");
  if (
    resources.maps.river &&
    !(resources.camera.horizon >= 0 && resources.camera.horizon < 1)
  )
    throw Error("Invalid river horizon");
}

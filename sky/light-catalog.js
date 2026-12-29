import { digest, MAP_LIMIT, PIXEL_LIMIT } from "./maps.js";

function check(value) {
  if (!value) throw Error("Invalid or unregistered light catalogue");
}
const sha = (value) => typeof value === "string" && digest.test(value);
const positive = (n) => Number.isSafeInteger(n) && n > 0;
function exact(data, fields) {
  check(data && Object.getPrototypeOf(data) === Object.prototype &&
    Reflect.ownKeys(data).length === fields.length &&
    fields.every((name) => Object.hasOwn(data, name)));
}

function shape(data) {
  const { version, width, height, count } = data;
  check((version === 1 || version === 2) &&
    positive(width) && width <= 4096 && positive(height) && height <= 4096 &&
    width * height <= PIXEL_LIMIT && positive(count) && count <= 60000);
  if (version === 1) return;
  // The private producer checks raw samples before encoding the PNGs.
  const w = data.atlas ? data.atlas.width : data.atlasWidth;
  const h = data.atlas ? data.atlas.height : data.atlasHeight;
  check(positive(w) && positive(h) && w <= 4096 && h <= 4096 &&
    w * h <= 8388608 && count <= w * h);
  return { w, h };
}

function raster(spec) {
  exact(spec, ["hash", "bytes", "width", "height", "encoding"]);
  check(sha(spec.hash) && positive(spec.bytes) && spec.bytes >= 57 &&
    spec.bytes <= MAP_LIMIT && spec.encoding === "RGBA8");
}

// Only a private camera can explicitly request null on an unbound master.
// Omitting an id is never permission to ignore a signed seasonal identity.
export function bindLights(data, map, seasonId) {
  const paired = data?.version === 2;
  exact(data, ["version", "source", "revision", "seasonId", "width", "height",
    "count", "raw", "texture", ...(paired ? ["atlas", "atlasRaw"] : [])]);
  const { source, revision, width, height, count, raw, texture, atlas } = data;
  check(map?.manifest?.version === 2 &&
    sha(source) && source === map.hash && sha(revision) && revision === map.revision &&
    data.seasonId === seasonId &&
    (seasonId === null ? map.seasonId == null : sha(seasonId) && seasonId === map.seasonId));
  shape(data);
  check(width === map.width && height === map.height && sha(raw));
  raster(texture);
  check(texture.width === (paired ? 1024 : 768) &&
    texture.height === Math.ceil(count / 256));
  if (paired) {
    raster(atlas);
    check(sha(data.atlasRaw) && texture.bytes + atlas.bytes <= MAP_LIMIT &&
      atlas.hash !== texture.hash && data.atlasRaw !== raw);
  }
  return data;
}

function rgba(bytes, size) {
  check((bytes instanceof Uint8Array || bytes instanceof Uint8ClampedArray) &&
    bytes.length === size * 4);
}

// At most one bit per texel: no expansion of a possibly malicious rectangle
// list into an unbounded array of overlapping scene fragments.
function claim(bits, index) {
  const at = index >>> 3, bit = 1 << (index & 7);
  check(!(bits[at] & bit));
  bits[at] |= bit;
}

// v2 ids are the 1-based record indices. A group is the stable scheduling
// reference. Different objects in one group may have different ranks.
// 9 explicitly opts a registered safety source into the red beacon waveform.
// Existing kinds, including steady navigation lights (4), never opt in.
function records(data, pixels, atlasPixels) {
  const { w, h } = shape(data);
  rgba(pixels, 1024 * Math.ceil(data.count / 256));
  const view = new DataView(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  const occupied = new Uint8Array(Math.ceil(w * h / 8));
  const cores = atlasPixels && new Uint8Array(Math.ceil(data.width * data.height / 8));
  for (let i = 0; i < data.count * 16; i += 16) {
    const x = view.getUint16(i, true), y = view.getUint16(i + 2, true);
    const dx = view.getUint16(i + 4, true), dy = view.getUint16(i + 6, true);
    const u = view.getUint16(i + 8, true), v = view.getUint16(i + 10, true);
    const group = view.getUint16(i + 12, true), kind = pixels[i + 14];
    check(dx && dy && x + dx <= data.width && y + dy <= data.height &&
      u + dx <= w && v + dy <= h && group >= 1 && group <= 60000 &&
      kind >= 1 && kind <= 9);
    let core = false;
    for (let row = 0; row < dy; row++) {
      const start = (v + row) * w + u;
      for (let col = 0; col < dx; col++) {
        const k = start + col;
        claim(occupied, k);
        if (atlasPixels && atlasPixels[k * 4 + 3] === 255) {
          claim(cores, (y + row) * data.width + x + col);
          core = true;
        }
      }
    }
    if (atlasPixels) check(core);
  }
  check(!pixels.subarray(data.count * 16).some(Boolean));
  return occupied;
}

export function checkLightSamples(data, pixels) {
  if (data.version === 2) {
    records(data, pixels);
    return;
  }
  shape(data);
  // v1: three RGBA texels per emitter, all unused slots zero.
  rgba(pixels, 768 * Math.ceil(data.count / 256));
  const view = new DataView(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  for (let i = 0; i < data.count * 12; i += 12)
    check(view.getUint16(i, true) < 8 * data.width &&
      view.getUint16(i + 2, true) < 8 * data.height &&
      pixels[i + 4] > 0 && pixels[i + 5] > 0 &&
      pixels[i + 6] >= 1 && pixels[i + 6] <= 3);
  check(!pixels.subarray(data.count * 12).some(Boolean));
}

// The standalone check is for incremental decoding. Pass both buffers
// before accepting a pair to enforce ownership, padding and unique cores.
export function checkLightAtlas(data, pixels, table) {
  check(data.version === 2);
  const { w, h } = shape(data);
  rgba(pixels, w * h);
  const used = table === undefined ? null : records(data, table, pixels);
  let cores = 0;
  for (let k = 0; k < w * h; k++) {
    const i = k * 4, alpha = pixels[i + 3];
    const colour = pixels[i] | pixels[i + 1] | pixels[i + 2];
    if (!alpha) check(!colour);
    else {
      if (used) check(used[k >>> 3] & (1 << (k & 7)));
      if (alpha === 255) {
        check(colour);
        cores++;
      }
    }
  }
  check(cores >= data.count);
}

// Same measured channels as the physical shaders. Never infer a material
// from its name, room type, season, brightness, or a sparse sample grid.
export const features = Object.freeze([
  "facade", "glazing", "fabric", "textile", "coat", "reflection",
]);

export function coveredMaterials(kind, plane, width, floor,
  x0 = 0, y0 = 0, x1 = width, y1 = kind.length / (width * 4)) {
  let facade = false, glazing = false, fabric = false, textile = false, coat = false;
  const stride = width * 4;
  rows: for (let y = y0; y < y1; y++) {
    const end = y * stride + x1 * 4;
    for (let i = y * stride + x0 * 4; i < end; i += 4) {
      glazing ||= plane[i + 3] !== 0;
      fabric ||= kind[i + 1] !== 0;
      coat ||= kind[i + 2] !== 0;
      textile ||= kind[i + 3] !== 0;
      // kind.r * axis.a is evaluated after bilinear filtering. A fractional
      // edge can have support across adjacent texels, including a diagonal.
      if (!facade && kind[i]) {
        const x = (i % stride) / 4;
        for (let j = i - stride; j <= i + stride; j += stride) {
          if (j < 0 || j >= plane.length) continue;
          const a = j + 3;
          if (plane[a] || (x && plane[a - 4]) || (x < width - 1 && plane[a + 4])) {
            facade = true;
            break;
          }
        }
      }
      if (facade && glazing && fabric && textile && coat) break rows;
    }
  }
  const present = { facade, glazing, fabric, textile, coat, reflection: coat && floor.coat > 0 };
  return features.filter(role => present[role]);
}

// Index the measured channels once. Keep the complete set of meshes and
// light probes available so resizing never needs another decode or scan.
export function coverageRows(kind, plane, width, floor, start = 0, count) {
  const height = kind.length / (4 * width), step = 64;
  const cols = Math.ceil(width / step), rows = Math.ceil(height / step);
  const masks = new Uint8Array(cols * (count ?? rows));
  for (let y = 0; y < (count ?? rows); y++) {
    for (let x = 0; x < cols; x++) {
      const roles = coveredMaterials(kind, plane, width, floor, x * step, start + y * step,
        Math.min(width, (x + 1) * step), Math.min(height, start + (y + 1) * step));
      for (const role of roles) masks[y * cols + x] |= 1 << features.indexOf(role);
    }
  }
  return masks;
}

// Pack only visibility. Allocation, orientation and channel order match
// the renderer. Duplicate the final sample on odd image dimensions.
export function floorPixels(optics, plane, zones, width, height) {
  // Downsample coverage, never colour. Uniform partial varnish is not AO.
  const w = Math.ceil(width / 2),
    h = Math.ceil(height / 2);
  const data = new Uint8Array(4 * w * h);
  for (let y = 0; y < h; ++y) {
    for (let x = 0; x < w; ++x) {
      let open = 0,
        blocked = 0,
        sky = 0;
      for (let j = 0; j < 2; ++j) {
        const row = Math.min(height - 1, y * 2 + j) * width;
        for (let i = 0; i < 2; ++i) {
          const k = 4 * (row + Math.min(width - 1, x * 2 + i));
          open += plane[k + 3];
          sky += zones[k];
          if (!optics[k + 2]) blocked += 255 - plane[k + 3];
        }
      }
      const n = 4 * (y * w + x);
      data[n] = Math.round(open / 4);
      data[n + 1] = Math.round(blocked / 4);
      data[n + 2] = Math.round(sky / 4);
      data[n + 3] = 255;
    }
  }
  return data;
}

// Use the worker-owned halo copy, after the exact coverage query. The
// original plane remains untouched for window and normal registration.
export function facadePixels(kind, plane) {
  for (let i = 3; i < plane.length; i += 4)
    plane[i] = Math.round(kind[i - 3] * plane[i] / 255);
  return plane;
}

export function materialTiles(kind, plane, width, floor, masks = coverageRows(kind, plane, width, floor)) {
  const height = kind.length / (4 * width), step = 64;
  const cols = Math.ceil(width / step), rows = Math.ceil(height / step);
  if (masks.length !== cols * rows) throw Error("Invalid optical coverage");
  // The glass shader samples projected furnishing through a 3x3 footprint.
  // Express the conservative tile extent in texture coordinates (Y up).
  let left = width, right = 0, top = height, bottom = 0;
  const textile = 1 << features.indexOf("textile");
  for (let i = 0; i < masks.length; i++) {
    if (!(masks[i] & textile)) continue;
    const x = (i % cols) * step, y = Math.floor(i / cols) * step;
    left = Math.min(left, x);
    right = Math.max(right, x + step);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y + step);
  }
  const visible = ([left, top, w, h]) => {
    // Coordinates are top-down. Include both taps of the linear mask filter.
    const x0 = Math.max(0, Math.floor((left * width - 1) / step));
    const y0 = Math.max(0, Math.floor((top * height - 1) / step));
    const x1 = Math.min(cols, Math.ceil(((left + w) * width + 1) / step));
    const y1 = Math.min(rows, Math.ceil(((top + h) * height + 1) / step));
    let mask = 0;
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) mask |= masks[y * cols + x];
    return features.filter((_, index) => mask & (1 << index));
  };
  // Keep the exact same shader and source coordinates. Cull a cell only
  // if every texel in its bilinear footprint has zero measured coverage.
  visible.mesh = role => {
    if (!["fabric", "textile", "facade", "glazing"].includes(role)) return;
    const indices = [];
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if (!visible([x / cols, y / rows, 1 / cols, 1 / rows]).includes(role)) continue;
      const a = y * (cols + 1) + x, b = a + cols + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
    if (indices.length && indices.length < cols * rows * (role === "glazing" ? 5.5 : 4))
      return { cols, rows, indices };
  };
  visible.furnishing = [(left - 1) / width, 1 - (bottom + 1) / height,
    (right + 1) / width, 1 - (top - 1) / height];
  return visible;
}

// On a horizontal floor, reflected rays remain in their source column;
// the planar mirror also sees the horizontally reversed camera. Keep both
// intervals, the complete height, and both taps of each bilinear lookup.
// A tilted reflector or a fabric donor can reach any column.
export function receiverInset(width, crop, normal, fabric) {
  if (fabric || normal[0] !== 0 || normal[1] !== 1 || normal[2] !== 0 ||
      !crop || !crop.every(Number.isFinite) || !(crop[2] > 0 && crop[3] > 0)) return 0;
  const margin = Math.min(crop[0], 1 - crop[0] - crop[2]);
  return Math.max(0, Math.floor((width * margin - 1) / 64) * 64);
}

// Only the registered plane and sky/water mask use this transform. The
// room probe can still read the full-width furnishing and gain maps.
export const receiverCoords = `
  uniform vec3 uReceiver;
  // Three's numeric textures are uploaded with flipY, the environment is top-down.
  vec2 fogUV(vec2 p){return vec2(p.x,1.-p.y);}
  vec2 receiverUV(vec2 p){return vec2(p.x*uReceiver.y-uReceiver.z,p.y);}
  ivec2 receiverCell(ivec2 p){return p-ivec2(int(uReceiver.x),0);}
`;

// WebGL2 allocates immutable storage on first upload. A CanvasTexture
// keeps the same mutable canvas object across resizes, so compare the last
// uploaded extent, not texture.image or the CSS size. Dispose just the
// backing storage before reuse by the room probes and the main camera.
export function liveFrame(texture) {
  let width = 0, height = 0;
  return () => {
    const frame = texture.image;
    const resized = width !== frame.width || height !== frame.height;
    if (resized && width && height) texture.dispose();
    width = frame.width;
    height = frame.height;
    texture.needsUpdate = true;
    return resized;
  };
}

import { fitBank, bankSpan } from "../../sky/river-projection.js";
import { extensionLimits } from "../../sky/calibration.js";

export function riverSettings({ water: { flow }, resources }) {
  return [
    flow.speed ?? extensionLimits.speed,
    Number(flow.freeze ?? extensionLimits.freeze),
    resources.camera.horizon,
    flow.seed ?? 0.173,
  ];
}

// Prepare only an upload copy. Each authenticated header gives the
// beginning of a wet run and the last wet row before it. A one-column
// dry island (often a railing or a tree tip) can occlude a ray, but
// cannot establish a new horizontal reflection plane for every row below.
// Keep the original pixel membership, opacity and flow tiles untouched.
export function prepareRiverAtlas(atlas, height) {
  const {width, spans, pixels} = atlas;
  if (spans < 2) return atlas;
  const out = new Uint8Array(pixels);
  const scale = Math.max(1, height / 1000);
  const radius = Math.ceil(scale);
  const read = (p, k) => p[k] + 256 * p[k + 1];
  const write = (k, value) => {
    out[k] = value & 255;
    out[k + 1] = value >> 8;
  };
  // Associate occluders by their vertical overlap, not by ordinal:
  // a slit above a bridge can change the number of runs in a column.
  function overlaps(x, above, top) {
    for (let j = 1; j < spans; ++j) {
      const k = 4 * (width * j + x);
      const y = read(pixels, k);
      if (!y) break;
      const end = read(pixels, k + 2);
      if (end && Math.min(top, y) > Math.max(above, end)) return true;
    }
    return false;
  }
  for (let x = 0; x < width; x++) {
    let prior = 4 * x;
    for (let j = 1; j < spans; j++) {
      const k = 4 * (width * j + x);
      const top = read(pixels, k), above = read(pixels, k + 2);
      if (!top) break;
      let support = 0;
      for (const dx of [-1, 1]) {
        for (let i = 1; i <= radius; i++) {
          const neighbour = x + dx * i;
          if (neighbour < 0 || neighbour >= width ||
              !overlaps(neighbour, above, top)) break;
          support++;
        }
      }
      // Require a resolved footprint in each dimension. Unresolved dry
      // pixels still block taps through the original full-size mask.
      if (support < radius || top - above <= scale) {
        out.set(out.subarray(prior, prior + 4), k);
      } else prior = k;
    }
  }
  // Where a bridge runs into the skyline the narrow water above it can
  // disappear between two columns. Propagate the measured thickness of
  // the deck along its support line, never across an uncovered crossing.
  const soffits = new Float32Array(width);
  const planes = crossingPlanes(width, height, out, spans, soffits);
  if (planes) {
    const depth = new Float32Array(width);
    const slot = new Int32Array(width).fill(-1);
    for (let x = 0; x < width; x++) {
      const edge = planes[2 * x];
      if (!edge) continue;
      for (let j = 0; j < spans; j++) {
        const k = 4 * (width * j + x);
        if (read(out, k) !== edge) continue;
        slot[x] = k;
        const above = read(out, k + 2);
        if (above) depth[x] = planes[2 * x + 1] - above;
        break;
      }
    }
    const reach = Math.ceil(72 * scale);
    for (let x = 0; x < width; x++) {
      if (slot[x] < 0 || depth[x]) continue;
      let sum = 0, w = 0;
      for (const dx of [-1, 1]) {
        for (let i = 1; i <= reach; i++) {
          const col = x + dx * i;
          if (col < 0 || col >= width || slot[col] < 0) break;
          if (depth[col]) {
            sum += depth[col] / i;
            w += 1 / i;
          }
        }
      }
      if (!w) continue;
      const cutoff = Math.round(planes[2 * x + 1] - sum / w);
      if (cutoff <= 0 || cutoff >= planes[2 * x]) continue;
      // Multiple tile entries can use the same merged optical plane.
      for (let k = slot[x]; k < 4 * width * spans; k += 4 * width)
        if (read(out, k) === planes[2 * x]) write(k + 2, cutoff);
    }
  }
  return { ...atlas, pixels: out, planes, soffits };
}

// Unit 1 already holds the verified, unpremultiplied source mask. Reduce
// just the surveyed columns once, before any seasonal composition. The
// small lookup row shares unit 15 with the sky pass, never with lake gusts.
export function uploadRiverBank(gl, area, flow) {
  const { width, height } = area;
  const anchors = flow.reflection ?? [];
  const { from, to } = bankSpan(width, anchors);
  const water = new Uint8Array(anchors.length ? width * height : 0);
  const tx = gl.TEXTURE_2D;
  const active = gl.getParameter(gl.ACTIVE_TEXTURE);
  const target = gl.READ_FRAMEBUFFER,
    old = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
  if (anchors.length) {
    const frame = gl.createFramebuffer();
    if (!frame) throw Error("River mask unavailable");
    try {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindFramebuffer(target, frame);
      gl.framebufferTexture2D(
        target,
        gl.COLOR_ATTACHMENT0,
        tx,
        gl.getParameter(gl.TEXTURE_BINDING_2D),
        0,
      );
      if (gl.checkFramebufferStatus(target) !== gl.FRAMEBUFFER_COMPLETE)
        throw Error("River mask unreadable");
      // A bend can reach below both of its reflection anchors. Match the
      // offline silhouette exactly, with bounded readback scratch space.
      const w = to - from,
        rows = Math.min(height, 512);
      const bytes = new Uint8Array(w * rows * 4);
      for (let y0 = 0; y0 < height; y0 += rows) {
        const h = Math.min(rows, height - y0);
        gl.readPixels(from, y0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++)
            water[(y + y0) * width + from + x] = bytes[(y * w + x) * 4 + 1];
      }
    } finally {
      gl.bindFramebuffer(target, old);
      gl.deleteFramebuffer(frame);
      gl.activeTexture(active);
    }
  }
  const profile = fitBank({ width, height, water }, anchors, { from, to });
  const atlas = area.channelAtlas;
  if (atlas?.spans > 1) {
    const planes = atlas.planes ?? crossingPlanes(width, height, atlas.pixels, atlas.spans);
    // B=0 keeps these out of the surveyed bank path, including on ice.
    if (planes)
      for (let x = 0; x < width; x++) {
        if (planes[2 * x] && !profile[4 * x + 3])
          // With no surveyed scale (B=0), G is free for the underside
          // silhouette. A pier can project far below the underside.
          profile.set([planes[2 * x], atlas.soffits?.[x] || 1, 0, planes[2 * x + 1]], 4 * x);
      }
  }
  gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(tx, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  const data = area.geometry ?? profile;
  if (area.geometry) data.set(profile);
  gl.texImage2D(tx, 0, gl.RGBA32F, width, data.length / (4 * width), 0, gl.RGBA, gl.FLOAT, data);
  return profile;
}

// Wet-span headers are part of the authenticated plate. Detect a dry
// crossing only with repeated supports projecting below the same soffit.
// Keep contact (reflection plane) separate from coverage (first wet row).
// No extra texture, plate rewrite or GPU mask readback. Missing evidence
// leaves the existing local reach unchanged.
export function crossingPlanes(width, height, pixels, spans, soffits) {
  if (spans < 2) return;
  const edges = new Int32Array(width);
  const split = new Uint8Array(width);
  const scale = height / 1000;
  for (let x = 0; x < width; x++) {
    for (let j = 0; j < spans; j++) {
      const p = 4 * (j * width + x);
      const edge = pixels[p] + 256 * pixels[p + 1];
      if (!edge || edge >= height) break;
      // Ignore isolated slits between railings above the deck.
      if (j && edge - edges[x] < 2 * scale) continue;
      if (j) split[x] = 1;
      edges[x] = edge;
    }
  }
  const radius = Math.ceil(20 * scale);
  const groups = [];
  for (let x = 0; x < width; x++) {
    if (!edges[x]) continue;
    const row = edges.slice(Math.max(0, x - radius), x + radius + 1).sort();
    const delta = edges[x] - row[row.length >> 1];
    if (delta < 4 * scale || delta > 28 * scale) continue;
    const prev = groups.at(-1);
    if (
      !prev ||
      x - prev.end > 2 * scale ||
      Math.abs(edges[x] - prev.y) > 3 * scale
    )
      groups.push({ start: x, end: x, y: edges[x], n: 1 });
    else {
      prev.end = x;
      prev.y += (edges[x] - prev.y) / ++prev.n;
    }
  }
  const supports = groups
    .filter((g) => g.n >= 3 * scale && g.end - g.start <= 17 * scale)
    .map((g) => ({ x: Math.round((g.start + g.end) / 2), y: g.y, start: g.start, end: g.end }));
  const pairs = [];
  for (let i = 1; i < supports.length; i++) {
    const a = supports[i - 1],
      b = supports[i];
    const dx = b.x - a.x;
    if (dx < 10 * scale || dx > 72 * scale || Math.abs(b.y - a.y) > 0.36 * dx)
      continue;
    const contact = (x) => a.y + ((b.y - a.y) * (x - a.x)) / dx;
    let seen = 0,
      gap = 0;
    for (let x = a.x; x <= b.x; x++) {
      const delta = contact(x) - edges[x];
      if (delta >= -2 * scale && delta < 28 * scale) {
        if (delta > 3 * scale) seen++;
        gap += split[x];
      }
    }
    if (seen < 0.45 * dx) continue;
    pairs.push({ a, b, gap, contact });
  }
  // Require a visible water strip behind the crossing. One adjacent
  // span can be hidden at a steep bend. Do not extrapolate past a pier.
  const planes = new Float32Array(width * 2);
  let found = false;
  for (const [i, { a, b, gap, contact }] of pairs.entries()) {
    if (
      !gap &&
      !(pairs[i - 1]?.b === a && pairs[i - 1].gap) &&
      !(pairs[i + 1]?.a === b && pairs[i + 1].gap)
    )
      continue;
    // Fit the underside in the open span. Only the support face below
    // it can appear in a ray looking up from the water. The deck seen
    // from the camera above is an opposing face. Exclude the pier caps
    // and use the median clearance to reject railings and isolated slits.
    const clearance = [];
    for (let x = a.end + 1; x < b.start; x++) {
      const d = contact(x) - edges[x];
      if (d > 3 * scale && d < 28 * scale) clearance.push(d);
    }
    clearance.sort((x, y) => x - y);
    const headroom = clearance[clearance.length >> 1];
    // Continue across the support itself to its outer silhouette.
    // Ending at the centroid introduces a seam through a single pier.
    for (let x = a.start; x <= b.end; x++) {
      const delta = contact(x) - edges[x];
      if (delta < -2 * scale || delta > 28 * scale) continue;
      if (soffits && headroom) {
        soffits[x] = Math.min(edges[x], contact(x) - headroom);
      }
      planes[x * 2] = edges[x];
      planes[x * 2 + 1] = Math.max(edges[x], contact(x));
      found = true;
    }
  }
  return found ? planes : undefined;
}

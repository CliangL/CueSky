// Some registered plates combine constant-range walls and a decreasing
// ground-plane ramp. At their join a nearer roof can acquire a *larger*
// range than the wall it cuts off. Recover the occlusion order, never
// metric distances. Only a tall, planar skyline terminating in a sustained
// horizontal step is evidence. Slopes, gaps and isolated poles abstain.
//
// Input is the unmodified R8 range plane or the decoded RGBA depth map.
// Return compact spans so the uploader can borrow even a shared bitmap.
export function skylineOrder(data, width, height) {
  const stride = data?.length / (width * height);
  if ((stride !== 1 && stride !== 4) || width < 16 || height < 32) return [];
  const at = (x, y) => data[(y * width + x) * stride];
  // Compare at four-bit precision; finely quantised sub-facets may
  // have neighbouring R8 codes even on a single registered wall.
  const bin = 16;
  const line = Math.max(2, Math.round(height / 512));
  const span = Math.max(12, Math.round(height / 32));
  const columns = [];
  // Require open sky above the wall, not an arbitrary distant pixel.
  for (let x = 0; x < width; ++x) {
    let sky = 0;
    for (let y = 0; y + span + line < height; ++y) {
      if (at(x, y) === 255) { sky++; continue; }
      const above = sky;
      sky = 0;
      if (above < span) continue;
      const top = y;
      // Mesh boundaries may carry a coverage sample. Estimate the wall
      // only from its interior. Ignore sub-facets within one depth bin.
      const z = at(x, top + line);
      let end = top + line, lo = z, hi = z;
      while (end < height) {
        const code = at(x, end);
        // A single sky sample along a sloped eave is a coverage hole.
        // Keep the aperture intact and require matching depth behind it.
        if (code === 255 && end > top + line && end - top < span &&
            end + 1 < height && at(x, end + 1) === at(x, end - 1)) {
          ++end;
          continue;
        }
        // A descending ground ramp is distinct from another flat facet
        // even when its initial jump fits inside the quantisation bin.
        if (end - top >= span && code > hi + 1 && end + line < height &&
            at(x, end + line) < code && at(x, end + line) > hi) break;
        if (Math.max(hi, code) - Math.min(lo, code) >= bin) break;
        lo = Math.min(lo, code);
        hi = Math.max(hi, code);
        ++end;
      }
      if (end - top < span || end + line >= height || hi >= 255 - bin) continue;
      let contact = 255, equal = 0, facets = 0;
      for (let j = 0; j < line; ++j) {
        const value = at(x, end + j);
        contact = Math.min(contact, value);
        if (value === 255) contact = 0;
      }
      if (contact <= hi + 1) continue;
      for (let j = top + line; j < end; ++j) {
        const value = at(x, j);
        if (value === at(x, j - 1)) ++equal;
        if (value === lo || value === hi) ++facets;
      }
      // Alternating codes on a mullion are two flat facets, not a ramp.
      if (equal < .85 * (end - top - line) && facets < end - top - line) continue;
      columns.push({ x, top, end, hi, contact });
      break;
    }
  }

  const spans = [];
  for (let i = 0; i < columns.length;) {
    const start = columns[i++];
    const adjacent = [start];
    while (i < columns.length) {
      const next = columns[i], prev = adjacent.at(-1);
      // Require a common base. A sloping roof can rise much faster
      // than a horizontal foreground edge over the same columns.
      if (next.x - prev.x > line || Math.abs(next.end - start.end) > line ||
          Math.abs(next.top - prev.top) > span || Math.abs(next.hi - start.hi) >= bin) break;
      adjacent.push(next);
      ++i;
    }
    const last = adjacent.at(-1);
    if (adjacent.length < 2 * line || adjacent.length < .8 * (last.x - start.x + 1)) continue;
    // One distance for the connected back wall. Do not extrude the
    // shape of each foreground object vertically up its facade.
    const contacts = adjacent.map(c => c.contact).sort((a, b) => a - b);
    const back = Math.min(254, contacts[Math.floor(.9 * (contacts.length - 1))] + 1);
    for (let k = 0; k < adjacent.length; ++k) {
      const right = adjacent[k], left = adjacent[k - 1] ?? right;
      for (let x = k ? left.x + 1 : right.x; x <= right.x; ++x) {
        const top = x === right.x ? right.top : Math.max(left.top, right.top);
        const end = x === right.x ? right.end : Math.min(left.end, right.end);
        if (x !== right.x) {
          // Do not fill a slit that opens on sky, water or another wall.
          let y = top + line;
          while (y < end && Math.abs(at(x, y) - right.hi) < bin) ++y;
          if (y !== end) continue;
        }
        spans.push({ x, top, end, back });
      }
    }
  }
  return spans;
}

// Change R only, for the duration of the synchronous upload. Depth can
// share a decode with other roles or another renderer. Restore on failure.
export function withOrderedDepth(pixels, width, height, upload) {
  if (pixels?.length !== width * height * 4) return upload();
  const spans = skylineOrder(pixels, width, height);
  if (!spans.length) return upload();
  const saved = new Uint8Array(spans.reduce((sum, s) => sum + s.end - s.top, 0));
  let i = 0;
  for (const { x, top, end, back } of spans) {
    for (let y = top; y < end; ++y) {
      const index = (y * width + x) * 4;
      saved[i++] = pixels[index];
      pixels[index] = Math.max(pixels[index], back);
    }
  }
  try {
    // A water ray needs the authored range. Send only the overwritten
    // columns, never the temporary order values as a distance estimate.
    return upload({ spans, saved });
  } finally {
    i = 0;
    for (const { x, top, end } of spans)
      for (let y = top; y < end; ++y) pixels[(y * width + x) * 4] = saved[i++];
  }
}

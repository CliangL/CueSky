// The authored range is also used as an atmospheric layer index.
// A continuous vertical face can cross several of those layers. In
// camera tangent space relative height is affine in direction at fixed
// range. Its intercept at the level of the water gives the virtual foot.
// The unknown scale of the height field cancels in this fit.
function elevationRuns(
  x,
  width,
  bank,
  H,
  focal,
  relief,
  zones,
  depth,
  read,
  fit,
) {
  const runs = [];
  const error = fit[2];
  const minRows = Math.max(8, Math.ceil(4 * error));
  let first = 0,
    previous = 0;
  function close(end) {
    const n = end - first;
    if (n < minRows || relief[first * width + x] - previous < 8) return;
    let a = 0,
      b = 0,
      aa = 0,
      ab = 0,
      bb = 0;
    let near = -Infinity,
      far = Infinity,
      low = 255,
      high = 0;
    let consistent = 0;
    const mid = (first + end) >> 1;
    const centre = fit[0] + (read(mid, mid * width + x) * fit[1]) / 255;
    for (let y = first; y < end; ++y) {
      const i = y * width + x;
      const t = focal * Math.tan((y + 0.5 - H) / focal);
      const h = relief[i];
      a += t;
      b += h;
      aa += t * t;
      ab += t * h;
      bb += h * h;
      const base = fit[0] + (read(y, i) * fit[1]) / 255;
      if (Math.abs(base - centre) <= 2 * error) consistent++;
      near = Math.max(near, base);
      far = Math.min(far, base);
      low = Math.min(low, depth[i]);
      high = Math.max(high, depth[i]);
    }
    aa -= (a * a) / n;
    ab -= (a * b) / n;
    bb -= (b * b) / n;
    // Reject non-planar relief and unsupported extrapolation behind a
    // screen of trees. A well-resolved constant range already reaching
    // the bottom of its wall is better evidence than a second estimate.
    if (
      !(ab < 0 && aa > 0) ||
      bb - (ab * ab) / aa > n ||
      near > bank + error ||
      far <= H ||
      (consistent >= 0.85 * n && centre + error >= end)
    )
      return;
    const intercept = (a - (b * aa) / ab) / n;
    const foot = H + focal * Math.atan(intercept / focal);
    if (
      !Number.isFinite(foot) ||
      foot < end - error ||
      foot > bank ||
      foot <= H ||
      foot - end > n ||
      Math.abs(foot - far) < error
    )
      return;
    // Negative W encodes the inclusive depth-code bounds of a fitted
    // span. Positive W retains the original single-code representation.
    runs.push([first, Math.min(foot, end), foot, -(1 + low + 256 * high)]);
  }
  for (let y = 0; y <= bank; ++y) {
    const i = y * width + x,
      k = 4 * i;
    // A break in the height ramp is an occlusion boundary, even when
    // range quantisation puts both towers in the same bin.
    const b =
      y < bank &&
      !zones[k] &&
      !zones[k + 1] &&
      !zones[k + 2] &&
      !zones[k + 3] &&
      depth[i] < 255
        ? relief[i]
        : 0;
    const split = !b || !previous || b > previous || previous - b > 3;
    if (split && previous) close(y);
    if (split && b) first = y;
    previous = b;
  }
  return runs;
}

// One vertical range profile per registered camera column. Derive the
// candidate surfaces once, before waves displace the ray. Do not cache a
// particular reflection, light level, viewport, frame or weather here.
export function riverGeometry(
  zones,
  depth,
  width,
  height,
  fit,
  horizon,
  patch,
  relief,
  fov,
) {
  if (
    !fit?.[3] ||
    !(fit[1] < 0) ||
    !(horizon > 0 && horizon < 1) ||
    depth?.length !== width * height ||
    zones?.length !== 4 * depth.length
  )
    return null;
  const H = horizon * height;
  const error = fit[2],
    step = fit[1] / 255;
  // The source texture has one quantised distance per texel. A run
  // smaller than its uncertainty is still handled by the fine ray pass.
  const minimum = Math.max(2, Math.ceil(2 * error));
  const edits = new Map();
  if (patch) {
    let offset = 0;
    for (const { x, top, end } of patch.spans) {
      edits.set(x, { top, end, offset });
      offset += end - top;
    }
  }
  const focal =
    relief?.length === depth.length &&
    Number.isFinite(fov) &&
    fov > 0 &&
    fov < 180
      ? width / ((fov * Math.PI) / 180)
      : 0;
  const columns = [];
  let total = 0;
  for (let x = 0; x < width; x++) {
    let bank = 0;
    for (let y = Math.floor(H); y < height; y++) {
      if (zones[4 * (y * width + x) + 1] >= 128) {
        bank = y;
        break;
      }
    }
    if (bank <= H) continue;
    const edit = edits.get(x);
    if (edit) {
      // A column may contain both a skyline and a foreground override.
      // Near-bank changes cannot intersect this ray. Do not suppress
      // fine depth tracing anywhere between the two silhouettes.
      edit.end = Math.min(edit.end, bank);
      const unchanged = y =>
        depth[y * width + x] === patch.saved[edit.offset + y - edit.top];
      while (edit.end > edit.top && unchanged(edit.end - 1)) --edit.end;
      while (edit.end > edit.top && unchanged(edit.top)) {
        ++edit.offset;
        ++edit.top;
      }
      if (edit.end <= edit.top) edits.delete(x);
    }
    const read = (y, i) =>
      edit && y >= edit.top && y < edit.end
        ? patch.saved[edit.offset + y - edit.top]
        : depth[i];
    const faces = focal
      ? elevationRuns(x, width, bank, H, focal, relief, zones, depth, read, fit)
      : [];
    const spans = faces.slice();
    let active = 0;
    let start = 0,
      last = -1;
    for (let y = 0; y <= bank; y++) {
      const i = y * width + x;
      // Read the authored R8, even under a foreground roof sorted for fog.
      while (active < faces.length && y >= faces[active][1]) ++active;
      const d =
        y === bank ||
        zones[4 * i] ||
        zones[4 * i + 1] ||
        (active < faces.length && y >= faces[active][0])
          ? -1
          : read(y, i);
      if (d === last) continue;
      if (last >= 0 && last < 255 && y - start >= minimum) {
        const foot = fit[0] + step * last;
        // A point below its own footprint cannot be an upright face.
        // No projection of nearer objects onto the far shore.
        if (foot > H && foot <= bank + error && foot > start + error) {
          const end = Math.min(y, foot);
          // Preserve the upload code solely to verify a wave-displaced tap
          // stays on the source. Only the original range determines foot.
          const mid = Math.floor((start + end) * 0.5);
          spans.push([start, end, foot, depth[mid * width + x]]);
        }
      }
      start = y;
      last = d;
    }
    spans.sort((a, b) => b[2] - a[2]);
    columns[x] = spans;
    total += spans.length;
  }
  if (!total) return null;
  // Ragged columns: an unusually long skyline cannot multiply the memory
  // cost of every other column. Exact integer addresses in a float32.
  if (total >= 2 ** 24) return null;
  // Rows 0..2 remain the surveyed edge and moving vehicle apertures.
  // Header: count (half bit marks a relief fit) and vertical extent of
  // any sightline-only override. Integer offsets remain bit-exact.
  const out = new Float32Array(4 * width * (4 + Math.ceil(total / width)));
  let offset = 0;
  columns.forEach((spans, x) => {
    const edit = edits.get(x);
    out.set(
      [
        spans.length + (spans.some((p) => p[3] < 0) ? 0.5 : 0),
        edit?.top ?? 0,
        edit?.end ?? 0,
        offset,
      ],
      4 * (3 * width + x),
    );
    for (let j = 0; j < spans.length; j++)
      out.set(spans[j], 4 * (4 * width + offset++));
  });
  return out;
}

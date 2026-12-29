// Keep the projected section interpolation identical to basinCost in
// lake-front.glsl. Each section has one maximum, so its minimum over a
// horizontal footprint occurs at either endpoint.
function section(lakeSections, i, x) {
  if (!i) return 0;
  const at = i * 4,
    l = lakeSections[at],
    c = lakeSections[at + 1],
    r = lakeSections[at + 2],
    peak = lakeSections[at + 3];
  if (x < l || x > r) {
    // The shallow apron cools first. Its depth increases more steeply
    // on approaching the channel. No minimum away from either bank.
    const t = x < l ? x / l : (1 - x) / (1 - r);
    const rise = x < l ? 0.388 - 0.21 * (i / 32) ** 2 : 0.388;
    return 0.39 + (t - 1) * (1 + 0.52 * t) * rise;
  }
  return 0.39 + (peak - 0.39) * (x < c ? (x - l) / (c - l) : (r - x) / (r - c));
}

// The envelope includes both sections touched by each row. The shader's
// fine ridges may advance by .035, the pixel footprint by .009. Thaw
// and the positive shoulder only retreat. Keep an extra margin for AA.
export function lakeClearance(sections, left, right, far, near) {
  if (!(
    left >= 0 &&
    left < right &&
    right <= 1 &&
    far >= 0 &&
    far < near &&
    near <= 1
  ))
    return 0;
  let load = 1;
  for (let i = Math.floor(far * 32); i <= Math.ceil(near * 32); i++)
    load = Math.min(
      load,
      section(sections, i, left),
      section(sections, i, right),
    );
  return Math.max(0, load - 0.05);
}

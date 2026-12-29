// Shared projection for a single, unobstructed bank at master resolution.
// Do not interpolate over a hidden bend or use a global mirror line.
export function fitBank({ width, height, water }, anchors, { from, to }) {
  if (!(
    Number.isInteger(from) &&
    from >= 0 &&
    from < to &&
    Number.isInteger(to) &&
    to <= width
  ))
    throw Error("Invalid bank span");
  const profile = new Float32Array(width * 4);
  if (!anchors.length) return profile;
  const clamp = (x, n) => Math.max(0, Math.min(x, n - 1));
  const row = (x) => {
    for (let y = 0; y < height; y++) if (water[x + width * y] >= 128) return y;
    return null;
  };
  const silhouette = [],
    bank = [];
  for (let x = from; x < to; x++) silhouette[x] = row(x);
  // A foreground tuft can move the first wet pixel by several rows.
  // Smooth the projection axis only. Keep the visible edge at full size.
  for (let x = from; x < to; x++) {
    const y = silhouette[x];
    if (y === null) throw Error("Break in reflection bank");
    let s = 0,
      n = 0;
    for (let j = Math.max(from, x - 9); j <= Math.min(to - 1, x + 9); j++) {
      if (silhouette[j] === null || Math.abs(silhouette[j] - y) > 12) continue;
      const weight = 10 - Math.abs(j - x);
      s += weight * silhouette[j];
      n += weight;
    }
    bank[x] = s / n;
  }
  const pairs = anchors
    .map(([x, y, u, v]) => {
      if (
        ![x, y, u, v].every((a) => Number.isFinite(a) && a >= 0 && a <= 1000) ||
        u !== x
      )
        throw Error("Expected vertical reflection pairs");
      const i = clamp(Math.floor((x * width) / 1000), width);
      const b = bank[i],
        p = (y * height) / 1000,
        q = (v * height) / 1000;
      if (
        b == null ||
        p <= b ||
        q >= b ||
        water[i + width * clamp(Math.floor(p), height)] < 128 ||
        water[i + width * Math.floor(q)] >= 128
      )
        throw Error("Unusable reflection pair");
      return [i, (b - q) / (p - b)];
    })
    .sort((a, b) => a[0] - b[0]);
  if (pairs.length < 2 || pairs.some(([x], i) => i && x === pairs[i - 1][0]))
    throw Error("Need two distinct reflection columns");
  let j = 1;
  for (let x = pairs[0][0]; x <= pairs.at(-1)[0]; x++) {
    if (x > pairs[j][0]) j++;
    const [a, l] = pairs[j - 1],
      [b, r] = pairs[j];
    const weight = (x - a) / (b - a);
    // An open frame edge has no unresolved shore beyond it, so fading
    // there would leave a visible strip of unreflected water.
    const blend = Math.min(
      160,
      Math.max(1, (pairs.at(-1)[0] - pairs[0][0]) * 0.2),
    );
    const fade = Math.min(
      1,
      pairs[0][0] === 0 ? 1 : (x - pairs[0][0]) / blend,
      pairs.at(-1)[0] === width - 1 ? 1 : (pairs.at(-1)[0] - x) / blend,
    );
    profile.set([bank[x], l + (r - l) * weight, fade, 1], x * 4);
  }
  return profile;
}

// The calibrated span is independent of the visible crop and the season.
export function bankSpan(width, anchors = []) {
  if (!anchors.length) return { from: 0, to: width };
  const cols = anchors.map((a) =>
    Math.min(width - 1, Math.floor((a[0] * width) / 1000)),
  );
  return { from: Math.min(...cols), to: Math.max(...cols) + 1 };
}

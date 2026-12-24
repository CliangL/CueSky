// Tileable turbulence with five octaves. RGB-independent random channels
// in the same texture supply stable impact times, offsets and intensities.
let tile;
export function turbulence() {
  if (tile) return tile;
  const n = 256,
    out = new Uint8Array(n * n * 4);
  let seed = 529;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < out.length; i++) out[i] = random() * 256;
  const heights = new Float32Array(n * n);
  const ease = (x) => x * x * (3 - 2 * x);
  let total = 0;
  for (let scale = 32, weight = 1; scale >= 1; scale /= 2, weight *= 0.55) {
    const dim = n / scale;
    const a = Float32Array.from({ length: dim * dim }, random);
    total += weight;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const j = Math.floor(y / scale),
          i = Math.floor(x / scale);
        const u = ease(x / scale - i),
          v = ease(y / scale - j);
        const right = (i + 1) % dim,
          below = (j + 1) % dim;
        heights[x + y * n] +=
          weight *
          ((1 - v) * (a[i + j * dim] * (1 - u) + a[right + j * dim] * u) +
            v * (a[i + below * dim] * (1 - u) + a[right + below * dim] * u));
      }
  }
  for (let i = 0; i < heights.length; i++)
    out[i * 4] = Math.min(
      255,
      Math.max(0, (heights[i] / total - 0.5) * 310 + 128),
    );
  return (tile = out);
}

// Spatial frequencies are integer multiples of 1/L. Time is continuous:
// each travelling component uses its own dispersion, never a loop period.
export const grid = 128;
export const lengths = [29.7, 5.13]; // metres, large wind waves and short ripples
const tau = 2 * Math.PI;

export function lakeSpectrum() {
  let seed = 0x7e362b41;
  const uniform = () =>
    ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
  const table = new Float32Array(4 * grid * grid);
  const sum = [0, 0];
  for (let i = 0; i < grid * grid; ++i) {
    let x = i % grid,
      y = Math.floor(i / grid);
    if (x >= grid / 2) x -= grid;
    if (y >= grid / 2) y -= grid;
    const n = Math.hypot(x, y);
    // No DC, self-conjugate Nyquist modes or near-Nyquist stair steps.
    if (n < 2 || n > grid * 0.415) continue;
    for (let band = 0; band < 2; ++band) {
      const k = (tau * n) / lengths[band];
      const j = i * 4 + 2 * band;
      // A fetch-limited lake: no ocean swell. A wide, windowed spectrum
      // of slopes, with independent Rayleigh amplitudes and random phases.
      const cut = band ? 8.6 : 2.95;
      const roll = band ? 41 : 9.1;
      const window = Math.exp(-((cut / k) ** 2) - (k / roll) ** 4);
      const amplitude = Math.sqrt(-2 * Math.log(uniform()) * window) / n;
      table[j] = amplitude;
      table[j + 1] = tau * uniform();
      sum[band] += amplitude * amplitude;
    }
  }
  for (let i = 0; i < table.length; i += 2)
    table[i] *= Math.sqrt(2 / sum[(i >> 1) & 1]);
  return table;
}

// Wind components in the fixed frame of the lake. A weather change alters
// energy in each direction without rotating the lake around the viewer.
export function lakeWind(east, north, bearing) {
  const a = (bearing * Math.PI) / 180;
  const len = Math.hypot(east, north);
  if (len < 1e-5) return [0, 0, 0, 0];
  // Weather reports km/h. A modest breeze still has considerable
  // crosswind energy. Narrow the directional lobe up to 9 m/s.
  return [
    (east * Math.cos(a) - north * Math.sin(a)) / len,
    -(east * Math.sin(a) + north * Math.cos(a)) / len,
    Math.min(1, len / 32.4),
    0,
  ];
}

// A rain gauge describes an interval. Vary the instantaneous rate around
// that reference without writing simulated values back to the observation.
// Interpolate independent knots, not a short loop or frame-by-frame jitter.
function sample(i) {
  i = Math.imul(i ^ (i >>> 16), 0x7feb352d);
  i = Math.imul(i ^ (i >>> 15), 0x846ca68b);
  return ((i ^ (i >>> 16)) >>> 0) / 2147483648 - 1;
}

function noise(seed, x) {
  const i = Math.floor(x);
  const f = x - i;
  const a = sample(seed + i);
  return a + (sample(seed + i + 1) - a) * f * f * (3 - 2 * f);
}

// xyzw = gauge multiplier, broad and narrow band phases, texture offset.
export function rainPattern(t, seed) {
  const key = (seed * 4294967296) >>> 0;
  const slow = noise(key, t / 10.7);
  const burst = noise(key ^ 0x569733, t / 3.6);
  const fine = noise(key ^ 0x6947be, t / 1.4);
  return [
    1 + 0.17 * slow + 0.23 * burst + 0.08 * fine,
    6.28 * seed + 1.13 * noise(key ^ 0x3817, t / 7.8),
    17.93 * seed + 1.42 * noise(key ^ 0x978d, t / 4.7),
    seed,
  ];
}

// weatherProfile maps rate to f = 1/(1+(4/rate)^0.7). Apply the
// multiplier to rate in that domain so heavy showers never clip at 1.
export function rainFlux(f, factor) {
  if (!f || factor === 1) return f;
  const wet = f * factor ** 0.7;
  return wet / (1 - f + wet);
}

// Same slant and positions as shared.glsl, in the original camera.
export function rainColumn(u, v, frame) {
  const drift = frame?.lowDrift;
  const pattern = frame?.rainPattern;
  const lean = Math.min(0.86, Math.max(-0.86, 0.021 * (frame?.wind ?? 0)));
  const x =
    u - (lean * (v - 0.22)) / (frame?.area?.aspect ?? 1.6) - (drift?.[0] ?? 0);
  const y = drift?.[1] ?? 0;
  const waves =
    0.61 * Math.sin(13.7 * x + 7.3 * y + (pattern?.[1] ?? 0)) +
    0.39 * Math.sin(32.1 * x + 1.1 - 9.1 * y + (pattern?.[2] ?? 0));
  return 1 + waves * (0.51 - 0.16 * (frame?.low ?? 0.7));
}

export function decodeHalf(encoded) {
  // WebGL 2 predates Float16Array. Preserve subnormal twilight values.
  const raw = atob(encoded);
  if (raw.length % 2) throw Error("Invalid optical data");
  const values = new Float32Array(raw.length / 2);
  for (let i = 0; i < values.length; i++) {
    const h = raw.charCodeAt(2 * i) + 256 * raw.charCodeAt(2 * i + 1);
    const e = h >> 10;
    values[i] = ((h & 1023) + (e ? 1024 : 0)) * 2 ** (Math.max(1, e) - 25);
  }
  return values;
}

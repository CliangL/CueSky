// Prague ground-level radiance. The two texture coordinates are physical
// angles, independent of camera direction, weather seed and photo framing.
import encoded, { grid } from "./ground.js";
import { decodeHalf } from "../takram/half.js";
import { smooth } from "../climate.js";

const { angles, ranges, resolution } = grid;
const count = resolution ** 2;
const limit = (x) => Math.max(0, Math.min(1, x));
function segment(axis, value, reciprocal = false) {
  let i = 0;
  while (i < axis.length - 2 && axis[i + 1] < value) i++;
  const a = axis[i],
    b = axis[i + 1];
  // Interpolate extinction (inverse meteorological range).
  return [i, limit(((value - a) / (b - a)) * (reciprocal ? b / value : 1))];
}
let table;
export function groundSlice(alt, range, out) {
  table ??= decodeHalf(encoded);
  if (table.length !== angles.length * ranges.length * count * 3)
    throw Error("Invalid ground radiance table");
  const [i, u] = segment(angles, alt);
  const [j, v] = segment(ranges, Math.max(1, range), true);
  const row = 3 * count,
    slab = row * angles.length;
  for (let k = 0; k < row; ++k) {
    const a = j * slab + i * row + k,
      b = a + slab;
    const s = table[a] + u * (table[a + row] - table[a]);
    const t = table[b] + u * (table[b + row] - table[b]);
    out[k + Math.floor(k / 3)] = s + v * (t - s);
  }
  // Meter the same 25° / 90° patch as the multiple-scattering model.
  // A single exposure keeps the spectral ratios of the tristimulus data.
  const x = (resolution - 1) * Math.sqrt(90 / 180);
  const y = (resolution - 1) * Math.sqrt(25 / 90);
  const sample = (r) => {
    const p = (r * resolution + Math.floor(x)) * 4 + 1;
    return out[p] + (out[p + 4] - out[p]) * (x % 1);
  };
  const g =
    sample(Math.floor(y)) * (1 - (y % 1)) + sample(Math.ceil(y)) * (y % 1);
  return 0.22 / (0.055 + g);
}
export function groundBlock(gl, own) {
  const target = gl.UNIFORM_BUFFER,
    buffer = own("Buffer");
  const data = new Float32Array(count * 4);
  gl.bindBufferBase(target, 1, buffer);
  gl.bufferData(target, data.byteLength, gl.DYNAMIC_DRAW);
  gl.bindBuffer(target, null);
  let last,
    visibility,
    exposure = 0;
  return (alt, range = 20, enabled = true) => {
    const weight = enabled
      ? smooth(angles[0], -2.5, alt) * (1 - smooth(6, angles.at(-1), alt))
      : 0;
    if (weight > 0 && (alt !== last || visibility !== range)) {
      exposure = groundSlice(alt, range, data);
      gl.bindBuffer(target, buffer);
      gl.bufferSubData(target, 0, data);
      gl.bindBuffer(target, null);
      last = alt;
      visibility = range;
    }
    return { weight, exposure };
  };
}

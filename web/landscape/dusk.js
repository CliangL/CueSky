import { decodeHalf } from "./takram/half.js";
// Takram 0.19.1 / Bruneton, GetScatteringTextureUvwzFromRMuMuSNu.
// See takram/dusk-table.js for licenses and the observer-height slice.
import encoded, { height } from "./takram/dusk-table.js";
import { smooth } from "./climate.js";
const floor = 6360,
  top = 6420,
  radius = floor + height / 1000;
const limb = Math.sqrt(top * top - floor * floor),
  rho = Math.sqrt(radius * radius - floor * floor);
const delta = top - radius,
  span = rho + limb - delta;
export const projection = [
  radius,
  top * top - radius * radius,
  delta,
  63 / span,
];
const distance = (cosine) => {
  const a = floor * cosine;
  return (Math.hypot(a, limb) - a - (top - floor)) / (limb - (top - floor));
};
const A = distance(-0.5);
export function sunIndex(alt) {
  const d = distance(Math.sin((alt * Math.PI) / 180));
  return Math.max(0, Math.min(31, ((1 - d / A) / (1 + d)) * 31));
}
export function duskWeight(alt) {
  return smooth(-10, -5, alt) * (1 - smooth(6, 15, alt));
}
let source;
export function interpolateSky(alt, output) {
  source ??= decodeHalf(encoded);
  if (source.length !== 32 * 64 * 8 * 6)
    throw Error("Invalid scattering slice");
  const s = sunIndex(alt),
    j = Math.min(30, Math.floor(s)),
    t = s - j;
  const stride = 64 * 8 * 6;
  for (let i = 0; i < stride; i++) {
    const a = stride * j + i;
    output[i + Math.floor(i / 3)] =
      source[a] + (source[a + stride] - source[a]) * t;
  }
  return output;
}
// Bruneton uses binding 0, Prague ground radiance uses binding 1.
// 512 pairs of vec4s fit the guaranteed WebGL2 limit, even on 16-slot GPUs.
export function skyBlock(gl, own) {
  const target = gl.UNIFORM_BUFFER,
    buffer = own("Buffer");
  const data = new Float32Array(4096);
  gl.bindBufferBase(target, 0, buffer);
  gl.bufferData(target, data.byteLength, gl.DYNAMIC_DRAW);
  gl.bindBuffer(target, null);
  let last,
    meter = [0, 0, 0, 0];
  return (alt, enabled) => {
    const amount = enabled ? duskWeight(alt) : 0;
    if (amount > 0 && alt !== last) {
      gl.bindBuffer(target, buffer);
      gl.bufferSubData(target, 0, interpolateSky(alt, data));
      gl.bindBuffer(target, null);
      meter = [...diffuseMeter(data), 0];
      last = alt;
    }
    return { amount, meter };
  };
}

// Reference direction 90° from the solar beam, near 25° above the horizon.
// Meter one patch in sky space, never the photo or a moving bright cloud.
// The response preserves a cool open sky even as the sun leaves the frame.
export function diffuseMeter(data) {
  const t = radius * Math.sin((25 * Math.PI) / 180);
  const v = (Math.sqrt(t * t + projection[1]) - t - delta) * projection[3];
  const row = Math.floor(v),
    f = v - row;
  const gains = [0.13, 0.21, 0.345];
  return gains.map((gray, c) => {
    const at = (y) => {
      const i = (y * 8 + 3) * 8 + c;
      return (
        (data[i] +
          data[i + 8] +
          ((data[i + 4] + data[i + 12]) * 2 * 0.36) / 2.64 / 1.64 ** 1.5) *
        0.5
      );
    };
    const reference = at(row) * (1 - f) + at(row + 1) * f;
    // Bound adaptation as indirect skylight vanishes, before nightExposure.
    return gray / (reference + 0.006);
  });
}

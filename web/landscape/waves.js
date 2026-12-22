import evolve from "./spectrum.glsl?raw";
import inverse from "./inverse.glsl?raw";
import { grid, lakeSpectrum, lengths } from "./wave-spectrum.js";

const passthrough = `
vec4 encodeWave(vec4 x, float pass){ return x; }
vec4 decodeWave(vec4 x, float pass){ return x; }
`;
// Devices without a float render target use the same transform with
// stage-dependent range. Keep zero exactly representable through every pass.
const normalized = `
float spanAt(float pass){return .086*exp2(pass*.36);}
vec4 encodeWave(vec4 x,float pass){return (128.+127.*x/spanAt(pass))/255.;}
vec4 decodeWave(vec4 x,float pass){return (x*255.-128.)*(spanAt(pass)/127.);}
`;

export function waveField(gl, own, program) {
  const fp = !!(
    gl.getExtension("EXT_color_buffer_float") ||
    gl.getExtension("EXT_color_buffer_half_float")
  );
  const codec = fp ? passthrough : normalized;
  const spectrum = program(codec + evolve);
  const transform = program(codec + inverse);
  const tx = gl.TEXTURE_2D,
    fb = gl.FRAMEBUFFER;
  const tau = Math.PI * 2;
  const size = [grid, tau / lengths[0], tau / lengths[1], 0];
  const frames = [],
    textures = [];
  const levels = 2 * Math.log2(grid);
  const scale = fp ? 1 : (0.086 * 2 ** (0.36 * levels) * 255) / 127;
  const stage = [1, grid / 2, 0, 0];
  const filter = (name, value) => gl.texParameteri(tx, name, value);
  function prepare(enabled) {
    gl.activeTexture(gl.TEXTURE0 + 12);
    if (!enabled) {
      gl.texImage2D(tx, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      return;
    }
    for (let unit = 12; unit <= 13; unit++) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      const dst = gl.getParameter(gl.TEXTURE_BINDING_2D);
      textures.push(dst);
      filter(gl.TEXTURE_WRAP_S, gl.REPEAT);
      filter(gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.texImage2D(
        tx,
        0,
        fp ? gl.RGBA16F : gl.RGBA8,
        grid,
        grid,
        0,
        gl.RGBA,
        fp ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
        null,
      );
      const frame = own("Framebuffer");
      gl.bindFramebuffer(fb, frame);
      gl.framebufferTexture2D(fb, gl.COLOR_ATTACHMENT0, tx, dst, 0);
      if (gl.checkFramebufferStatus(fb) !== gl.FRAMEBUFFER_COMPLETE)
        throw Error("Wave transform target unavailable");
      frames.push(frame);
    }
    gl.bindFramebuffer(fb, null);
    gl.activeTexture(gl.TEXTURE0 + 14);
    filter(gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    filter(gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(
      tx,
      0,
      gl.RGBA32F,
      grid,
      grid,
      0,
      gl.RGBA,
      gl.FLOAT,
      lakeSpectrum(),
    );
  }
  function update(time, waveWind) {
    // Short wind ripples oscillate faster than swell. A shared time scale
    // slows the lake for a desktop background without changing dispersion.
    size[3] = time * 0.43;
    if (!fp) gl.disable(gl.DITHER);
    gl.bindFramebuffer(fb, frames[0]);
    gl.viewport(0, 0, grid, grid);
    spectrum({ waveWind, waves: size });
    gl.activeTexture(gl.TEXTURE0 + 13);
    let src = 0;
    stage[3] = 0;
    for (stage[2] = 0; stage[2] <= 1; stage[2]++) {
      for (stage[0] = 1; stage[0] < grid; stage[0] *= 2) {
        ++stage[3];
        gl.bindTexture(tx, textures[src]);
        src = 1 - src;
        gl.bindFramebuffer(fb, frames[src]);
        transform({ butterfly: stage });
      }
    }
    gl.bindFramebuffer(fb, null);
    gl.activeTexture(gl.TEXTURE0 + 12);
    gl.bindTexture(tx, textures[src]);
    gl.generateMipmap(tx);
    filter(gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (!fp) gl.enable(gl.DITHER);
    return [1 / lengths[0], 1 / lengths[1], scale, fp ? 0 : 128 / 255];
  }
  return { prepare, update };
}

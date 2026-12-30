import { mobileViewport } from "./plan.js";
import media from "./takram/media.glsl?raw";
import march from "./cloud-march.glsl?raw";

// Units 0/1 can hold either the cloud volumes or the 3D display LUTs.
// Unit 13 is shared with the wave FFT, which finishes before this pass.
export function cloudVolume(gl, own, program, inputs, bounded = false) {
  const render = program(media + "\n" + march);
  const atlas = own("Texture"),
    field = own("Texture"),
    fb = own("Framebuffer");
  const dst = gl.FRAMEBUFFER,
    tx = gl.TEXTURE_2D;
  // Cloud rays are sampled in normalized UVs, independent of land detail.
  const nativeSize = mobileViewport() ? 1024 : 1536;
  const reducedSize = 768;
  let width = bounded ? reducedSize : nativeSize, height = width;
  function bind(texture = atlas) {
    gl.activeTexture(gl.TEXTURE0 + 13);
    gl.bindTexture(tx, texture);
  }
  const layers = [own("Texture"), own("Texture")];
  function bindVolume(unit) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_3D, layers[unit]);
  }
  function prepare() {
    for (const [unit, bytes, size] of [
      [0, inputs.body, 128],
      [1, inputs.detail, 32],
    ]) {
      bindVolume(unit);
      gl.texImage3D(
        gl.TEXTURE_3D,
        0,
        gl.R8,
        size,
        size,
        size,
        0,
        gl.RED,
        gl.UNSIGNED_BYTE,
        bytes,
      );
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    bind(field);
    gl.texImage2D(tx, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, inputs.weather);
    inputs = null;
    gl.generateMipmap(tx);
    gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    bind();
    gl.texImage2D(tx, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(tx, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(tx, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(dst, fb);
    gl.framebufferTexture2D(dst, gl.COLOR_ATTACHMENT0, tx, atlas, 0);
    if (gl.checkFramebufferStatus(dst) !== gl.FRAMEBUFFER_COMPLETE)
      throw Error("Cloud cache unavailable");
    gl.bindFramebuffer(dst, null);
  }
  // One scanline only when a strike is due. Select within the original
  // sky openings, after converting the cropped viewport to source UV.
  let span = 0;
  function stormCells(zones, crop, w, h) {
    if (!span || !zones.length) return [];
    const start = zones[Math.floor(zones.length / 2)];
    const y = start.y + 0.12 * start.length;
    const v = (crop[1] + (crop[3] * y) / h + 0.036) / span;
    if (v < 0 || v >= 1) return [];
    const line = new Uint8Array(width * 4);
    const prev = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb);
    try {
      gl.readPixels(
        0,
        Math.floor((v * height) / 3),
        width,
        1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        line,
      );
    } finally {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prev);
    }
    return zones.flatMap((b) => {
      if (y < b.y || y > b.y + 0.3 * b.length) return [];
      const col = Math.floor(width * (crop[0] + (b.x / w) * crop[2]));
      return line[4 * col + 1] >= 128
        ? [{ x: b.x, y, length: b.length + b.y - y }]
        : [];
    });
  }
  function draw(u, economy = false) {
    const [, low, mid, high] = u.cover;
    span = low > 0.001 ? Math.max(0.15, u.skyLens[0] + 0.067) : 0;
    if (
      u.cloudLayout[0] &&
      Math.max(
        low,
        mid,
        high,
        u.valley[0],
        u.valley[1],
        u.cloudLayout[3],
        u.climate[0],
      ) > 0.001
    ) {
      // The shared display pass restores only 2D bindings. A clamped LUT
      // sampled as repeating noise cuts a bright seam at the volume origin.
      bindVolume(0);
      bindVolume(1);
      // Keep the full 3D density, march, wind and optical model. Only
      // the intermediate angular image follows the frame budget.
      const size = economy ? reducedSize : nativeSize;
      if (size !== width) {
        bind();
        width = height = size;
        gl.texImage2D(tx, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
      bind(field);
      gl.bindFramebuffer(dst, fb);
      gl.viewport(0, 0, width, height);
      render(u);
    }
    bind();
  }
  return { prepare, draw, bind, stormCells };
}

import { smooth } from "./climate.js";
import { residence } from "./demand.js";
import { winterNeeded } from "./winter.js";

// The neutral sampler and FFT seed belong to the permanent pipeline. The
// separate full-size texture may be retired without destroying either one.
export function winterAtlas({ gl, bind, neutral, upload, initial, load, idleMs, wake }) {
  let current = neutral, since = -Infinity;
  function install(bitmap) {
    if (gl.isContextLost()) throw Error("Winter context lost");
    const texture = gl.createTexture();
    if (!texture) throw Error("Winter storage unavailable");
    const slot = gl.getParameter(gl.ACTIVE_TEXTURE);
    try {
      bind(texture);
      for (const mode of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_2D, mode, gl.CLAMP_TO_EDGE);
      upload(14, bitmap);
      if (gl.getError() !== gl.NO_ERROR || gl.isContextLost())
        throw Error("Winter upload failed");
      current = texture;
      return texture;
    } catch (error) {
      gl.deleteTexture(texture);
      bind(neutral);
      throw error;
    } finally {
      gl.activeTexture(slot);
    }
  }
  const atlas = residence({
    load, wake, idleMs,
    initial: initial ? install(initial) : undefined,
    discard: item => item.close(),
    install(item) {
      const texture = install(item.bitmap);
      item.close();
      since = performance.now();
      return texture;
    },
    release(texture) {
      if (!gl.isContextLost()) {
        const slot = gl.getParameter(gl.ACTIVE_TEXTURE);
        bind(neutral);
        gl.activeTexture(slot);
      }
      gl.deleteTexture(texture);
      current = neutral;
    },
  });
  return {
    get state() { return atlas.state; },
    get texture() { return current; },
    update({ climate, weather, reduced, quiet }) {
      const wanted = winterNeeded(climate, weather);
      if (!wanted && current === neutral) {
        if (atlas.state === "loading" || atlas.state === "staged") atlas.evict();
        return 0;
      }
      atlas.tick(wanted);
      if (current === neutral) return 0;
      if (reduced || quiet) since = -Infinity;
      return smooth(0, 650, performance.now() - since);
    },
    close: atlas.close,
  };
}

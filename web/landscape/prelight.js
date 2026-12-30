import { createGpu } from "./gpu.js";
import { canvasLight } from "./conditions.js";
import fragment from "./prelight.glsl?raw";

// Start with the checked photo and its embedded geometry, before waiting
// for seasonal packs or room materials. Never take a texture from the live
// renderer. Its program, canvas and first-complete-frame signal stay private.
const graph = {
  samplers: [],
  create({ gl, program }) {
    const paint = program(fragment, undefined, ["photo", "zones", "grain", "scene", "safety", "details"]);
    return {
      *prepare() {},
      draw(w, h, aspect, values) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, w, h);
        paint(values);
        return !gl.isContextLost();
      },
    };
  },
};

const noUi = { version: -1 };
export function nativeOpening(world) {
  let surface, gpu, timer, last, failed;
  function clear() {
    clearTimeout(timer);
    timer = last = undefined;
    failed = false;
    if (!surface) return;
    surface.remove();
    gpu?.destroy();
    if (gpu) surface.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
    surface = gpu = undefined;
    delete world.dataset.prelight;
  }
  function paint(image, area, state, crop, size) {
    const { map, environment, motion, options } = state;
    if (world.closest(".atmos")?.dataset.opening) return clear();
    if (!environment || !motion || failed || timer ||
        image.naturalWidth !== map.width || image.naturalHeight !== map.height) return;
    try {
      if (!surface) {
        surface = document.createElement("canvas");
        gpu = createGpu(surface, graph);
        if (!gpu) throw Error("Opening unavailable");
        gpu.stage(image, area, { maps: {}, close() {} }, crop);
      }
      if (gpu.contextLost()) throw Error("Opening lost");
      if (!gpu.prepared()) return;
      const tick = environment.tick;
      if (last != null && tick >= last && tick - last < 42 &&
          surface.width === size[0] && surface.height === size[1]) return;
      last = tick;
      const c = environment.value, { day, warm } = canvasLight(c);
      const active = options.config?.weatherFx !== false;
      const painted = gpu.draw(...size, area.aspect, noUi, {
        crop, sky: [day, warm, c.cover, area.aspect],
        weather: [c.mist, c.rain, c.ice, 0],
        drift: motion.layers.cloudDrift,
        flow: [active ? motion.time : 0, active ? motion.flow : 0, active ? motion.forward : 0,
          area.skyCamera?.horizon ?? map.resources.camera?.horizon ?? area.shore],
      });
      if (!painted) throw Error("Opening draw");
      if (!surface.parentNode) {
        surface.dataset.prelight = "native";
        surface.dataset.revision = map.revision;
        world.before(surface);
        world.dataset.prelight = "active";
      }
    } catch {
      clear();
      failed = true;
    }
  }
  return {
    paint, clear,
    arrive() {
      if (!surface || timer) return;
      // Keep the final underlay for the existing landscapeArrival fade.
      timer = setTimeout(clear, 1250);
    },
  };
}

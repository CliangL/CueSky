import { twilightLight } from "./twilight.js";
import { canvasLight } from "./conditions.js";
import surface from "./opening.glsl?raw";
import { waveField } from "./waves.js";
import { lakeForcing } from "./lake-gusts.js";
import { turbulence } from "./grain.js";
import { lighting } from "./lighting.js";
import { wallpaperRatio } from "./plan.js";
import { coverCrop, landscapeLens } from "../skyProjection.js";
import { mapPngParts } from "./assets.js";
import { bitmapSupport, mapPixels } from "./mapPixels.js";

const vertex = `#version 300 es
layout(location=0) in vec2 corner;
out vec2 uv;
void main(){
 uv=corner;
 gl_Position=vec4(uv*2.-1.,0.,1.);
}`;
const common = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 frag;
const float PI=3.14159265;
float sq(float x){return x*x;}
`;
// Short-lived, independent target: the native renderer retains full texture
// ownership. Nothing from this pass is uploaded into its numeric slots.
export async function openingSurface(map, data, signal) {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    depth: false,
    antialias: false,
    stencil: false,
    powerPreference: "low-power",
  });
  if (!gl) throw Error("Opening unavailable");
  const tx = gl.TEXTURE_2D,
    dispose = [];
  function own(type) {
    const obj = gl["create" + type]();
    if (!obj) throw Error("Opening resource");
    dispose.push(() => gl["delete" + type](obj));
    return obj;
  }
  function close() {
    canvas.remove();
    while (dispose.length) dispose.pop()();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
  function program(code) {
    const handle = own("Program");
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, common + code],
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      gl.attachShader(handle, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(handle);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS))
      throw Error("Opening program: " + gl.getProgramInfoLog(handle));
    gl.useProgram(handle);
    const uniform = (k) => gl.getUniformLocation(handle, k);
    for (const [name, i] of Object.entries({
      plate: 0,
      cells: 1,
      grain: 2,
      riverData: 3,
      waveSlopes: 12,
      waveInput: 13,
      waveSeed: 14,
    }))
      gl.uniform1i(uniform(name), i);
    const locations = {};
    return (values) => {
      gl.useProgram(handle);
      for (const [key, value] of Object.entries(values))
        gl.uniform4fv((locations[key] ??= uniform(key)), value);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
  }
  function bind(i, filter = gl.LINEAR, wrap = gl.CLAMP_TO_EDGE) {
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(tx, own("Texture"));
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(tx, p, filter);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(tx, p, wrap);
  }
  const { width, height } = map;
  let photo, flow;
  try {
    signal.throwIfAborted();
    gl.bindBuffer(gl.ARRAY_BUFFER, own("Buffer"));
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0,0, 2,0, 0,2]), gl.STATIC_DRAW);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(0);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    photo = await createImageBitmap(
      new Blob([data.plate], { type: "image/webp" }),
    );
    signal.throwIfAborted();
    if (photo.width !== data.width || photo.height !== data.height)
      throw Error("Opening size");
    bind(0);
    gl.texImage2D(tx, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, photo);
    bind(1, gl.NEAREST);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(
      tx,
      0,
      gl.R8UI,
      Math.ceil(width / 4),
      Math.ceil(height / 4),
      0,
      gl.RED_INTEGER,
      gl.UNSIGNED_BYTE,
      data.cells,
    );
    let waves, settings, current;
    if (data.river) {
      const [wave, bank] = await Promise.all([
        import("./river-wave.glsl?raw"), import("./river-bank.js"),
      ]);
      signal.throwIfAborted();
      current = wave.default;
      const spec = { ...map.resources.maps.river, names: ["river"] };
      flow = await mapPixels(
        mapPngParts(data.river, spec),
        spec,
        signal,
        await bitmapSupport(gl),
      );
      signal.throwIfAborted();
      if (flow.width !== spec.width || flow.height !== spec.height)
        throw Error("Opening river");
      bind(3);
      if (flow.pixels)
        gl.texImage2D(
          tx,
          0,
          gl.RGBA,
          spec.width,
          spec.height,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          flow.pixels,
        );
      else gl.texImage2D(tx, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, flow);
      settings = bank.riverSettings(map);
    } else {
      bind(2, gl.LINEAR, gl.REPEAT);
      gl.texImage2D(
        tx,
        0,
        gl.RGBA,
        256,
        256,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        turbulence(),
      );
      for (const n of [12, 13, 14]) bind(n);
      waves = waveField(gl, own, program);
      waves.prepare(true);
    }
    const draw = program(
      settings
        ? "#define OPENING_CELLS\n" +
            surface.replace("// RIVER_LIBRARY", current)
        : surface,
    );
    const lens = landscapeLens(map),
      horizon = lens?.horizon ?? map.resources.camera.horizon;
    const caps = map.manifest.capabilities;
    const bankFade = caps.basin && caps.optics && caps.winter ? 0.2 : 0.24;
    let first = true;
    function paint({ w, h, blur, t, environment }) {
      if (gl.isContextLost()) throw Error("Opening lost");
      const c = environment.value,
        forcing = lakeForcing(c, c.bearing);
      const { sx, sy, sw, sh } = coverCrop(width, height, w, h, blur, lens);
      const { sceneLight, skyFill } = lighting(c);
      const [, , adapt] = twilightLight(c);
      const { day, tint } = canvasLight(c);
      const gain = map.seasonId
        ? 1
        : (1 - tint) *
          Math.min(1.06, 0.9 + 0.14 * skyFill[3] + 0.04 * sceneLight[1]);
      const dusk = map.seasonId ? 0 : Math.max(1 - day, adapt);
      const ratio = Math.min(
        wallpaperRatio(w, h),
        ((data.width / width) * sw) / w,
        ((data.height / height) * sh) / h,
      );
      const x = Math.max(1, Math.round(w * ratio)),
        y = Math.max(1, Math.round(h * ratio));
      if (canvas.width !== x) canvas.width = x;
      if (canvas.height !== y) canvas.height = y;
      const params = settings
        ? { riverSettings: settings }
        : { waveBand: waves.update(t, forcing.direction) };
      gl.viewport(0, 0, x, y);
      draw({
        ...params,
        view: [width, height, horizon, bankFade],
        air: [t, 0, 0, forcing.peak],
        crop: [sx / width, sy / height, sw / width, sh / height],
        shade: [
          gain * (1 - 0.18 * dusk),
          gain,
          gain * (1 + 0.17 * dusk),
          0.5 + 0.5 * sceneLight[0],
        ],
      });
      if (first) {
        first = false;
        if (gl.getError() !== gl.NO_ERROR) throw Error("Opening draw");
      }
    }
    return { canvas, paint, close };
  } catch (e) {
    close();
    throw e;
  } finally {
    photo?.close();
    flow?.close();
  }
}

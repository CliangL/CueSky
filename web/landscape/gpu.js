import common from "./shared.glsl?raw";
import sky from "./sky.glsl?raw";
import terrain from "./terrain.glsl?raw";
import rainfall from "./rainfall.glsl?raw";
import water from "./water.glsl?raw";
import { captureGlass } from "./glassCapture.js";
import { createRainMeter } from "./rainMeter.js";
import { lakeQueue } from "./lake-queue.js";
import { depthRows } from "./plan.js";

const vertex = `#version 300 es
out vec2 uv;
void main(){
  uv=vec2(gl_VertexID==1?2.:0., gl_VertexID==2?2.:0.);
  gl_Position=vec4(uv*2.-1.,0.,1.);
}`;

// Tileable turbulence with five octaves. RGB-independent random channels
// in the same texture supply stable impact times, offsets and intensities.
let tile;
function turbulence() {
  if (tile) return tile;
  const n = 256,
    out = new Uint8Array(n * n * 4);
  let seed = 529;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < out.length; i++) out[i] = random() * 256;
  const heights = new Float32Array(n * n);
  const ease = (x) => x * x * (3 - 2 * x);
  let total = 0;
  for (let scale = 32, weight = 1; scale >= 1; scale /= 2, weight *= 0.55) {
    const dim = n / scale;
    const a = Float32Array.from({ length: dim * dim }, random);
    total += weight;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const j = Math.floor(y / scale),
          i = Math.floor(x / scale);
        const u = ease(x / scale - i),
          v = ease(y / scale - j);
        const right = (i + 1) % dim,
          below = (j + 1) % dim;
        heights[x + y * n] +=
          weight *
          ((1 - v) * (a[i + j * dim] * (1 - u) + a[right + j * dim] * u) +
            v * (a[i + below * dim] * (1 - u) + a[right + below * dim] * u));
      }
  }
  for (let i = 0; i < heights.length; i++)
    out[i * 4] = Math.min(
      255,
      Math.max(0, (heights[i] / total - 0.5) * 310 + 128),
    );
  return (tile = out);
}

export function createGpu(canvas, graph = null) {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
  });
  if (!gl) return null;
  const dispose = [];
  const lake = lakeQueue(gl);
  dispose.push(lake.clear);
  const ext = graph && gl.getExtension("KHR_parallel_shader_compile");
  const maxBuffer = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
  const links = [];
  let ready = false,
    check = null,
    staging = null;
  function release() {
    staging?.close();
    staging = null;
  }
  function mark() {
    if (check) gl.deleteSync(check);
    check = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  }
  function complete() {
    if (!check) return true;
    const status = gl.clientWaitSync(check, 0, 0);
    if (status === gl.TIMEOUT_EXPIRED) return false;
    gl.deleteSync(check);
    check = null;
    if (status === gl.WAIT_FAILED || gl.getError() !== gl.NO_ERROR)
      throw Error("Scene submission failed");
    return true;
  }
  function prepared() {
    if (ready) return true;
    if (staging) {
      // A full RGBA packet can take several frames to upload on high-DPI
      // systems. Let clicks and keystrokes run between texture transfers.
      const until = performance.now() + 6;
      do {
        if (staging.steps.next().done) {
          release();
          break;
        }
      } while (performance.now() < until);
      if (staging) return false;
    }
    if (
      ext &&
      links.some(
        ({ ptr }) => !gl.getProgramParameter(ptr, ext.COMPLETION_STATUS_KHR),
      )
    )
      return false;
    if (!complete()) return false;
    // Resolve locations only once all three programs have finished linking.
    // Earlier calls synchronously serialize compilation in the browser.
    for (const link of links) link.install();
    ready = true;
    return true;
  }
  const own = (kind) => {
    const object = gl["create" + kind]();
    if (!object) throw Error("Insufficient graphics resources");
    dispose.push(() => gl["delete" + kind](object));
    return object;
  };
  function destroy() {
    release();
    if (check) gl.deleteSync(check);
    check = null;
    while (dispose.length) dispose.pop()();
  }
  function program(fragment, vertexSource = vertex, inputs = null) {
    const ptr = own("Program");
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vertexSource],
      [
        gl.FRAGMENT_SHADER,
        "#version 300 es\n" +
          (inputs ? "" : common + (graph?.sky ?? sky)) +
          fragment,
      ],
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      gl.attachShader(ptr, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(ptr);
    const loc = {};
    links.push({
      ptr,
      install() {
        if (!gl.getProgramParameter(ptr, gl.LINK_STATUS))
          throw Error(
            [
              gl.getProgramInfoLog(ptr),
              ...gl.getAttachedShaders(ptr).map((s) => gl.getShaderInfoLog(s)),
            ].join("\n"),
          );
        gl.useProgram(ptr);
        for (const [i, k] of (
          inputs ?? [
            "photo",
            "zones",
            "grain",
            "scene",
            "safety",
            "details",
            ...(graph?.samplers ?? []),
          ]
        ).entries())
          gl.uniform1i(gl.getUniformLocation(ptr, k), i);
        if (graph && !inputs) {
          gl.uniform1i(gl.getUniformLocation(ptr, "galaxyData"), 15);
          gl.uniform1i(gl.getUniformLocation(ptr, "volumeAtlas"), 13);
          gl.uniform1i(gl.getUniformLocation(ptr, "shapeTexture"), 0);
          gl.uniform1i(gl.getUniformLocation(ptr, "shapeDetailTexture"), 1);
          gl.uniform1i(gl.getUniformLocation(ptr, "localWeatherTexture"), 13);
          gl.uniform1i(gl.getUniformLocation(ptr, "winterData"), 14);
          if (graph.playback)
            gl.uniform1i(gl.getUniformLocation(ptr, "seasonPivots"), 14);
        }
      },
    });
    return (uniforms, points) => {
      gl.useProgram(ptr);
      for (const k in uniforms) {
        if (!(k in loc)) loc[k] = gl.getUniformLocation(ptr, k);
        if (loc[k] !== null) {
          if (k === "moonRoll" || k === "rainfall" || k === "veilDepth")
            gl.uniform1f(loc[k], uniforms[k]);
          else gl.uniform4fv(loc[k], uniforms[k]);
        }
      }
      if (points) gl.drawArrays(gl.POINTS, 0, points);
      else gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
  }
  const tx = gl.TEXTURE_2D;
  const max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  function upload(slot, source, w, h) {
    if (source?.pixels) {
      w = source.width;
      h = source.height;
      source = source.pixels;
    }
    gl.activeTexture(gl.TEXTURE0 + slot);
    if (source?.takeTexture) {
      const texture = source.takeTexture(gl);
      dispose.push(() => gl.deleteTexture(texture));
      gl.bindTexture(tx, texture);
      return;
    }
    if (w)
      gl.texImage2D(tx, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
    else gl.texImage2D(tx, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }
  try {
    const earth = graph ? null : program(terrain),
      surface = graph ? null : program(rainfall + water);
    const frame = own("Framebuffer");
    let scene;
    for (let i = 0; i < 6 + (graph?.samplers.length ?? 0); i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      const t = own("Texture");
      gl.bindTexture(tx, t);
      if (i === 3) scene = t;
      for (const mode of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(tx, mode, i === 2 ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(tx, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }
    upload(2, turbulence(), 256, 256);
    const pipeline = graph?.create({
      gl,
      own,
      max,
      tx,
      upload,
      program,
      mark,
      clouds: graph?.clouds,
      nightSky: graph?.nightSky,
    });
    // getError clears the whole context. A mask read that consumed an
    // error must also invalidate an overlapping texture upload.
    let failedReads = 0;
    const playback = graph?.playback?.({
      gl,
      program,
      own,
      readErrors: () => failedReads,
    });
    if (playback) dispose.push(playback.close);
    let rw,
      rh,
      uiVersion = -1;
    function stage(image, area, packet) {
      staging = {
        steps: prepare(image, area, packet.maps),
        close: packet.close,
      };
    }
    function* prepare(image, area, maps) {
      if (Math.max(image.naturalWidth, image.naturalHeight) > max)
        throw Error("Texture too large");
      upload(0, image);
      gl.generateMipmap(tx);
      gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      if (pipeline) yield;
      if (maps?.details) upload(5, maps.details);
      else upload(5, area.details, area.dw, area.dh);
      // Feather low-resolution snow and mist boundaries once per wallpaper.
      // Protection and shoreline channels still use their full detail.
      gl.generateMipmap(tx);
      gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      if (pipeline) yield;
      if (maps?.zones) upload(1, maps.zones);
      else upload(1, area.data, area.w, area.h);
      gl.generateMipmap(tx);
      gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      if (pipeline) {
        yield;
        yield* pipeline.prepare(maps, image, area);
        mark();
      } else {
        prepared();
        if (gl.getError() !== gl.NO_ERROR) throw Error("Could not load scene");
      }
    }

    // Reduce the same unpremultiplied depth that shades this photograph.
    // Fetch once per active material, never for individual rain particles.
    let depth, changedRect, meter;
    function rainDepth() {
      if (playback?.particleDepth) return playback.particleDepth;
      if (!pipeline || (depth !== undefined && !changedRect)) return depth;
      const previous = depth;
      depth = null;
      const dims = pipeline.dimensions("window");
      if (!dims) return depth;
      const level = Math.max(0, Math.ceil(Math.log2(Math.max(...dims) / 960)));
      const [w, h] = dims.map((n) => Math.max(1, n >> level));
      const [start, end] = depthRows(dims[1], level, previous && changedRect);
      changedRect = undefined;
      const data = previous?.data ?? new Uint8Array(4 * w * h);
      const prev = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
      const unit = gl.getParameter(gl.ACTIVE_TEXTURE);
      gl.activeTexture(gl.TEXTURE0 + 10);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, frame);
      try {
        gl.framebufferTexture2D(
          gl.READ_FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0,
          tx,
          gl.getParameter(gl.TEXTURE_BINDING_2D),
          level,
        );
        if (
          gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !==
          gl.FRAMEBUFFER_COMPLETE
        )
          return null;
        gl.readPixels(
          0,
          start,
          w,
          end - start,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          data.subarray(4 * w * start, 4 * w * end),
        );
        if (gl.getError() === gl.NO_ERROR) depth = { w, h, data };
        else failedReads++;
      } finally {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prev);
        gl.activeTexture(unit);
      }
      return depth;
    }

    // The 2D storm and precipitation passes need only alpha coverage.
    // Copy a channel once on demand, directly from the unpremultiplied
    // numeric texture. A canvas draw of the PNG would lose RGB at alpha 0.
    const masks = new Map();
    function advance(climate, manual, due, deferMeter) {
      // Drain the small, ready rain meter before submitting the next
      // landscape. Reading it after compose can serialize two GPU frames.
      if (!deferMeter) meter?.collect?.();
      if (!playback) return;
      const frame = playback.advance(climate, manual, due);
      // A colour-only blend has exactly the same rain and leaf occlusion.
      if (!playback.particleDepth && (frame.geometryChanged ?? frame.changed)) {
        // Layout enforces a single registered rect across all season layers.
        // Preserve the exact depth outside it for both rain and leaf contact.
        if (depth && frame.rect?.[3]) changedRect = frame.rect;
        else depth = undefined;
      }
      return frame;
    }
    function mask(kind) {
      if (!pipeline) return;
      if (masks.has(kind)) return masks.get(kind);
      const [slot, channel] = {
        sky: [1, 0],
        protected: [5, 2],
        window: [10, 3],
      }[kind];
      const [width, height] = pipeline.dimensions(kind) ?? [];
      if (!width || !height) return;
      const target = document.createElement("canvas");
      target.width = width;
      target.height = height;
      const ctx = target.getContext("2d");
      if (!ctx) return;
      const pixels = ctx.createImageData(width, height);
      const data = new Uint8Array(pixels.data.buffer);
      gl.activeTexture(gl.TEXTURE0 + slot);
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      try {
        gl.framebufferTexture2D(
          gl.FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0,
          tx,
          gl.getParameter(gl.TEXTURE_BINDING_2D),
          0,
        );
        if (
          gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE
        )
          return;
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
        if (gl.getError() !== gl.NO_ERROR) {
          failedReads++;
          return;
        }
      } finally {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      if (channel !== 3)
        for (let i = 0; i < data.length; i += 4)
          data[i + 3] = data[i + channel];
      ctx.putImageData(pixels, 0, 0);
      masks.set(kind, target);
      return target;
    }
    function draw(w, h, aspect, ui, uniforms, budget) {
      if (gl.isContextLost()) return false;
      if (check) complete();
      if (uiVersion !== ui.version) {
        upload(4, ui.canvas);
        uiVersion = ui.version;
      }
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      if (
        pipeline &&
        (gl.drawingBufferWidth !== w || gl.drawingBufferHeight !== h)
      )
        throw Error("Native drawing buffer not available");
      if (pipeline) return pipeline.draw(w, h, aspect, uniforms, budget);
      // Keep the whole view in the reflection pass even in portrait crops.
      const width = Math.min(
        2304,
        Math.round(Math.sqrt(w * h * aspect)),
        Math.floor(2304 * aspect),
      );
      const height = Math.max(1, Math.round(width / aspect));
      if (!width) return false;
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      if (rw !== width || rh !== height) {
        upload(3, null, width, height);
        gl.framebufferTexture2D(
          gl.FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0,
          tx,
          scene,
          0,
        );
        if (
          gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE
        )
          throw Error("Could not allocate reflection pass");
        rw = width;
        rh = height;
      }
      gl.viewport(0, 0, rw, rh);
      earth(uniforms);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      surface(uniforms);
      return true;
    }
    return {
      prepare(image, area) {
        // The legacy path never yields and needs no staging packet.
        prepare(image, area).next();
      },
      stage,
      prepared,
      lake,
      draw,
      destroy,
      mask,
      rainDepth,
      captureGlass:
        playback && ((optics, lightX) => captureGlass(gl, optics, lightX)),
      rainMeter(t, fast) {
        meter ??= createRainMeter(gl, own, dispose);
        return meter(t, fast);
      },
      advanced: !!pipeline,
      advance,
      retryAppearance: playback?.retry,
      clouds: !!graph?.clouds,
      cloudDetail: graph?.cloudDetail,
      stormCells: pipeline?.stormCells,
      max: Math.min(max, maxBuffer),
    };
  } catch (err) {
    destroy();
    throw err;
  }
}

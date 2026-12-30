import { uploadMaster } from "./master-upload.js";
import { turbulence } from "./grain.js";
import common from "./shared.glsl?raw";
import sky from "./sky.glsl?raw";
import terrain from "./terrain.glsl?raw";
import rainfall from "./rainfall.glsl?raw";
import water from "./water.glsl?raw";
import { captureGlass } from "./glassCapture.js";
import { createRainMeter } from "./rainMeter.js";
import { lakeQueue } from "./lake-queue.js";
import { depthRows, mobileViewport, photoWindow } from "./plan.js";

const vertex = `#version 300 es
layout(location=0) in vec2 corner;
out vec2 uv;
void main(){
  uv=corner;
  gl_Position=vec4(uv*2.-1.,0.,1.);
}`;

function fragmentSource(prefix, fragment, inputs) {
  return "#version 300 es\n" + (inputs ? "" : common + prefix) + fragment;
}

function linkProgram(gl, ptr, vertexSource, source) {
  for (const [type, src] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, source]]) {
    const shader = gl.createShader(type);
    if (!shader) throw Error("Shader allocation");
    try {
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      gl.attachShader(ptr, shader);
    } finally {
      gl.deleteShader(shader);
    }
  }
  gl.linkProgram(ptr);
}

// Link only bundled code while the signed textures are in flight. A draw
// can adopt a program only on the original context with identical source
// and default vertex stage. Install uniforms through the normal KHR fence.
export function linkQueue(gl) {
  const pending = new Map();
  let closed = false;
  return {
    add(prefix, fragment) {
      if (closed || gl.isContextLost()) return;
      const source = fragmentSource(prefix, fragment);
      if (pending.has(source)) return;
      const ptr = gl.createProgram();
      if (!ptr) return;
      pending.set(source, ptr);
      linkProgram(gl, ptr, vertex, source);
    },
    take(context, source) {
      if (context !== gl) return;
      const ptr = pending.get(source);
      pending.delete(source);
      return ptr;
    },
    close() {
      closed = true;
      for (const ptr of pending.values()) gl.deleteProgram(ptr);
      pending.clear();
    },
  };
}

export function createGpu(canvas, graph = null, queue) {
  // Specialise after seasonal and optical attachments have joined the graph.
  // Keep the loader's validated packet immutable for a legacy retry.
  if (graph?.configure) graph = graph.configure();
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
  });
  if (!gl) return null;
  const dispose = [];
  const lake = lakeQueue(gl, mobileViewport() ? 2 : 1);
  dispose.push(lake.clear);
  const windowFrames = lakeQueue(gl, 2);
  dispose.push(windowFrames.clear);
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
  // Bind location zero once on the default VAO. Point and instance
  // renderers retain their own VAOs. No per-draw emulated attribute.
  const corners = own("Buffer");
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, corners);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0,0, 2,0, 0,2]), gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(0);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  let previousDraw;
  function program(fragment, vertexSource = vertex, inputs = null) {
    const source = fragmentSource(inputs ? "" : (graph?.sky ?? sky), fragment, inputs);
    const cached = vertexSource === vertex && queue?.take(gl, source);
    const ptr = cached || own("Program");
    if (cached) dispose.push(() => gl.deleteProgram(ptr));
    else linkProgram(gl, ptr, vertexSource, source);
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
          if (graph.directionalDusk) {
            const ground = gl.getUniformBlockIndex(ptr, "GroundRadiance");
            if (ground !== gl.INVALID_INDEX) gl.uniformBlockBinding(ptr, ground, 1);
            gl.uniform1i(gl.getUniformLocation(ptr, "duskSkyMap"), 0);
          }
          gl.uniform1i(gl.getUniformLocation(ptr, "airRays"), 12);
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
    return (uniforms, points, overlay=false, instances=0) => {
      gl.useProgram(ptr);
      for (const k in uniforms) {
        if (!(k in loc)) loc[k] = gl.getUniformLocation(ptr, k);
        if (loc[k] !== null) {
          if (typeof uniforms[k] === "number")
            gl.uniform1f(loc[k], uniforms[k]);
          else gl.uniform4fv(loc[k], uniforms[k]);
        }
      }
      if(instances) gl.drawArraysInstanced(gl.TRIANGLES,0,6,instances);
      else if (points) gl.drawArrays(gl.POINTS, 0, points);
      else gl.drawArrays(gl.TRIANGLES, 0, 3);
      // Preserve the surface program for downstream physical probes. Avoid
      // a synchronous CURRENT_PROGRAM query on every optical overlay.
      if (overlay && previousDraw) gl.useProgram(previousDraw);
      else previousDraw=ptr;
    };
  }
  function scope(create) {
    const first = dispose.length, start = links.length;
    try {
      const value = create(own, program);
      if (ready) for (const link of links.splice(start)) link.install();
      const owned = dispose.splice(first);
      return { value, close(){while(owned.length)owned.pop()();} };
    } catch (error) {
      links.splice(start);
      while(dispose.length>first)dispose.pop()();
      throw error;
    }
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
      scope, dispose,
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
    // Only the colour reference is local. Global masks, shadow casters,
    // absolute lighting coordinates and seasonal render targets stay intact.
    let reference;
    function setPhoto(source, rect, mip) {
      if (rect) {
        const [x, y, w, h] = rect;
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
        try {
          upload(0, source, w, h);
        } finally {
          gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
          gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
        }
      } else upload(0, source);
      if (mip) {
        gl.generateMipmap(tx);
        gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      }
    }
    function referenceView(crop, source) {
      const ref = reference;
      const { image, fov, reflect, mip } = ref;
      const width = image.naturalWidth, height = image.naturalHeight;
      if (!source && ref.crop === crop) return ref.transform;
      const rect = photoWindow(width, height, crop, fov, reflect);
      if (source || !(rect === ref.rect || rect?.every((v, i) => v === ref.rect?.[i]))) {
        setPhoto(source ?? image, rect, mip);
        if (!source && (gl.getError() !== gl.NO_ERROR || gl.isContextLost()))
          throw Error("Could not resize scene texture");
        ref.rect = rect;
        const [x, y, w, h] = rect ?? [0, 0, width, height];
        ref.transform = [x / w, y / h, width / w, height / h];
      }
      ref.crop = crop;
      return ref.transform;
    }
    function stage(image, area, packet, crop, fov) {
      staging = {
        steps: prepare(image, area, packet.maps, crop, fov),
        close: packet.close,
      };
    }
    function* prepare(image, area, maps, crop, fov = area.fov) {
      if (Math.max(image.naturalWidth, image.naturalHeight) > max)
        throw Error("Texture too large");
      // A material without its own albedo aliases unit 0 on unit 9.
      // Its global irradiance lookups require the complete plate.
      const mip = !mobileViewport() || !maps?.albedo || !(graph?.channel || graph?.openRain);
      reference = { image, mip, fov: !graph || maps?.albedo ? fov : null,
        reflect: !!(area.active?.water || area.interior) };
      uploadMaster(image, source => referenceView(crop, source));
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
      pipeline?.collectSky?.();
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
        if (budget) budget.controlsChanged = true;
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
      uniforms.photoView = referenceView(uniforms.crop);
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
      prepare(image, area, crop) {
        // The legacy path never yields and needs no staging packet.
        prepare(image, area, null, crop).next();
      },
      stage,
      prepared,
      lake,
      draw,
      destroy,
      contextLost: () => gl.isContextLost(),
      mask,
      rainDepth,
      captureGlass:
        playback && ((optics, lightX) => captureGlass(gl, optics, lightX)),
      rainMeter(t, fast) {
        meter ??= createRainMeter(gl, own, dispose);
        return meter(t, fast);
      },
      advanced: !!pipeline,
      directPlate: pipeline?.directPlate,
      skyView: pipeline?.skyView,
      windowDelay(now, elapsed) {
        if (pipeline?.skyReady?.(now) === false) return 3;
        return windowFrames.delay(elapsed, pipeline?.skyApproaching?.(now));
      },
      submitted(nativeWindow) {
        pipeline?.submitted?.();
        if (nativeWindow) windowFrames.submitted();
        else windowFrames.clear();
      },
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

import { prepareRiverAtlas } from "./river-bank.js";
import fragment from "./season-compose.glsl?raw";
import { loadSeasonLayer } from "./season-assets.js";
import { interruptedPart } from "./assets.js";

// Submit all borrowed textures before checking the group. Poll outside the
// drawing callback so validation doesn't also drain the next terrain frame.
async function uploaded(gl, signal) {
  signal.throwIfAborted();
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!fence) throw Error("季节上传未提交");
  let timer, cancel;
  try {
    gl.flush();
    await new Promise((resolve, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
      function poll() {
        const state = gl.clientWaitSync(fence, 0, 0);
        if (state === gl.TIMEOUT_EXPIRED) timer = setTimeout(poll, 8);
        else if (state === gl.WAIT_FAILED) reject(Error("季节上传失败"));
        else resolve();
      }
      timer = setTimeout(poll, 8);
    });
    signal.throwIfAborted();
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    gl.deleteSync(fence);
  }
}

// Full neutral plates, one co-registered patch per changing appearance.
// Reject other layouts until there is an audited reconstruction for them.
export function layout(pack) {
  const rect = pack.layers.find((l) => l.rect)?.rect;
  for (const l of pack.layers) {
    if (
      l.structure !== "fixed" &&
      (l.structure !== "motion" || l.rect.some((n, i) => n !== rect[i]))
    )
      throw Error("需要统一的运动裁片");
    for (const [role, a] of Object.entries({ photo: l.photo, ...l.aux })) {
      if (role === "riverOptics") continue; // indexed by wet tile, not a canopy crop
      const [x, y, w, h] =
        role === "photo" ? [0, 0, pack.width, pack.height] : rect;
      const k = { zones: 4, surface: 2, motion: 4, backGeometry: 4 }[role] ?? 1;
      if (
        a.width * k !== w ||
        a.height * k !== h ||
        a.matrix[2] !== x ||
        a.matrix[5] !== y
      )
        throw Error("本机预合成需要整像素配准");
    }
  }
  return rect ?? [0, 0, 0, 0];
}

export function seasonComposer(
  { gl, own, program, readErrors },
  pack,
  rect,
  crowns = false,
  occlusion,
  registered = false,
  prime,
) {
  const tx = gl.TEXTURE_2D,
    fb = gl.FRAMEBUFFER,
    ca = gl.COLOR_ATTACHMENT0;
  const full = [0, 0, pack.width, pack.height],
    [x, y, w, h] = rect;
  const plate = program("#define PLATE\n" + fragment, undefined, [
    "photoA",
    "photoB",
  ]);
  const shape = program(
    (registered ? "#define REGISTERED_RELIEF\n" : "") +
    (crowns ? "#define CANOPY_MOTION\n" : "") + fragment,
    undefined,
    [
      "masterZ",
      "masterS",
      "masterR",
      "masterD",
      "covA",
      "covB",
      "zoneA",
      "zoneB",
      "surfA",
      "surfB",
      "depthA",
      "depthB",
    ],
  );
  const rows = crowns ? 3 : 1;
  const tail = pack.riverOptics ? pack.layers[0].aux.riverOptics.height : 0;
  const river = tail
    ? program("#define RIVER_PLATE\n" + fragment, undefined, [
        "riverA",
        "riverB",
      ])
    : null;
  if (
    (crowns && h === 0) ||
    ((crowns || tail) && h * rows + tail > gl.getParameter(gl.MAX_TEXTURE_SIZE))
  )
    throw Error("运动裁片与河面纹理合计超出设备上限");
  const pivot = program(
    "#define PIVOT\n" + (crowns ? "#define CANOPY_MOTION\n" : "") + fragment,
    undefined,
    [
      "pivotA",
      "pivotB",
      ...(crowns ? ["covA", "covB", "rearA", "rearB", "kindA", "kindB"] : []),
    ],
  );
  const activate = (i) => gl.activeTexture(gl.TEXTURE0 + i);
  const bind = (texture, i) => {
    activate(i);
    gl.bindTexture(tx, texture);
  };
  const current = () => gl.getParameter(gl.TEXTURE_BINDING_2D);
  function setup() {
    gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(tx, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(tx, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(tx, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  function validate(sync = true) {
    if (gl.isContextLost() || (sync && gl.getError() !== gl.NO_ERROR))
      throw Error("季节纹理不可用");
  }
  const masters = [],
    slots = [1, 6, 7, 10];
  let base,
    geometry,
    motion,
    prepared = false;
  function target(indices) {
    const f = own("Framebuffer");
    gl.bindFramebuffer(fb, f);
    gl.drawBuffers(indices.map((_, i) => ca + i));
    indices.forEach((unit, i) => {
      activate(unit);
      gl.framebufferTexture2D(fb, ca + i, tx, current(), 0);
    });
    if (gl.checkFramebufferStatus(fb) !== gl.FRAMEBUFFER_COMPLETE)
      throw Error("季节输出缓冲不可用");
    return f;
  }
  // Called only after the normal six maps have been uploaded. Snapshot
  // original geometry just inside the patch, never the previous scene.
  function prepare() {
    if (prepared) return;
    const unit = gl.getParameter(gl.ACTIVE_TEXTURE);
    const prev = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    activate(0);
    const t = current();
    try {
      base = target([9]);
      if (w) {
        geometry = target(slots);
        activate(0);
        for (let i = 0; i < slots.length; i++) {
          const copy = own("Texture");
          masters.push(copy);
          gl.bindTexture(tx, copy);
          setup();
          gl.readBuffer(ca + i);
          gl.copyTexImage2D(tx, 0, gl.RGBA8, x, y, w, h, 0);
        }
      }
      if (w || tail) {
        // Slot 14 holds full-resolution canopy bands followed by an optional
        // independent water strip, including when no trees are animated.
        activate(14);
        gl.texImage2D(
          tx,
          0,
          gl.RGBA8,
          tail ? pack.width : w,
          h * rows + tail,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          null,
        );
        setup();
        motion = target([14]);
      }
      validate();
      prepared = true;
    } finally {
      bind(t, 0);
      gl.activeTexture(unit);
      gl.bindFramebuffer(fb, prev);
    }
  }
  const resume = interruptedPart();
  async function load(layer, signal) {
    const previousErrors = readErrors?.();
    const textures = {};
    const patch = occlusion?.layer();
    const initial = prime;
    prime = null;
    const result = await loadSeasonLayer(layer, {
      prime: initial,
      resume,
      gl,
      signal,
      rawDepth: !!patch,
      upload(role, src) {
        if (!crowns && (role === "backdrop" || role === "backGeometry")) return;
        patch?.take(role, src.pixels);
        const old = current(),
          texture = gl.createTexture();
        if (!texture) throw Error("无法分配季节图");
        try {
          gl.bindTexture(tx, texture);
          setup();
          if (src.pixels)
            gl.texImage2D(
              tx,
              0,
              gl.RGBA8,
              src.width,
              src.height,
              0,
              gl.RGBA,
              gl.UNSIGNED_BYTE,
              registered && role==="riverOptics"
                ? prepareRiverAtlas({width:src.width,pixels:src.pixels,spans:pack.riverOptics.spans},pack.height).pixels
                : src.pixels,
            );
          else gl.texImage2D(tx, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
          validate(false);
          textures[role] = texture;
          return () => gl.deleteTexture(texture);
        } catch (error) {
          gl.deleteTexture(texture);
          throw error;
        } finally {
          gl.bindTexture(tx, old);
        }
      },
    });
    try {
      const distance = patch?.finish();
      await uploaded(gl, signal);
      validate();
      if (previousErrors !== readErrors?.())
        throw Error("季节上传期间读取异常");
      return { ...result, textures, distance };
    } catch (error) {
      result.close();
      throw error;
    }
  }
  // Geometry and pivots select one side of weight() at 0.5. Its moving
  // threshold spans 0.46..0.54. Keep a guard on both sides for float rounding.
  // A null key is spatially mixed (or invalid), so it must never hit cache.
  // After settling, unit 9 already holds the exact RGBA8 endpoint.
  // Drop its duplicate storage. Restore from the checked framebuffer only
  // before another blend, never from a partially interpolated result.
  let parked = null;
  function endpoint(photo, restore) {
    const old = current();
    try {
      gl.bindTexture(tx, photo);
      if (restore) {
        gl.bindFramebuffer(fb, base);
        gl.copyTexImage2D(tx, 0, gl.RGBA8, 0, 0, pack.width, pack.height, 0);
      } else {
        gl.texImage2D(tx, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
    } finally {
      gl.bindTexture(tx, old);
    }
  }
  let geometryKey = null;
  function commit(a, b, progress) {
    const A = a.textures,
      B = b.textures;
    const key = progress <= 0.45 ? a.id : progress >= 0.55 ? b.id : null;
    const reshape = w > 0 && (key === null || geometryKey !== key);
    const unit = gl.getParameter(gl.ACTIVE_TEXTURE);
    const prev = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const viewport = gl.getParameter(gl.VIEWPORT);
    const saved = [];
    const uniforms = {
      rect,
      blendState: [progress, +!!A.coverage, +!!B.coverage, 0],
    };
    const dithering = gl.isEnabled(gl.DITHER);
    function pass(frame, region, draw, inputs, params = uniforms) {
      inputs.forEach((t, i) => {
        activate(i);
        if (i >= saved.length) saved.push(current());
        gl.bindTexture(tx, t ?? masters[0]);
      });
      gl.bindFramebuffer(fb, frame);
      gl.viewport(...region);
      draw(params);
    }
    try {
      gl.disable(gl.DITHER);
      // A resumed clock may skip all intermediate frames. Keep the old
      // endpoint recoverable until the replacement is fully validated.
      if (parked && (a !== b || A.photo !== parked)) {
        // A failed restore must leave the displayed endpoint untouched.
        endpoint(parked, true);
        validate();
        parked = null;
      }
      if (a !== b || A.photo !== parked)
        pass(base, full, plate, [A.photo, B.photo]);
      if (river) {
        const { y: top, rows: lines, spans } = pack.riverOptics;
        const across = Math.ceil(pack.width / 8);
        pass(
          motion,
          [0, h * rows, pack.width, tail],
          river,
          [A.riverOptics, B.riverOptics],
          {
            blendState: [progress, 0, 0, h * rows],
            rect: [across, top, spans * pack.width, across * lines],
          },
        );
      }
      if (reshape) {
        // If a pass or validation fails, the rollback must restore all maps.
        geometryKey = null;
        pass(geometry, rect, shape, [
          ...masters,
          A.coverage,
          B.coverage,
          A.zones,
          B.zones,
          A.surface,
          B.surface,
          A.depth,
          B.depth,
        ]);
        pass(motion, [0, 0, w, h * rows], pivot, [
          A.motion,
          B.motion,
          ...(crowns
            ? [
                A.coverage,
                B.coverage,
                A.backdrop,
                B.backdrop,
                A.backGeometry,
                B.backGeometry,
              ]
            : []),
        ]);
      }
    } finally {
      if (dithering) gl.enable(gl.DITHER);
      saved.forEach(bind);
      gl.bindFramebuffer(fb, prev);
      gl.viewport(...viewport);
      gl.activeTexture(unit);
    }
    for (const i of reshape ? [9, ...slots] : [9]) {
      activate(i);
      gl.generateMipmap(tx);
    }
    gl.activeTexture(unit);
    // Colour-only frames reuse the same checked attachments. Draining the
    // GPU after every 4K plate serializes it with the foreground animation.
    // Check accumulated errors on geometry changes and at both endpoints,
    // while the previous layer is still available for rollback.
    validate(reshape || progress === 0 || progress === 1);
    if (a === b && progress === 1 && A.photo !== parked) {
      endpoint(A.photo, false);
      parked = A.photo;
    }
    geometryKey = key;
    return reshape;
  }
  return { prepare, load, commit, close: resume.close };
}

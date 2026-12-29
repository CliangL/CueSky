import { digest, MAP_LIMIT, PIXEL_LIMIT } from "../../sky/maps.js";
import { download, mapPngParts } from "./assets.js";
import { bitmapSupport, mapPixels } from "./mapPixels.js";

const numeric = new Set([
  "coverage",
  "backGeometry",
  "zones",
  "depth",
  "surface",
  "motion",
  "riverOptics",
]);

// validateSeason has already checked the crop, registration, budget and approval.
// Check the request/allocation fields again at the file boundary. No URLs,
// original photo sources or arbitrary map names are accepted here.
function request(role, descriptor) {
  const color = role === "photo" || role === "backdrop";
  const { hash, width, height, bytes, encoding } = descriptor ?? {};
  if (
    (!color && !numeric.has(role)) ||
    typeof hash !== "string" ||
    !digest.test(hash) ||
    !Number.isSafeInteger(bytes) ||
    bytes < 57 ||
    bytes > MAP_LIMIT ||
    ![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 4096) ||
    width * height > PIXEL_LIMIT ||
    !(encoding === "RGBA8" || (color && encoding === "RGB8"))
  )
    throw Error("季节附件角色或文件规格无效");
  return { hash, width, height, bytes, encoding, color, names: [role] };
}

async function decode(spec, signal, gl, raw, transfer) {
  const data = await (transfer ?? download(spec, signal));
  signal.throwIfAborted();
  const parts = mapPngParts(data, spec);
  if (spec.encoding !== (data[25] === 2 ? "RGB8" : "RGBA8"))
    throw Error("季节附件编码与声明不一致");
  // Preserve the approved sRGB profile; numeric maps instead preserve all
  // raw channels, including RGB samples where the fourth channel is zero.
  if (spec.color)
    return createImageBitmap(new Blob([data], { type: "image/png" }), {
      colorSpaceConversion: "default",
      premultiplyAlpha: "none",
      imageOrientation: "from-image",
    });
  const native = !raw && (await bitmapSupport(gl));
  signal.throwIfAborted();
  return mapPixels(parts, spec, signal, native);
}

// Browser-native decodes cannot be interrupted. Cancel the caller immediately
// and take ownership of any late bitmap so it can never reach a newer scene.
async function load(
  spec,
  { signal = new AbortController().signal, gl, raw, transfer },
) {
  signal.throwIfAborted();
  let cancel;
  const stopped = new Promise((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
  });
  const ready = decode(spec, signal, gl, raw, transfer);
  try {
    const bitmap = await Promise.race([ready, stopped]);
    signal.throwIfAborted();
    if (bitmap.width !== spec.width || bitmap.height !== spec.height)
      throw Error("季节附件解码尺寸不匹配");
    let closed = false;
    return {
      bitmap,
      close() {
        if (closed) return;
        closed = true;
        bitmap.close();
      },
    };
  } catch (error) {
    ready.then(
      (bitmap) => bitmap.close(),
      () => {},
    );
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

export async function loadSeasonAsset(role, descriptor, options = {}) {
  return load(request(role, descriptor), options);
}

function startLayer(layer, resume) {
  const { photo, aux } = layer;
  const jobs = new Map();
  for (const [role, descriptor] of [["photo", photo], ...Object.entries(aux)]) {
    const spec = request(role, descriptor);
    const key = spec.hash + (spec.color ? ":color" : ":data");
    if (!jobs.has(key)) jobs.set(key, { spec, roles: [] });
    jobs.get(key).roles.push([role, descriptor]);
  }
  // Overlap only the selected layer's compressed patches with its photo.
  // Two auxiliary lanes, at most 4 MiB look-ahead. Larger layers keep the
  // serial path. Decoding and GPU upload remain strictly one at a time.
  const controller = new AbortController();
  const active = controller.signal;
  const [plate, ...patches] = jobs.values();
  let queued = 0;
  async function lane() {
    while (!active.aborted && queued < patches.length) {
      const job = patches[queued++];
      job.transfer = download(job.spec, active);
      try {
        await job.transfer;
      } catch (error) {
        controller.abort(error);
        return;
      }
    }
  }
  plate.transfer = download(plate.spec, active, resume);
  // A speculative request may settle before the render graph is ready.
  // Retain the rejection for its consumer and cancel only this layer.
  plate.transfer.catch(error => controller.abort(error));
  if (patches.reduce((sum, job) => sum + job.spec.bytes, 0) <= 4 * 1024 ** 2) {
    void lane();
    void lane();
  }
  return { controller, jobs };
}

// One selected layer per scene, compressed bytes only. Check that the
// selection is still current before consuming any of those transfers.
export function primePhoto(layer) {
  if (layer?.purpose !== "display") return;
  let pending = startLayer(layer);
  return {
    cancel() {
      pending?.controller.abort();
      pending = null;
    },
    take(selected) {
      const batch = pending;
      pending = null;
      if (!batch || batch.controller.signal.aborted || selected !== layer) {
        batch?.controller.abort();
        return;
      }
      return batch;
    },
  };
}

// The caller chooses one validated layer. Uploaders borrow the bitmap only
// until their callback settles and may return a synchronous GPU disposer.
// Keep at most one decoded asset alive, even for a full-size photo + patches.
export async function loadSeasonLayer(
  layer,
  { signal, gl, upload, rawDepth, resume, prime } = {},
) {
  signal?.throwIfAborted();
  if (layer?.purpose !== "display" || typeof upload !== "function")
    throw Error("需要可展示的季节层及上传函数");
  const { id, source, photo } = layer;
  const { controller, jobs } = prime?.take(layer) ?? startLayer(layer, resume);
  const active = controller.signal;
  const cancel = () => controller.abort(signal.reason);
  signal?.addEventListener("abort", cancel, { once: true });
  const disposers = [];
  function close() {
    let failure;
    for (const dispose of disposers.splice(0).reverse()) {
      try {
        dispose();
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure) throw failure;
  }
  try {
    for (const job of jobs.values()) {
      const { spec, roles } = job;
      const raw = roles.some(
        ([role]) =>
          role === "riverOptics" ||
          (rawDepth && (role === "depth" || role === "coverage")),
      );
      const asset = await load(spec, {
        signal: active,
        gl,
        raw,
        transfer: job.transfer,
      });
      job.transfer = null;
      try {
        for (const [role, descriptor] of roles) {
          active.throwIfAborted();
          const dispose = await upload(role, asset.bitmap, descriptor);
          if (typeof dispose === "function") disposers.push(dispose);
          active.throwIfAborted();
        }
      } finally {
        asset.close();
      }
    }
    return { id, source, hash: photo.hash, close };
  } catch (error) {
    controller.abort(error);
    close();
    throw error;
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

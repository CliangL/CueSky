// A match can arrive before its bytes have been checked. This hint only
// schedules optional work; it can never authorize a texture or a cache hit.
const reads = new WeakMap();
export function beginMasterRead(image, hash, signal) {
  if (!image || signal.aborted) return;
  const job = { hash, signal };
  reads.set(image, job);
  return () => {
    if (reads.get(image) === job) reads.delete(image);
  };
}
export function checkingMaster(image) {
  const job = reads.get(image);
  if (job && !job.signal.aborted) return job.hash;
}

// A one-shot alternative to synchronously decoding a large public PNG in
// texImage2D. Keep the real <img> for display, recovery and slower decoders.
// This is a colour photograph, not a numeric map: use normal colour handling.
const pending = new WeakMap();

export function primeMaster(image, url, blob, decode = globalThis.createImageBitmap?.bind(globalThis)) {
  pending.get(image)?.stop();
  if (!image || !decode) return;
  const job = { url, stop };
  pending.set(image, job);
  // No renderer, tab hidden, or stalled maps: never keep a spare 4K surface.
  const timer = setTimeout(stop, 2000);
  function stop() {
    if (pending.get(image) !== job) return;
    pending.delete(image);
    clearTimeout(timer);
    job.bitmap?.close();
    job.bitmap = null;
  }
  async function prepare() {
    try {
      const bitmap = await decode(blob);
      if (pending.get(image) === job) job.bitmap = bitmap;
      else bitmap.close();
    } catch {
      stop();
    }
  }
  void prepare();
  return stop;
}

export function uploadMaster(image, upload) {
  const job = pending.get(image);
  if (!job) return upload(image);
  const { bitmap, url } = job;
  try {
    return upload(
      bitmap &&
        image.src === url &&
        (!image.currentSrc || image.currentSrc === url) &&
        bitmap.width === image.naturalWidth &&
        bitmap.height === image.naturalHeight
        ? bitmap
        : image,
    );
  } finally {
    job.stop();
  }
}

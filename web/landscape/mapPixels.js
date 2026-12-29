const options = {
  colorSpaceConversion: "none",
  premultiplyAlpha: "none",
  imageOrientation: "from-image",
};

// Verify the actual decoder → texture path, including zero and fractional
// alpha. Some implementations accept the options but discard RGB anyway.
// A three-pixel RGBA PNG with the exact samples listed below.
const probe =
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAABCAYAAAAb4BS0AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFUlEQVQImWP4LxzMINj4nXdtANN/AB7RBPoBr5jeAAAAAElFTkSuQmCC";
const expected = [255, 19, 83, 0, 17, 129, 247, 13, 173, 80, 2, 255];

async function intact(gl) {
  const bytes = Uint8Array.from(atob(probe), (c) => c.charCodeAt(0));
  const bmp = await createImageBitmap(
    new Blob([bytes], { type: "image/png" }),
    options,
  );
  const tx = gl.TEXTURE_2D,
    fb = gl.FRAMEBUFFER;
  const old = gl.getParameter(gl.TEXTURE_BINDING_2D);
  const draw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
  const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
  const texture = gl.createTexture(),
    frame = gl.createFramebuffer();
  try {
    if (!texture || !frame) return false;
    gl.bindTexture(tx, texture);
    gl.texImage2D(tx, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
    gl.bindFramebuffer(fb, frame);
    gl.framebufferTexture2D(fb, gl.COLOR_ATTACHMENT0, tx, texture, 0);
    if (gl.checkFramebufferStatus(fb) !== gl.FRAMEBUFFER_COMPLETE) return false;
    const sample = new Uint8Array(expected.length);
    gl.readPixels(0, 0, 3, 1, gl.RGBA, gl.UNSIGNED_BYTE, sample);
    return sample.every((v, i) => v === expected[i]);
  } finally {
    bmp.close();
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
    gl.bindTexture(tx, old);
    gl.deleteFramebuffer(frame);
    gl.deleteTexture(texture);
  }
}
const checks = new WeakMap();
export function bitmapSupport(gl) {
  if (!gl) return Promise.resolve(true);
  if (!checks.has(gl))
    checks.set(
      gl,
      intact(gl).catch(() => false),
    );
  return checks.get(gl);
}

// Numeric layers share a bounded decoder pool. Native ImageBitmap stays
// on the browser path. Each worker owns just one transferable result.
export function decoderLimit(device = globalThis.navigator ?? {}) {
  const { hardwareConcurrency: cores = 4, deviceMemory: memory, connection } = device;
  if (cores <= 4 || memory <= 4 || connection?.saveData) return 1;
  return cores >= 8 && memory >= 8 ? 4 : 2;
}

const idle = [], pending = [];
let live = 0, peak = 0, stripes = 0;
export function decoderStats() {
  return { limit: decoderLimit(), live, peak, queued: pending.length, stripes };
}
function dispatch() {
  while (pending.length && (idle.length || live < decoderLimit())) {
    const task = pending.shift();
    const slot = idle.pop();
    let worker;
    if (slot) {
      clearTimeout(slot.timer);
      worker = slot.worker;
    } else {
      try {
        worker = new Worker(new URL("./numeric-worker.js", import.meta.url), { type: "module" });
        peak = Math.max(peak, ++live);
      } catch (error) {
        task.fail(error);
        continue;
      }
    }
    let done = false;
    const finish = (error, bytes) => {
      if (done) return;
      done = true;
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      if (error) {
        worker.terminate();
        live--;
        task.fail(error);
      } else {
        task.success(bytes);
        const free = { worker };
        idle.push(free);
        free.timer = setTimeout(() => {
          const pos = idle.indexOf(free);
          if (pos === -1) return;
          idle.splice(pos, 1);
          worker.terminate();
          live--;
        }, 8000);
      }
      dispatch();
    };
    task.abort = () => finish(task.signal.reason ?? new DOMException("Cancelled", "AbortError"));
    worker.onmessage = ({data}) => finish(null, data);
    worker.onerror = worker.onmessageerror = () => finish(Error("场景贴图解码失败"));
    try { worker.postMessage(task.input, task.transfer); }
    catch (error) { finish(error); }
  }
}
export function decode(input, signal, transfer = []) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const cancel = () => task.abort();
    const task = {
      input, signal, transfer,
      success(data) { signal.removeEventListener("abort", cancel); resolve(data); },
      fail(error) { signal.removeEventListener("abort", cancel); reject(error); },
      abort() {
        const pos = pending.indexOf(task);
        if (pos !== -1) pending.splice(pos, 1);
        task.fail(signal.reason);
      },
    };
    signal.addEventListener("abort", cancel, { once:true });
    pending.push(task);
    dispatch();
  });
}

export async function mapPixels(parts, spec, signal, native) {
  const { width, height } = spec;
  const header = parts[0];
  if (native || header[25] === 2)
    return createImageBitmap(new Blob(parts, { type: "image/png" }), options);

  // The PNG container and dimensions have already been authenticated.
  // Decode the existing download on a worker and transfer its buffer once.
  const stream = new Blob(
    parts.slice(1, -1).map((part) => part.subarray(8, -4)),
  );
  const bytes = await decode({ stream, width, height, interlaced: !!header[28] }, signal);
  if (!(bytes instanceof Uint8Array) || bytes.length !== width * height * 4)
    throw Error("场景贴图像素无效");
  return {
    width, height, pixels: bytes,
    close() { this.pixels = null; },
  };
}

// Split only the two authenticated optical planes. The one-row halo is
// needed for diagonal coverage. Never detach a source used by the renderer.
export async function parallelCoverage(kind, plane, width, height, floor, signal, output, zones) {
  const workers = decoderLimit();
  if (!signal || workers === 1 || width * height < 1000000 || !globalThis.Worker) return;
  const cols = Math.ceil(width / 64), rows = Math.ceil(height / 64);
  const result = new Uint8Array(cols * rows);
  const packed = output && new Uint8Array(plane.length);
  const rowBytes = Math.ceil(width / 2) * 4;
  const mask = packed && zones && floor.coat > 0
    ? new Uint8Array(rowBytes * Math.ceil(height / 2)) : null;
  let cursor = 0;
  const run = async () => {
    while (cursor < rows) {
      signal.throwIfAborted();
      const y = cursor, n = Math.min(4, rows - y);
      cursor += n;
      const start = y ? 1 : 0;
      const lo = (y * 64 - start) * width * 4;
      const hi = Math.min(height, (y + n) * 64 + 1) * width * 4;
      const a = new Uint8Array(kind.subarray(lo, hi));
      const b = new Uint8Array(plane.subarray(lo, hi));
      const first = start * width * 4;
      const length = Math.min(height - y * 64, n * 64) * width * 4;
      const zone = mask && new Uint8Array(zones.subarray(lo + first, lo + first + length));
      const transfer = [a.buffer, b.buffer];
      if (zone) transfer.push(zone.buffer);
      const value = await decode({kind:a, plane:b, width, start, rows:n, zone,
        packFacade: !!packed, floor:{coat:floor.coat}}, signal, transfer);
      const part = packed ? value?.pixels : value;
      if (packed) {
        if (!(value?.plane instanceof Uint8Array) || value.plane.length !== hi - lo)
          throw Error("Invalid facade stripe");
        packed.set(value.plane.subarray(first, first + length), lo + first);
        if (mask) {
          if (!(value.mask instanceof Uint8Array) ||
              value.mask.length !== rowBytes * Math.ceil(length / (8 * width)))
            throw Error("Invalid floor stripe");
          mask.set(value.mask, rowBytes * y * 32);
        }
      }
      if (!(part instanceof Uint8Array) || part.length !== n * cols) throw Error("Optical index");
      stripes++;
      result.set(part, y * cols);
    }
  };
  try {
    await Promise.all(Array.from({length:workers}, run));
    signal.throwIfAborted();
    if (output) Object.assign(output, { facade: packed, floor: mask });
    return result;
  } catch {
    cursor = rows;
    signal.throwIfAborted();
    // Unsupported worker or transient resource pressure: exact scalar scan.
  }
}

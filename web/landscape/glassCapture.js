// The material canvas is opaque sRGB. Queue exactly one copy of the lit
// default framebuffer while it is still valid. Keep drawing normally while
// the GPU finishes; do not share its backing image with a second context.
export function captureGlass(gl, { shade, tint }, lightX) {
  const width = gl.drawingBufferWidth,
    height = gl.drawingBufferHeight,
    stride = width * 4,
    pack = gl.PIXEL_PACK_BUFFER;
  let buffer, fence, timer, lens, data;
  let copied = 0,
    shaded = 0;
  const started = performance.now();
  const job = { width, height, image: null, failed: false, submitted, close };
  function close() {
    clearTimeout(timer);
    if (fence) gl.deleteSync(fence);
    if (buffer) gl.deleteBuffer(buffer);
    if (lens) lens.canvas.width = 0;
    buffer = fence = lens = data = null;
  }
  function fail() {
    job.failed = true;
    close();
  }

  // The first fence covers the snapshot, not later submissions. Follow the
  // queue tail across a busy frame, but never chase it indefinitely.
  function submitted() {
    if (!buffer || (fence && performance.now() - started >= 64)) return;
    const next = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!next) return fail();
    if (fence) gl.deleteSync(fence);
    fence = next;
    gl.flush();
  }

  // Keep the original Canvas2D tint and rounding. Convert bottom-up GL rows
  // directly into the final top-down image without another full-size canvas.
  const rows = Math.min(height, 256, Math.max(1, Math.floor(4194304 / stride)));
  function readStrip() {
    const n = Math.min(rows, height - copied);
    const strip = data.subarray(copied * stride, (copied + n) * stride);
    gl.bindBuffer(pack, buffer);
    try {
      gl.getBufferSubData(pack, (height - copied - n) * stride, strip);
    } finally {
      gl.bindBuffer(pack, null);
    }
    // An unsuccessful GL copy can silently leave its destination untouched.
    if (strip[3] !== 255 || strip.at(-1) !== 255)
      throw Error("Missing glass pixels");
    copied += n;
  }
  function shadeStrip() {
    const n = Math.min(rows, height - shaded);
    const strip = data.subarray(shaded * stride, (shaded + n) * stride);
    lens.putImageData(new ImageData(strip, width, n), 0, 0);
    lens.fillRect(0, 0, width, n);
    const pixels = lens.getImageData(0, 0, width, n).data;
    for (let row = 0; row < n; row++) {
      const from = (n - 1 - row) * stride;
      strip.set(pixels.subarray(from, from + stride), row * stride);
    }
    shaded += n;
  }

  function drain() {
    if (!buffer && !data) return;
    try {
      if (gl.isContextLost() || performance.now() - started > 2000)
        return fail();
      if (fence) {
        const status = gl.clientWaitSync(fence, 0, 0);
        if (status === gl.TIMEOUT_EXPIRED) {
          timer = setTimeout(drain, 4);
          return;
        }
        if (status === gl.WAIT_FAILED) return fail();
        gl.deleteSync(fence);
        fence = null;
      }
      const until = performance.now() + 5;
      if (buffer) {
        data ??= new Uint8ClampedArray(stride * height);
        do {
          readStrip();
        } while (copied < height && performance.now() < until);
        if (copied === height) {
          gl.deleteBuffer(buffer);
          buffer = null;
        }
        // Release the GL queue before doing any CPU tint or row reversal.
        timer = setTimeout(drain, 0);
        return;
      }
      if (!lens) {
        lens = new OffscreenCanvas(width, rows).getContext("2d", {
          willReadFrequently: true,
        });
        lens.fillStyle = tint;
        lens.globalAlpha = shade;
      }
      do {
        shadeStrip();
      } while (shaded < height && performance.now() < until);
      if (shaded < height) {
        timer = setTimeout(drain, 0);
        return;
      }
      job.image = { width, height, data, lightX };
      close();
    } catch {
      fail();
    }
  }

  try {
    buffer = gl.createBuffer();
    if (!buffer) throw Error("Missing glass buffer");
    gl.bindBuffer(pack, buffer);
    try {
      gl.bufferData(pack, stride * height, gl.STREAM_READ);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    } finally {
      gl.bindBuffer(pack, null);
    }
    submitted();
    if (buffer) timer = setTimeout(drain, 4);
  } catch {
    fail();
  }
  return job;
}

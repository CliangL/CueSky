// Downsample the completed landscape before streaks and glass. Do not
// force the main thread to wait for a full-resolution reflection pass.
// Collect before submitting a new landscape. Measure after compose with
// the default framebuffer bound, even for scenes without seasonal layers.
export function createRainMeter(gl, own, dispose) {
  const w = 96,
    h = 60;
  const frame = own("Framebuffer");
  const target = own("Renderbuffer");
  const buffer = own("Buffer");
  const pack = gl.PIXEL_PACK_BUFFER;
  const data = new Uint8Array(w * h * 4);
  const field = { values: new Float32Array(w * h), sky: 0 };
  gl.bindRenderbuffer(gl.RENDERBUFFER, target);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, w, h);
  gl.bindRenderbuffer(gl.RENDERBUFFER, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  gl.framebufferRenderbuffer(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.RENDERBUFFER,
    target,
  );
  const ready =
    gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (!ready) return () => null;
  gl.bindBuffer(pack, buffer);
  gl.bufferData(pack, data.byteLength, gl.STREAM_READ);
  gl.bindBuffer(pack, null);
  let fence,
    last = -Infinity,
    result = null;
  dispose.push(() => {
    if (fence) gl.deleteSync(fence);
  });
  function collect() {
    if (fence) {
      const status = gl.clientWaitSync(fence, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED) return;
      gl.deleteSync(fence);
      fence = null;
      if (status !== gl.WAIT_FAILED) {
        gl.bindBuffer(pack, buffer);
        gl.getBufferSubData(pack, 0, data);
        gl.bindBuffer(pack, null);
        let sky = 0;
        for (let i = 0; i < field.values.length; i++) {
          const k = i * 4;
          field.values[i] =
            (2 * data[k] + 5 * data[k + 1] + data[k + 2]) / 2040;
          if (i >= w * 3 && i < w * 11) sky += field.values[i];
        }
        field.sky = sky / (8 * w);
        result = field;
      }
    }
  }
  function measure(t, fast) {
    if (!fence && t - last >= (fast ? 0.2 : 0.75)) {
      last = t;
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, frame);
      // Read rows top to bottom, in the foreground canvas convention.
      gl.blitFramebuffer(
        0,
        gl.drawingBufferHeight,
        gl.drawingBufferWidth,
        0,
        0,
        0,
        w,
        h,
        gl.COLOR_BUFFER_BIT,
        gl.LINEAR,
      );
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.bindBuffer(pack, buffer);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      gl.bindBuffer(pack, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    } else if (fence && t - last < 0.1) {
      // A newer terrain pass is now ahead of getBufferSubData. Include it
      // in the zero-timeout readiness check without resampling the meter.
      // Stop renewing before the next sample even under sustained GPU load.
      const next = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (next) {
        gl.deleteSync(fence);
        fence = next;
      }
    }
    return result;
  }
  measure.collect = collect;
  return measure;
}

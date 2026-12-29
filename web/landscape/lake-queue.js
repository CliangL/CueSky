// A frame fence is independent of the texture upload / first-frame check.
// Never block the browser on the GPU or read any scene pixels to pace it.
export function lakeQueue(gl, capacity = 1) {
  // Allow one inexpensive water-only resolve behind a slow sky pass on
  // mobile. Never queue unbounded work, including forced draws and resets.
  const pending = [];
  let loaded = false;
  function clear() {
    loaded = false;
    while (pending.length) gl.deleteSync(pending.pop());
  }
  return {
    ready() {
      if (pending.length < capacity) return true;
      const status = gl.clientWaitSync(pending[0], 0, 0);
      if (status === gl.TIMEOUT_EXPIRED) return false;
      gl.deleteSync(pending.shift());
      return true;
    },
    // Large optical surfaces share their command stream with a CPU sky
    // meter. Poll oldest first, at most two fences. A fast GPU can still
    // submit every refresh. A busy one gets part of the frame to finish
    // before we enqueue a second expensive job.
    delay(elapsed, approaching) {
      // Remember saturation until the queue actually empties. The first
      // completed fence alone does not mean the stream has drained.
      if (pending.length >= capacity) loaded = true;
      while (pending.length) {
        const status = gl.clientWaitSync(pending[0], 0, 0);
        if (status === gl.TIMEOUT_EXPIRED) {
          // Resume at full speed between observations. With a saturated
          // queue spread the cost of draining a frame over several draws
          // instead of taking it all at the point of readback.
          const full = pending.length >= capacity;
          // On a full stream outside the sampling window, let the next
          // display refresh arbitrate. Retrying between refreshes can
          // generate extra compositor work on a saturated display.
          if (!approaching) return full ? Infinity : 0;
          const spacing = loaded ? 38 : 32;
          return Math.max(full ? 3 : 0, Math.ceil(spacing - elapsed));
        }
        gl.deleteSync(pending.shift());
      }
      loaded = false;
      return 0;
    },
    submitted() {
      if (pending.length >= capacity) clear();
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (fence) {
        pending.push(fence);
        gl.flush();
      }
    },
    clear,
  };
}

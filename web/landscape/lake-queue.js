// A frame fence is independent of the texture upload / first-frame check.
// Never block the browser on the GPU or read any scene pixels to pace it.
export function lakeQueue(gl) {
  let pending = null;
  function clear() {
    if (pending) gl.deleteSync(pending);
    pending = null;
  }
  return {
    ready() {
      if (!pending) return true;
      const status = gl.clientWaitSync(pending, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED) return false;
      // If polling fails, fall back to the clock. The renderer handles
      // actual context loss separately.
      clear();
      return true;
    },
    submitted() {
      clear();
      pending = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (pending) gl.flush();
    },
    clear,
  };
}

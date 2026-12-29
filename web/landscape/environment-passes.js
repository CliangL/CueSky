// FXC can exhaust its stack when it inlines cloud, atmospheric, relief and
// facade lighting together. Preserve the original ray coordinates, coverage
// and linear precision across the program boundary. The receiver still
// owns exposure, room light and all BRDFs. No readback or previous frame.
export function environmentPasses(gl, own, program, surface) {
  const rays = program("#define AIR_RAYS\n" + surface);
  const receive = program("#define AIR_RECEIVER\n" + surface);
  const scratch = own("Texture"), frame = own("Framebuffer");
  const tx = gl.TEXTURE_2D, fb = gl.FRAMEBUFFER;
  let width, height;
  return (uniforms, w, h, region) => {
    // Slot 12 is the river map in the following water pass. Neither
    // environment program reads that map. Restore it even after errors.
    gl.activeTexture(gl.TEXTURE0 + 12);
    const saved = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const target = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    // The material pass already computed this exact clipping rectangle.
    // Asking ANGLE for SCISSOR_BOX here can drain the entire GPU queue.
    const clipped = region === undefined ? gl.isEnabled(gl.SCISSOR_TEST) : !!region;
    const box = region === undefined ? gl.getParameter(gl.SCISSOR_BOX) : region;
    const [x, bottom, span, extent] = clipped ? box : [0, 0, w, h];
    const rows = Math.min(256, h);
    try {
      gl.bindTexture(tx, scratch);
      if (w !== width || rows !== height) {
        gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(tx, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texImage2D(tx, 0, gl.RGBA32F, w, rows, 0, gl.RGBA, gl.FLOAT, null);
        gl.bindFramebuffer(fb, frame);
        gl.framebufferTexture2D(fb, gl.COLOR_ATTACHMENT0, tx, scratch, 0);
        if (gl.checkFramebufferStatus(fb) !== gl.FRAMEBUFFER_COMPLETE)
          throw Error("Atmosphere buffer unavailable");
        width = w;
        height = rows;
      }
      // 15 MiB at 3840px. Even-height strips preserve 2x2 derivatives.
      gl.enable(gl.SCISSOR_TEST);
      for (let y = 0; y < h; y += rows) {
        const start = Math.max(y, bottom);
        const count = Math.min(y + rows, h, bottom + extent) - start;
        if (count <= 0) continue;
        gl.bindFramebuffer(fb, frame);
        gl.viewport(0, -y, w, h);
        gl.scissor(x, start - y, span, count);
        rays(uniforms);
        gl.bindFramebuffer(fb, target);
        gl.viewport(0, 0, w, h);
        gl.scissor(x, start, span, count);
        receive(uniforms);
      }
    } finally {
      gl.bindTexture(tx, saved);
      gl.bindFramebuffer(fb, target);
      gl.viewport(0, 0, w, h);
      if (box) gl.scissor(...box);
      if (!clipped) gl.disable(gl.SCISSOR_TEST);
    }
  };
}

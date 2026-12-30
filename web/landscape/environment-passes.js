// FXC can exhaust its stack when it inlines cloud, atmospheric, relief and
// facade lighting together. Preserve the original ray coordinates, coverage
// and linear precision across the program boundary. The receiver still
// owns exposure, room light and all BRDFs. No readback or previous frame.
export function environmentPasses(gl, own, program, surface) {
  const rays = program("#define AIR_RAYS\n" + surface);
  const receive = program("#define AIR_RECEIVER\n" + surface);
  const scratch = own("Texture"), frame = own("Framebuffer");
  const tx = gl.TEXTURE_2D, fb = gl.FRAMEBUFFER;
  let width, height, scaled;
  return (uniforms, w, h, region, reduced = false) => {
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
    // Only radiance and soft shadows are band-limited. The receiver,
    // aperture, surface normals and silhouettes keep the source grid.
    const cols = reduced ? Math.ceil(w / 3) : w;
    const rows = reduced ? Math.ceil(h / 3) : Math.min(256, h);
    uniforms.reducedAir = Number(reduced);
    try {
      gl.bindTexture(tx, scratch);
      if (cols !== width || rows !== height || reduced !== scaled) {
        const filter = reduced ? gl.LINEAR : gl.NEAREST;
        gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(tx, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(tx, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(tx, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(tx, 0, reduced ? gl.RGBA16F : gl.RGBA32F, cols, rows, 0,
          gl.RGBA, reduced ? gl.HALF_FLOAT : gl.FLOAT, null);
        gl.bindFramebuffer(fb, frame);
        gl.framebufferTexture2D(fb, gl.COLOR_ATTACHMENT0, tx, scratch, 0);
        if (gl.checkFramebufferStatus(fb) !== gl.FRAMEBUFFER_COMPLETE)
          throw Error("Atmosphere buffer unavailable");
        width = cols;
        height = rows;
        scaled = reduced;
      }
      if (reduced) {
        // Shade all sky directions, including a one-tap halo across any
        // coverage discontinuity. Never interpolate with masked black.
        gl.disable(gl.SCISSOR_TEST);
        gl.bindFramebuffer(fb, frame);
        gl.viewport(0, 0, cols, rows);
        rays(uniforms);
        gl.bindFramebuffer(fb, target);
        gl.viewport(0, 0, w, h);
        if (clipped) gl.enable(gl.SCISSOR_TEST);
        receive(uniforms);
        return;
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
      if (clipped) gl.enable(gl.SCISSOR_TEST);
      else gl.disable(gl.SCISSOR_TEST);
    }
  };
}

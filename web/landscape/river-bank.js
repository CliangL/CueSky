import { fitBank, bankSpan } from "../../sky/river-projection.js";
import { extensionLimits } from "../../sky/calibration.js";

export function riverSettings({ water: { flow }, resources }) {
  return [
    flow.speed ?? extensionLimits.speed,
    Number(flow.freeze ?? extensionLimits.freeze),
    resources.camera.horizon,
    flow.seed ?? 0.173,
  ];
}

// Unit 1 already holds the verified, unpremultiplied source mask. Reduce
// just the surveyed columns once, before any seasonal composition. The
// small lookup row shares unit 15 with the sky pass, never with lake gusts.
export function uploadRiverBank(gl, area, flow) {
  const { width, height } = area;
  const anchors = flow.reflection ?? [];
  const { from, to } = bankSpan(width, anchors);
  const water = new Uint8Array(anchors.length ? width * height : 0);
  const tx = gl.TEXTURE_2D;
  const active = gl.getParameter(gl.ACTIVE_TEXTURE);
  const target = gl.READ_FRAMEBUFFER,
    old = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
  if (anchors.length) {
    const frame = gl.createFramebuffer();
    if (!frame) throw Error("River mask unavailable");
    try {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindFramebuffer(target, frame);
      gl.framebufferTexture2D(
        target,
        gl.COLOR_ATTACHMENT0,
        tx,
        gl.getParameter(gl.TEXTURE_BINDING_2D),
        0,
      );
      if (gl.checkFramebufferStatus(target) !== gl.FRAMEBUFFER_COMPLETE)
        throw Error("River mask unreadable");
      // A bend can reach below both of its reflection anchors. Match the
      // offline silhouette exactly, with bounded readback scratch space.
      const w = to - from,
        rows = Math.min(height, 512);
      const bytes = new Uint8Array(w * rows * 4);
      for (let y0 = 0; y0 < height; y0 += rows) {
        const h = Math.min(rows, height - y0);
        gl.readPixels(from, y0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++)
            water[(y + y0) * width + from + x] = bytes[(y * w + x) * 4 + 1];
      }
    } finally {
      gl.bindFramebuffer(target, old);
      gl.deleteFramebuffer(frame);
      gl.activeTexture(active);
    }
  }
  const profile = fitBank({ width, height, water }, anchors, { from, to });
  gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(tx, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texImage2D(tx, 0, gl.RGBA32F, width, 1, 0, gl.RGBA, gl.FLOAT, profile);
}

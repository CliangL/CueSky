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
  const worker = new Worker(new URL("./numeric-worker.js", import.meta.url), {
    type: "module",
  });
  let cancel;
  try {
    const bytes = await new Promise((resolve, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = worker.onmessageerror = () =>
        reject(Error("场景贴图解码失败"));
      worker.postMessage({ stream, width, height, interlaced: !!header[28] });
    });
    if (!(bytes instanceof Uint8Array) || bytes.length !== width * height * 4)
      throw Error("场景贴图像素无效");
    return {
      width,
      height,
      pixels: bytes,
      close() {
        this.pixels = null;
      },
    };
  } finally {
    worker.terminate();
    signal.removeEventListener("abort", cancel);
  }
}

// Select a delivery size, not a new source. A full-screen cover crop needs
// enough horizontal texels for both its width and its visible height.
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export function deliveryWidth({
  width,
  height,
  ratio = 1,
  aspect = 1.6,
  builtIn = false,
  blur = 0,
  saveData = false,
  opacity = 100,
}) {
  const demand = Math.max(width, height * aspect) * clamp(ratio, 1, 2);
  // The 3840-wide daylight master and its maps are loaded independently.
  // These dimensions apply only to a static or fallback presentation.
  const limit =
    (builtIn && width < 1850) || (width <= 640 && height > width) ? 2560 : 3840;
  const max =
    saveData || opacity < 15 || blur >= 18
      ? 960
      : blur >= 8
        ? 1600
        : blur >= 3
          ? 2560
          : limit;
  return Math.min(
    max,
    demand <= 1040 ? 960 : demand <= 1780 ? 1600 : demand <= 2800 ? 2560 : 3840,
  );
}

// Droplets live on glass, so their outlines stay closer to focus than a
// blurred mountain. Their reflected image uses the full background blur.
export function weatherOptics(alpha, blur, config = {}) {
  const amount = clamp(blur / 30);
  const shade = clamp((config.shade ?? 22) / 100);
  const tint = /^#[a-f0-9]{6}$/i.test(config.mask) ? config.mask : "#041328";
  const rgb = [1, 3, 5].map((i) => parseInt(tint.slice(i, i + 2), 16));
  const luma = (rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722) / 255;
  const dark = shade * (1 - luma),
    bright = shade * luma;
  const soften = amount * 0.92;
  const opacity = clamp(
    (0.28 + 0.72 * clamp(alpha)) *
      (1 - 0.42 * dark - 0.14 * bright) *
      (1 - 0.12 * amount),
  );
  const filter = [
    soften > 0 ? "blur(" + soften.toFixed(2) + "px)" : "",
    bright > 0.28 ? "drop-shadow(0 1px 1px rgba(12,29,49,.5))" : "",
    shade > 0
      ? "brightness(" + (1 + dark * 0.1 - bright * 0.32).toFixed(2) + ")"
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  return { shade, tint, filter, opacity };
}

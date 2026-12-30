// Keep the HTML poster behind controls until the renderer has actually painted.
// A decoded texture alone is not a frame. An opening is only a temporary owner.
export function watchFirstFrame(root, scene, world, image, animated, transparent, revision) {
  if (root?.dataset.sunrise !== "") return;
  let frame, timeout, fallback, opening;
  let deadline = false, leaving = false;
  const observer = new MutationObserver(changed);
  function observe() {
    observer.observe(scene, { attributes: true, attributeFilter: [
      "data-opening", "data-engine-status", "data-preview-ready",
    ] });
    observer.observe(world, { attributes: true, attributeFilter: ["style", "data-prelight"] });
    // Decoding can update opacity even when the load event was missed.
    observer.observe(image, { attributes: true, attributeFilter: ["style"] });
  }
  function stopFade() {
    root.removeEventListener("transitionend", remove);
    clearTimeout(fallback);
    delete root.dataset.opening;
  }
  function remove(event) {
    if (event && (event.target !== root || event.pseudoElement !== "::after" ||
        event.propertyName !== "opacity")) return;
    stopFade();
    delete root.dataset.sunrise;
  }
  function changed() {
    if (!leaving) return check();
    // The renderer clears data-opening when it retires this canvas, both on
    // failure and after a normal handover. Never cover a painted successor.
    if (!opening || opening.isConnected) return;
    observer.disconnect();
    opening = null;
    if (!scene.isConnected || world.style.display === "block" || scene.dataset.opening) {
      clearTimeout(timeout);
      return;
    }
    stopFade();
    root.dataset.sunrise = "";
    leaving = false;
    observe();
    check();
  }
  function check() {
    if (leaving) return;
    const { engineStatus: status } = scene.dataset;
    const painted = world.style.display === "block";
    const loaded = image.complete && image.naturalWidth > 0 &&
      getComputedStyle(image).visibility !== "hidden";
    const candidate = revision && scene.dataset.opening === revision &&
      scene.querySelector("canvas[data-startup]");
    opening = candidate && candidate.dataset.startup === revision ? candidate : null;
    // A matching native canvas is mounted only after its first draw. It
    // can dismiss the poster while the material engine is still loading.
    const native = world.dataset?.prelight && world.previousElementSibling;
    if (!opening && revision && native?.dataset.prelight === "native" &&
        native.dataset.revision === revision) opening = native;
    const ready = opening || (painted && ["ready", "degraded"].includes(status));
    if (!transparent && !ready) {
      if (!loaded && scene.dataset.previewReady !== "") return;
      if (animated && !deadline && status !== "failed") return;
    }
    leaving = true;
    observer.disconnect();
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if ((opening && !opening.isConnected) || (!opening && ready && world.style.display !== "block")) {
          leaving = false;
          observe();
          check();
          return;
        }
        if (opening) {
          observer.observe(scene, { attributes: true, attributeFilter: ["data-opening"] });
          observer.observe(world, { attributes: true, attributeFilter: ["data-prelight"] });
          root.dataset.opening = "";
          root.addEventListener("transitionend", remove);
        } else clearTimeout(timeout);
        root.dataset.sunrise = "leaving";
        fallback = setTimeout(remove, 950);
      });
    });
  }
  function releasePoster() {
    deadline = true;
    check();
  }
  observe();
  image.addEventListener("load", check);
  // A late image still has to decode. Once it has, never make a clear
  // background wait for the much larger material and seasonal downloads.
  timeout = setTimeout(releasePoster, 1200);
  check();
  return () => {
    clearTimeout(timeout);
    cancelAnimationFrame(frame);
    observer.disconnect();
    image.removeEventListener("load", check);
    if (root.dataset.sunrise === "leaving") remove();
  };
}

// A cached image may already be decoded before a load handler runs. A late
// completion for an old selection must never reveal the next image early.
export function watchPhoto(image, url, reveal) {
  if (!url || !image) return;
  let active = true;
  const ready = () => {
    if (active && image.getAttribute("src") === url && image.complete && image.naturalWidth)
      reveal(url);
  };
  if (image.complete) ready();
  else if (image.decode) image.decode().then(ready, () => {});
  return () => { active = false; };
}

// Give the high priority original a head start. Warm loads need no preview.
// The preview URL uses the actual output demand, never the gallery card size.
export function stagePreview(host, image, url, width) {
  const complete = () => image.complete && image.dataset?.originalPending === undefined;
  if (!url || complete()) return;
  const still = image.parentElement;
  let preview;
  // A second 4K request competes with the photo. Reserve it for a stalled load.
  const timer = setTimeout(() => {
    if (complete()) return;
    preview = new Image();
    preview.fetchPriority = "low";
    preview.onload = () => {
      if (complete()) return;
      still.style.backgroundImage = 'url("' + preview.src + '")';
      host.dataset.previewReady = "";
    };
    preview.src = url;
  }, width >= 3840 ? 6000 : 250);
  return () => {
    clearTimeout(timer);
    if (preview) preview.onload = null;
    delete host.dataset.previewReady;
    still.style.removeProperty("background-image");
  };
}

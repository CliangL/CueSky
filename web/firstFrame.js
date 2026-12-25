// Keep the HTML poster behind controls until the renderer has actually painted.
// A decoded texture alone is not a frame. An opening is only a temporary owner.
export function watchFirstFrame(root, scene, world, image, animated, transparent, revision, seasonId) {
  if (root?.dataset.sunrise !== "") return;
  let frame, timeout, settle, fallback, opening;
  let deadline = false, leaving = false;
  const observer = new MutationObserver(changed);
  function observe() {
    observer.observe(scene, { attributes: true, attributeFilter: [
      "data-opening", "data-engine-status", "data-still-status", "data-still-season", "data-season-photo",
    ] });
    observer.observe(world, { attributes: true, attributeFilter: ["style"] });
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
  const exactPlate = () => seasonId && scene.dataset.stillSeason === seasonId &&
    scene.dataset.stillStatus === "ready";
  function check() {
    if (leaving) return;
    const { engineStatus: status, stillStatus } = scene.dataset;
    const painted = world.style.display === "block";
    const still = ["ready", "retained"].includes(stillStatus);
    const loaded = image.complete && image.naturalWidth > 0 &&
      getComputedStyle(image).visibility !== "hidden";
    const candidate = revision && scene.dataset.opening === revision &&
      scene.querySelector("canvas[data-startup]");
    opening = candidate && candidate.dataset.startup === revision ? candidate : null;
    const plate = !opening && !painted && exactPlate();
    const ready = opening || plate || (painted && ["ready", "degraded"].includes(status));
    clearTimeout(settle);
    if (!transparent && !ready) {
      if (!still && !loaded) return;
      // The engine can briefly report a static scene while initializing.
      if (animated && !deadline && status !== "failed") {
        if (["static", "degraded"].includes(status))
          settle = setTimeout(releasePoster, 1400);
        return;
      }
    }
    leaving = true;
    observer.disconnect();
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if ((opening && !opening.isConnected) || (plate && !exactPlate())) {
          leaving = false;
          observe();
          check();
          return;
        }
        if (opening) {
          observer.observe(scene, { attributes: true, attributeFilter: ["data-opening"] });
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
  // Keep the original deadline across opening loss, never restart the wait.
  timeout = setTimeout(() => {
    if (animated && scene.dataset.engineStatus === "loading")
      timeout = setTimeout(releasePoster, 25000);
    else releasePoster();
  }, 20000);
  check();
  return () => {
    clearTimeout(timeout);
    clearTimeout(settle);
    cancelAnimationFrame(frame);
    observer.disconnect();
    image.removeEventListener("load", check);
    if (root.dataset.sunrise === "leaving") remove();
  };
}

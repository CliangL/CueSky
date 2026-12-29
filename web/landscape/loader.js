// The revision covers the large geometry arrays. State refreshes deserialize
// the same packet, while studio A/B runs may override just the descriptors.
// The caller remembers a match, so comparisons run once per new object.
export function samePacket(previous, map) {
  return Boolean(
    previous?.resources &&
    map.resources &&
    map.revision &&
    map.revision === previous.revision &&
    map.hash &&
    map.hash === previous.hash &&
    map.seasonId === previous.seasonId &&
    map.displayHash === previous.displayHash &&
    map.v === previous.v &&
    map.native === previous.native &&
    map.draft === previous.draft &&
    map.width === previous.width &&
    map.height === previous.height &&
    map.waterType === previous.waterType &&
    JSON.stringify(map.water) === JSON.stringify(previous.water) &&
    JSON.stringify(map.foliage) === JSON.stringify(previous.foliage) &&
    JSON.stringify(map.smoke) === JSON.stringify(previous.smoke) &&
    JSON.stringify(map.manifest) === JSON.stringify(previous.manifest) &&
    JSON.stringify(map.resources) === JSON.stringify(previous.resources),
  );
}

// HTMLImageElement.complete can flip before `load` is dispatched. A draw
// in that gap can even consume the packet and stage its GPU resources.
// The late load must not destroy the scene while shaders are linking.
// URL, material, revision and context changes still go through draw/reset.
export function keepPendingMaps(waiting, pending, source, packet, image, staged = false) {
  if (pending && waiting === "image") return true;
  if (
    !(staged || (pending && (waiting === "maps" || waiting === "surfaces"))) ||
    !packet?.native ||
    packet.draft ||
    packet.resources?.version !== 2 ||
    !packet.revision ||
    !packet.hash ||
    !source ||
    !image.complete ||
    image.naturalWidth !== packet.width ||
    image.naturalHeight !== packet.height
  )
    return false;
  const key = image.dataset?.originalKey;
  return key
    ? key === source &&
        key === packet.hash &&
        image.dataset.originalPending === undefined
    : (image.src || image.currentSrc) === source;
}

// A synchronous context probe can interrupt the first search edit. Give
// that edit one paint opportunity. Repeated keys cannot keep deferring it.
export function firstProbe() {
  let first = true;
  return (activity, now) => {
    if (!first) return false;
    first = false;
    const edit = activity?.();
    return edit <= now && now - edit < 50;
  };
}

// Keep the original visible while checking the entire bundle. Installation
// is atomic: old requests cannot alter a replacement wallpaper or context.
export function resourceLoader(wake, prepare = () => import("./material.js")) {
  let request = null,
    pending = null,
    issue = null;
  function reset() {
    request?.abort();
    request = null;
    pending?.close();
    pending = null;
    issue = null;
  }
  function select(resources, gl) {
    reset();
    if (resources?.version !== 2) return;
    const controller = new AbortController();
    request = controller;
    return prepare()
      .then(async (module) => {
        if (controller.signal.aborted) return;
        const result = await module.loadMaps(resources, {
          signal: controller.signal,
          gl,
        });
        if (controller.signal.aborted) {
          result.close();
          return;
        }
        request = null;
        pending = { ...result, graph: result.graph ?? module.graph };
        wake();
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        request = null;
        issue = e?.status ? "scene-map-http-" + e.status : "scene-assets";
        if (import.meta.env?.DEV)
          console.warn("Showing original wallpaper", e.name);
        // A reduced-motion tab might have no running animation loop.
        wake();
      });
  }
  function consume() {
    const current = pending;
    pending = null;
    return current;
  }
  return {
    reset,
    select,
    consume,
    get issue() {
      return issue;
    },
    get pending() {
      return !!(request || pending);
    },
  };
}

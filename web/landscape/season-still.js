import { mapParts } from "../../sky/maps.js";
import { appPath } from "../appPath.js";

// The signed base photo is also the GPU input. Do not replace its src or
// restart the renderer while changing a fallback. Keep the last complete
// plate until a replacement has decoded, including during context recovery.
export function seasonStill(layer, base, id, refresh, frames) {
  if (!/^[a-f0-9]{64}$/.test(id)) return null;
  const info = layer.dataset;
  let visible, visiblePath, pending, failed, retryAt, selection, arrival;
  function cancel() {
    pending?.controller.abort();
    pending?.img.removeAttribute("src");
    pending = null;
  }
  function clear() {
    cancel();
    visible?.remove();
    visible = visiblePath = failed = selection = arrival = null;
    delete info.stillStatus;
    delete info.stillSeason;
    delete info.stillPhoto;
    delete info.stillPhase;
  }
  function recover(world) {
    if (arrival) return;
    cancel();
    // The first valid frame is still transparent while the canvas fades
    // back in. Don't expose the unlit source underneath during that fade.
    const fade =
      (visible || info.stillStatus === "unavailable") &&
      world
        .getAnimations?.()
        .find((a) => a.animationName === "landscapeArrival");
    if (!fade) return clear();
    arrival = fade;
    const finish = () => {
      if (arrival === fade && world.style.display === "block") clear();
    };
    fade.finished.then(finish, finish);
  }
  async function load(photo, phase, path) {
    const img = new Image();
    const controller = new AbortController();
    pending = { img, path, controller };
    delete info.stillSeason;
    info.stillStatus = "loading";
    img.alt = "";
    img.fetchPriority = "high";
    let url;
    try {
      // Large WebP responses can exceed the browser's single-entry limit.
      // Reuse the map transfer and verify the joined bytes before decoding.
      const spec = frames?.()?.find(
        (f) => f.photo === photo && f.phase === phase,
      );
      if (spec && mapParts(spec.bytes).length > 1) {
        const { download } = await import("./assets.js");
        const bytes = await download(spec, controller.signal, undefined, path);
        if (pending?.img !== img) return;
        url = URL.createObjectURL(new Blob([bytes], { type: "image/webp" }));
      }
      img.src = url ?? appPath(path.replace("/api/season-still/", "/runtime/still/") + ".webp");
      await img.decode();
      if (pending?.img !== img) return;
      if (img.naturalWidth !== 3840 || img.naturalHeight !== 2160)
        throw Error("备用图尺寸不符");
      img.style.objectPosition = "inherit";
      if (visible) visible.replaceWith(img);
      else base.after(img);
      visible = img;
      visiblePath = path;
      info.stillStatus = "ready";
      info.stillPhoto = photo;
      info.stillPhase = phase;
      // Only the exact signed plate chosen with a known local clock can
      // dismiss the poster early. A retained or default plate is not proof.
      if (spec && photo !== "_default" && selection?.localTime && selection.path === path)
        info.stillSeason = id;
    } catch {
      if (pending?.img !== img) return;
      info.stillStatus = visible ? "retained" : "unavailable";
      failed = path;
      retryAt = performance.now() + 60000;
    } finally {
      if (url) URL.revokeObjectURL(url);
    }
    pending = null;
    refresh();
  }
  function show(frame, choose, manual) {
    arrival = null;
    if (!selection) delete info.seasonPhoto;
    const { phase, observation, profile, timeMs } = frame;
    // A static scene needs the same weather timers as live playback, not
    // another selection on every particle frame.
    if (
      !selection ||
      selection.observation !== observation ||
      selection.profile !== profile ||
      selection.phase !== phase ||
      selection.localTime !== !!frame.localTime ||
      selection.manual !== manual ||
      Math.floor(timeMs / 1000) !== selection.second
    ) {
      let photo = "_default";
      try {
        if (choose) photo = choose(frame, manual).selectedPhoto;
      } catch {
        // Only the signed pack's own default can be substituted by the server.
      }
      const path =
        "/api/season-still/" +
        id +
        "/" +
        encodeURIComponent(photo) +
        "/" +
        phase;
      selection = {
        localTime: !!frame.localTime,
        observation,
        profile,
        manual,
        phase,
        photo,
        path,
        second: Math.floor(timeMs / 1000),
      };
    }
    const { photo, path } = selection;
    if (!selection.localTime) delete info.stillSeason;
    if (pending?.path === path) return;
    if (pending) cancel();
    if (visiblePath === path) {
      if (info.stillStatus !== "ready") info.stillStatus = "ready";
      return;
    }
    if (failed === path && performance.now() < retryAt) return;
    void load(photo, phase, path);
  }
  return {
    show,
    clear,
    recover,
    get active() {
      return !!selection;
    },
    get current() {
      return visible;
    },
  };
}

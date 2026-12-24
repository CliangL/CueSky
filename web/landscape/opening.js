import { checkingMaster } from "./master-upload.js";
import { fetchOpening } from "./opening-data.js";
import { openingSurface } from "./opening-gl.js";

import {
  firstObservation,
  installed,
  openingChoice,
  preferNative,
} from "./opening-index.js";
export function createOpening(world, season, wake, uploading, image) {
  if (
    !installed ||
    !world ||
    document.getElementById("root")?.dataset.sunrise !== ""
  )
    return;
  const layer = world.closest(".atmos");
  if (!layer) return;
  const catalogue = installed;
  let job,
    ended = false;
  function cancel() {
    const old = job;
    job = null;
    if (!old) return;
    old.abort.abort();
    old.surface?.close();
    delete layer.dataset.opening;
  }
  function close() {
    ended = true;
    cancel();
    world.removeEventListener("animationend", finish);
    world.removeEventListener("animationcancel", finish);
  }
  function finish(e) {
    if (e.animationName === "landscapeArrival" && job?.handover) close();
  }
  world.addEventListener("animationend", finish);
  world.addEventListener("animationcancel", finish);
  async function load(task) {
    const {
      map,
      ref,
      photo,
      phase,
      base,
      abort: { signal },
    } = task;
    try {
      const data = await fetchOpening(ref, map, photo, phase, signal);
      if (job !== task || catalogue !== installed) return;
      if (data.base !== base || !data.cells.includes(2))
        throw Error("Opening base");
      const surface = await openingSurface(map, data, signal);
      if (job !== task || catalogue !== installed) return surface.close();
      task.surface = surface;
      surface.canvas.addEventListener(
        "webglcontextlost",
        () => {
          if (job === task) fail(new Error("Opening lost"));
        },
        { once: true },
      );
      wake();
    } catch (e) {
      if (job === task) fail(e);
    }
  }
  function fail(error) {
    close();
    layer.dataset.openingFailure = error.name;
  }
  function paint(frame, waiting, full) {
    if (ended) return;
    try {
      if (
        catalogue !== installed ||
        !frame ||
        (!full && !waiting) ||
        (!job?.visible && full)
      )
        return close();
      const { map, environment, manualPhoto } = frame;
      const choice = openingChoice(
        installed,
        map,
        environment,
        season,
        manualPhoto,
      );
      if (!choice) {
        if (job) cancel();
        return;
      }
      if (job?.ref !== choice.ref || job.map !== map) {
        cancel();
        if (full || document.getElementById("root")?.dataset.sunrise !== "")
          return close();
        job = { map, ...choice, abort: new AbortController() };
        const task = job;
        task.stage = preferNative(
          map,
          import.meta.url,
          task.abort.signal,
          () => {
            if (job === task && catalogue === installed) void load(task);
          },
          globalThis,
          uploading,
          image?.dataset?.originalCached ?? checkingMaster(image),
        );
        return;
      }
      if (!job.surface) {
        job.stage?.(image?.dataset?.originalCached);
        return;
      }
      const { surface, photo } = job;
      surface.paint(frame);
      if (!job.visible) {
        const { canvas } = surface;
        if (photo) canvas.dataset.photo = photo;
        canvas.dataset.regions = "water";
        canvas.dataset.startup = map.revision;
        world.before(canvas);
        job.visible = true;
        layer.dataset.opening = map.revision;
      }
      if (full && !job.handover) {
        job.handover = true;
        if (
          !world
            .getAnimations()
            .some((a) => a.animationName === "landscapeArrival")
        )
          close();
      }
    } catch (e) {
      fail(e);
    }
  }
  function initialWeather(map, prev, next) {
    return (
      !ended &&
      !job &&
      catalogue === installed &&
      map?.native &&
      !map.draft &&
      !map.sceneIssue &&
      !!catalogue[map.revision]?.length &&
      firstObservation(
        prev,
        next,
        document.getElementById("root")?.dataset.sunrise,
      )
    );
  }
  return { paint, close, initialWeather };
}

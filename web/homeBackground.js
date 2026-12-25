import { createEnvironment, createEnvironmentTrack } from "./environment.js";
import { seasonStill } from "./landscape/season-still.js";
import { appPath } from "./appPath.js";

// Keep moving texture out of the visual focus without blanking the entire
// desktop. Regions are measured on layout changes, never per particle.
function controlMask(wake) {
  // Fade out the cached control mask with the DOM. Both WebGL and the
  // precipitation canvas use this alpha, so no ghost outlines remain.
  const canvas = document.createElement("canvas");
  const mask = document.createElement("canvas");
  const essentials = document.createElement("canvas");
  const output = canvas.getContext("2d");
  const ctx = mask.getContext("2d");
  const fixed = essentials.getContext("2d");
  if (!output || !ctx || !fixed) throw Error("Control mask unavailable");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const mode = () =>
    document.querySelector("dialog.wallPreview[open]")
      ? "preview"
      : document.body.hasAttribute("data-desk-idle")
        ? "idle"
        : "desktop";
  let state = mode(),
    changed = 0,
    duration = 0;
  let full = Number(state === "desktop"),
    kept = Number(state === "idle");
  let fromFull = full,
    fromKept = kept;
  let dirty = true,
    previous = "",
    last = 0;
  // The daily quote is deliberately absent: it stays plain text over the
  // live scene, with no masked-out area behind the glyphs.
  const watch =
    "header .brand,header nav,header .actions,header .tool,.when,.finder,aside.tabs,.bloc,.panel";
  const invalidate = () => {
    dirty = true;
  };
  const observer = new MutationObserver((records) => {
    if (
      records.some(
        (r) => r.attributeName === "open" || r.target === document.body,
      )
    ) {
      const next = mode();
      if (next !== state) {
        fromFull = full;
        fromKept = kept;
        duration =
          next === "preview" || state === "preview"
            ? 320
            : next === "idle"
              ? 420
              : 140;
        state = next;
        changed = performance.now();
        wake?.();
      }
    }
    if (
      records.some((r) =>
        r.type === "attributes"
          ? r.target.matches?.(".bloc,.board,.gridPlane,.categoryDock")
          : // Finder results are absolutely positioned. They cannot move
            // the fixed-height finder or any of the measured controls.
            !r.target.closest?.(".atmos,.finder"),
      )
    )
      invalidate();
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "style", "open", "data-open", "data-desk-idle"],
  });
  // Measure the final rail width after the CSS animation as well as
  // invalidating on data-open (instant changes and reduced motion).
  const onTransition = (event) => {
    if (
      event.propertyName === "width" &&
      event.target.matches(".categoryDock .tabs")
    )
      invalidate();
  };
  document.addEventListener("transitionend", onTransition);
  const ro = new ResizeObserver(invalidate);
  ro.observe(document.body);
  window.addEventListener("scroll", invalidate, {
    passive: true,
    capture: true,
  });
  window.addEventListener("resize", invalidate);
  function measure(w, h) {
    const scale = Math.min(0.25, 500 / w);
    for (const brush of [ctx, fixed]) {
      brush.canvas.width = Math.ceil(w * scale);
      brush.canvas.height = Math.ceil(h * scale);
      brush.scale(scale, scale);
      brush.filter = "blur(3px)";
    }
    for (const el of document.querySelectorAll(watch)) {
      const { left, top, right, bottom, width, height } =
        el.getBoundingClientRect();
      if (!width || !height || bottom < 0 || top > h || right < 0 || left > w)
        continue;
      const tile = el.classList.contains("tile");
      // The padded footprint protects controls from rain and snow. Keep it
      // out of the red channel: the glass paints its own in-bounds contrast.
      const dim = !el.matches(
        ".bloc,.finder,.homeDesk .when,.deskTop nav,.deskTop .actions,.categoryDock .tabs",
      );
      const pad = tile ? 3 : 11;
      const shape = new Path2D();
      shape.roundRect(
        left - pad,
        top - pad,
        width + 2 * pad,
        height + 2 * pad,
        16,
      );
      for (const brush of el.matches(".when,.finder") ? [ctx, fixed] : [ctx]) {
        brush.fillStyle = dim ? "#fff" : "#000";
        brush.globalAlpha = tile ? 0.52 : 0.86;
        brush.fill(shape);
      }
    }
  }
  return {
    canvas,
    version: 0,
    refresh(w, h) {
      const now = performance.now(),
        key = [w, h].join();
      const rebuild = previous !== key || (dirty && now - last >= 120);
      if (!rebuild && !duration) return;
      if (rebuild) {
        last = now;
        dirty = false;
        previous = key;
        measure(w, h);
        canvas.width = mask.width;
        canvas.height = mask.height;
      }
      const t =
        reduce.matches || !duration
          ? 1
          : Math.min(1, Math.max(0, (now - changed) / duration));
      if (t === 1) duration = 0;
      const fade = t * t * (3 - 2 * t);
      full = fromFull * (1 - fade) + Number(state === "desktop") * fade;
      kept = fromKept * (1 - fade) + Number(state === "idle") * fade;
      output.clearRect(0, 0, canvas.width, canvas.height);
      // Add complementary weights so the clock and search keep the same
      // protection throughout a fade, including a mid-transition wake.
      if (full > 0) {
        output.globalAlpha = full;
        output.drawImage(mask, 0, 0);
      }
      if (kept > 0) {
        output.globalCompositeOperation = "lighter";
        output.globalAlpha = kept;
        output.drawImage(essentials, 0, 0);
        output.globalCompositeOperation = "source-over";
      }
      this.version++;
    },
    destroy() {
      ro.disconnect();
      observer.disconnect();
      document.removeEventListener("transitionend", onTransition);
      window.removeEventListener("scroll", invalidate, true);
      window.removeEventListener("resize", invalidate);
    },
  };
}

function avoidRects() {
  const controls = document.querySelectorAll(
    "header .brand,header nav,header .tool,header .actions,.when,.finder,.desktopBody",
  );
  return Array.from(controls, (el) => el.getBoundingClientRect());
}

// Search stays on the live desktop. A city picker also previews live weather.
function quietDesktop() {
  const preview = document.querySelector(
    ".appearanceScrim, .panel .conditions, .scenePreview[open]",
  );
  return (
    !preview &&
    !!document.querySelector(
      ":is(input,select):focus:not(.finder .search *),textarea:focus,[contenteditable=true]:focus,.board.editing,.panel",
    )
  );
}

// Desktop-only concerns stay on this side of the renderer boundary. The
// original image and the desktop are mounted before any engine code loads.
export function homeBackground(
  layer,
  front,
  image,
  world,
  seasonId,
  lightTrial = false,
) {
  const environment = createEnvironment();
  const request = seasonId ? new AbortController() : null;
  let engine, mask, pending, scheduled;
  let disposed = false;
  const interaction = () => engine?.setQuiet(quietDesktop());
  let lastSearchInput = -Infinity,
    lastSearchIntent = -Infinity;
  const editEvents = seasonId ? ["input"] : ["focusin", "keydown", "input"];
  const onEdit = (event) => {
    if (!event.target.matches?.(".finder .search input")) return;
    if (event.type === "input") lastSearchInput = performance.now();
    else lastSearchIntent = performance.now();
  };
  // An edit can arrive before the renderer module has finished loading.
  for (const event of editEvents)
    document.addEventListener(event, onEdit, true);
  const onFocus = () => queueMicrotask(interaction);
  // Escape and asynchronous saves can remove a panel without focusout.
  const panels = new MutationObserver(interaction);
  const root = layer.parentElement;
  const still = image.parentElement;
  let signed, latest, stopped, clock, timer;
  const backup =
    request &&
    seasonStill(
      layer,
      image,
      seasonId,
      () => engine?.refresh(),
      () => signed?.stills,
    );
  // If the whole renderer fails (including 2D or module startup), the
  // normal frame callback cannot request an image or follow local dusk.
  function staticFrame() {
    clearTimeout(timer);
    if (!backup || disposed || !latest) return;
    const { options, profile, map, opacity } = latest;
    if (options.config.landscape === false || !opacity) return backup.clear();
    clock ??= createEnvironmentTrack();
    const frame = clock(
      options,
      profile,
      map,
      Date.now(),
      performance.now(),
      true,
    );
    backup.show(frame, signed?.choose);
    if (options.previewNow == null) timer = setTimeout(staticFrame, 60000);
  }

  function onTint(tint) {
    if (
      still.hasAttribute("data-preview") &&
      still.style.getPropertyValue("--loading-tint") !== tint
    )
      still.style.setProperty("--loading-tint", tint);
  }

  function onStatus({ status, reason }) {
    if (disposed) return;
    if (layer.dataset.engineStatus !== status)
      layer.dataset.engineStatus = status;
    if (reason) layer.dataset.engineReason = reason;
    else delete layer.dataset.engineReason;
    if (status === "failed") {
      if (!backup || !latest) still.toggleAttribute("data-no-stills", true);
      front.style.display = world.style.display = "none";
      queueMicrotask(() => {
        if (disposed || stopped) return;
        stop();
        staticFrame();
      });
    }
  }

  function visibility() {
    if (document.hidden) engine?.pause();
    else engine?.resume();
  }

  function apply() {
    if (!engine || !pending) return;
    const { profile, opacity, blur, map, options, sceneIssue } = pending;
    pending = null;
    const { landscape, weatherFx, glassFx, mask, shade } = options.config;
    engine.update(profile, opacity, blur, map, {
      ...options,
      config: { landscape, weatherFx, glassFx, mask, shade },
      sceneIssue,
    });
  }

  async function start() {
    try {
      const weather = import("./weatherScene.js");
      const [{ createWeather }, season] = request
        ? await Promise.all([weather, signedPlayer(seasonId, request.signal)])
        : [await weather];
      if (disposed) return;
      signed = season;
      if (signed)
        still.toggleAttribute("data-no-stills", !signed.stills?.length);
      mask = controlMask(() => engine?.refresh());
      engine = createWeather(front, image, world, {
        skyHost: layer,
        ...(lightTrial === true && {
          lightTrial: true,
          presentationLayer: layer,
        }),
        ...(season && {
          seasonPreview: season,
          backup,
          onAppearance({ displayed }) {
            if (
              displayed?.progress === 1 &&
              layer.dataset.seasonPhoto !== displayed.to
            )
              layer.dataset.seasonPhoto = displayed.to;
          },
        }),
        mask,
        avoidRects,
        searchInputAt: () => lastSearchInput,
        searchIntentAt: () => lastSearchIntent,
        onTint,
        onStatus,
        managesVisibility: true,
      });
      panels.observe(root, { childList: true });
      for (const event of ["focusin", "focusout", "click"])
        document.addEventListener(event, onFocus);
      document.addEventListener("visibilitychange", visibility);
      if (document.hidden) engine.pause();
      interaction();
      apply();
    } catch {
      if (disposed) return;
      onStatus({
        status: "failed",
        reason: request ? "season-start" : "engine-start",
      });
    }
  }

  function destroy() {
    if (disposed) return;
    disposed = true;
    clearTimeout(timer);
    backup?.clear();
    still.removeAttribute("data-no-stills");
    if (!stopped) stop();
  }

  function stop() {
    stopped = true;
    request?.abort();
    if (request) delete layer.dataset.seasonPhoto;
    cancelAnimationFrame(scheduled);
    panels.disconnect();
    for (const event of ["focusin", "focusout", "click"])
      document.removeEventListener(event, onFocus);
    for (const event of editEvents)
      document.removeEventListener(event, onEdit, true);
    document.removeEventListener("visibilitychange", visibility);
    mask?.destroy();
    engine?.destroy();
    engine = null;
    pending = null;
  }

  onStatus({ status: "loading" });
  // The signed selector is needed for the very first visible image.
  if (request) void start();
  else {
    scheduled = requestAnimationFrame(() => {
      scheduled = requestAnimationFrame(start);
    });
  }
  return {
    update(input) {
      if (disposed) return;
      // React effects also run while the engine is loading. Keep invalid
      // environment inputs inside the same boundary as frame failures.
      try {
        const { profile, options, loadingTint } = environment.update(input);
        const { opacity, blur, map, sceneIssue } = input;
        onTint(String(loadingTint));
        const next = { profile, options, opacity, blur, map, sceneIssue };
        if (backup) latest = next;
        if (stopped) return staticFrame();
        pending = next;
      } catch {
        onStatus({ status: "failed", reason: "environment" });
        return;
      }
      apply();
    },
    destroy,
  };
}

async function signedPlayer(id, signal) {
  if (!/^[a-f0-9]{64}$/.test(id)) throw Error("联合编号无效");
  const [response, { seasonPreview }] = await Promise.all([
    fetch(appPath("/runtime/season/" + id + ".json"), {
      signal,
      cache: "no-store",
      headers: { "X-Season-Stills": "1" },
    }),
    import("./landscape/season-player.js"),
  ]);
  if (!response.ok) throw Error("季节交付不可用");
  const delivery = await response.json();
  signal.throwIfAborted();
  if (delivery.id !== id) throw Error("季节交付已变化");
  return {
    ...seasonPreview(delivery.pack, delivery.context, {
      stands: delivery.stands,
    }),
    stills: Array.isArray(delivery.stills) ? delivery.stills : null,
  };
}

import { appPath } from "../appPath.js";

// Only a currently installed catalogue may supply the optional index. Never
// consult imported desktop data, named routes or query parameters for it.
export let installed;
export function setOpenings(index) {
  installed = index;
}
export function openingChoice(index, map, environment, season, manual) {
  const entries = index?.[map?.revision];
  if (
    !Array.isArray(entries) ||
    !entries.length ||
    !map.native ||
    map.draft ||
    map.sceneIssue
  )
    return;
  const { ice, windEast, windNorth, sun, beamFlux, diffuseFlux, bearing } =
    environment.value;
  if (
    ice !== 0 ||
    environment.observation.source === "ambient" ||
    ![windEast, windNorth, sun.alt, beamFlux, diffuseFlux, bearing].every(
      Number.isFinite,
    )
  )
    return;
  const caps = map.manifest.capabilities;
  if (
    !caps.water ||
    caps.window ||
    (!caps.river && !(map.waterType === "lake" && caps.basin))
  )
    return;
  const { phase } = environment;
  if (!["day", "twilight", "night"].includes(phase)) return;
  if (!map.seasonId && (phase === "night" || environment.value.snowCover > 0))
    return;
  const photo = map.seasonId
    ? season?.choose(environment, manual).selectedPhoto
    : null;
  if (map.seasonId && !photo) return;
  // Without seasonal plates, day identifies the original source. Only the
  // current environment may transform it from daylight into twilight.
  const matches = entries.filter(
    (r) => r.photo === photo && r.phase === (map.seasonId ? phase : "day"),
  );
  if (matches.length !== 1) return;
  const [ref] = matches;
  const base = photo
    ? season.stills?.find((s) => s.photo === photo && s.phase === phase)?.hash
    : map.hash;
  if (!base) return;
  return { ref, photo, phase: ref.phase, base };
}

// Resource Timing is a scheduling hint, never proof that a scene is usable.
// Do not probe the HTTP cache with another request. A cold module or missing
// image timing takes the normal fast path. The split public master comes
// from a verified Blob with no timing; map progress must still follow.
function cached(entry) {
  return (
    entry?.responseStatus === 200 &&
    entry.transferSize === 0 &&
    entry.decodedBodySize > 0
  );
}
export function preferNative(map, moduleURL, signal, begin, host = globalThis) {
  if (signal.aborted) return;
  let watcher,
    timer,
    done = false;
  function stop() {
    if (done) return;
    done = true;
    watcher?.disconnect();
    host.clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
  function start() {
    if (done) return;
    stop();
    if (!signal.aborted) begin();
  }
  try {
    const {
      performance,
      location: { origin },
    } = host;
    const hit = (url) =>
      cached(performance.getEntriesByName(url, "resource").at(-1));
    if (
      !hit(moduleURL) ||
      (!map.staticMaster && (!map.path || !hit(origin + appPath(map.path))))
    )
      return start();
    const prefix = origin + appPath("/runtime/map/");
    // Cancel this hint on the first transfer, lack of progress or expiry.
    // No timer holds up native downloads, decoding, painting or poster exit.
    const deadline = performance.now() + 1000;
    function progress() {
      const left = deadline - performance.now();
      if (left <= 0) return start();
      host.clearTimeout(timer);
      timer = host.setTimeout(start, Math.min(400, left));
    }
    watcher = new host.PerformanceObserver((list) => {
      if (done) return;
      const maps = list.getEntries().filter((r) => r.name.startsWith(prefix));
      if (maps.some((r) => !cached(r))) start();
      else if (maps.length) progress();
    });
    watcher.observe({ type: "resource", buffered: true });
    signal.addEventListener("abort", stop, { once: true });
    progress();
  } catch {
    start();
  }
}

// An unseen zero-wind placeholder is not a weather report. Ease subsequent
// observations, city changes and any update after the cover starts leaving.
export function firstObservation(previous, next, poster) {
  const a = previous.environment,
    b = next.environment;
  return (
    poster === "" &&
    previous.bg === next.bg &&
    a?.source === "ambient" &&
    (b?.source === "met-norway" || b?.source === "open-meteo") &&
    a.city === b.city &&
    a.lat === b.lat &&
    a.lon === b.lon
  );
}

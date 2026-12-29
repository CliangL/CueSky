import { appPath, mapPartPath } from "../appPath.js";
import { mapParts } from "../../sky/maps.js";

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
// Do not probe the HTTP cache with another request. A split public master
// comes from a verified Blob with no timing; map progress must still follow.
function cached(entry) {
  return (
    entry?.responseStatus === 200 &&
    entry.transferSize === 0 &&
    entry.decodedBodySize > 0
  );
}
function wireResponse(entry) {
  return (
    entry?.responseStatus === 200 &&
    !entry.workerStart &&
    entry.requestStart > 0 &&
    entry.responseStart >= entry.requestStart &&
    entry.decodedBodySize > 0 &&
    entry.encodedBodySize > 0 &&
    entry.transferSize >= entry.encodedBodySize
  );
}
function promptResponse(entry) {
  return wireResponse(entry) && entry.responseStart - entry.requestStart <= 16;
}
// Compiling a second canvas can delay input on a fast cold start. Require
// real wire bytes and a measurable body interval, not just a low RTT. The
// catalogue module must sustain 32 KiB/ms including the round trip. Allow
// for concurrent transfers and the fixed overhead of small map parts.
function fast(entry, program = false) {
  return promptResponse(entry) && throughput(entry, program);
}
function entryRate(bytes, elapsed) {
  return bytes >= 128 * 1024 && elapsed <= bytes / 32768;
}
function throughput(entry, program) {
  const { requestStart, responseStart, responseEnd, encodedBodySize } = entry;
  const elapsed = responseEnd - requestStart;
  return (
    responseEnd > responseStart &&
    (program
      ? entryRate(encodedBodySize, elapsed)
      : elapsed <= 16 + encodedBodySize / 16384)
  );
}
// A previous, non-overlapping map can account for a short gap on its
// own. Include the entire gap in the elapsed time but credit NONE of the
// questionable bytes. The new response must still sustain the map rate
// including RTT, and an unmeasurable body cannot be an entry-sized file.
function coversGap(previous, r) {
  const elapsed = r.responseEnd - r.requestStart;
  return (
    previous.name !== r.name &&
    previous.responseEnd <= r.requestStart &&
    entryRate(
      previous.encodedBodySize,
      r.responseEnd - previous.requestStart,
    ) &&
    elapsed > 0 &&
    elapsed <= r.encodedBodySize / 16384 &&
    (r.responseEnd > r.responseStart ||
      (r.responseEnd === r.responseStart &&
        r.encodedBodySize < 128 * 1024 &&
        promptResponse(r)))
  );
}
export function fastCatalogue(performance = globalThis.performance) {
  try {
    return fast(
      performance.getEntriesByName(import.meta.url, "resource").at(-1),
      true,
    );
  } catch {
    return false;
  }
}
export function preferNative(
  map,
  moduleURL,
  signal,
  begin,
  host = globalThis,
  uploading,
  cacheHint,
) {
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
    const latest = (url) =>
      performance.getEntriesByName(url, "resource").at(-1);
    const program = latest(moduleURL);
    // The caller may be a small lazy renderer chunk. Check its own timing
    // as well as the module containing this catalogue, never a URL pattern.
    const sameOrigin = moduleURL.startsWith(origin + "/");
    function freshMaster() {
      if (!map.staticMaster || cacheHint || !wireResponse(program) || !throughput(program, false))
        return false;
      // A small renderer response can be queued behind other requests.
      // The next request may be waiting for headers, but its body must
      // arrive after the renderer. Only its bytes pay for both transfers.
      const [part] = mapParts(map.staticMaster);
      const url = mapPartPath(`/api/files/${map.hash}`, part);
      const first = latest(origin + url);
      return (
        fast(first, true) &&
        first.decodedBodySize === part.end + 1 &&
        first.requestStart >= program.requestStart &&
        first.responseStart >= program.responseEnd &&
        entryRate(first.encodedBodySize, first.responseEnd - program.requestStart)
      );
    }
    const quick =
      sameOrigin && fastCatalogue(performance) && (fast(program) || freshMaster());
    // A matched public master (checking or verified) earns only a cache
    // head start. A network map still ends it, and only a separate verified
    // key at GPU staging can retire the fallback.
    const matched =
      map.staticMaster && cacheHint && cacheHint === map.hash &&
      sameOrigin && wireResponse(program);
    const onTrack = (r) => cached(r) || (quick && fast(r));
    if (
      (!cached(program) && !quick && !matched) ||
      (!map.staticMaster &&
        (!map.path || !onTrack(latest(origin + appPath(map.path)))))
    )
      return start();
    const prefix = origin + appPath("/runtime/map/");
    // Cache mode still yields immediately on a miss. Cold mode yields
    // on slow transfer, lack of progress or expiry.
    // No timer holds up native downloads, decoding, painting or poster exit.
    const deadline = performance.now() + 1000;
    function expired() {
      if (done) return;
      // Once the verified packet is on its way to the GPU, a competing
      // compiler is counterproductive. Give that upload one bounded turn.
      // A network stall never sets this flag; the native path never waits.
      if (!uploading?.()) return start();
      watcher.disconnect();
      watcher = null;
      timer = host.setTimeout(start, 400);
    }
    function progress() {
      const left = deadline - performance.now();
      host.clearTimeout(timer);
      if (left <= 0) return expired();
      timer = host.setTimeout(expired, Math.min(400, left));
    }
    let previous,
      skippedDelay = false;
    watcher = new host.PerformanceObserver((list) => {
      if (done || !watcher) return;
      let measured = false;
      for (const r of list.getEntries()) {
        if (!r.name.startsWith(prefix)) continue;
        // A tiny body can fit inside one clock tick. On an already measured
        // fast path this is neither a slowdown nor evidence to reset a timer.
        if (
          quick &&
          r.responseStart === r.responseEnd &&
          r.encodedBodySize <= 16384 &&
          promptResponse(r)
        )
          continue;
        if (!onTrack(r)) {
          // One isolated anomaly can be covered by this or the prior
          // transfer. Neither the lease nor its evidence is refreshed.
          if (
            previous &&
            !skippedDelay &&
            wireResponse(r) &&
            (throughput(r, true) || coversGap(previous, r))
          ) {
            skippedDelay = true;
            continue;
          }
          return start();
        }
        if (!cached(r) && (!previous || throughput(r, true))) previous = r;
        measured = true;
      }
      if (measured) progress();
    });
    watcher.observe({ type: "resource", buffered: true });
    signal.addEventListener("abort", stop, { once: true });
    progress();
    // The verified packet has moved from the network into GPU staging.
    // That is one real phase change even when season downloads cannot start
    // until staging finishes. Keep observing misses and the original deadline.
    let staged = false;
    return (currentKey) => {
      if (done || staged || !uploading?.()) return;
      staged = true;
      // A cached master alone is not enough. Only retire the optional layer
      // once the verified packet is on the GPU path and every map part was
      // local. Seasonal scenes can still need a second round of requests.
      if (map.staticMaster && currentKey && currentKey === map.hash && !map.seasonId) {
        try {
          const maps = Object.values(map.resources?.maps ?? {});
          const local = ({ hash, bytes }) =>
            mapParts(bytes).every((part) => {
              const url = mapPartPath("/api/scene-map/" + hash, part);
              const r = latest(origin + url);
              return cached(r) && r.decodedBodySize === part.end - part.start + 1;
            });
          if (maps.length && maps.every(local)) return stop();
        } catch {
          // Incomplete timing evidence keeps the ordinary bounded fallback.
        }
      }
      if (watcher) progress();
    };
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

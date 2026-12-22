// The caller supplies one verified revision. A target is never a load receipt.
import { digest } from "./maps.js";
import { noDormancyRoute, validateSeasonRoutes } from "./season.js";

const minute = 60_000;
const day = 1440 * minute;
const valid = (v) => Number.isFinite(v) && v >= 0;

function regular(routes, growth, prior, fixed) {
  const time = Date.parse(growth?.date + "T00:00:00Z");
  if (
    !Number.isFinite(time) ||
    new Date(time).toISOString().slice(0, 10) !== growth?.date ||
    !valid(growth?.progress) ||
    growth.progress > 1
  )
    return null;
  const progress = growth.progress % 1;
  const route = routes.find((r) => progress >= r.from && progress < r.to);
  const next = {
    route,
    time,
    progress,
    historyDays: growth.historyDays,
    meanC: growth.meanC,
  };
  if (fixed && growth.noDormancy === true)
    return { ...next, route: fixed, fixed: true };
  if (prior?.fixed) return next;
  // Multiple paints, weather refreshes and a return from preview on the same
  // local day are one vote. A seek across days starts at the actual date.
  if (!prior || time < prior.time || time - prior.time > day) return next;
  const sameDay = time === prior.time;
  if (
    sameDay &&
    growth.historyDays === prior.historyDays &&
    growth.meanC === prior.meanC
  )
    return prior;
  const delta = progress - prior.progress;
  if (
    route !== prior.route &&
    delta < 0 &&
    delta > -0.5 &&
    (sameDay || prior.vote !== route)
  )
    return {
      ...prior,
      time,
      vote: route,
      historyDays: growth.historyDays,
      meanC: growth.meanC,
    };
  return next;
}

function snowSignal(group, evidence) {
  const { depthCm, depthSource, intensity } = evidence;
  if (group.sources.includes(depthSource) && valid(depthCm)) {
    if (depthCm === 0) return { source: depthSource, photo: null };
    return {
      source: depthSource,
      photo: group.bandsCm.findLast((b) => b.min <= depthCm).photo,
    };
  }
  if (group.intensity && intensity > 0 && intensity <= 1 && valid(intensity))
    return {
      source: "intensity",
      photo: group.intensity.findLast((b) => b.min <= intensity).photo,
    };
  return null;
}

function snowChoice(group, evidence, now, previous) {
  const at = evidence.atMs;
  const ttl = group.ttlMinutes * minute;
  const old =
    previous?.group === group &&
    previous.expires > now &&
    (previous.missing == null ||
      now < previous.missing + group.holdMinutes * minute)
      ? previous
      : null;
  const signal =
    valid(at) && at <= now && now - at < ttl
      ? snowSignal(group, evidence)
      : null;
  if (!signal) {
    if (!old) return null;
    const missing = old.missing ?? now;
    if (now >= missing + group.holdMinutes * minute) return null;
    return { ...old, missing, pending: null, since: null, reason: "snow-hold" };
  }
  if (!signal.photo) return { reason: "zero-" + signal.source };
  const current = {
    ...signal,
    group,
    at,
    expires: at + ttl,
    reason: "snow-" + signal.source,
  };
  if (!old || old.photo === signal.photo) return current;
  const since = old.pending === signal.photo ? old.since : now;
  if (now >= since + group.debounceMinutes * minute) return current;
  return {
    ...old,
    pending: signal.photo,
    since,
    missing: null,
    reason: "snow-debounce",
  };
}

export function createPhotoChoice({
  source,
  revision,
  version,
  routes,
  photos,
  noDormancy,
}) {
  if (
    ![source, revision, version].every(
      (h) => typeof h === "string" && digest.test(h),
    )
  )
    throw Error("缺少母版、场景修订或选图表版本");
  const rules = structuredClone(routes);
  validateSeasonRoutes(rules, photos);
  const fixed = noDormancyRoute(noDormancy, {
    source,
    version,
    routes: rules,
    photos,
  });
  const approved = new Map();
  for (const p of photos) {
    if (p.purpose !== "display") continue;
    if (typeof p.sha256 !== "string" || !digest.test(p.sha256))
      throw Error("缺少获准照片指纹");
    approved.set(p.id, p.sha256);
  }
  const others = (rules.otherRoutes ?? []).sort(
    (a, b) => a.priority - b.priority,
  );
  let live;
  return function choose({
    city,
    timeMs,
    growth,
    evidence,
    preview = false,
    manual = null,
  }) {
    if (!valid(timeMs) || typeof city !== "string" || !city)
      throw Error("缺少选图地点或时刻");
    if (manual !== null && (!preview || !approved.has(manual)))
      throw Error("只能在预览中指定已获准展示的照片");
    const old =
      !preview && city === live?.city && timeMs >= live.timeMs ? live : null;
    // Keep the high-water mark even after explicit zero clears the snow state.
    // Discard older observations, but allow a correction of the same sample.
    const observedAt = evidence.atMs;
    const outOfOrder = valid(observedAt) && observedAt < old?.latest;
    if (outOfOrder) evidence = { atMs: null };
    const fresh = outOfOrder
      ? null
      : regular(rules.seasonRoutes, growth, old?.season, fixed);
    const season =
      fresh ?? (old && timeMs < old.validUntil ? old.season : null);
    const stage = season?.route.stage;
    const regularPhoto = season?.route.photo ?? rules.defaultPhoto;
    const group =
      !season?.fixed &&
      rules.winterPhotos.find((g) => g.stages.includes(stage));
    const snow = group && snowChoice(group, evidence, timeMs, old?.snow);
    const other =
      !season?.fixed &&
      valid(evidence.atMs) &&
      evidence.atMs <= timeMs &&
      timeMs - evidence.atMs < 60 * minute &&
      others.find((r) => {
        const v = evidence.fields?.[r.field];
        return r.stages.includes(stage) && Number.isFinite(v) && v >= r.atLeast;
      });
    let selectedPhoto = regularPhoto;
    let specialCondition = null;
    let selectionReason = "regular";
    if (manual) {
      selectedPhoto = manual;
      selectionReason = "preview";
    } else if (season?.fixed) {
      selectionReason = "no-dormancy";
    } else if (snow?.photo) {
      selectedPhoto = snow.photo;
      specialCondition = snow.source;
      selectionReason = snow.reason;
    } else if (other) {
      selectedPhoto = other.photo;
      specialCondition = other.field;
      selectionReason = "special-" + other.field;
    } else if (snow?.reason) selectionReason = snow.reason;
    else if (!fresh) selectionReason = season ? "season-hold" : "default";
    else if (season.vote) selectionReason = "season-debounce";
    if (!preview)
      live = {
        city,
        timeMs,
        latest:
          valid(evidence.atMs) && evidence.atMs <= timeMs
            ? evidence.atMs
            : old?.latest,
        season,
        snow: snow?.photo ? snow : null,
        validUntil:
          fresh && fresh.time !== old?.season?.time
            ? timeMs + day
            : old?.validUntil,
      };
    return {
      source,
      revision,
      version,
      city,
      timeMs,
      preview,
      growth: stage ?? null,
      progress: season?.progress ?? null,
      regularPhoto,
      specialCondition,
      selectedPhoto,
      selectionReason,
      photoSource: approved.get(selectedPhoto),
      observedAt,
      outOfOrder,
      date: growth?.date ?? null,
      pendingPhoto: snow?.pending ?? season?.vote?.photo ?? null,
      pendingSince: snow?.since ?? null,
      holdUntil:
        snow?.missing != null
          ? Math.min(snow.expires, snow.missing + group.holdMinutes * minute)
          : null,
      selectedAt: manual ? null : snow?.photo ? snow.at : evidence.atMs,
      degraded: !fresh || outOfOrder || snow?.reason === "snow-hold",
      loaded: null,
    };
  };
}

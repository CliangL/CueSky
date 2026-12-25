import { climate } from "./landscape/climate.js";

const hour = 3_600_000;
const readings = new WeakMap();
const absent = Object.freeze({
  atMs: null,
  depthCm: null,
  depthSource: null,
  intensity: null,
  fields: Object.freeze({
    temperature: null,
    humidity: null,
    rain: null,
    mist: null,
  }),
});

const inRange = (v, low, high) =>
  Number.isFinite(v) && v >= low && v <= high ? v : null;
const ratio = (v) => inRange(v, 0, 1);

// Open-Meteo gives the city's wall time without a UTC offset. Round-trip the
// possible offsets on both sides of a DST change. Skip nonexistent times.
// A repeated minute needs the original receipt to disambiguate it. A later
// paint must never make the same observation an hour younger.
function observedAt({ zone, observedLocal }, receivedAtMs) {
  if (!zone || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(observedLocal))
    return null;
  const stamp =
    observedLocal.length === 16 ? observedLocal + ":00" : observedLocal;
  const wall = Date.parse(stamp + "Z");
  if (!Number.isFinite(wall)) return null;
  let format;
  try {
    format = new Intl.DateTimeFormat("sv-SE", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    return null;
  }
  const local = (ms) => format.format(ms).replace(" ", "T");
  let at = null;
  for (const sample of [wall - 24 * hour, wall + 24 * hour]) {
    const offset = Date.parse(local(sample) + "Z") - sample;
    const ms = wall - offset;
    if (local(ms) !== stamp || ms === at) continue;
    if (Number.isFinite(receivedAtMs)) {
      if (ms > receivedAtMs) continue;
    } else if (at !== null) return null;
    at = at === null ? ms : Math.max(ms, at);
  }
  return at;
}

// forecast() emits the last contiguous run of completed local days.
// Never give an older, gapped or artificially zero-filled history a new date.
function hasHistory(o) {
  const { history } = o;
  if (!history?.length || history.length > 14) return false;
  const simulated =
    (o.source === "studio" || o.source === "preview") &&
    history.every((day) => day.date == null);
  const observed = Date.parse(o.observedLocal?.slice(0, 10) + "T00:00:00Z");
  return history.every((day, index) => {
    if (
      day.snowMissing ||
      !Number.isFinite(day.snow) ||
      day.snow < 0 ||
      !Number.isFinite(day.mean)
    )
      return false;
    if (simulated) return true;
    if (!Number.isFinite(observed)) return false;
    const expected = observed - (history.length - index) * 24 * hour;
    return day.date === new Date(expected).toISOString().slice(0, 10);
  });
}

function evidence(o, profile, atMs) {
  if (atMs === null) return absent;
  const { readings: r, history } = o;
  let depthCm = null,
    depthSource = null;
  if (
    !o.snowDepthEstimated &&
    Number.isFinite(r.snow_depth) &&
    r.snow_depth >= 0
  ) {
    depthCm = r.snow_depth * 100;
    depthSource = "measured";
  } else if (o.snowDepthEstimated && hasHistory(o)) {
    // Same ground model and completed days as the renderer. A current
    // snowfall interval alone says nothing about snow already on the ground.
    depthCm = climate({ ...r, history }, o.lat, o.lon, atMs).snowDepthCm;
    depthSource = "estimated";
  }
  const humidity = inRange(r.relative_humidity_2m, 0, 100);
  return Object.freeze({
    atMs,
    depthCm,
    depthSource,
    intensity: profile?.snow ? ratio(profile.intensity) : null,
    fields: Object.freeze({
      temperature: inRange(r.temperature_2m, -90, 60),
      humidity: humidity === null ? null : humidity / 100,
      rain: profile?.rain
        ? ratio(profile.intensity)
        : profile?.rain === false
          ? 0
          : null,
      mist: ratio(profile?.mist),
    }),
  });
}

// Only the destination observation and weather profile are authoritative.
// frame.value may still show the previous city during the visual transition.
export function photoEvidence({ observation: o, profile, timeMs }) {
  if (!o || !Number.isFinite(timeMs)) return absent;
  // Both providers give local observation time. Thermal-only histories
  // cannot prove zero snow: leave depth missing for the pack's fallback.
  const live = o.source === "open-meteo" || o.source === "met-norway";
  const studio = o.source === "studio";
  const preview = o.source === "preview";
  if (!live && !studio && !preview) return absent;
  const receipt = o.receivedAtMs;
  if (
    live &&
    Number.isFinite(receipt) &&
    (timeMs < receipt || timeMs - receipt >= hour)
  )
    return absent;
  // The store's 1 h lifetime and a photo group's observation TTL are separate.
  // The selector applies the latter against atMs, even for a freshly fetched response.
  const simulated = preview || (studio && o.observedLocal == null);
  let entry = readings.get(o);
  if (
    !entry ||
    entry.profile?.snow !== profile?.snow ||
    entry.profile?.intensity !== profile?.intensity ||
    entry.profile?.rain !== profile?.rain ||
    entry.profile?.mist !== profile?.mist ||
    (simulated && entry.data.atMs !== timeMs)
  ) {
    const at = simulated ? timeMs : observedAt(o, live ? receipt : null);
    entry = { profile, data: evidence(o, profile, at) };
    readings.set(o, entry);
  }
  return entry.data.atMs > timeMs ? absent : entry.data;
}

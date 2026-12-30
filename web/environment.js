import { windowProfile } from "./windowWeather.js";
import {
  fallbackCity,
  normalizeWeather,
  observationUnits,
  weatherReading,
} from "./weatherInput.js";
import { weatherReceivedAt } from "./weatherStore.js";
import { weatherProfile } from "./weatherProfile.js";
import { landscapeLens } from "./skyProjection.js";
import {
  civilDay,
  climate,
  smokeClimate,
  temperatureHistory,
  usesLevelWind,
} from "./landscape/climate.js";
import {
  canvasLight,
  climateTrack,
  sceneObservation,
} from "./landscape/conditions.js";
import { galacticCentre } from "./landscape/galactic.js";
import { directLight } from "./landscape/plan.js";

// This contract evolves separately from the app and the scene-map format.
// Bearings are clockwise from true north. Wind directions denote the source,
// while the rendered east/north vectors describe motion towards the target.
export const ENVIRONMENT_VERSION = 1;
export { observationUnits };

// Replay completed local days once. A corrected day replaces the original.
// Old preview fixtures have ordered, undated days and must keep all of them.
function completedDays(live) {
  if (!Array.isArray(live?.history)) return [];
  const today = typeof live.time === "string" ? live.time.slice(0, 10) : null;
  const seen = new Set();
  const days = [];
  for (let i = live.history.length - 1; i >= 0 && days.length < 14; i--) {
    const day = live.history[i];
    if (!Number.isFinite(day?.mean)) continue;
    if (day.date) {
      if (seen.has(day.date) || (today && day.date >= today)) continue;
      seen.add(day.date);
    }
    days.push(day);
  }
  return days.reverse();
}

function observation(live, config, preview) {
  const ambient = !live || live.ambient;
  // Legacy owner forecasts have no tag. Never promote an unknown tag to
  // a trusted provider, or a live reading to simulated photo evidence.
  let source = live?.source ?? "open-meteo";
  if (source !== "open-meteo" && source !== "met-norway") source = "unknown";
  if (preview) source = "preview";
  else if (ambient) source = "ambient";
  else if (live.source === "studio") source = "studio";
  const history = completedDays(live);
  const readings = {};
  for (const field of Object.keys(observationUnits)) {
    const value = ambient ? null : live[field];
    readings[field] = weatherReading(field, value);
  }
  const model = source === "met-norway" || source === "open-meteo";
  const missing = Object.keys(readings).filter((key) => readings[key] == null);
  return {
    version: ENVIRONMENT_VERSION,
    kind: model ? "model" : source,
    rawCode: model ? (live.rawCode ?? live.weather_code ?? null) : null,
    validAtMs: model ? (live.validAtMs ?? null) : null,
    summarySeconds: model ? (live.summarySeconds ?? null) : null,
    accumulation: model ? (live.accumulation ?? null) : null,
    missing,
    windBasis: [
      [850, 1500],
      [600, 4200],
      [300, 9200],
    ].map(([level, altitude]) =>
      usesLevelWind(readings, level, altitude)
        ? "level"
        : readings.wind_speed_10m == null
          ? "missing"
          : readings.wind_speed_10m && readings.wind_direction_10m == null
            ? "estimated-direction"
            : "surface",
    ),
    source,
    stale: !!live?.stale,
    city: config.city ?? null,
    lat: config.lat ?? fallbackCity.lat,
    lon: config.lon ?? fallbackCity.lon,
    zone: preview ? "Asia/Shanghai" : (live?.timezone ?? null),
    observedLocal: live?.time ?? null,
    receivedAtMs: preview ? null : weatherReceivedAt(live),
    readings,
    units: observationUnits,
    history,
    snowDepthEstimated: readings.snow_depth == null || readings.snow_depth < 0,
    // Ice, thaw and wetness are model results even with a full history.
    historyMissing: history.length === 0,
  };
}

// Reuse the input identity across unrelated effects (blur, focus, resize).
function observationSelector() {
  let previous, input;
  return (
    live,
    config,
    preview,
    zone = config.timezone ?? live?.timezone ?? null,
  ) => {
    const lat = config.lat ?? fallbackCity.lat;
    const lon = config.lon ?? fallbackCity.lon;
    if (
      previous &&
      input === live &&
      previous.lat === lat &&
      previous.lon === lon &&
      previous.cityClock.zone === zone &&
      previous.cityClock.lat === (config.lat ?? null) &&
      previous.cityClock.lon === (config.lon ?? null) &&
      previous.environment.city === (config.city ?? null) &&
      (previous.environment.source === "preview") === preview
    )
      return previous;
    input = live;
    if (!preview) live = normalizeWeather(live);
    const environment = observation(live, config, preview);
    const values =
      environment.source === "ambient" ? live : environment.readings;
    previous = {
      live: live && { ...live, ...values, history: environment.history },
      environment,
      // Keep the target separate from the preview clock (Beijing), the
      // interpolated sky, and the fallback coordinates used by legacy scenes.
      cityClock: {
        city: config.city ?? null,
        lat: config.lat ?? null,
        lon: config.lon ?? null,
        zone,
      },
      lat,
      lon,
    };
    return previous;
  };
}

// The desktop and its isolated preview share a renderer. Neither a pending
// city change nor a simulated reading may overwrite the last real selection.
export function createEnvironment() {
  const real = observationSelector();
  const simulated = observationSelector();
  let previous;
  function update({ config, live, preview, map, bg, now = Date.now() }) {
    const hold = live === undefined && previous?.bg === bg && previous?.live;
    let selected;
    if (preview)
      selected = simulated(
        preview.live,
        config,
        true,
        config.timezone ?? live?.timezone ?? preview.live?.timezone ?? null,
      );
    else if (hold) selected = previous;
    else {
      selected = real(sceneObservation(live, map, config, now), config, false);
      previous = { ...selected, bg };
    }
    const options = { ...selected, bg, config, previewNow: preview?.now };
    const profile = weatherProfile(config, selected.live);
    const { lat, lon } = selected;
    let loadingTint = 0;
    if (map?.native || map?.resources?.version === 2) {
      if (config.landscape !== false && landscapeLens(map)) {
        const actual = climate(selected.live, lat, lon, preview?.now ?? now);
        loadingTint = canvasLight(actual).tint;
      } else if (profile?.night) loadingTint = 0.56;
      else if (profile?.rain || profile?.mode === "阴天") loadingTint = 0.2;
    }
    return { profile, options, loadingTint };
  }
  return { update };
}

// The missing zone is explicit. The device's civil clock is never a proxy
// for a remote city. A preview's existing controls run in Beijing time.
function localClock(zone) {
  if (!zone) return () => null;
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
    return () => null;
  }
  let previousSecond, local;
  return (ms) => {
    const second = Math.floor(ms / 1000);
    if (previousSecond !== second) {
      local = format.format(ms).replace(" ", "T");
      previousSecond = second;
    }
    return local;
  };
}

// Sample once per paint, before deciding whether WebGL, the 2D fallback or
// just the foreground will draw. Keep the animation clock independent of
// the wall clock so seeking the sun cannot accelerate rain or wind.
export function createEnvironmentTrack() {
  let windowWeather;
  let track, previousMap, previousBg, zone, local, cameraBearing, side;
  let roomZone, roomClock;
  let smokeSource, smokeDate, smokeTemperature;
  const legacy = observationSelector();
  return (options, profile, map, now, tick, reduced) => {
    if (!track || previousMap !== map || previousBg !== options.bg) {
      previousMap = map;
      windowWeather = windowProfile(map);
      previousBg = options.bg;
      cameraBearing =
        landscapeLens(map)?.bearing ?? map?.resources?.camera?.bearing;
      side =
        map?.lightFrom === "left" ? -1 : map?.lightFrom === "right" ? 1 : 0;
      track = climateTrack();
    }
    // Direct renderer calls from existing tools use the original options.
    const location =
      options.environment?.version === ENVIRONMENT_VERSION
        ? options
        : {
            ...options,
            ...legacy(
              options.live,
              options,
              options.previewNow != null,
              options.config?.timezone ??
                options.timezone ??
                options.live?.timezone ??
                null,
            ),
          };
    const source = location.environment;
    if (!local || zone !== source.zone) {
      zone = source.zone;
      local = localClock(zone);
    }
    const bearing = cameraBearing ?? (options.lat < 0 ? 0 : 180) + side * 21;
    const timeMs = options.previewNow ?? now;
    const state = track(
      location,
      profile ?? {},
      bearing,
      timeMs,
      tick,
      reduced,
    );
    if (windowWeather) state.value = { ...state.value, windowWeather };
    const c = state.value;
    const localTime = local(timeMs);
    const target=location.cityClock?.zone ?? (source.source==="preview"?null:source.zone);
    if(target && target!==zone && target!==roomZone){
      roomZone=target;
      roomClock=localClock(target);
    }
    if (map?.manifest?.capabilities?.smoke && map.smoke?.points?.length) {
      // Read the observation before ground's 15°C fallback. Expire even a
      // held forecast's old completed days when the city date changes.
      const date = localTime?.slice(0, 10);
      if (source !== smokeSource || date !== smokeDate) {
        smokeSource = source;
        smokeDate = date;
        smokeTemperature =
          source.readings.temperature_2m ??
          temperatureHistory(source, civilDay(date)).meanC;
      }
      state.value = {
        ...c,
        smoke: smokeClimate(c, smokeTemperature, localTime),
      };
    }
    return {
      ...state,
      version: ENVIRONMENT_VERSION,
      observation: source,
      cityClock: location.cityClock ?? {
        city: source.city,
        lat: source.lat,
        lon: source.lon,
        zone: source.source === "preview" ? null : source.zone,
      },
      profile,
      timeMs,
      tick,
      localTime,
      cityTime: !target ? null : target === zone ? localTime : roomClock(timeMs),
      phase: c.sun.alt >= 0 ? "day" : c.sun.alt >= -6 ? "twilight" : "night",
      galactic: galacticCentre(c.latitude, source.lon, timeMs, c.sidereal),
      lightDir: directLight(c, c.bearing),
    };
  };
}

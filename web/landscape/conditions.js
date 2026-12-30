import { fallbackCity } from "../weatherInput.js";
// Rendering input only. The clock and forecast always read the original
// observation store. It already handles same-city retries and expires at 1h.
import { climate, siderealAngle, smooth, velocity } from "./climate.js";
import { opticalRange } from "./photo-surfaces/segment.js";
import { groundState } from "./plan.js";

export function sceneObservation(live, map, config, now = Date.now()) {
  if (live?.mode) return live;
  if (!map || config.landscape === false || config.opacity === 0) return null;
  const { sun } = climate({}, config.lat ?? fallbackCity.lat, config.lon ?? fallbackCity.lon, now);
  const night = sun.alt < -5;
  return {
    ambient: true,
    mode: "未知",
    is_day: +!night,
  };
}

// The front glass and the physical renderer use the same clock curve.
export const climateDuration = 1.65;
export function climateProgress(elapsed) {
  const t = Math.min(1, Math.max(0, elapsed / climateDuration));
  return t * t * (3 - 2 * t);
}

const fields = [
  "latitude",
  "cover",
  "low",
  "mid",
  "high",
  "veilDepth",
  "beamFlux",
  "diffuseFlux",
  "direct",
  "greySky",
  "fairSky",
  "humidity",
  "obscurity",
  "skyObscurity",
  "inverseRange",
  "skyRangeKm",
  "windEast",
  "windNorth",
  "lowWindEast",
  "lowWindNorth",
  "midWindEast",
  "midWindNorth",
  "highWindEast",
  "highWindNorth",
  "gustEast",
  "gustNorth",
  "gust",
  "spring",
  "summer",
  "autumn",
  "winter",
  "temperature",
  "snowDepthCm",
  "snowCover",
  "ice",
  "leafFall",
  "mist",
  "rain",
  "surfaceRain",
  "snowing",
];
const mix = (a, b, f) => a + (b - a) * f;

// The atmosphere has a fallback heading for incomplete observations.
// A missing measurement should contribute only isotropic energy on the
// lake. Keep this decomposition through interrupted city transitions.
export function observedWind(c) {
  if (c.observedWind) return c.observedWind;
  const { windEast, windNorth, hasWindDirection } = c;
  return {
    east: hasWindDirection ? windEast : 0,
    north: hasWindDirection ? windNorth : 0,
    peakEast: hasWindDirection ? windEast + c.gustEast : 0,
    peakNorth: hasWindDirection ? windNorth + c.gustNorth : 0,
    ambient: hasWindDirection ? 0 : Math.hypot(windEast, windNorth),
  };
}

// A visual breeze for the lake only. Keep a direction so the existing
// random gust fronts travel. Never write these values into the forecast.
function lakeBreeze(live) {
  const mean = 10; // km/h, as in the cloudy preview
  const peak = Math.max(mean * 1.25, live?.wind_gusts_10m ?? 0);
  const [east, north] = velocity(1, live?.wind_direction_10m ?? 255);
  return {
    east: east * mean,
    north: north * mean,
    peakEast: east * peak,
    peakNorth: north * peak,
    ambient: 0,
  };
}

function arc(a, b, f, period = 360) {
  const delta = b - a;
  const nearest = delta - Math.round(delta / period) * period;
  return (((a + nearest * f) % period) + period) % period;
}
function body(a, b, f) {
  if (
    a.az === b.az &&
    a.alt === b.alt &&
    a.phase === b.phase &&
    a.lit === b.lit
  )
    return b;
  // Twilight occupies a narrow range of solar angles. Slow the change
  // around the horizon so a cross-timezone change does not compress the
  // whole exposure ramp into a few frames.
  const elevation = (degrees) => Math.atan(degrees / 7);
  return advance(
    a,
    b,
    f,
    7 * Math.tan(mix(elevation(a.alt), elevation(b.alt), f)),
  );
}
export function blendClimate(previous, next, elapsed) {
  if (!previous || elapsed >= climateDuration) return next;
  if (elapsed <= 0) return previous;
  const f = climateProgress(elapsed);
  const out = { ...next };
  for (const key of fields)
    if (key in next) out[key] = mix(previous[key], next[key], f);
  const startWind = observedWind(previous);
  const endWind = observedWind(next);
  out.observedWind = {};
  for (const key of Object.keys(endWind))
    out.observedWind[key] = mix(startWind[key], endWind[key], f);
  if ("longitude" in next)
    out.longitude = arc(previous.longitude, next.longitude, f);
  if ("sidereal" in next)
    out.sidereal = arc(previous.sidereal, next.sidereal, f);
  out.sun = body(previous.sun, next.sun, f);
  out.moon = body(previous.moon, next.moon, f);
  if (next.ground) {
    out.ground = next.ground.map((v, i) => mix(previous.ground[i], v, f));
    out.bearing = arc(previous.bearing, next.bearing, f);
    // Integrate a short exposure over the actual eased transition. An
    // estimate from the last dt would pulse on a missed or repeated draw.
    // Static weather, reduced motion and the first frame need no filter.
    const x = elapsed / climateDuration;
    const rate = (6 * x * (1 - x)) / climateDuration;
    const sweep =
      Math.abs(next.ice - previous.ice) +
      0.16 * Math.abs(next.ground[2] - previous.ground[2]);
    const carry = (previous.iceSweep ?? 0) * (1 - x) ** 3;
    out.iceSweep = Math.min(0.083, Math.hypot(carry, 0.083 * rate * sweep));
  }
  return out;
}

// The fastest exposure changes straddle the horizon, regardless of latitude,
// timezone, season, or a provider's last observed is_day flag. Sample more
// closely there and near the poles of the azimuth coordinate system.
export function lightInterval({ sun, moon }) {
  if (
    (sun.alt >= -14 && sun.alt <= 18) ||
    Math.abs(sun.alt) > 80 ||
    Math.abs(moon.alt) > 80
  )
    return 2000;
  return sun.alt >= -20 && sun.alt <= 26 ? 30000 : 60000;
}

// Real time advances linearly between ephemeris samples. Easing here would
// stop and restart the Sun at every sample boundary, including on a clear day.
function advance(a, b, t, alt = mix(a.alt, b.alt, t)) {
  if (!t) return a;
  const point = { az: arc(a.az, b.az, t), alt };
  if (b.phase != null) {
    point.phase = arc(a.phase, b.phase, t, 1);
    point.lit = mix(a.lit, b.lit, t);
  }
  return point;
}

// The calibrated scene owns its own daylight. A provider day-flag change
// alone must not retire and respawn the foreground precipitation or glass.
export function particleProfile(p) {
  return p?.night
    ? { ...p, night: false, mode: p.mode === "夜晚" ? "晴天" : p.mode }
    : p;
}

// Software fallback and initial preview only. Keep the exposure windows
// consistent with the full-screen shader, without applying a second grade.
export function canvasLight(c) {
  const h = c.sun.alt;
  const day = smooth(-6, 8, h);
  const warm =
    smooth(-10, 0, h) *
    (1 - smooth(1, 17, Math.abs(h))) *
    c.direct *
    (1 - 0.78 * c.cover) *
    (1 - (c.mist ?? 0));
  const night = 1 - smooth(-9, -1, h);
  return {
    day,
    warm,
    stars: (1 - smooth(-13, -3.4, h)) * (1 - c.obscurity) * (1 - c.cover),
    lunar: h < -1,
    disc: h < -1 ? night * smooth(0, 2, c.moon.alt) : smooth(0, 2, h),
    tint: 0.56 * (1 - day) + 0.2 * day * c.cover,
  };
}

// Keep displayed values separate from provider data. A subsequent update
// starts at the current interpolant. The destination always rebuilds its own
// ice, melt, precipitation and illumination from the new observation.
export function climateTrack() {
  let live, lat, lon, fx, previousTime, from, target, start, displayed;
  let a,
    b,
    begin,
    end,
    weather,
    previewing = false;
  const at = (ms) => climate(live, lat ?? fallbackCity.lat, lon ?? fallbackCity.lon, ms);
  return (location, profile, bearing, now, tick, reduced) => {
    // Both renderers scrub the same sky. Never accelerate cloud motion,
    // rain, water or the desktop clock, or ease through an invented forecast.
    const preview = location.previewNow != null;
    const instant = preview || previewing;
    if (preview) now = location.previewNow;
    const rainOn = location.config?.weatherFx !== false;
    const changed =
      live !== location.live ||
      lat !== location.lat ||
      lon !== location.lon ||
      fx !== rainOn ||
      weather?.bearing !== bearing ||
      preview !== previewing ||
      (preview && now !== previousTime);
    previewing = preview;
    // A sleeping tab or a clock correction can cross several hours. Blend
    // directly to the current sky, without replaying missed animation frames.
    const jumped = Math.abs(now - previousTime) > 5000;
    if (!target || changed || jumped) {
      from = changed && location.firstObservation ? null : displayed;
      // Use the same start as the foreground fade, even if its first frame
      // waits for a repaint. A clock jump starts at the current paint.
      start = changed && !jumped ? (location.transitionAtMs ?? tick) : tick;
      live = location.live;
      lat = location.lat;
      lon = location.lon;
      fx = rainOn;
      const rain = profile.rain && fx ? profile.intensity : 0;
      weather = {
        bearing,
        rain,
        surfaceRain: profile.rain && fx ? (profile.surfaceRain ?? rain) : 0,
        // Extinction is proportional to inverse visual range. Blend in
        // the same clock domain as droplets instead of jumping on refresh.
        inverseRange: 1 / opticalRange(live?.visibility, rain > 0 ? profile.effectRate : 0),
        mist: profile.mist,
        snowing: +profile.snow,
        ground: groundState(live, rain),
      };
      // Apply before blending. A normal wind reversal may pass through zero.
      if (!(live?.wind_speed_10m > 0)) weather.observedWind = lakeBreeze(live);
      a = null;
    }
    if (!a || now < begin || now >= end) {
      const reuse = a && now >= end && now - end < 2000;
      begin = reuse ? end : now;
      a = reuse ? b : at(begin);
      end = begin + lightInterval(a);
      b = at(end);
    }
    if (now !== previousTime || changed || !target) {
      const t = (now - begin) / (end - begin);
      target = {
        ...a,
        ...weather,
        veilDepth: mix(a.veilDepth, b.veilDepth, t),
        beamFlux: mix(a.beamFlux, b.beamFlux, t),
        diffuseFlux: mix(a.diffuseFlux, b.diffuseFlux, t),
        sun: advance(a.sun, b.sun, t),
        moon: advance(a.moon, b.moon, t),
        sidereal: siderealAngle(now, a.longitude),
      };
      previousTime = now;
    }
    displayed =
      reduced || instant
        ? target
        : blendClimate(from, target, (tick - start) / 1000);
    if (displayed === target) from = null;
    return { value: displayed, transitioning: !!from, changed };
  };
}

// Opening settings used to dim the whole world instantly and bypass the
// weather transition. Focus is a separate presentation effect.
export function focusTrack() {
  let previous, target, value, start;
  return (quiet, tick, reduced) => {
    if (reduced) {
      target = undefined;
      return +quiet;
    }
    if (target !== +quiet) {
      previous = target === undefined ? +quiet : value;
      target = +quiet;
      start = tick;
    }
    const t = Math.min(1, Math.max(0, (tick - start) / 320));
    value = mix(previous, target, t * t * (3 - 2 * t));
    return value;
  };
}

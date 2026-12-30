import { cloudInput } from "../weatherInput.js";
// Compact ephemeris for rendering. Angles returned in degrees, azimuth
// clockwise from true north. Altitudes are geometric, before refraction.
const RAD = Math.PI / 180;
const finite = (x, fallback) => (Number.isFinite(x) ? x : fallback);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const wrap = (deg) => deg - Math.floor(deg / 360) * 360;
const sin = (deg) => Math.sin(RAD * deg);
const cos = (deg) => Math.cos(RAD * deg);
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// Same local sidereal angle for the catalogue stars and the ephemeris.
export function siderealAngle(epochMs, longitude) {
  const d = epochMs / 86400000 - 10957.5;
  return wrap(280.46061837 + 360.98564736629 * d + longitude);
}
export function sky(lat, lon, epochMs) {
  // Days since J2000.0. The epoch already encodes UTC, so a device's local
  // timezone or the selected city's daylight-saving rules never shift it.
  const d = epochMs / 86400000 - 10957.5;
  const sidereal = siderealAngle(epochMs, lon);
  const epsilon = 23.43929 - 0.000000356 * d;
  const sl = sin(lat),
    cl = cos(lat),
    se = sin(epsilon),
    ce = cos(epsilon);
  const st = sin(sidereal),
    ct = cos(sidereal);

  function horizontal(longitude, latitude, distance) {
    // Rotate ecliptic coordinates into the observer's east/north/up frame.
    // Remove the geocentric observer offset, important for a low Moon.
    const x = cos(longitude) * cos(latitude);
    const y = sin(longitude) * cos(latitude);
    const z = sin(latitude);
    const equatorialY = y * ce - z * se;
    const equatorialZ = y * se + z * ce;
    const meridian = ct * x + st * equatorialY;
    const east = ct * equatorialY - st * x;
    const north = cl * equatorialZ - sl * meridian;
    const up = cl * meridian + sl * equatorialZ - 6371 / distance;
    return {
      az: wrap(Math.atan2(east, north) / RAD),
      alt: Math.atan2(up, Math.hypot(north, east)) / RAD,
    };
  }

  // USNO approximate solar longitude, https://aa.usno.navy.mil/faq/sun_approx
  const M = wrap(357.529 + 0.98560028 * d);
  const solar = wrap(
    280.459 + 0.98564736 * d + 1.915 * sin(M) + 0.02 * sin(2 * M),
  );
  // Leading periodic terms from the lunar series in Meeus, Astronomical
  // Algorithms, ch. 47. Include evection, variation and inclination.
  const L = wrap(218.31645 + 13.17639648 * d);
  const D = wrap(297.85019 + 12.19074912 * d);
  const F = wrap(93.272095 + 13.22935024 * d);
  const A = wrap(134.963396 + 13.06499295 * d);
  const lunar =
    L +
    6.289 * sin(A) +
    1.274 * sin(2 * D - A) +
    0.658 * sin(2 * D) +
    0.214 * sin(2 * A) -
    0.185 * sin(M) -
    0.114 * sin(2 * F) +
    0.059 * sin(2 * D - 2 * A) +
    0.057 * sin(2 * D - M - A) +
    0.053 * sin(2 * D + A) +
    0.046 * sin(2 * D - M) +
    0.041 * sin(A - M) -
    0.035 * sin(D) -
    0.03 * sin(M + A);
  const beta =
    5.128 * sin(F) +
    0.28 * sin(A + F) +
    0.278 * sin(A - F) +
    0.173 * sin(2 * D - F) +
    0.055 * sin(2 * D - A + F) +
    0.046 * sin(2 * D - A - F) +
    0.033 * sin(2 * D + F) +
    0.017 * sin(2 * A + F);
  const distance =
    385001 -
    20905 * cos(A) -
    3699 * cos(2 * D - A) -
    2956 * cos(2 * D) -
    570 * cos(2 * A);
  const elongation = wrap(lunar - solar);
  const sun = horizontal(solar, 0, 149597871);
  const moon = horizontal(lunar, beta, distance);
  moon.phase = elongation / 360;
  moon.lit = clamp((1 - cos(elongation) * cos(beta)) / 2);
  return { sun, moon, solar };
}

// Wind bearings are the source direction. Use east/north motion in km/h.
export const velocity = (speed, heading) => [
  -sin(heading) * speed || 0,
  -cos(heading) * speed || 0,
];

// Mean surface motion in camera space, in km/h. East/north already point
// downwind. A positive component moves right or away from the viewer.
export function projectSurfaceWind({ windEast, windNorth }, bearing) {
  const ca = cos(bearing),
    sa = sin(bearing);
  return {
    across: windEast * ca - windNorth * sa,
    alongView: windEast * sa + windNorth * ca,
    speed: Math.hypot(windEast, windNorth),
  };
}

const dayMs = 86400000;

// Use UTC arithmetic on civil dates already resolved in the city's zone.
// Neither a DST transition nor the viewer's local time changes day counts.
export function civilDay(date) {
  if (typeof date !== "string" || !/^\d{4}-\d\d-\d\d$/.test(date)) return NaN;
  const ms = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(date)
    ? ms
    : NaN;
}

export function temperatureHistory(observation, today) {
  const history = observation.history;
  const days = new Map();
  if (!Array.isArray(history)) return { count: 0, meanC: null };
  // Preview and replay fixtures may supply an ordered list of completed days.
  // Never infer dates for undated live measurements.
  const simulated =
    (observation.source === "preview" || observation.source === "studio") &&
    history.every((d) => d?.date == null);
  for (const [i, d] of history.entries()) {
    if (!Number.isFinite(d?.mean)) continue;
    const age = simulated
      ? history.length - i
      : (today - civilDay(d.date)) / dayMs;
    if (age >= 1 && age <= 14)
      days.set(age, Math.max(-90, Math.min(60, d.mean)));
  }
  const meanC = days.size
    ? [...days.values()].reduce((sum, value) => sum + value, 0) / days.size
    : null;
  return { count: days.size, meanC };
}

function smokeWindow(hour, start, peak, end) {
  if (hour <= start || hour >= end) return 0;
  // Neither interval crosses midnight. Within it this is always the
  // shortest distance around the 24-hour clock.
  const delta = (hour - peak) / 1.5;
  return (
    Math.exp(-0.5 * delta * delta) *
    smooth(start, start + 0.5, hour) *
    (1 - smooth(end - 0.5, end, hour))
  );
}

export function smokeClimate(c, temperature, localTime) {
  const wind = projectSurfaceWind(c, c.bearing);
  const windStrength = smooth(3, 9, wind.speed);
  const cold = Number.isFinite(temperature)
    ? clamp((18 - temperature) / 18, 0.25, 1)
    : 0.6;
  const hour = localTime
    ? Number(localTime.slice(11, 13)) +
      Number(localTime.slice(14, 16)) / 60 +
      Number(localTime.slice(17, 19)) / 3600
    : 0;
  const activity = Math.max(
    smokeWindow(hour, 5, 6.5, 9),
    smokeWindow(hour, 16, 18.5, 21),
  );
  return {
    ...wind,
    windStrength,
    strength: activity * cold * (1 - 0.8 * windStrength),
  };
}

export function usesLevelWind(live, level, altitude) {
  // Pressure surfaces follow weather, and even a below-ground pressure
  // surface can have a modelled wind. Heights are approximate metres ASL
  // from https://open-meteo.com/en/docs.
  const pressure = live.surface_pressure;
  const belowGround =
    Number.isFinite(pressure) && pressure > 0
      ? pressure <= level
      : Number.isFinite(live.elevation) && live.elevation >= altitude;
  const speed = live[`wind_speed_${level}hPa`];
  const heading = live[`wind_direction_${level}hPa`];
  return (
    !belowGround &&
    Number.isFinite(speed) &&
    speed >= 0 &&
    (speed === 0 ||
      (Number.isFinite(heading) && heading >= 0 && heading <= 360))
  );
}

function cloudWind(live, level, altitude, surface) {
  if (!usesLevelWind(live, level, altitude)) return surface;
  const speed = live[`wind_speed_${level}hPa`];
  if (speed === 0) return [0, 0];
  return velocity(Math.min(400, speed), live[`wind_direction_${level}hPa`]);
}

// A sheet of ice can cover almost all the sky and still transmit sunlight.
// The diffuse fraction is a bounded visual cue, not a measured optical depth.
// Do not attribute attenuation by a lower ceiling or a low sun to the ice.
function highVeil(live, altitude, cover, low, mid, high) {
  const extent =
    smooth(0.62, 0.985, Math.min(high, cover)) *
    (1 - smooth(0.3, 0.86, Math.max(low, mid)));
  if (!extent) return 0;
  const beam = live.direct_radiation_instant;
  const diffuse = live.diffuse_radiation_instant;
  const total = beam + diffuse;
  let thickness = 1.1;
  if (
    Number.isFinite(beam) &&
    Number.isFinite(diffuse) &&
    beam >= 0 &&
    diffuse >= 0 &&
    total > 0
  ) {
    const weight = smooth(5, 18, altitude) * smooth(25, 110, total);
    thickness += weight * (1.35 * (diffuse / total) - 0.58);
  }
  return extent * thickness;
}

// Instantaneous beam on a horizontal surface is NOT direct normal irradiance.
// Convert before blending two cities. At grazing angles the geometric
// conversion is ill conditioned, so fade to the existing twilight estimate.
export function solarFlux(live, altitude, direct, cover) {
  const up = Math.max(0, sin(altitude));
  const horizontal = live.direct_radiation_instant;
  const normal = live.direct_normal_irradiance_instant;
  const scattered = live.diffuse_radiation_instant;
  const valid = (x) => Number.isFinite(x) && x >= 0 && x <= 1500;
  const estimate = 800 * direct;
  const weight = smooth(4, 12, altitude);
  const beam = valid(normal)
    ? normal
    : valid(horizontal)
      ? estimate + weight * (horizontal / Math.max(0.08, up) - estimate)
      : estimate;
  const diffuse = valid(scattered)
    ? scattered
    : (55 + 70 * up) * (0.72 + 0.28 * direct + 0.68 * cover * (1 - cover));
  return {
    beamFlux: up > 0 ? clamp(beam, 0, 1200) : 0,
    diffuseFlux: up > 0 ? diffuse : 0,
  };
}

function atmosphere(live, altitude) {
  // Cloud layers can overlap. Use the provider's total independently when
  // available, and estimate it from overlap only for partial observations.
  const { mode, fog, wet, overcast, cloudy, layers, missing, combined, cover } =
    cloudInput(live);
  // Only fill gaps. Keep an explicit zero even if the total disagrees.
  // With one unknown level it alone accounts for the uncovered portion.
  const gap = cover - combined > 1e-8 ? cover - combined : 0;
  // A total without a vertical profile is not evidence for three decks.
  // Prefer elevated patches in fair weather, a low bank in wet weather.
  // Only split the remainder when there is substantial cover to explain.
  if (gap > 0 && missing) {
    const order =
      fog || wet || overcast
        ? [0, 1, 2]
        : cloudy || cover > 0.19
          ? [1, 2, 0]
          : [2, 1, 0];
    const [first, second] = order.filter((i) => layers[i] === null);
    const split =
      second === undefined || fog
        ? 0
        : smooth(0.38, 0.86, gap) * (wet || overcast ? 0.25 : 0.36);
    layers[first] = gap * (1 - split);
    if (second !== undefined) layers[second] = gap * split;
  }
  const [low, mid, high] = layers.map((x) => x ?? 0);
  const greySky = +(overcast || (mode !== "下雪" && wet));
  // A partly cloudy night is not a clear sky; the cloud model already
  // handles sparse cover continuously. Unknown codes are never rain.
  const fairSky = ["晴天", "夜晚", "晴间多云"].includes(mode)
    ? 1 - smooth(0.26, 0.55, cover)
    : 0;
  // Relative transmission, independent of day/night and solar elevation.
  // Low cloud masks more light than thin high cloud. Do not interpret
  // nighttime solar irradiance (zero) as a permanent cloud bank.
  const visibility = smooth(100, 5000, finite(live.visibility, 10000));
  const transmission =
    (1 - 0.95 * low ** 1.5) *
    (1 - 0.8 * mid ** 1.5) *
    (1 - 0.38 * high ** 1.5) *
    (1 - 0.55 * cover ** 2);
  const ceiling = overcast ? smooth(0, 0.6, low + mid) : 0;
  // A model can report a clear grid cell while its simultaneous solar
  // fields are dominated by diffuse light. Bound disc/shadow visibility
  // independently of cloud coverage. Exclude night, low sun, missing
  // fields and an all-zero packet. Never turn haze into a cloud deck.
  const beam = live.direct_radiation_instant;
  const scatter = live.diffuse_radiation_instant;
  const daylight = Number.isFinite(beam) && Number.isFinite(scatter) &&
    beam >= 0 && scatter >= 0 && beam <= 1500 && scatter <= 1500;
  // Dense high cover already accounts for diffuse light in highVeil.
  const clearDay = smooth(7, 18, altitude) * (1 - smooth(.12, .52, cover));
  const diffuseLoss = daylight
    ? clearDay * smooth(15, 85, scatter) *
      (1 - smooth(.04, .65, beam / Math.max(1, beam + scatter)))
    : 0;
  const humidity = clamp(finite(live.relative_humidity_2m, 55) / 100);
  const damp = clearDay * smooth(.68, .94, humidity) *
    (1 - smooth(3000, 16500, finite(live.visibility, 20000)));
  // Solar scattering must not feed valley formation or night visibility.
  const obscurity = 1 - smooth(150, 12000, finite(live.visibility, 12000));
  const skyObscurity = Math.max(
    obscurity,
    (1 - cover) * (1 - (1 - .76 * diffuseLoss) * (1 - .6 * damp)),
  );
  const direct =
    (1 - diffuseLoss) * transmission * visibility * (fog ? 0.05 : wet ? 0.3 : 1 - 0.8 * ceiling);
  const heading = finite(live.wind_direction_10m, 255);
  const speed = clamp(finite(live.wind_speed_10m, 0), 0, 400);
  const gust = clamp(finite(live.wind_gusts_10m, speed) - speed, 0, 400);
  const surface = velocity(speed, heading);
  const [lowWindEast, lowWindNorth] = cloudWind(live, 850, 1500, surface);
  const [midWindEast, midWindNorth] = cloudWind(live, 600, 4200, surface);
  const [highWindEast, highWindNorth] = cloudWind(live, 300, 9200, surface);
  return {
    cover,
    low,
    mid,
    high,
    veilDepth: highVeil(live, altitude, cover, low, mid, high),
    ...solarFlux(live, altitude, direct, cover),
    direct,
    greySky,
    fairSky,
    humidity,
    hasWindDirection: Number.isFinite(live.wind_direction_10m),
    windEast: surface[0],
    windNorth: surface[1],
    lowWindEast,
    lowWindNorth,
    midWindEast,
    midWindNorth,
    highWindEast,
    highWindNorth,
    // Retain the reported bearing even during a lull in the mean wind.
    gustEast: -sin(heading) * gust || 0,
    gustNorth: -cos(heading) * gust || 0,
    gust,
    obscurity,
    skyObscurity,
    skyRangeKm: clamp(finite(live.visibility, 20000) / 1000, 20, 130),
  };
}

function ground(live, lat, solar) {
  // A visual degree-day model, not an estimate of ice thickness. Replaying
  // completed local days makes the same city deterministic after a reload.
  const history = Array.isArray(live.history) ? live.history : [];
  let cold = 0,
    snow = 0,
    sum = 0,
    days = 0;
  for (let i = Math.max(0, history.length - 14); i < history.length; i++) {
    const day = history[i];
    if (!Number.isFinite(day?.mean)) continue;
    const mean = clamp(day.mean, -90, 60);
    days++;
    sum += mean;
    cold = clamp(cold + clamp(-mean - 0.5, -16, 12), 0, 72);
    snow = clamp(snow + finite(day.snow, 0) - Math.max(mean, 0) * 0.65, 0, 100);
  }
  // One cold reading or even a single exceptionally cold day cannot freeze
  // the lake. Warm days progressively erase the accumulated cold.
  const ice = smooth(12, 65, cold);
  const temperature = clamp(
    finite(live.temperature_2m, days ? sum / days : 15),
    -90,
    60,
  );
  // API snow depth is metres. Historical and interval snowfall are cm.
  const depthCm =
    Number.isFinite(live.snow_depth) && live.snow_depth >= 0
      ? live.snow_depth * 100
      : snow + Math.max(0, finite(live.snowfall, 0));
  const snowCover = clamp(1 - Math.exp(-depthCm / 4));

  // Solar longitude tracks local day-length progression through the year.
  // Shift the seasonal peaks past equinox/solstice and only let multi-day
  // temperatures move leaf timing. Tropical sites keep a green canopy.
  const local = wrap(solar + (lat < 0 ? 180 : 0));
  const strength = smooth(8, 30, Math.abs(lat));
  const warmth = days >= 5 ? clamp((sum / days - 12) / 12, -1, 1) : 0;
  const angle = wrap(local - 22 + 12 * warmth * cos(local));
  const weight = (peak) => {
    const distance = Math.abs(wrap(angle - peak + 180) - 180);
    return strength * (1 - smooth(0, 90, distance));
  };
  const spring = weight(0),
    summer = weight(90) + (1 - strength),
    autumn = weight(180),
    winter = weight(270);
  // Leaf release peaks in autumn and ends as the canopy empties. Bare
  // branches are controlled separately by the winter weight.
  const leafFall =
    strength * smooth(146, 197, angle) * (1 - smooth(206, 264, angle));
  return {
    temperature,
    ice,
    snowDepthCm: depthCm,
    snowCover,
    spring,
    summer,
    autumn,
    winter,
    leafFall,
  };
}

export function climate(live, lat, lon, epochMs = Date.now()) {
  const latitude = clamp(finite(lat, 0), -90, 90);
  const longitude = clamp(finite(lon, 0), -180, 180);
  const { sun, moon, solar } = sky(
    latitude,
    longitude,
    Number.isFinite(epochMs) ? epochMs : Date.now(),
  );
  return {
    sun,
    moon,
    latitude,
    longitude,
    ...atmosphere(live ?? {}, sun.alt),
    ...ground(live ?? {}, latitude, solar),
  };
}

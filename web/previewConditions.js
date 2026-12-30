import { fallbackCity } from "./weatherInput.js";
import { expand, project } from "./landscape/regions.js";
import { coverCrop, landscapeLens, skyForPlate } from "./skyProjection.js";
import { climate, sky } from "./landscape/climate.js";

export const seasons = [
  { id: "spring", label: "春季", month: 4, mean: 12 },
  { id: "summer", label: "夏季", month: 7, mean: 24 },
  { id: "autumn", label: "秋季", month: 10, mean: 10 },
  { id: "winter", label: "冬季", month: 1, mean: -6 },
];

export const weathers = [
  { id: "clear", label: "晴天", wind: 5 },
  { id: "cloudy", label: "多云", wind: 10 },
  { id: "overcast", label: "阴天", wind: 9 },
  { id: "fog", label: "大雾", wind: 1 },
  {
    id: "mistRain",
    label: "毛毛雨",
    wind: 4,
    mmPerHour: 0.12,
  },
  { id: "drizzle", label: "小雨", wind: 7, mmPerHour: 0.6 },
  { id: "moderate", label: "中雨", wind: 12, mmPerHour: 3 },
  { id: "rain", label: "大雨", wind: 18, mmPerHour: 9 },
  { id: "storm", label: "雷雨", wind: 28, mmPerHour: 18 },
  { id: "snow", label: "下雪", wind: 9 },
];

// Mode, WMO code, low/middle/high cover (%), humidity (%), visibility (m),
// snowfall (cm/h). These values never enter the forecast store.
const samples = {
  clear: ["晴天", 0, 0, 0, 18, 56, 24000],
  cloudy: ["多云", 2, 31, 46, 0, 68, 18000],
  overcast: ["阴天", 3, 91, 76, 0, 82, 9000],
  highOvercast: ["阴天", 3, 0, 15, 96, 36, 18680],
  fog: ["大雾", 45, 54, 0, 0, 99, 250],
  mistRain: ["下雨", 51, 64, 39, 0, 90, 7600],
  drizzle: ["下雨", 61, 67, 54, 0, 89, 6300],
  moderate: ["下雨", 63, 83, 62, 0, 92, 4600],
  rain: ["下雨", 65, 93, 68, 0, 95, 3100],
  storm: ["闪电", 95, 98, 87, 51, 97, 2100],
  snow: ["下雪", 73, 91, 58, 0, 93, 3800, 1.2],
};

const minuteMs = 60000;
const beijing = 8 * 60 * minuteMs;
const clock = (minute) => (minute + 1440) % 1440;
const horizon = -0.833;

// Use the renderer's own geometric sun, with one civil clock for all devices.
// Compute these shortcuts once per city/season, never on each slider change.
export function previewDay(
  config,
  season,
  year = new Date(Date.now() + beijing).getUTCFullYear(),
) {
  const lat = config.lat ?? fallbackCity.lat;
  const { month: north } = seasons.find((s) => s.id === season);
  const month = lat < 0 ? ((north + 5) % 12) + 1 : north;
  return solarDay(config, season, year, month, 15);
}

// The calendar controls the sun and simulated temperature. Photograph
// selection stays with the renderer's localGrowth and the approved routes.
export function calendarDay(config, date) {
  if (
    !/^\d{4}-\d\d-\d\d$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    throw Error("无效的预览日期");
  const [year, month, day] = date.split("-").map(Number);
  const index = Math.floor((month % 12) / 3);
  const season = seasons[(index + (config.lat < 0 ? 1 : 3)) % 4].id;
  return solarDay(config, season, year, month, day);
}

function solarDay(config, season, year, month, day) {
  const lat = config.lat ?? fallbackCity.lat;
  const lon = config.lon ?? fallbackCity.lon;
  const { mean } = seasons.find((s) => s.id === season);
  const midnight = Date.UTC(year, month - 1, day) - beijing;
  const altitude = (minute) =>
    climate(null, lat, lon, midnight + minute * minuteMs).sun.alt;

  // Centre the search on local solar noon, even when the daylight interval
  // crosses Beijing midnight. Ignore missing events during polar day/night.
  const centre = clock(Math.round(720 + 4 * (120 - lon)));
  let start = centre - 30,
    end = centre + 30;
  while (start < end) {
    const mid = Math.floor((start + end) / 2);
    if (altitude(mid) < altitude(mid + 1)) start = mid + 1;
    else end = mid;
  }
  const noon = clock(start);
  function crossing(angle, direction) {
    const height = (distance) => altitude(clock(noon + direction * distance));
    let a = 0,
      b = 720;
    if (height(a) < angle || height(b) > angle) return null;
    while (b - a > 1) {
      const mid = Math.floor((a + b) / 2);
      if (height(mid) >= angle) a = mid;
      else b = mid;
    }
    const nearest = height(a) - angle < angle - height(b) ? a : b;
    return clock(noon + direction * nearest);
  }
  return {
    midnight,
    noon,
    lat,
    lon,
    mean,
    season,
    date: month + "月" + day + "日",
    dawn: crossing(-3, -1),
    sunrise: crossing(horizon, -1),
    sunset: crossing(horizon, 1),
    dusk: crossing(-3, 1),
  };
}

// Preview-only ephemeris. Project the real sun through the registered
// lens once per civil day, never per frame. A compact mask can estimate
// an open interval, but moving cloud and sub-cell foliage still apply.
export function windowTrack(day, map) {
  const camera = map?.resources?.camera;
  if (!map?.windowWeather || !camera || landscapeLens(map) ||
      !Number.isFinite(camera.bearing + camera.horizon) || !(camera.fov > 0))
    return null;
  const {cols, rows, width, height} = map;
  const open = expand(map.runs, cols * rows);
  const locked = expand(map.regions?.protected, cols * rows);
  if (!open || !locked || !(width > 0 && height > 0)) return null;
  const area = skyForPlate(map, open) ?? {...camera, aspect: width / height};
  const points = [];
  const radius = .004675 * 180 / Math.PI / area.fov;
  for (let m = 0; m < 1440; m++) {
    const body = sky(day.lat, day.lon, day.midnight + m * minuteMs).sun;
    if (body.alt <= 0) continue;
    const [x, y] = project(body, area);
    const rx = radius / Math.cos(body.alt * Math.PI / 180);
    const ry = radius * area.aspect;
    if (x < rx || x >= 1-rx || y < ry || y >= 1-ry) continue;
    let visible = true;
    for (let j = Math.floor((y-ry)*rows); visible && j <= Math.floor((y+ry)*rows); j++)
      for (let i = Math.floor((x-rx)*cols); i <= Math.floor((x+rx)*cols); i++) {
        const k = i + j * cols;
        if (!open[k] || locked[k]) { visible = false; break; }
      }
    if (visible) points.push({m, x, y, rx, ry});
  }
  return {points, aspect:area.aspect};
}

// Select the longest unbroken view. Never bridge a tower, a mountain
// or a gap between a morning and an evening pass. Leave astronomical
// sunrise and sunset independent of the local aperture.
export function visibleSun(track, w, h, blur) {
  if (!track || !(w > 0 && h > 0)) return null;
  const crop = coverCrop(1, 1 / track.aspect, w, h, blur);
  let start, last = -2, best = null;
  for (const {m,x,y,rx,ry} of track.points) {
    if (x-rx < crop.sx || x+rx > crop.sx+crop.sw ||
        y-ry < crop.sy*track.aspect || y+ry > (crop.sy+crop.sh)*track.aspect) continue;
    if (m !== last + 1) start = m;
    last = m;
    if (!best || last-start > best.end-best.start)
      best = {start, end:last, minute:Math.round(start + .90*(last-start))};
  }
  return best;
}

export function previewReading(
  { weather, wind, windFrom, minute, highCloud = false },
  day,
) {
  const now = day.midnight + minute * minuteMs;
  const selected = weathers.find((w) => w.id === weather);
  const rain = selected.mmPerHour ?? 0;
  const [mode, code, low, mid, high, humidity, visibility, snow = 0] =
    samples[weather === "overcast" && highCloud ? "highOvercast" : weather];
  const { sun } = climate(null, day.lat, day.lon, now);
  const speed = Math.min(60, Math.max(0, wind ?? selected.wind));
  // A manual bearing is the meteorological source, clockwise from north.
  // Align the layers for controlled tests but retain their speed ratios.
  const heading = Number.isFinite(windFrom) ? ((windFrom % 360) + 360) % 360 : null;
  // An isolated summer snow shower must not freeze the lake. For winter
  // rain, leave open water and some ice after several milder days.
  const winter = day.season === "winter";
  const mean = winter && rain ? -3 : day.mean;
  const temp = mean + 5 * Math.sin((sun.alt * Math.PI) / 180);
  const live = {
    mode,
    weather_code: code,
    is_day: Number(sun.alt >= horizon),
    temperature_2m: rain ? Math.max(2, temp) : snow ? Math.min(-1, temp) : temp,
    history: Array.from({ length: 14 }, () => ({ mean })),
    snow_depth: winter ? (rain ? 0.04 : 0.11) : snow ? 0.015 : 0,
    interval: 900,
    rain: rain / 4,
    precipitation: rain / 4,
    snowfall: snow / 4,
    relative_humidity_2m: humidity,
    visibility,
    cloud_cover: Math.round(
      100 * (1 - (1 - low / 100) * (1 - mid / 100) * (1 - high / 100)),
    ),
    cloud_cover_low: low,
    cloud_cover_mid: mid,
    cloud_cover_high: high,
    wind_speed_10m: speed,
    wind_direction_10m: heading ?? 98,
    wind_gusts_10m: speed * (weather === "storm" ? 1.8 : 1.25),
    wind_speed_850hPa: speed * 1.4,
    wind_direction_850hPa: heading ?? 86,
    wind_speed_600hPa: speed * 2.1,
    wind_direction_600hPa: heading ?? 252,
    wind_speed_300hPa: speed * 3.2,
    wind_direction_300hPa: heading ?? 274,
  };
  return { live, now };
}

import { cloudInput, normalizeWeather } from "./weatherInput.js";
// Weather measurements use the units returned by the home weather service.
// Keep zero as a valid observation, even if another field is unavailable.
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const amount = (n, fallback = 0) =>
  Number.isFinite(n) ? Math.max(0, n) : fallback;

function inferredRate(code) {
  // Visual reference rates when the current interval has not caught up.
  // Resolve drizzle separately; an explicit positive amount always wins.
  if (code === 51) return 0.12;
  if (code === 53) return 0.25;
  if ([55, 61].includes(code)) return 0.6;
  if (code === 63) return 3;
  if (code === 65) return 9;
  if ([56, 66, 71, 77, 80, 85].includes(code)) return 0.35;
  if ([67, 75, 82, 86, 95, 96, 99].includes(code)) return 6;
  return 1.65;
}

export function weatherProfile(config = {}, data) {
  data = normalizeWeather(data);
  if (!data?.mode) return null;
  const mode = data.mode === "晴天" && data.is_day === 0 ? "夜晚" : data.mode;
  const night = mode === "夜晚" || data.is_day === 0;
  const storm = mode === "闪电",
    rain = mode === "下雨" || storm,
    snow = mode === "下雪";
  const { cover } = cloudInput(data);
  const cloud = cover > 0 && !rain && !snow && mode !== "大雾";
  const fog = mode === "大雾";
  const fallback = inferredRate(data.weather_code);
  const measured = snow
    ? amount(data.snowfall)
    : amount(data.rain) + amount(data.showers);
  // Current conditions can lead an hourly precipitation value of zero.
  const interval = amount(data.interval) || 3600;
  const equivalent = amount(data.precipitation) * (snow ? 0.7 : 1);
  // Use a phase-specific accumulation before the overlapping total. Do not
  // add rain and snow equivalents or turn mixed precipitation into all snow.
  const rate = (3600 / interval) * (measured || equivalent);
  // Keep a weather-code estimate separate from a reported zero or a
  // missing measurement. This is the rate used to drive the visual effects.
  const effectRate = rain || snow ? rate || fallback : 0;
  const intensity =
    rain || snow
      ? clamp(0.095 + Math.log1p(effectRate * (snow ? 2 : 1.2)) / 3.05, 0.1, 1)
      : 0;
  // Streaks and glass already reach their visual budget at ~12 mm/h.
  // Give the lake its own continuous response with a midpoint at 4 mm/h,
  // preserving the distinction between heavy rain and a cloudburst.
  const surfaceRain = rain ? 1 / (1 + (4 / effectRate) ** 0.7) : 0;
  const speed = clamp(amount(data.wind_speed_10m), 0, 105);
  const heading = (amount(data.wind_direction_10m, 255) * Math.PI) / 180;
  const wind = -Math.sin(heading) * speed;
  const gust = clamp(amount(data.wind_gusts_10m, speed) - speed, 0, 70);
  const mist = fog
    ? clamp(
        0.7 * (1 - amount(data.visibility, 260) / 2200) +
          0.3 * (amount(data.relative_humidity_2m, 95) / 100),
        0.25,
        1,
      )
    : 0;
  return {
    mode,
    night,
    rain,
    snow,
    storm,
    cloud,
    fog,
    effectRate,
    effectRateUnit: snow ? "cm/h" : "mm/h",
    rateEstimated:
      (rain || snow) &&
      (!rate ||
        !amount(data.interval) ||
        (snow && !measured && equivalent > 0)),
    intensity,
    surfaceRain,
    cover,
    mist,
    temperature: Number.isFinite(data.temperature_2m)
      ? data.temperature_2m
      : null,
    speed,
    wind,
    gust,
    flash: storm && config.flash !== false,
  };
}

// Limit the number of particles and physical pixels independently. Logical
// positions still span the full viewport, including ultrawide displays.
export function weatherBudget(w, h, dpr, quality = 1) {
  const area = Math.max(1, w * h);
  const scale = clamp(Math.sqrt(area / 1474560), 0.76, 1.65);
  const density = clamp(area / (scale * scale * 1382400), 0.38, 1.55);
  const resolution =
    Math.min(1.65, dpr || 1, Math.sqrt(2200000 / area)) * quality;
  return { scale, density: density * quality, resolution };
}

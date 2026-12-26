// Server-side adapter. Use the same request units and calendar on every host.
import { weatherMode, observationUnits } from "./weatherInput.js";

function openFields(fields) {
  const extended = fields !== "basic";
  const current = [
    "temperature_2m",
    "weather_code",
    "is_day",
    "wind_speed_10m",
    "wind_direction_10m",
    "wind_gusts_10m",
    "precipitation",
    "rain",
    "showers",
    "snowfall",
    "cloud_cover",
    "visibility",
    "relative_humidity_2m",
  ];
  const daily = ["temperature_2m_max", "temperature_2m_min"];
  if (extended) {
    current.push(
      "cloud_cover_low",
      "cloud_cover_mid",
      "cloud_cover_high",
      "snow_depth",
      "surface_pressure",
    );
    for (const level of [850, 600, 300])
      current.push(`wind_speed_${level}hPa`, `wind_direction_${level}hPa`);
    daily.push("temperature_2m_mean", "snowfall_sum");
  }
  if (fields === "solar")
    current.push("direct_radiation_instant", "diffuse_radiation_instant");
  return { current, daily, extended };
}

export function openQuery(latitude, longitude, fields = "solar") {
  const { current, daily, extended } = openFields(fields);
  return new URLSearchParams({
    latitude,
    longitude,
    current: current.join(","),
    daily: daily.join(","),
    timezone: "auto",
    forecast_days: 3,
    wind_speed_unit: "kmh",
    precipitation_unit: "mm",
    temperature_unit: "celsius",
    ...(extended && { past_days: 14 }),
  });
}

// Keep only complete adjacent local days. Never move a later forecast into a
// missing day, or interpret a missing snowfall sum as evidence for no snow.
const currentFields = [...openFields("solar").current, "interval"];
export function openForecast({
  current,
  current_units,
  elevation,
  timezone,
  utc_offset_seconds,
  daily,
}, fields = "solar") {
  if (
    !Number.isFinite(current?.temperature_2m) ||
    !Number.isFinite(current.weather_code)
  )
    throw Error("天气数据暂不可用");
  const dates = Array.isArray(daily?.time) ? daily.time : [];
  const date = current.time?.slice(0, 10);
  const midnight = Date.parse(date + "T00:00:00Z");
  const dated = Number.isFinite(midnight);
  const start = dated ? dates.indexOf(date) : dates.length <= 3 ? 0 : -1;
  const adjacent = (i) =>
    start >= 0 &&
    !!dates[i] &&
    (!dated ||
      Date.parse(dates[i] + "T00:00:00Z") ===
        midnight + (i - start) * 86400000);
  const days = [],
    history = [];
  for (let i = start; i < start + 3 && adjacent(i); i++) {
    const high = daily.temperature_2m_max?.[i],
      low = daily.temperature_2m_min?.[i];
    if (!Number.isFinite(high) || !Number.isFinite(low)) break;
    days.push({ date: dates[i], high: Math.round(high), low: Math.round(low) });
  }
  for (let i = start - 1; i >= start - 14 && adjacent(i); i--) {
    const mean = daily.temperature_2m_mean?.[i],
      snow = daily.snowfall_sum?.[i];
    if (!Number.isFinite(mean)) break;
    const known = Number.isFinite(snow) && snow >= 0;
    history.unshift({
      date: dates[i],
      mean,
      snow: known ? snow : 0,
      ...(!known && { snowMissing: true }),
    });
  }
  const offset = Number.isFinite(utc_offset_seconds)
    ? utc_offset_seconds
    : timezone === "Asia/Shanghai"
      ? 28800
      : NaN;
  const at = Date.parse(current.time + "Z") - offset * 1000;
  const result = {};
  // Upstream JSON cannot inject stale flags, simulated history or UI options.
  for (const key of currentFields) {
    if (current[key] === null || Number.isFinite(current[key]))
      result[key] = current[key];
    const unit = current_units?.[key];
    if (unit && Number.isFinite(result[key])) {
      const expected =
        key === "interval"
          ? "seconds"
          : key === "weather_code"
            ? "wmo code"
            : observationUnits[key];
      if (expected && unit !== expected) throw Error("天气字段单位不匹配");
    }
  }
  return {
    ...result,
    source: "open-meteo",
    ...((fields === "layers" || fields === "basic") && { detail: fields }),
    rawCode: current.weather_code,
    mode: weatherMode(current.weather_code),
    ...(typeof current.time === "string" && { time: current.time }),
    ...(Number.isFinite(at) && { validAtMs: at }),
    ...(typeof timezone === "string" && timezone.length <= 64 && { timezone }),
    ...(Number.isFinite(elevation) && { elevation }),
    ...(current.interval > 0 &&
      Number.isFinite(current.interval) && { accumulation: "preceding" }),
    days,
    ...(history.length && { history, historySource: "open-meteo" }),
  };
}

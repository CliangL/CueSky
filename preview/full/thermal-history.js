// POWER hourly T2M is in Celsius at the start of each UTC hour. All cities
// in this preview use China Standard Time, including the existing day model.
const thermalHour = 3600000;
const thermalDay = 24 * thermalHour;
const chinaOffset = 8 * thermalHour;

function thermalDate(ms) {
  return new Date(ms + chinaOffset).toISOString().slice(0, 10);
}

export function powerRequest(grid, now) {
  const [lat, lon] = grid.split(",").map(Number);
  // Query at the provider's native meteorological grid. Nearby cities can
  // share the same cached thermal history without sharing current forecasts.
  const latitude = (Math.round(lat * 2) / 2).toFixed(1);
  const longitude = (Math.round(lon / 0.625) * 0.625).toFixed(3);
  const start = thermalDate(now - 15 * thermalDay).replaceAll("-", "");
  const end = thermalDate(now - thermalDay).replaceAll("-", "");
  const url = new URL("https://power.larc.nasa.gov/api/temporal/hourly/point");
  url.search = new URLSearchParams({
    parameters: "T2M",
    community: "RE",
    latitude,
    longitude,
    start,
    end,
    format: "JSON",
    "time-standard": "UTC",
  });
  return { url, key: latitude + "," + longitude };
}

export function thermalDays(payload, now = Date.now()) {
  if (payload?.header?.time_standard !== "UTC") return [];
  const rows = payload?.properties?.parameter?.T2M;
  if (!rows || typeof rows !== "object") return [];
  const today = thermalDate(now);
  const first = thermalDate(now - 14 * thermalDay);
  const days = new Map();
  for (const [key, temperature] of Object.entries(rows)) {
    if (
      !/^\d{8}(?:[01]\d|2[0-3])$/.test(key) ||
      !Number.isFinite(temperature) ||
      temperature < -90 ||
      temperature > 60
    )
      continue;
    const iso = key.slice(0, 4) + "-" + key.slice(4, 6) + "-" + key.slice(6, 8);
    const ms = Date.parse(iso + "T" + key.slice(8) + ":00:00Z");
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== iso)
      continue;
    const date = thermalDate(ms);
    if (date < first || date >= today) continue;
    const hours = days.get(date) ?? [];
    hours.push(temperature);
    days.set(date, hours);
  }
  return [...days.entries()]
    .filter(([, hours]) => hours.length === 24)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, hours]) => ({
      date,
      mean:
        Math.round((hours.reduce((sum, hour) => sum + hour, 0) / 24) * 100) /
        100,
    }));
}

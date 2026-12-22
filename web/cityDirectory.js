// Load only from the desktop city picker. GeoNames CN attribution is in README.
import data from "../cities-cn.json" with { type: "json" };

const place = ([city, region, lat, lon]) => ({ city, region, lat, lon });
const major = data
  .filter((row) => row[5] < 3)
  .sort((a, b) => a[4].localeCompare(b[4], "en"));
const byName = new Map(major.map((row) => [row[0], place(row)]));
const popular =
  "北京 上海 广州 深圳 成都 重庆 杭州 南京 武汉 西安 兰州 哈尔滨 天津 长沙 昆明 厦门"
    .split(" ")
    .map((name) => byName.get(name))
    .filter(Boolean);

export const cityGroups = [
  { label: "热门", cities: popular },
  ...["ABCDE", "FGH", "JKLM", "NPQR", "STW", "XYZ"].map((label) => {
    const rows = [...label].map((letter) => ({
      letter,
      cities: major
        .filter((row) => row[4][0].toUpperCase() === letter)
        .map((row) => byName.get(row[0])),
    }));
    return { label, rows, cities: rows.flatMap((row) => row.cities) };
  }),
];

// Centres are approximate. Near a border the closest one can be in a
// different jurisdiction. Keep the device coordinates out of the result.
const radians = Math.PI / 180;
const maxDistanceKm = 25;
export function nearestCity(lat, lon) {
  if (
    !Number.isFinite(lat) ||
    Math.abs(lat) > 90 ||
    !Number.isFinite(lon) ||
    Math.abs(lon) > 180
  )
    return null;
  const cosLat = Math.cos(lat * radians);
  // Compare the haversines directly, including the radius cut-off.
  let best = Math.sin(maxDistanceKm / (2 * 6371)) ** 2;
  let match = null;
  for (const row of data) {
    const [, , y, x] = row;
    const distance =
      Math.sin(((y - lat) * radians) / 2) ** 2 +
      cosLat * Math.cos(y * radians) * Math.sin(((x - lon) * radians) / 2) ** 2;
    if (distance < best) {
      best = distance;
      match = row;
    }
  }
  return match && place(match);
}

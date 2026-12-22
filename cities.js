import data from "./cities-cn.json" with { type: "json" };


// GeoNames CN administrative centres, adapted under CC BY 4.0. See README.
const compact = (text) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\p{M}\s'’·-]/gu, "");
const short = (text) =>
  text.replace(
    /(?:特别行政区|壮族自治区|维吾尔自治区|回族自治区|自治区|[省市区县])$/u,
    "",
  );
const index = data.map(([city, region, lat, lon, pinyin, rank]) => {
  const names = new Set([city, short(city), compact(pinyin)]);
  if (rank < 3 && !/(?:市|地区|自治州|盟)$/.test(city)) names.add(city + "市");
  const areas = region.split(" · ").filter((part) => part !== "中国");
  const paths = [];
  for (let i = 0; i < areas.length; i++) {
    const parents = areas.slice(i);
    // Accept 北京朝阳区 and 北京市朝阳区 as well as abbreviated names.
    const prefixes = parents.reduce(
      (parts, parent) =>
        parts.flatMap((part) => [part + parent, part + short(parent)]),
      [""],
    );
    for (const prefix of new Set(prefixes)) {
      paths.push(prefix + city, prefix + short(city));
      if (rank < 3) paths.push(prefix + city + "市");
    }
  }
  return {
    place: { city, region, lat, lon },
    rank,
    names: [...names].filter(Boolean),
    paths,
  };
});
const popular = [
  "北京",
  "上海",
  "广州",
  "深圳",
  "成都",
  "重庆",
  "杭州",
  "南京",
  "武汉",
  "西安",
  "兰州",
  "哈尔滨",
  "天津",
  "长沙",
  "昆明",
  "厦门",
]
  .map(
    (name) =>
      index.find((row) => row.rank < 3 && row.place.city === name)?.place,
  )
  .filter(Boolean);

// Keep distinct districts with the same name. Searching a parent name also
// lists its children, after exact names and pinyin matches.
export function localCities(query) {
  if (!query) return popular;
  const key = compact(query);
  if (!key) return [];
  const matches = [];
  for (const { place, rank, names, paths } of index) {
    const score = names.includes(key)
      ? 0
      : paths.includes(key)
        ? 1
        : names.some((n) => n.startsWith(key))
          ? 2
          : paths.some((n) => n.startsWith(key))
            ? 3
            : 4;
    if (score < 4) matches.push({ place, order: score * 10 + rank });
  }
  return matches
    .sort((a, b) => a.order - b.order)
    .slice(0, 20)
    .map((m) => m.place);
}

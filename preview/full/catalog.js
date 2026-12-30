import { fallbackCity } from "../../web/weatherInput.js";
import { displayPath } from "../../sky/manifest.js";
import { defaultPreferences } from "../../web/desktopBackup.js";
import { effectsFor } from "../../web/landscape/scene-effects.js";
// Local preferences may outlive a public delivery. Use only current public
// metadata for installed photos and leave visitor-uploaded blob URLs intact.
export function publicConfig(saved, catalog) {
  const config = { ...saved, ...catalog, landscape: true, weatherFx: true };
  delete config.previews; // A route table is not an editable desktop preference.
  if (
    typeof config.wall === "string" &&
    config.wall.startsWith("/api/files/")
  ) {
    const current = catalog.wallpapers.find((w) => w.wall === config.wall);
    if (current) {
      config.wallSky = current.wallSky;
      config.wallSize = current.wallSize;
    } else {
      delete config.wall;
      delete config.wallSky;
      delete config.wallSize;
    }
  }
  return config;
}

// Only the currently installed public catalog can supply a link or preload.
// Never merge a saved desktop, URL parameter or uploaded photo into this table.
const legacyAliases = new Map([
  ["alpine", "alpine"],
  ["w-f67db774d480", "jiangnan"],
]);
const digest = /^[a-f0-9]{64}$/;
const empty = { linked: () => null, master: () => null };
export function previewDirectory(catalog) {
  const { alpine, wallpapers = [], previews, title } = catalog;
  if (!alpine || !Array.isArray(wallpapers)) return empty;
  const rows = new Map([["alpine", { wallSky: alpine }]]);
  const paths = new Map();
  for (const row of wallpapers) {
    const { id, wall, wallSky: map } = row;
    if (
      !map ||
      !digest.test(map.hash) ||
      (!digest.test(map.seasonId) && !effectsFor(map)) ||
      id !== "w-" + map.hash.slice(0, 12) ||
      rows.has(id) ||
      map.path !== wall ||
      typeof wall !== "string" ||
      !/^\/api\/files\/[a-f0-9]{64}\.(jpg|png|webp|gif)$/.test(wall) ||
      !wall.startsWith("/api/files/" + map.hash + ".")
    )
      return empty;
    rows.set(id, row);
    paths.set(wall, map);
  }
  const links = new Map();
  let home;
  if (!Object.hasOwn(catalog, "previews")) {
    // Old Pages and installed packages predate the preview projection. Never
    // revive a withdrawn alias if a new directory exists but is invalid.
    for (const [id, key] of legacyAliases)
      if (rows.has(id)) links.set("#preview-" + key, rows.get(id));
  } else {
    if (
      previews?.version !== 1 ||
      !Array.isArray(previews.entries) ||
      previews.entries.length !== rows.size ||
      !rows.has(previews.default)
    )
      return empty;
    home = rows.get(previews.default).wall;
    for (const entry of previews.entries) {
      const row = rows.get(entry?.id);
      if (
        !row ||
        !digest.test(entry.revision) ||
        row.wallSky.revision !== entry.revision ||
        !Array.isArray(entry.aliases) ||
        !entry.aliases.length ||
        entry.aliases.length > 8
      )
        return empty;
      rows.delete(entry.id);
      for (const key of entry.aliases) {
        if (
          typeof key !== "string" ||
          !/^[a-z0-9][a-z0-9-]{0,63}$/.test(key) ||
          links.has("#preview-" + key)
        )
          return empty;
        links.set("#preview-" + key, row);
      }
    }
  }
  const place = wallpapers.some(w => effectsFor(w.wallSky))
    ? defaultPreferences
    : fallbackCity;
  return {
    home,
    linked(hash) {
      const row = links.get(hash);
      if (!row) return null;
      return publicConfig(
        {
          city: place.city,
          lat: place.lat,
          lon: place.lon,
          landscape: true,
          weatherFx: true,
          opacity: 100,
          shade: 0,
          previewHash: hash,
          ...(row.wall && { wall: row.wall }),
        },
        { alpine, title, wallpapers },
      );
    },
    master({ wall, wallSky }) {
      const map = paths.get(wall);
      return map &&
        map.path === wallSky?.path &&
        map.hash === wallSky.hash &&
        map.revision === wallSky.revision &&
        map.seasonId === wallSky.seasonId
        ? displayPath(map, wall)
        : null;
    },
  };
}

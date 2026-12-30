// A registered atlas and a signed seasonal atlas are separate readers.
import { checkBytes, samePhoto } from "./identity.js";
export { checkBytes, samePhoto };

export async function riverAttachment(map, data, bytes) {
  samePhoto(map, data);
  const { layout: r, atlas: t } = data;
  const files = map.resources.maps;
  if (
    !files.river ||
    files.winter ||
    map.seasonId ||
    !map.manifest.capabilities.river ||
    data.mode !== "master-river-diagnostic" ||
    data.maps.zones !== files.zones.hash ||
    data.maps.response !== files.response.hash ||
    r.v !== 1 ||
    t.width !== map.width ||
    ![r.y, r.rows, r.spans, t.height].every(Number.isSafeInteger) ||
    r.y < 0 ||
    r.y % 8 ||
    r.rows < 1 ||
    r.y + 8 * r.rows > map.height + 7 ||
    r.spans < 1 ||
    r.spans > map.height ||
    t.height <= 0 ||
    t.height > map.height ||
    t.offset !== 0 ||
    t.encoding !== "RGBA8" ||
    t.premultiplied !== false ||
    t.order !== "top-down" ||
    t.bytes !== t.width * t.height * 4 ||
    bytes.length !== t.bytes ||
    t.width * r.spans + 3 * Math.ceil(map.width / 8) * r.rows >
      t.width * t.height
  )
    throw Error("Incompatible single-photo river data");
  const pixels = bytes.slice();
  await checkBytes(pixels, t.sha256);
  const { optics: riverLight } = await import("../river-material.js");
  return {
    attach(graph, active) {
      samePhoto(active, data);
      if (!graph.channel || graph.riverOptics || graph.photoBasin)
        throw Error("River pass conflict");
      const prefix = [
        "#define SEASON_RIVER_OPTICS",
        "#define PHOTO_REGISTERED_RIVER",
        "#define RIVER_Y " + r.y,
        "#define RIVER_ROWS " + r.rows,
        "#define RIVER_SPANS " + r.spans,
        "#define RIVER_OFFSET 0",
        "#define seasonPivots winterData",
        riverLight,
        "#undef seasonPivots",
        "",
      ].join("\n");
      return {
        ...graph,
        riverRange: [r.y, r.rows * 8],
        riverOptics: prefix,
        channelAtlas: { pixels, width: t.width, height: t.height, spans: r.spans },
      };
    },
  };
}

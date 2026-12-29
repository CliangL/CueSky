import { checkPacket, displayPath } from "../sky/manifest.js";
import { appPath } from "./appPath.js";

// Resolve compatibility before the renderer or map downloader can see a
// packet. Existing descriptors without a manifest use the legacy path.
function select(map, hash) {
  try {
    if (map?.manifest !== undefined && map.hash !== hash)
      throw Error("Wrong original");
    checkPacket(map);
    if (map?.sceneIssue && !map.v) return { sky: null, issue: map.sceneIssue };
    return { sky: map, issue: map?.sceneIssue };
  } catch (error) {
    return { sky: null, issue: error.sceneIssue ?? "incompatible-scene" };
  }
}

function aspectOf(size) {
  return Number.isInteger(size?.width) &&
    size.width > 0 &&
    Number.isInteger(size.height) &&
    size.height > 0
    ? size.width / size.height
    : null;
}
export function wallpaper(config, mobile, width = 1600) {
  const key = mobile && config.mobileWall ? "mobileWall" : "wall";
  const path = config[key];
  if(!path){
    const map=config.alpine;
    const {sky,issue}=select(map,map?.hash);
    const src = appPath("/lake.png") + (sky?.hash ? "?v=" + sky.hash : "");
    const staticMaster = /^[a-f0-9]{64}$/.test(sky?.hash) &&
      Number.isSafeInteger(map.staticMaster) && map.staticMaster > 0
        ? { hash: sky.hash, bytes: map.staticMaster }
        : undefined;
    return { src, original: src, staticMaster, sky, sceneIssue:issue, aspect:aspectOf(sky)??1.6 };
  }
  const saved = config[key + "Sky"];
  const installed =
    saved?.path === path && ["vision", "template"].includes(saved.source)
      ? saved
      : null;
  const size = config[key + "Size"];
  const local = /^\/api\/files\/([0-9a-f]{64}\.(jpg|png|webp|gif))$/.exec(path);
  const selected=select(installed,local?.[1].slice(0,64));
  const sky = selected.sky;
  return {
    src: appPath(local ? "/runtime/thumb/" + local[1] + "/" + width + ".webp" : path),
    original: appPath(displayPath(sky, path)),
    sky,
    sceneIssue: selected.issue,
    aspect:
      aspectOf(sky) ?? (size?.path === path ? aspectOf(size) : null) ?? 1.6,
  };
}

// Keep both the bundled offer and the installed catalogue app-relative.
// wallpaper() already prefixes its fallback, including the built-in lake.
export function galleryThumbnail({ thumbnail, wall }, alpine) {
  return thumbnail ? appPath(thumbnail) : wallpaper({ wall, alpine }, false, 960).src;
}

// Persist just the phone's choice. A seasonal scene must always get its
// metadata from the currently installed catalogue, never from a backup.
export function phoneScene(config, installed) {
  const id = config.mobileScene;
  if (!id) return config;
  const match = installed?.find((w) => w.wall === id && w.wallSky?.path === id);
  if (!match && id !== "alpine") return config;
  return {
    ...config,
    mobileWall: "",
    wall: match?.wall || "",
    wallSky: match?.wallSky,
    wallSize: match?.wallSize,
  };
}

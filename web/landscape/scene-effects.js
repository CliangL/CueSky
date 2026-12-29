import { releasedLighting } from "./released-lighting.js";

// Register only descriptors from the current installed catalogue. Saved
// preferences never supply assets, camera data or a choice of signing key.
let effects = new Map();
export function readEffects(catalog) {
  const next = new Map();
  const wallpapers = catalog.wallpapers.map(row => {
    const { sceneEffects:s, ...plain } = row;
    if (s === undefined) return row;
    const m = row.wallSky;
    if (!s || s.version !== 1 ||
      !m?.native || m.draft || m.seasonId || m.hash!==s.source || m.revision!==s.revision ||
      m.path !== row.wall || row.wall !== "/api/files/"+s.source+".png" ||
      next.has(m.hash)) throw Error("附加效果与当前场景不匹配");
    next.set(m.hash, {
      revision:m.revision, path:m.path, camera:m.resources.camera,
      lights:s.lights, trails:s.trails, hasReturn:!!s.spec.context?.files?.return,
      async openSurfaces(map, world, signal, budget) {
        const {openEffects}=await import("./photo-surfaces/scene-player.js");
        signal.throwIfAborted();
        return openEffects(s,map,world,signal,budget);
      }
    });
    return plain;
  });
  effects=next;
  return {...catalog,wallpapers};
}
export function effectsFor(map) {
  const s=effects.get(map?.hash);
  if(!s || !map.native || map.draft || map.sceneIssue || map.source!=="template" ||
    map.revision!==s.revision || map.path!==s.path || map.seasonId ||
    !Object.entries(s.camera).every(([key,v])=>map.resources?.camera?.[key]===v)) return null;
  return s;
}

// A signed single master has no season. Its registered revision must still
// remount both canvases when the catalogue replaces or removes the effects.
export function sceneSurface(map, seasonId, mobilePhoto = false) {
  const effects = mobilePhoto ? null : effectsFor(map);
  return {
    surfaceKey: seasonId ?? effects?.revision,
    lighting: !!effects || releasedLighting(map, mobilePhoto),
  };
}

import { primePhoto } from "./season-assets.js";
import { draftSelection, seasonSelector } from "../season-selection.js";
import { seasonTransition } from "../season-transition.js";
import { layout, seasonComposer } from "./season-compose.js";
import { createSeasonCanopy } from "./season-canopy.js";
import { particleDepthSource } from "./season-depth.js";

// The signed desktop and isolated preview share the same selector. Keep
// its history alive even if WebGL cannot attach or loses its context.
export function seasonPreview(pack, context, options) {
  const base = player(pack, seasonSelector(pack, context), options);
  if(options?.lights)base.lights=options.lights;
  if(options?.trails&&options.lights?.version===2)base.trails=options.trails;
  base.prime = (map, frame, manual) => {
    if (pack.source !== map.hash || pack.revision !== map.revision ||
        pack.width !== map.width || pack.height !== map.height) return;
    const id = base.choose(frame, manual).selectedPhoto;
    return primePhoto(pack.layers.find(layer => layer.id === id));
  };
  const surfaces = options?.surfaces;
  if (!surfaces) return base;
  return {
    ...base,
    hasReturn: !!surfaces.maps?.return,
    async openSurfaces(map, canvas, signal, budget) {
      if (pack.source !== map.hash || pack.revision !== map.revision)
        throw Error("Surface group changed");
      const {openSurfaces}=await import("./surface-player.js");
      signal.throwIfAborted();
      return openSurfaces(surfaces, map, canvas, signal, budget, options.finish, pack);
    },
  };
}

// Only local comparison tools call this entry point. The signed player
// accepts neither draft records nor alternate photo lists.
export function photoPreview(pack, context, change, options) {
  const { draft, choose } = draftSelection(pack, context, change);
  return player(draft, choose, options);
}

function player(pack, choose, { durationMs, stands, finish } = {}) {
  const rect = layout(pack);
  const skyPrefix = crowns =>
    (crowns ? "#define CANOPY_MOTION\n" : "") +
    (crowns && stands.fields ? "#define FIELD_WIND\n" : "") +
    "#define SEASON_PHOTO\n";
  return {
    choose,
    skyPrefix,
    particleDepthSource: particleDepthSource(pack, rect),
    attach(graph, map, occlusion, prime) {
      if (
        map.hash !== pack.source ||
        map.revision !== pack.revision ||
        map.width !== pack.width ||
        map.height !== pack.height ||
        map.manifest?.version !== 2 ||
        !map.manifest.capabilities.materials ||
        (pack.riverOptics && (!graph.channel || !map.resources.maps.river)) ||
        map.resources.maps.optics ||
        map.resources.maps.winter ||
        !["depth", "zones", "response", "surface", "albedo"].every((k) => {
          const a = map.resources.maps[k];
          return a?.width === pack.width && a.height === pack.height;
        })
      )
        throw Error("季节预览与主包不匹配");
      const crowns = map.manifest.capabilities.maxFalling === true;
      const optics = pack.riverOptics;
      const riverOptics = optics
        ? [
            "#define SEASON_RIVER_OPTICS",
            "#define RIVER_Y " + optics.y,
            "#define RIVER_ROWS " + optics.rows,
            "#define RIVER_SPANS " + optics.spans,
            "#define RIVER_OFFSET " + rect[3] * (crowns ? 3 : 1),
            graph.riverLibrary.optics,
          ].join("\n") + "\n"
        : "";
      return {
        ...graph,
        riverRange: optics && [optics.y, optics.rows * 8],
        riverOptics,
        canopy: crowns ? createSeasonCanopy(pack, stands, map.foliage) : null,
        sky: skyPrefix(crowns) + graph.sky,
        playback(api) {
          const gpu = seasonComposer(api, pack, rect, crowns, occlusion, !!finish, prime);
          let changed = false,
            geometryChanged = false,
            displayed;
          const player = seasonTransition({
            layers: pack.layers,
            durationMs,
            load: gpu.load,
            commit(a, b, u) {
              if (u === 0 && displayed?.to === a.id && displayed.progress === 1)
                return;
              // An asynchronous load and a blend can both commit before
              // advance consumes the new geometry. Always run both passes.
              if (gpu.commit(a, b, u)) {
                occlusion?.update(a.distance, b.distance, u);
                geometryChanged = true;
              }
              displayed = {
                from: a.id,
                to: b.id,
                progress: u,
                photoHash: b.hash,
                photoSource: b.source,
              };
              changed = true;
            },
          });
          let target;
          return {
            particleDepth: occlusion?.grid,
            close() {
              gpu.close();
              player.close();
            },
            retry() {
              if (!player.status().error) return false;
              // Re-evaluate the current city on the next paint. A retry
              // must not revive a stale request after resuming a tab.
              target = undefined;
              return true;
            },
            advance(frame, manual, due = true) {
              gpu.prepare();
              const decision = choose(frame, manual);
              if (target !== decision.selectedPhoto) {
                target = decision.selectedPhoto;
                player.select(target, frame.tick);
              }
              if (due) player.tick(frame.tick);
              const s = player.status();
              const state = {
                ...s,
                rect,
                changed,
                geometryChanged,
                displayed,
                decision,
                pending: !!s.loading || s.from !== s.to,
              };
              changed = false;
              geometryChanged = false;
              return state;
            },
          };
        },
      };
    },
  };
}

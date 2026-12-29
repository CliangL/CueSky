// This module is loaded only for an authenticated optional surface group.
// Decoding uses the same verified PNG transfer as the seasonal player.
import { checkBytes } from "./photo-surfaces/identity.js";
import { bindSurfaces, bindFinish } from "../../sky/surface-contract.js";
import { loadSeasonAsset } from "./season-assets.js";
import { createPhotoSurfaces } from "./photo-surfaces/index.js";

export async function openSurfaces(data, map, world, signal, budget, finish, pack) {
  const { binding, spec, textures } = bindSurfaces(data, map, map.seasonId);
  let attachment;
  if(finish!==undefined) {
    const ref=bindFinish(finish,map,pack);
    const asset=await loadSeasonAsset("riverOptics",ref,{signal,raw:true});
    try {
      const pixels=asset.bitmap.pixels.slice();
      await checkBytes(pixels,finish.riverRaw);
      const channelAtlas={width:ref.width,height:ref.height,spans:pack.riverOptics.spans,pixels};
      attachment={attach(graph,active) {
        if(active.seasonId!==map.seasonId || !graph.playback || !graph.channel ||
           graph.channelAtlas || !graph.riverOptics) throw Error("Seasonal river mismatch");
        // The CPU bank projection uses the surveyed header. The actual
        // sampling texture is supplied by the active season in slot 14.
        return {...graph,channelAtlas,riverOptics:"#define SEASON_BANK_ICE\n#define PHOTO_REGISTERED_RIVER\n"+graph.riverOptics};
      }};
    } finally { asset.close(); }
  }
  const pass = await createPhotoSurfaces({
    shared: !budget?.separateOptics, attachment, grade:finish?.grade,
    map, world, spec, binding, budget, signal,
    async load(path) {
      const key=/^grade\/(day|lowSun|mask)\.bin$/.exec(path)?.[1];
      if (key && finish) {
        const {texture,length}=finish.planes[key];
        const asset=await loadSeasonAsset("surface",texture,{signal,raw:true});
        try {return asset.bitmap.pixels.slice(0,length);}
        finally {asset.close();}
      }
      const role = /^plates\/(\w+)\.bin$/.exec(path)?.[1];
      if (!Object.hasOwn(textures,role)) throw Error("Unregistered optical plane");
      const asset=await loadSeasonAsset("surface",textures[role],{signal,raw:true});
      try {return asset.bitmap.pixels;}
      finally {asset.close();}
    },
  });
  if(signal.aborted){pass.dispose();signal.throwIfAborted();}
  const canvas=pass.canvas;
  if (world === canvas) {
    canvas.dataset.effects = map.revision;
    canvas.effectStats = () => pass.stats();
    return pass;
  }
  canvas.setAttribute("aria-hidden","true");
  Object.assign(canvas.style,{position:"absolute",inset:"0",width:"100%",height:"100%",display:"none",pointerEvents:"none"});
  canvas.dataset.effects=map.revision;
  canvas.effectStats=()=>pass.stats();
  world.after(canvas);
  return pass;
}

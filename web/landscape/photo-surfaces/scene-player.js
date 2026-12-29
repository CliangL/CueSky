import { loadSeasonAsset } from "../season-assets.js";
import { riverAttachment } from "./attachment.js";
import { createPhotoSurfaces } from "./index.js";
import { checkBytes,samePhoto } from "./identity.js";

export async function openEffects(input,map,world,signal,budget) {
  const {spec,grade,planes,river}=input;
  samePhoto(map,spec);
  samePhoto(map,grade);
  const load=async path=>{
    const key=/^(?:plates|grade|river)\/(\w+)\.(?:bin|rgba)$/.exec(path)?.[1];
    if(!Object.hasOwn(planes,key))throw Error("缺少已登记的渲染数据");
    const {texture,length,raw}=planes[key];
    const asset=await loadSeasonAsset("surface",texture,{raw:true,signal});
    try{
      const bytes=asset.bitmap.pixels;
      if(!Number.isSafeInteger(length)||length<=0||length>bytes.length||
        bytes.length-length>=texture.width*4)throw Error("数值板长度异常");
      const exact=bytes.subarray(0,length);
      await checkBytes(exact,raw);
      return exact;
    }finally{asset.close();}
  };
  const attachment=await riverAttachment(map,river,await load("river/river.rgba"));
  const pass=await createPhotoSurfaces({map,spec,load,world,grade,attachment,signal,budget});
  if(signal.aborted){pass.dispose();signal.throwIfAborted();}
  const canvas=pass.canvas;
  canvas.setAttribute("aria-hidden","true");
  Object.assign(canvas.style,{display:"none",position:"absolute",inset:"0",width:"100%",height:"100%",pointerEvents:"none"});
  world.after(canvas);
  canvas.dataset.effects=map.revision;
  // Diagnostics only on explicit inspection, never read pixels per frame.
  canvas.effectStats=()=>pass.stats();
  return pass;
}

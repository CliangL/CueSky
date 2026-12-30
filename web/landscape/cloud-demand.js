import { residence } from "./demand.js";
import { cloudModel } from "./cloud-model.js";

// Same threshold and quantities as the volume prepass, including mist over
// water even on days without an overhead cloud deck.
export function requiresVolume(c,fields){
  return fields.cloudLayout[0] && Math.max(c.low,c.mid,c.high,fields.valley[0],
    fields.valley[1],fields.cloudLayout[3],c.mist)>0.001;
}
async function load(){
  const [lib,source]=await Promise.all([import("./cloud-volume.js"),import("./takram/data.js")]);
  return {lib,data:await source.decodeClouds()};
}
export async function prepareVolume(profile,c){
  if(!profile)return null;
  if(c?.sun && c?.moon && !requiresVolume(c,cloudModel(profile,c)))return {};
  return {initial:await load().catch(()=>null)};
}
export function volumeSlot({gl,own,scope,dispose,demand,clouds,bounded}){
  const tx=gl.TEXTURE_2D;
  const blank=own("Texture");
  function reset(){
    gl.activeTexture(gl.TEXTURE0+13);
    gl.bindTexture(tx,blank);
  }
  reset();
  gl.texImage2D(tx,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));
  gl.texParameteri(tx,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  function allocate({lib,data},hot){
    return scope((owner,program)=>{
      const volume=lib.cloudVolume(gl,owner,program,data,bounded);
      if(hot)volume.prepare();
      return volume;
    });
  }
  let initial=clouds.initial && allocate(clouds.initial,false);
  clouds.initial=null;
  const handle=residence({load,initial,install:input=>allocate(input,true),
    idleMs:demand?.budget.idleMs,wake:demand?.wake,release(resource){resource.close();}});
  dispose.push(handle.close);
  let active;
  return {
    prepare(){initial?.value.prepare(); initial=null;},
    update(c,fields){
      const needed=requiresVolume(c,fields);
      const next=handle.tick(needed)?.value;
      const changed=next!==active;
      active=next;
      if(demand)demand.status.clouds=handle.state;
      if(active)active.bind();else reset();
      return changed;
    },
    draw(u){active?.draw(u,!!u.reducedAir);},
    stormCells(...args){return active?.stormCells(...args)??[];},
  };
}

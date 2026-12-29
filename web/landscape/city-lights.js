// A light list contains measurements, never shader text. Reuse the renderer's
// point-sprite pass, lifetime, time base, coverage and reflection receivers.
import { bindLights, checkLightSamples } from "../../sky/light-catalog.js";
import { checkBytes } from "./photo-surfaces/identity.js";
import { loadSeasonAsset } from "./season-assets.js";
import { smooth } from "./climate.js";
import vertex from "./city-vertex.glsl?raw";
import fragment from "./city-light.glsl?raw";

export function lightingState(climate,localTime) {
  const haze=Math.min(1,Math.max(climate.mist||0,climate.obscurity||0));
  const alt=climate.sun.alt-1.7*(climate.cover||0)-1.4*haze;
  // Lighting follows solar elevation. Window occupancy additionally follows
  // local civil time. No UTC- or machine-time assumptions for remote places.
  const t=/T(\d\d):(\d\d)/.exec(localTime??"");
  const h=t ? Number(t[1])+Number(t[2])/60 : null;
  const evening=h==null?0.75:smooth(15,19,h)*(1-smooth(21.5,24,h));
  const morning=h==null?0:smooth(4.5,7,h)*(1-smooth(8,10,h));
  const awake=h==null?0.45:0.115+0.52*evening+0.235*morning;
  return [1-smooth(-4.2,3.5,alt),1-smooth(-5.5,6,alt),awake,haze];
}

export async function readLights(source,signal){
  const {map,descriptor}=source;
  const d=bindLights(descriptor,map,map.seasonId??null);
  const asset=await loadSeasonAsset("surface",d.texture,{signal,raw:true});
  try {
    const bytes=asset.bitmap.pixels;
    await checkBytes(bytes,d.raw);
    signal?.throwIfAborted();
    checkLightSamples(d,bytes);
    if(d.version===2){
      const {readAtlas,atlasPass}=await import("./city-atlas.js");
      return {factory:atlasPass,...await readAtlas(d,bytes,signal,source.diagnostic,source.trails)};
    }
    const values=new Float32Array(d.count*12);
    // Stable partition once, so the lens pass only submits real fixtures.
    let fixtures=0;
    for(let i=6;i<values.length;i+=12)if(bytes[i]>1)fixtures++;
    let lamp=0,windowIndex=fixtures;
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    for(let j=0;j<values.length;j+=12){
      const x=view.getUint16(j,true)/8,y=view.getUint16(j+2,true)/8;
      const w=bytes[j+4]/8,h=bytes[j+5]/8,kind=bytes[j+6];
      values.set([x/d.width,y/d.height,w,h,kind,bytes[j+7]/255,
        bytes[j+8]/255,bytes[j+9]/255,bytes[j+10]/255,(bytes[j+11]-128)/128,0,0],12*(kind===1?windowIndex++:lamp++));
    }
    return {values,fixtures,width:d.width,height:d.height};
  } finally {asset?.close();}
}

export function lightPass(gl,own,program,{values,fixtures,width,height}){
  const count=values.length/12;
  const draw=program(fragment,vertex,["photo","zones","grain","scene","safety","details"]);
  const array=own("VertexArray"),buffer=own("Buffer");
  gl.bindVertexArray(array);
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,values,gl.STATIC_DRAW);
  for(let i=0;i<3;++i){
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i,4,gl.FLOAT,false,48,i*16);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER,null);
  gl.bindVertexArray(null);
  return {count,draw(budget,dims,crop){
    const state=lightingState(budget.climate,budget.localTime);
    if(crop ? !fixtures || state[0]<=0 : Math.max(state[0],state[1])<=0)return;
    gl.bindVertexArray(array);
    gl.enable(gl.BLEND);
    // Screen the emitted radiance into RGB only. Cloud visibility in alpha
    // must remain bit-identical for water, foreground coverage and glazing.
    gl.blendFuncSeparate(gl.ONE,gl.ONE_MINUS_SRC_COLOR,gl.ZERO,gl.ONE);
    try{draw({lampState:state,sourceSize:[width,height,...dims],displayCrop:crop??[0,0,0,0]},crop?fixtures:count,!!crop);}
    finally{gl.disable(gl.BLEND);gl.bindVertexArray(null);}
  }};
}

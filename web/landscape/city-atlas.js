// Registered radiance only. All per-picture inference stays in the workshop.
import { lightField, catalogGain } from "./city-irradiance.js";
import { checkLightAtlas } from "../../sky/light-catalog.js";
import { checkBytes } from "./photo-surfaces/identity.js";
import { loadSeasonAsset } from "./season-assets.js";
import opticalPath from "./photo-segment.glsl?raw";
import vertex from "./city-atlas-vertex.glsl?raw";
import fragment from "./city-atlas.glsl?raw";

export async function readAtlas(data,table,signal,diagnostic,plan) {
  const a=await loadSeasonAsset("surface",data.atlas,{raw:true,signal});
  try {
    const pixels=a.bitmap.pixels;
    await checkBytes(pixels,data.atlasRaw);
    signal?.throwIfAborted();
    checkLightAtlas(data,pixels,table);
    const decoded=decodeApertures(data,pixels,table);
    let trails;
    if(plan&&!diagnostic){
      try{
        const module=await import("./road-pass.js");
        trails=module.prepareTrails(plan,data,decoded.values,decoded.pixels);
      }catch(error){console.warn("Road survey unavailable, keeping registered lighting",error);}
      signal?.throwIfAborted();
    }
    return {data,...decoded,diagnostic,trails};
  } finally {a.close();}
}

// Explicit kind 9 uses the same night-long safety schedule as kind 4.
// Apply the red filter once to a private copy of those atlas tiles. Keep
// the measured footprint, alpha, stable id and all other tiles.
// Both the direct pass and the indirect field read the same colours.
export function decodeApertures(data,pixels,table) {
  const values=new Float32Array(data.count*12);
  const view=new DataView(table.buffer,table.byteOffset,table.byteLength);
  let filtered;
  for(let i=0;i<data.count;i++) {
    const j=i*12;
    for(let k=0;k<6;k++) values[j+k]=view.getUint16(i*16+k*2,true);
    const kind=table[i*16+14];
    values[j+6]=kind===9?4:kind;
    values[j+7]=(table[i*16+15]+.5)/256;
    values[j+8]=view.getUint16(i*16+12,true);
    values[j+9]=i+1;
    if(kind!==9)continue;
    let mass=0,mx=0,my=0;
    filtered??=new Uint8Array(pixels);
    const [,,w,h,u,v]=values.subarray(j,j+6);
    for(let y=0;y<h;y++) {
      let p=4*((v+y)*data.atlas.width+u);
      for(let x=0;x<w;x++,p+=4) {
        const peak=Math.max(pixels[p],pixels[p+1],pixels[p+2]);
        const core=pixels[p+3]===255;
        // A narrow-band red filter removes most of the photographed
        // luminance. Recover headroom in the core with a bounded shoulder.
        const red=core?Math.round(peak*(2-peak/255)):peak;
        filtered[p]=red;
        filtered[p+1]=Math.round(red*.19);
        filtered[p+2]=Math.round(red*.12);
        if(core){
          const energy=peak*peak;
          mx+=(x+.5)*energy;
          my+=(y+.5)*energy;
          mass+=energy;
        }
      }
    }
    // Core ownership and nonzero RGB were checked before decoding.
    // Coordinates are local to this tile, with zero reserved for steady.
    values[j+10]=mx/mass;
    values[j+11]=my/mass;
  }
  return {values,pixels:filtered??pixels};
}

// The shared motion clock is measured in seconds. No new timer, random
// phase, or wakeups. A short red pulse every two seconds never extinguishes
// the safety light. Reduced motion and diagnostic peaks are steady.
export function beaconGain(budget,mode) {
  const t=budget.motion?.time;
  if(mode==="peak"||budget.reduced||!Number.isFinite(t))return 1;
  const distance=Math.abs(t-2*Math.round(t/2));
  const u=Math.max(0,Math.min(1,(.45-distance)/.40));
  return .09+.91*u*u*(3-2*u);
}

export function atlasPass(gl,own,program,{data,values,pixels,diagnostic,trails}) {
  const {count,width,height,atlas}=data;
  const vao=own("VertexArray"),buf=own("Buffer"),texture=own("Texture");
  const tx=gl.TEXTURE_2D;
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER,buf);
  gl.bufferData(gl.ARRAY_BUFFER,values,gl.STATIC_DRAW);
  for(let n=0;n<3;n++){
    gl.enableVertexAttribArray(n);
    gl.vertexAttribPointer(n,4,gl.FLOAT,false,48,n*16);
    gl.vertexAttribDivisor(n,1);
  }
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER,null);
  gl.activeTexture(gl.TEXTURE0+15);
  const original=gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.bindTexture(tx,texture);
  gl.texParameteri(tx,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
  gl.texParameteri(tx,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
  gl.texImage2D(tx,0,gl.RGBA8,atlas.width,atlas.height,0,gl.RGBA,gl.UNSIGNED_BYTE,trails?.adjusted??pixels);
  gl.bindTexture(tx,original);
  // The atlas and moving headlights draw into the uncropped photo after
  // land extinction. Borrow its existing depth unit and linear path.
  // The underlying image already contains fog. Attenuate only new flux.
  const emitted=`precision highp float;
    ${opticalPath}
    const float catalogGain=${catalogGain};
    uniform highp sampler2D depthData;
    uniform vec4 airOptics;
    float lampTransmission(){
      if(airOptics.z<=0.)return 1.;
      float z=texelFetch(depthData,ivec2(gl_FragCoord.xy),0).r;
      return sourceT(z,airOptics,gl_FragCoord.xy/vec2(textureSize(depthData,0)));
    }
  `;
  function lightProgram(source, geometry, atlasName){
    const inputs=Array(16).fill("unused");
    inputs[10]="depthData";
    inputs[15]=atlasName;
    return program(emitted+source,geometry,inputs);
  }
  const sprites=lightProgram(fragment,vertex,"apertures");
  const moving=trails?.create(gl,own,lightProgram,trails,data);
  // Preserve the measured, time-averaged street spill for the room,
  // glass and facade probes. Only the direct exposure and river move.
  const energy=lightField(data,values,pixels);
  let animate=!!moving;
  let bank,stats,receipt;
  let controls=null,stamp="",active=0;
  const off=diagnostic?.off??0, direct=diagnostic?.mode==="direct";
  function update(budget,state,status,hasColumn) {
    receipt=status;
    const enable=!!moving&&!budget.reduced&&Number.isFinite(budget.motion?.time);
    if(animate!==enable){
      animate=enable;
      const samples=animate?trails.adjusted:pixels;
      gl.activeTexture(gl.TEXTURE0+15);
      const prior=gl.getParameter(gl.TEXTURE_BINDING_2D);
      gl.bindTexture(tx,texture);
      gl.texSubImage2D(tx,0,0,0,atlas.width,atlas.height,gl.RGBA,gl.UNSIGNED_BYTE,samples);
      gl.bindTexture(tx,prior);
      delete energy.field.roadRows;
      bank=undefined;
      stamp="";
    }
    if(moving&&(!enable||!state.active)){status.roadLights=0;status.deckLights=0;status.roadReflections=0;}
    const full=diagnostic?.mode==="peak";
    // Only unregistered views need a global visibility proxy. Source
    // power stays independent of the viewer's path in a measured column.
    const haze=hasColumn ? 0 : Math.min(1,Math.max(budget.climate.mist||0,budget.climate.obscurity||0));
    const key=(full?"peak":state.key)+"-"+Math.round(255*haze);
    if(key===stamp){Object.assign(status,stats);return false;}
    stamp=key;
    const duty=full?Array(9).fill(1):state.occupancy;
    const flux=full?Array(9).fill(1):state.brightness;
    let sum=2166136261,beaconCount=0;
    active=0;energy.levels.fill(0);
    const byRole=Array(8).fill(0);
    for(let i=0;i<count;i++){
      const k=values[i*12+6];
      if(i+1!==off&&flux[k]>0&&values[i*12+7]<duty[k]){
        byRole[k-1]++;active++;energy.levels[i]=flux[k];
        if(values[i*12+10])beaconCount++;
        sum=Math.imul(sum^(i+1),16777619);
      }
    }
    const gain=beaconCount?beaconGain(budget,diagnostic?.mode):0;
    energy.refresh(haze,diagnostic?.mode,gain);
    if(status.hasRegisteredBank){
      // Fixed lamps are in the scene sampled by the river. Reserve
      // only the geometric profile and two rows for subpixel traffic.
      if(animate && !bank)bank=new Float32Array(width*4*3);
      energy.field.bank=bank;
    }
    const a=Array.from(duty).slice(1), b=Array.from(flux).slice(1);
    controls={dutyA:a.slice(0,4),dutyB:a.slice(4),fluxA:b.slice(0,4),fluxB:b.slice(4),
      view:[width,height,off,direct?1:0],visibility:[haze,gain,energy.field.glow?1:0,0]};
    stats={lit:active,litByRole:byRole,litSignature:sum>>>0};
    if(energy.beacons)Object.assign(stats,{beaconCount,beaconGain:gain});
    Object.assign(status,stats);
    return true;
  }
  return {count,update,get field(){return active?energy.field:null},
    roadBounds: moving ? trails.bounds : null,
    traffic(budget,airOptics,uFogFrame) {
      if(!active || !animate)return;
      gl.activeTexture(gl.TEXTURE0+15);
      gl.enable(gl.BLEND);
      try{moving(budget,receipt,energy.field,controls.fluxB[3],controls.visibility[0],airOptics??[0,0,0,0],uFogFrame??[0,0,0,0]);}
      finally{gl.disable(gl.BLEND);gl.bindVertexArray(null);}
    },
    draw(budget,dims,crop,airOptics,uFogFrame) {
    if(crop || !active)return;
    // Pulse only on scheduled environment frames. While the water reuses
    // a previous scene, its direct and indirect light must remain paired.
    if(stats.beaconCount) {
      const gain=beaconGain(budget,diagnostic?.mode);
      if(gain!==stats.beaconGain) {
        energy.pulse(controls.visibility[0],gain);
        controls.visibility[1]=stats.beaconGain=receipt.beaconGain=gain;
      }
    }
    gl.bindVertexArray(vao);
    gl.activeTexture(gl.TEXTURE0+15);
    gl.bindTexture(tx,texture);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE,gl.ONE_MINUS_SRC_ALPHA,gl.ZERO,gl.ONE);
    try{
      controls.airOptics=airOptics??[0,0,0,0];
      controls.uFogFrame=uFogFrame??[0,0,0,0];
      sprites(controls,0,false,count);
    }
    finally{gl.disable(gl.BLEND);gl.bindVertexArray(null);}
  }};
}

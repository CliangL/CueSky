import { digest, MAP_LIMIT, PIXEL_LIMIT } from "./maps.js";
export const roles = ["optics", "plane", "zones", "transfer"];
export const unit = (x, min = 0, max = 1) =>
  Number.isFinite(x) && x >= min && x <= max;
const rect = (v) =>
  Array.isArray(v) &&
  v.length === 4 &&
  v.every((x) => unit(x)) &&
  v[2] > v[0] &&
  v[3] > v[1];
const normal = (v) =>
  Array.isArray(v) &&
  v.length === 3 &&
  v.every((x) => unit(x, -1, 1)) &&
  Math.abs(Math.hypot(...v) - 1) < 0.001;
export function checkGeometry(g) {
  const { glazing: a, facade: b, floor: f, weave: w } = g;
  if (
    ![g.window, g.sky, g.ceiling, g.roomFloor].every(rect) ||
    ![a, b].every(
      (x) =>
        unit(x.ior, 1, 2.333) &&
        unit(x.thickness, 0, 1) &&
        unit(x.distance, 0.1, 1e5),
    ) ||
    !normal(a.normal) ||
    !normal(f.normal) ||
    !unit(f.line, 0.501, 0.999) ||
    !unit(f.roughness) ||
    !unit(f.coat) ||
    !unit(a.roughness) ||
    !unit(w.sheen) ||
    !unit(w.roughness) ||
    [w.tint, w.sheenColor, w.textileColor].some(
      (c) =>
        c !== undefined && (!Number.isSafeInteger(c) || !unit(c, 0, 0xffffff)),
    )
  )
    throw Error("Invalid projected surface geometry");
}
// The optional envelope is part of the authenticated season document. No
// paths, execution parameters, camera overrides or display images are accepted.
const bindings=new WeakMap();
function keys(o,required,optional=[]){
  if(!o || typeof o!=="object" || Array.isArray(o) ||
     required.some(k=>!Object.hasOwn(o,k)) ||
     Object.keys(o).some(k=>!required.includes(k) && !optional.includes(k)))
    throw Error("Invalid surface fields");
}
function check(v){if(!v)throw Error("Invalid surface registration");}
export function surfaceBinding(binding,map,spec) {
  return !!binding && bindings.get(binding)===spec && binding.seasonId===map.seasonId &&
    binding.source===map.hash && binding.revision===map.revision;
}
export function bindSurfaces(data,map,seasonId){
  keys(data,["v","source","revision","seasonId","lens","geometry","calibration","maps"]);
  const {v,source,revision,lens,geometry:g,calibration:c,maps}=data;
  const {width,height,resources:r}=map;
  check(v===1 && source===map.hash && digest.test(source) && revision===map.revision &&
    digest.test(revision) && digest.test(seasonId) && seasonId===map.seasonId && seasonId===data.seasonId &&
    map.manifest?.version===2 && map.manifest.capabilities.materials && map.manifest.capabilities.window &&
    r?.camera && width*height<=PIXEL_LIMIT && !r.maps?.optics && !r.maps?.winter);
  keys(lens,["bearing","fov","horizon"]);
  check(Object.keys(lens).every(k=>Number.isFinite(lens[k]) && lens[k]===r.camera[k]));
  keys(g,["glazing","facade","floor","weave","window","sky","roomFloor","ceiling"]);
  keys(g.glazing,["normal","distance","ior","thickness","roughness"]);
  keys(g.facade,["ior","thickness","distance"]);
  keys(g.floor,["normal","line","roughness","coat"]);
  keys(g.weave,["sheen","roughness"],["tint","sheenColor","textileColor"]);
  checkGeometry(g);
  keys(c,["kind"],["guide","sky","ratios","skylineV1"]);
  // A revised skyline may only run with the matching neutral plate.
  if(c.skylineV1!==undefined)
    check(typeof c.skylineV1==="string" && digest.test(c.skylineV1) &&
      c.skylineV1===r.maps?.albedo?.hash && c.sky && c.ratios);
  check(c.kind==="daylight-proxy" && (c.guide===undefined || c.guide==="static-sqrt-y-v1"));
  const colour=a=>Array.isArray(a) && a.length===3 && a.every(n=>unit(n,0,2));
  if(c.sky!==undefined){
    keys(c.sky,["input","target","scale","beam"]);
    check(unit(c.sky.beam,0,2) && [c.sky.input,c.sky.target,c.sky.scale].every(colour));
  }
  if(c.ratios!==undefined){
    keys(c.ratios,["structure","glazing","rock","canopy"]);
    check(Object.values(c.ratios).every(colour));
  }
  keys(maps,roles,["room","behind","return"]);
  const files={},context={},textures={};
  let total=0;
  for(const [role,item] of Object.entries(maps)){
    keys(item,["hash","bytes","width","height","encoding","raw"],
      role==="behind"?["blocks"]:role==="return"?["floorY"]:[]);
    const {hash,bytes,width:w,height:h,encoding,raw}=item;
    check([hash,raw].every(h=>typeof h==="string" && digest.test(h)) &&
      [bytes,w,h].every(Number.isSafeInteger) && bytes>=57 && bytes<=MAP_LIMIT &&
      w>0 && h>0 && w<=width && h<=height && encoding==="RGBA8" &&
      (total+=w*h*4)<=192*1024**2);
    textures[role]={hash,bytes,width:w,height:h,encoding};
    if(roles.includes(role)){
      check(w===width && h===height);
      files[role]=raw;
      continue;
    }
    const file=context[role]={width:w,height:h,bytes:w*h*4,sha256:raw};
    if(role==="room")check(w<=1024 && h<=1024);
    if(role==="behind"){
      const b=item.blocks;
      check(Array.isArray(b) && b.length && w%32===0 && h%32===0 && b.length<=w*h/1024 &&
        b.every((k,i)=>Number.isSafeInteger(k) && k>=0 && k<Math.ceil(width/32)*Math.ceil(height/32) && (!i || b[i-1]<k)));
      file.blocks=b;
    }
    if(role==="return"){
      check(maps.room && w>=2 && w<=1024 && h>=4 && h<=2048 && !(h%2) && unit(item.floorY,0,1) && item.floorY>0);
      Object.assign(file,{kind:"inferred",encoding:"window-pair-sqrt-v1",purpose:"reflection-only",floorY:item.floorY,lens});
    }
  }
  const spec={version:1,source,revision,files,geometry:g,calibration:c,width,height};
  if(Object.keys(context).length)
    spec.context={version:1,source,revision,inputs:files,files:context};
  const binding=Object.freeze({seasonId,source,revision});
  bindings.set(binding,spec);
  return {spec,binding,textures};
}

// Registered seasonal photographs can share a camera, calibrated river
// geometry and display LUTs. Each layer still supplies its own water colour.
export function bindFinish(data, map, pack) {
  keys(data, ["v","source","revision","seasonId","riverRaw","grade","planes"]);
  const {source,revision,seasonId,grade:g,planes,riverRaw}=data;
  const {width,height}=map;
  const base=pack.layers.find(layer=>layer.id===pack.defaultPhoto);
  check(data.v===1 && [source,revision,seasonId,riverRaw].every(h=>typeof h==="string" && digest.test(h)) &&
    source===map.hash && revision===map.revision && seasonId===map.seasonId &&
    source===pack.source && revision===pack.revision && width===pack.width && height===pack.height &&
    map.windowWeather && map.manifest.capabilities.river && pack.riverOptics &&
    base?.structure==="fixed" && base.source===source && base.photo.hash===map.resources.maps.albedo.hash &&
    base.aux.riverOptics?.width===width);
  keys(g,["source","revision","version","width","height","files","space","size","x","y","w","h","input"]);
  check(g.version===1 && g.source===source && g.revision===revision && g.width===width &&
    g.height===height && g.space==="srgb" && g.size===33 && typeof g.input==="string" && digest.test(g.input) &&
    [g.x,g.y,g.w,g.h].every(Number.isSafeInteger) && g.x>=0 && g.y>=0 && g.w>0 && g.h>0 &&
    g.x+g.w<=width && g.y+g.h<=height);
  const names=["mask","day","lowSun"];
  keys(planes,names);
  keys(g.files,names);
  for(const k of names){
    const p=planes[k];
    keys(p,["texture","length","raw"]);
    const t=p.texture;
    keys(t,["hash","bytes","width","height","encoding"]);
    check([p.raw,t.hash].every(h=>typeof h==="string" && digest.test(h)) &&
      p.raw===g.files[k] && p.length===(k==="mask"?g.w*g.h:g.size**3*4) &&
      t.encoding==="RGBA8" && Number.isSafeInteger(t.bytes) && t.bytes>=57 && t.bytes<=MAP_LIMIT &&
      Number.isSafeInteger(t.width) && t.width>0 && t.width<=4096 &&
      t.height===Math.ceil(p.length/(4*t.width)) && t.height<=4096);
  }
  return base.aux.riverOptics;
}

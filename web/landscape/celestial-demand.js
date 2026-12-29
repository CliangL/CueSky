import { residence } from "./demand.js";

export function skyNeeds(alt, lead=0) {
  return { dusk: !Number.isFinite(alt) || (alt > -10-lead && alt < 15+lead),
    night: !Number.isFinite(alt) || alt < -3.4+lead };
}

const tables=()=>import("./sky-tables.js");
async function survey() {
  const {nightSky,galaxyUrl}=await import("./stars.js");
  const galaxy=new Image();
  galaxy.src=galaxyUrl;
  await galaxy.decode();
  return {nightSky,galaxy};
}
export async function prepareSky(demand,visible) {
  if(!visible)return;
  const {dusk,night}=skyNeeds(demand?.climate?.sun?.alt,demand?.budget.lookAhead);
  const [sun,stars]=await Promise.all([
    dusk && (!demand || demand.flags.daySky && !demand.render.fallback) && tables().catch(()=>null),
    night && (!demand || demand.flags.nightSurvey) && survey().catch(()=>null),
  ]);
  return {sun,stars};
}

// A night pass can enter an already linked landscape. Own its GL objects
// separately from the persistent sky targets and the reserved sampler slot.
export function celestial({gl,own,scope,dispose,demand,initial,directional,replace}) {
  const options={wake:demand?.wake,idleMs:demand?.budget.idleMs};
  const neutral=directional && own("Buffer");
  function reset(){
    for(const i of [0,1])gl.bindBufferBase(gl.UNIFORM_BUFFER,i,neutral);
    gl.bindBuffer(gl.UNIFORM_BUFFER,null);
  }
  if(neutral){
    gl.bindBuffer(gl.UNIFORM_BUFFER,neutral);
    gl.bufferData(gl.UNIFORM_BUFFER,16384,gl.STATIC_DRAW);
    reset();
  }
  function installSun(m){
    try{return scope(allocate=>({
      sky:m.skyBlock(gl,allocate),ground:m.groundBlock(gl,allocate),projection:m.projection
    }));}catch(err){reset();throw err;}
  }
  function installStars({nightSky,galaxy}){
    const renderer=scope((allocate,link)=>nightSky(gl,allocate,link));
    try{replace(galaxy);return renderer;}catch(err){renderer.close();throw err;}
  }
  const sun=directional && residence({...options,load:tables,install:installSun,
    release(r){reset();r.close();}});
  const night=(!demand || demand.flags.nightSurvey) && residence({...options,load:survey,
    install:installStars,release(r){r.close();replace(null);}});
  if(sun)dispose.push(sun.close);
  if(night)dispose.push(night.close);
  if(initial?.sun && sun)sun.stage(initial.sun);
  if(initial?.stars && night)night.stage(initial.stars);
  initial=null;
  let lastSun,lastStars;
  return (climate,visible)=>{
    const alt=climate.sun.alt;
    const need=skyNeeds(alt,demand?.budget.lookAhead);
    const s=sun && sun.tick(visible && need.dusk)?.value;
    const stars=night && night.tick(visible && need.night)?.value;
    const changed=s!==lastSun || stars!==lastStars;
    lastSun=s;lastStars=stars;
    if(demand){
      demand.status.dusk=sun?.state || "off";
      demand.status.stars=night?.state || "off";
    }
    const sky=s?.sky?.(alt,visible);
    const amount=sky?.amount ?? 0;
    const ground=s?.ground?.(alt,climate.skyRangeKm,amount>0);
    return {stars:stars || undefined,changed,amount,uniforms:directional?{
      duskState:[amount,0,1,ground?.weight??0],
      duskProjection:s?.projection ?? [6360,1,1,1],
      duskMeter:[...(sky?.meter??[1,1,1]).slice(0,3),ground?.exposure??0],
    }:{}};
  };
}

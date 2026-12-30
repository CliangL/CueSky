import { residence } from "./demand.js";
const wanted=(climate,lead)=>!climate?.sun || climate.sun.alt<9.2+lead;
async function load(data,signal){
  const m=await import("./city-lights.js");
  signal?.throwIfAborted();
  return {factory:m.lightPass,table:await m.readLights(data,signal)};
}
export async function prepareLights(demand,signal){
  if(!demand?.flags.cityLights || !demand.lights)return null;
  // Only scenes with a verified v2 catalogue consult a civil schedule.
  // Daytime vehicle shadows do not need the night atlas or lighting pass.
  const sample=demand.lights.descriptor?.version===2
    ? (await import("./city-schedule.js")).createCitySchedule() : null;
  let dayTraffic;
  const roads=demand.lights.trails?.roads;
  if(sample&&!demand.lights.diagnostic&&Array.isArray(roads)&&roads.some(r=>r?.daylight)){
    try{
      const {prepareDayTraffic}=await import("./road-pass.js");
      dayTraffic=prepareDayTraffic(demand.lights);
    }catch(error){console.warn("Daytime road unavailable",error);}
  }
  signal?.throwIfAborted();
  const lead=demand.budget.lookAhead;
  const forced=demand.lights.diagnostic?.mode==="peak";
  const ready=sample?forced||sample(demand,lead).wanted:wanted(demand.climate,lead);
  return {source:demand.lights,sample,forced,dayTraffic,initial:ready
    ? await load(demand.lights,signal).catch(()=>null) : null};
}
export function citySlot(gl,scope,dispose,demand,input){
  if(!input)return;
  const day=input.dayTraffic&&scope((own,link)=>input.dayTraffic(gl,own,link));
  if(day)dispose.push(day.close);
  const slot=residence({load:signal=>load(input.source,signal),wake:demand.wake,
    idleMs:demand.budget.idleMs,install:({factory,table})=>scope((own,link)=>{
      if(day&&table.trails)table.trails.flow=day.value.flow;
      return (table.factory??factory)(gl,own,link,table);
    }),
    release:renderer=>renderer.close()});
  if(input.initial)slot.stage(input.initial);
  input.initial=null;
  dispose.push(slot.close);
  let current;
  return {
    update(budget,hasColumn){
      const state=input.sample?.(budget,demand.budget.lookAhead);
      const enabled=state ? input.forced||state.wanted : wanted(budget.climate,demand.budget.lookAhead);
      const next=slot.tick(enabled)?.value;
      if(state){
        demand.status.lightPhase=state.phase;
        demand.status.lightZone=budget.cityClock?.zone??null;
        demand.status.lightReason=state.reason;
        if(!next) {
          demand.status.lit=0;
          demand.status.litByRole=[0,0,0,0,0,0,0,0];
          demand.status.litSignature=0;
          delete demand.status.beaconCount;
          delete demand.status.beaconGain;
          delete demand.status.roadLights;
          delete demand.status.deckLights;
          delete demand.status.roadReflections;
        }
      }
      const changed=current!==next;
      current=next;
      demand.status.city=slot.state;
      demand.status.emitters=current?.count??0;
      const altered=current?.update?.(budget,state,demand.status,hasColumn);
      demand.cityField=current?.field??null;
      return altered||changed;
    },
    get dayBounds(){return day?.value.bounds;},
    get roadBounds(){return current?.roadBounds;},
    traffic(budget,airOptics,uFogFrame){
      if(day){
        demand.status.dayVehicles=0;
        day.value.render(budget,demand.status,airOptics,uFogFrame);
      }
      current?.traffic?.(budget,airOptics,uFogFrame);
    },
    draw(budget,dims,crop,airOptics,uFogFrame){
      current?.draw(budget,dims,crop,airOptics,uFogFrame);
    },
  };
}

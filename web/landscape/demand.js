// Same data-only decision in the offline inspector and in the live scene.
// A capability describes an eligible route, not a command in a scene file.
import { mobileViewport } from "./plan.js";
import { renderPlan } from "./render-features.js";

export const demandRules = Object.freeze([
  {id:"sky",systems:["light","celestial","valley"],when:["visible-sky"],resources:["twilight"],fallback:"analytic-sky",flag:"daySky",version:1},
  {id:"stars",systems:["stars"],when:["visible-sky"],resources:["catalogue","galaxy"],fallback:"sky-only",flag:"nightSurvey",version:1},
  {id:"clouds",systems:["clouds","valley"],when:["visible-sky","cloud-profile"],resources:["volume"],fallback:"cloud-plate",flag:"cloudVolume",version:1},
  {id:"weather",systems:["precipitation","glass","wind"],when:["exposed"],resources:["particles"],fallback:"still",flag:"rainSnow",version:1},
  {id:"winter",systems:["winter","ice"],when:["winter-map"],resources:["winter"],fallback:"legacy-ice",flag:"winterAtlas",version:1},
  {id:"river",systems:["river","water"],when:["river-map"],resources:["river-bank","river-pass"],fallback:"base-water",flag:"riverChannel",version:1},
  {id:"season",systems:["season","leaves"],when:["season-group"],resources:["selected-layer"],fallback:"last-layer",flag:"seasonLayers",version:1},
  {id:"smoke",systems:["smoke"],when:["emitter"],resources:["plumes"],fallback:"none",flag:"smokePlumes",version:1},
  {id:"emitters",systems:["light"],when:["light-catalog"],resources:["sources"],fallback:"unlit",flag:"cityLights",version:1},
  {id:"optics",systems:["glass","light"],when:["verified-optics"],resources:["materials"],fallback:"photo",flag:"roomOptics",version:1},
]);
for (const r of demandRules) {
  for (const list of [r.systems,r.when,r.resources]) Object.freeze(list);
  Object.freeze(r);
}

// Preserve native image dimensions. Budget transient residency and speculative
// work, not the quality or the scientific meaning of the source.
export function deviceBudget({deviceMemory,hardwareConcurrency,connection}={}, mobile=mobileViewport()) {
  const modest=(deviceMemory>0 && deviceMemory<=4) ||
    (hardwareConcurrency>0 && hardwareConcurrency<=4) || !!connection?.saveData;
  // Drop optional maps sooner on touch devices, especially where the
  // browser does not expose a memory estimate. Keep active layers intact.
  return Object.freeze({
    idleMs: modest || mobile ? 8000 : 45000,
    lookAhead: modest ? 0 : mobile ? 1 : 2,
    parallel: modest || (mobile && !deviceMemory) ? 1 : 2,
    modest,
  });
}

export function demandPlan(map, {visible=true,season=!!map?.seasonId,surfaces=false,
    room=false,lights=false,budget=deviceBudget(),fallback=false,lighting=true}={}) {
  const {manifest,resources}=map??{}, c=manifest?.capabilities??{};
  const base=renderPlan(map,{visible,surfaces,room,fallback,lighting});
  const allowed=base.compatible && !map.sceneIssue;
  const facts={
    "visible-sky":!!(visible && c.sky),
    "cloud-profile":c.clouds!==false && !!resources?.clouds,
    exposed:map?.type!=="interior" || !!c.window,
    "winter-map":manifest?.version===1 && !!resources?.maps?.winter,
    "river-map":!!(c.river && c.water && resources?.maps?.river),
    "season-group":!!season && manifest?.version===2,
    emitter:!!(c.smoke && map?.smoke?.points?.some(p=>p.strength>0)),
    "light-catalog":!!(lights && !fallback && manifest?.version===2),
    "verified-optics":!!(surfaces && c.window && base.flags.surfaceLight),
  };
  const flags={},active=[],skipped=[];
  for (const rule of demandRules) {
    const on=allowed && rule.when.every(k=>facts[k]);
    flags[rule.flag]=on;
    (on?active:skipped).push(rule.id);
  }
  return {active,skipped,missing:base.missing,flags,budget,render:base};
}

// Async work belongs to one scene / context. Prepare without touching GL;
// install synchronously at a frame boundary. Late completions cannot revive
// retired owners. ESM source is browser cached, decoded resources are owned.
export function residence({load,install,release,wake,discard,initial,now=()=>performance.now(),idleMs=45000}) {
  let pending,staged,resident=initial,closed=false,used=initial?now():-Infinity,retry=0,faults=0;
  initial=undefined;
  const failure=()=>{retry=now()+Math.min(60000,1000*2**Math.min(6,faults++));wake?.();};
  function evict(){
    pending?.abort();
    pending=undefined;
    if(staged) discard?.(staged);
    staged=undefined;
    if(resident) release(resident);
    resident=undefined;
  }
  function tick(wanted){
    if(closed)return;
    const t=now();
    if(!wanted){
      if(t-used>=idleMs)evict();
      return;
    }
    used=t;
    if(staged){
      const item=staged;
      staged=undefined;
      try {resident=install(item);faults=0;}
      catch {discard?.(item);failure();}
    }
    if(!resident && !pending && t>=retry){
      const task=pending=new AbortController();
      Promise.resolve().then(()=>load(task.signal)).then(data=>{
        if(task!==pending || closed){discard?.(data);return;}
        pending=undefined;
        if(!data){failure();return;}
        staged=data;
        wake?.();
      },()=>{if(task===pending){pending=undefined;failure();}});
    }
    return resident;
  }
  return {tick,evict,stage(item){if(!closed && !pending && !resident && !staged)staged=item;else discard?.(item);},close(){closed=true;evict();},get state(){
    return closed?"closed":resident?"resident":pending?"loading":staged?"staged":retry>now()?"retry":"idle";
  }};
}

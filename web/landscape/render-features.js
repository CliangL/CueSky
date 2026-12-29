// Shared by the player, package inspection and the authoring workbench.
// A package supplies validated data only. It never supplies rules or code.
import { requiredMaps } from "../../sky/maps.js";

const entries = [
  // id, affected systems, applicability, required data, projected graph flag
  ["directional-sky", ["clouds","light"], ["sky"], [], "directionalDusk"],
  ["distance-haze", ["light","valley"], ["sky","photo","base-air"], ["range"], "distanceHaze"],
  ["water-light", ["water"], ["water","sky"], ["directional-sky"], "waterLight"],
  ["river-light", ["river"], ["river"], ["river-map","water-light"], "riverLight"],
  ["surface-light", ["light","glass"], ["photo","receiver"], ["planes"], "surfaceLight"],
  ["window-return", ["glass","light"], ["photo","window"], ["surface-light","room"], "windowReturn"],
];

export const renderFeatures = Object.freeze(entries.map(([id, systems, when, requires, flag]) =>
  Object.freeze({id, systems:Object.freeze(systems), when:Object.freeze(when),
    requires:Object.freeze(requires), flag, version:1})));

export function renderPlan(map, {visible=true, lighting=true, surfaces=false, room=false, fallback=false}={}) {
  const {resources:r,manifest:m}=map??{};
  const c=m?.capabilities;
  const maps=r?.maps;
  const compatible=!!(map?.native && !map.sceneIssue && [1,2].includes(m?.version) &&
    c?.materials && r?.version===2 && requiredMaps.every(k=>maps?.[k]));
  const photo=compatible && m.version===2;
  const present=new Set();
  const facts={
    photo, sky:c?.sky && visible, water:c?.water, river:c?.river,
    window:c?.window, receiver:c?.window || surfaces,
    "river-map":maps?.river,
    range:photo, "base-air":!surfaces,
    planes:photo && lighting && surfaces,
    room:room && surfaces,
  };
  for(const [k,v] of Object.entries(facts))if(v)present.add(k);
  const flags={}, active=[], missing=[], skipped=[];
  for(const rule of renderFeatures){
    const enabled=compatible && !fallback && rule.when.every(k=>present.has(k));
    const needs=rule.requires.filter(k=>!present.has(k));
    flags[rule.flag]=enabled && !needs.length;
    if(!enabled)skipped.push(rule.id);
    else if(needs.length)missing.push({id:rule.id,needs});
    else {active.push(rule.id);present.add(rule.id);}
  }
  return {flags,active,missing,skipped,compatible,fallback};
}

// Use a separate graph instance for each selected scene and context. The
// shared loader and source maps must never be mutated by an optional pass.
export function selectGraph(graph, map, options) {
  const plan=renderPlan(map,options);
  const flags={...plan.flags};
  flags.distanceHaze &&= !!graph.photoSky;
  return {plan,graph:{...graph,...flags}};
}

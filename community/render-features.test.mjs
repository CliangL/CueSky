import test from "node:test";
import assert from "node:assert/strict";
import { requiredMaps } from "../sky/maps.js";
import { bindSurfaces, surfaceBinding, roles, bindFinish } from "../sky/surface-contract.js";
import { renderFeatures, renderPlan, selectGraph } from "../web/landscape/render-features.js";
import { weatherProfile } from "../web/weatherProfile.js";
import { rainContacts, rainWater } from "../web/rainContacts.js";

const digest = n => String(n).repeat(64);
function fixture(version=2, capabilities={}) {
  return {
    hash:digest(1), revision:digest(2), seasonId:digest(3), native:true, width:64, height:32,
    resources:{version:2, camera:{bearing:12,fov:70,horizon:.4},
      maps:Object.fromEntries(requiredMaps.map(k=>[k,{}]))},
    manifest:{version,capabilities:{materials:true, sky:true, water:true, ...capabilities}}
  };
}
test("only applicable systems inherit and original packets stay unchanged",()=>{
  const first=fixture(1);
  assert.deepEqual(renderPlan(first).active,["directional-sky","water-light"]);
  const second=fixture(2,{river:true});
  assert.deepEqual(renderPlan(second).missing,[{id:"river-light",needs:["river-map"]}]);
  second.resources.maps.river={};
  const graph=Object.freeze({photoSky:true});
  const choice=selectGraph(graph,second);
  assert.deepEqual(choice.plan.active,["directional-sky","distance-haze","water-light","river-light"]);
  assert.equal(choice.graph.riverLight,true);
  assert.equal(graph.riverLight,undefined);
  for(const opts of [{fallback:true},{visible:false}])
    assert.deepEqual(renderPlan(second,opts).active,[]);
  delete second.resources.maps.depth;
  assert.equal(renderPlan(second).compatible,false);
  assert.equal(renderPlan(fixture(3)).compatible,false);
  assert.equal(new Set(renderFeatures.map(x=>x.id)).size,renderFeatures.length);
});
test("optional materials require registered input and never double haze",()=>{
  const map=fixture(2,{window:true});
  assert.deepEqual(renderPlan(map).missing.map(x=>x.id),["surface-light","window-return"]);
  const result=renderPlan(map,{surfaces:true,room:true});
  assert.deepEqual(result.missing,[]);
  assert.ok(result.flags.surfaceLight && result.flags.windowReturn && !result.flags.distanceHaze);
  assert.equal(renderPlan(map,{surfaces:true,room:false}).flags.windowReturn,false);
});
test("only the authenticated matching optional group can bind to its season",()=>{
  const map=fixture(2,{window:true});
  const pane={distance:2,ior:1.5,thickness:.01}, rect=[0,0,1,1];
  const data={v:1,source:map.hash,revision:map.revision,seasonId:map.seasonId,
    lens:{...map.resources.camera}, calibration:{kind:"daylight-proxy"},
    geometry:{glazing:{...pane,roughness:.1,normal:[0,0,1]},facade:pane,
      floor:{line:.8,roughness:.2,coat:.2,normal:[0,1,0]},weave:{sheen:.4,roughness:.3},
      window:rect,ceiling:rect,sky:rect,roomFloor:rect},
    maps:Object.fromEntries(roles.map((k,i)=>[k,{hash:digest(4+i),raw:digest(8),
      width:64,height:32,bytes:200,encoding:"RGBA8"}]))};
  const {spec,binding}=bindSurfaces(data,map,map.seasonId);
  assert.ok(surfaceBinding(binding,map,spec));
  assert.equal(surfaceBinding({...binding},map,spec),false);
  assert.equal(surfaceBinding(binding,map,{...spec}),false);
  // Reusing last season's albedo with a refreshed depth map is unsafe.
  const skyline=structuredClone(data), white=[1,1,1];
  map.resources.maps.albedo.hash=digest(7);
  Object.assign(skyline.calibration,{
    skylineV1:digest(7),
    sky:{input:white,target:white,scale:white,beam:1},
    ratios:{structure:white,glazing:white,rock:white,canopy:white}
  });
  assert.equal(bindSurfaces(skyline,map,map.seasonId).spec.calibration.skylineV1,digest(7));
  for(const change of [a=>a.skylineV1=digest(9),a=>delete a.sky,a=>delete a.ratios,a=>a.skylineV1=null]){
    const copy=structuredClone(skyline);
    change(copy.calibration);
    assert.throws(()=>bindSurfaces(copy,map,map.seasonId));
  }
  for(const change of [a=>a.v++,a=>a.lens.bearing++,a=>a.source=digest(2),
    a=>a.seasonId=digest(5),a=>a.maps.plane.path="/bad",a=>a.maps.optics.width++,
    a=>a.calibration.extra=1,a=>delete a.maps.zones,a=>a.maps.transfer.raw="bad"]){
    const copy=structuredClone(data);
    change(copy);
    assert.throws(()=>bindSurfaces(copy,map,map.seasonId));
  }
});

test("calibrated season binds only to the original plate, atlas, mask and two LUTs",()=>{
  const map=fixture(2,{river:true,window:true});
  map.windowWeather={};
  map.resources.maps.albedo.hash=digest(5);
  const {hash:source,revision,seasonId,width,height}=map;
  const pack={source,revision,width,height,defaultPhoto:"base",riverOptics:{spans:1},
    layers:[{id:"base",structure:"fixed",source,photo:{hash:digest(5)},aux:{riverOptics:{width}}}]};
  const files={day:digest(6),lowSun:digest(7),mask:digest(8)};
  const data={v:1,source,revision,seasonId,riverRaw:digest(4),planes:{},
    grade:{source,revision,width,height,version:1,space:"srgb",size:33,x:0,y:0,w:50,h:20,input:digest(9),files}};
  for(const [role,raw] of Object.entries(files)){
    const length=role==="mask"?1000:33**3*4;
    data.planes[role]={length,raw,texture:{hash:digest(0),width:128,height:Math.ceil(length/512),encoding:"RGBA8",bytes:90}};
  }
  assert.equal(bindFinish(data,map,pack),pack.layers[0].aux.riverOptics);
  for(const change of [d=>d.v++,d=>d.source=digest(9),d=>d.seasonId=digest(8),
    d=>d.grade.revision=digest(9),d=>d.grade.w=100,d=>d.grade.files.day=digest(0),
    d=>d.planes.mask.texture.height++,d=>d.planes.day.length--,d=>d.grade.url="/bad",
    d=>delete d.planes.lowSun,d=>d.planes.mask.texture.encoding="RGB8",d=>d.riverRaw="bad"]){
    const copy=structuredClone(data);
    change(copy);
    assert.throws(()=>bindFinish(copy,map,pack));
  }
  for(const change of [p=>delete p.riverOptics,p=>p.layers[0].photo.hash=digest(1),
    p=>p.layers[0].aux.riverOptics.width++,p=>p.layers[0].source=digest(0),p=>p.width++]){
    const copy=structuredClone(pack);
    change(copy);
    assert.throws(()=>bindFinish(data,map,copy));
  }
});

test("rain contacts vary with rainfall at fixed mass and wind without moving existing hits", () => {
  for (const waterType of ["lake", "river"]) {
    const map = { v: 1, waterType, width: 1600, height: 900, cols: 160, rows: 90,
      regions: { water: [7200, 7200] }, resources: { version: 2, maps: { river: {} } } };
    const contacts = rainContacts(map, 1600, 900, 0, () => 0.5);
    const hits = [0.12, 0.6, 3, 9, 18].map((rain) => {
      const profile = weatherProfile({}, { mode: "下雨", rain, interval: 3600, weather_code: 65 });
      contacts.begin(profile, { measuredRiver: true, ice: 0, speed: 9 }, {}, 10, 1);
      return contacts.strike(760, 802, 600, 0, 1/60, 800, 0.8);
    });
    for (let i = 1; i < hits.length; i++) {
      const a = hits[i-1], b = hits[i];
      assert.ok(b.rx > a.rx && b.life > a.life && b.strength > a.strength);
      assert.ok(b.rx <= 42 && b.life <= 0.61);
    }
    assert.ok(hits[3].rx > 1.35 * hits[1].rx);
    const initial = hits[0].rx;
    contacts.begin({ surfaceRain: 1 }, { measuredRiver: true, ice: 0, speed: 9 }, {}, 10.05, 1);
    const events = contacts.impulses();
    assert.equal(events[4 * (6 * Math.floor(12 * 760 / 1600) + 4) + 3], Math.fround(initial));
  }
});

test("rain uses camera height and the full plate, even for a cropped strip of water", () => {
  const map = {
    v: 1, native: true, type: "interior", waterType: "river",
    width: 1600, height: 900, cols: 160, rows: 90, regions: { water: [160 * 48, 160 * 19] },
    hash: "a".repeat(64), revision: "b".repeat(64),
    manifest: { version: 2, capabilities: { window: true } },
    resources: { version: 2, camera: { bearing: 135, horizon: 0.5 }, maps: { river: {} } },
  };
  const near = rainWater(map, 1600, 900, 0);
  const crop = rainWater(map, 420, 900, 0);
  assert.equal(near.depth(630), crop.depth(630));
  assert.ok(Math.abs(near.depth(630) - 0.4) < 1e-6);
  assert.ok(Math.abs(near.surfaceY(near.depth(630)) - 630) < 1e-6);
  const site = { version: 1, source: map.hash, revision: map.revision, bearing: 135,
    heightM: 80, normalDeg: 120, exposure: 1 };
  const high = { ...map, windowWeather: site };
  const far = rainWater(high, 1600, 900, 0);
  assert.ok(far.depth(630) < 0.02 && far.surfaceY(0.1) > 900);
  const contacts = rainContacts(high, 1600, 900, 0);
  contacts.begin({ surfaceRain: 1 }, { measuredRiver: true }, {}, 0, 1);
  assert.equal(contacts.strike(420, 632, 600, 0, 1/60, 630, 1), null);
  const stale = { ...high, windowWeather: { ...site, revision: "c".repeat(64) } };
  assert.equal(rainWater(stale, 1600, 900, 0).depth(630), near.depth(630));
});

test("only a close heavy impact ejects high beads, bounded by shore and lifetime", () => {
  const map = { v: 1, waterType: "lake", width: 1600, height: 900, cols: 160, rows: 90,
    shore: 0.5, regions: { water: [160 * 45, 160 * 45] } };
  function peak(y, flux, age) {
    const c = rainContacts(map, 1600, 900, 0, () => 0.65);
    const profile = { surfaceRain: flux };
    c.begin(profile, { ice: 0 }, {}, 0, 1);
    assert.ok(c.strike(800, y, 600, 0.1, 1 / 60, y, 1));
    c.begin(profile, { ice: 0 }, {}, age, 1);
    let rise = 0;
    const tip = (x, y1) => { rise = Math.max(rise, y - y1); };
    c.paint({ save() {}, restore() {}, beginPath() {}, stroke() {}, moveTo: tip,
      lineTo: tip, bezierCurveTo() {}, quadraticCurveTo() {} });
    return rise;
  }
  const high = peak(840, 0.7, 0.10);
  assert.ok(high > 8 && high < 15);
  assert.ok(peak(840, 0.15, 0.1) < 5);
  assert.ok(peak(570, 0.7, 0.1) < 4);
  assert.ok(peak(885, 0.7, 0.1) < 6);
  assert.equal(peak(840, 0.7, 0.7), 0);
});

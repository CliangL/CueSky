import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as turn } from "node:timers/promises";
import { requiredMaps } from "../sky/maps.js";
import { demandRules,demandPlan,deviceBudget,residence } from "../web/landscape/demand.js";
import { skyNeeds } from "../web/landscape/celestial-demand.js";
import { requiresVolume } from "../web/landscape/cloud-demand.js";

import { receiverInset } from "../web/landscape/photo-surfaces/coverage.js";
import { weatherPacing, windowPaintTask } from "../web/weatherTiming.js";
import { lakeQueue } from "../web/landscape/lake-queue.js";
import { adapterProfile, boundedPrograms, passes, particleRatio, photoWindow, environmentBand, mobileBackdrop, mobileSceneRatio, mobileTargets, wallpaperRatio, outputSize } from "../web/landscape/plan.js";
import { motionRows } from "../web/landscape/road-backdrop.js";

test("only the affected desktop backends need the bounded shader before timing is available", () => {
  const check = (renderer, os = "Windows NT 10.0") => boundedPrograms({
    getExtension: () => renderer && {}, getParameter: () => renderer,
  }, os);
  assert.ok(check("ANGLE (Intel, Intel(R) Iris(R) Plus Graphics 655 Direct3D11)"));
  assert.ok(check("ANGLE (Intel, UHD Graphics 620 D3D11)"));
  assert.ok(check(null));
  assert.ok(!check("ANGLE (Intel, Iris Xe Graphics Direct3D11)"));
  assert.ok(!check("ANGLE (NVIDIA, NVIDIA GeForce D3D11)"));
  assert.ok(check("ANGLE (Intel, Iris Plus Graphics 655 Vulkan)"));
  assert.ok(!check(null, "Macintosh"));
});

test("economy refreshes light on edits and leaves the desktop scene native", () => {
  const full = [3840,2160];
  assert.deepEqual(mobileTargets(full,true,true,.59), {light:[1280,720], scene:full});
  const schedule = passes();
  const tick = (now, edit) => schedule({now, size:full, lightDir:[0,0,1,0],
    weather:"clear", economy:true, paired:true, quality:.59, ...edit}).environment;
  assert.ok(tick(0));
  assert.ok(!tick(35));
  assert.ok(!tick(80));
  assert.ok(tick(200));
  assert.ok(tick(201, {force:true}));
  assert.ok(tick(202, {lightDir:[1,0,0,0]}));
  assert.ok(tick(203, {lightDir:[1,0,0,0],weather:"fog"}));
});

test("heavy weather reuses light, never stale controls or lower resolution masters", () => {
  const size = [2560, 1440];
  const schedule = passes();
  const tick = (now, force = false) => schedule({now, size, lightDir:[0,0,1,0],
    weather:"storm", economy:true, constrained:true, quality:.6, force}).environment;
  assert.ok(tick(0));
  assert.ok(!tick(244));
  assert.ok(tick(245));
  assert.ok(tick(246, true));
  assert.equal(particleRatio(...size, 2, .6, false), 2);
  assert.equal(particleRatio(800, 600, 1, .6, true), 1);
  assert.equal(particleRatio(...size, 1, .6, true), Math.sqrt(1152000 / (2560 * 1440)));
  assert.deepEqual(outputSize(...size, wallpaperRatio(...size, .6, 1, false)), size);
});

test("motion rows include cropped river and traffic with upright master coordinates", () => {
  const rows = (river, lamps, crop = [0,0,1,1]) =>
    motionRows(1024, crop, [2048,1024], river, lamps);
  assert.deepEqual(rows([512,128]), [374,148]);
  assert.deepEqual(rows([512,128], {dayBounds:[10,768,40,16]}), [206,316]);
  assert.deepEqual(rows([512,128], null, [0,.25,1,.5]), [238,292]);
  assert.deepEqual(rows([0,64]), [950,74]);
  assert.deepEqual(rows([960,64]), [0,74]);
  assert.equal(rows([768,32], null, [0,0,1,.5]), null);
  assert.equal(rows([0,1024]), null);
  assert.equal(rows(null), null);
});

test("touch views cap wallpaper pixels only and retain vertical reflection coverage", () => {
  const size = (w,h,q=1) => outputSize(w,h,wallpaperRatio(w,h,q,3,true));
  assert.deepEqual(size(390,844),[780,1688]);
  assert.deepEqual(size(844,390),[1688,780]);
  assert.deepEqual(size(390,844,0.78),[585,1266]);
  assert.equal(wallpaperRatio(390,844,0.59,3,true),1.25);
  assert.equal(wallpaperRatio(390,844,1,1,true),1);
  assert.equal(wallpaperRatio(390,844,0.59,3,false),3);
  const [w,h] = size(768,896);
  assert.ok(w*h <= 2202000 && w >= 768 && h >= 896);
  const crop = [0.37,0,0.26,1];
  assert.deepEqual(environmentBand(3840,crop,82,true),[940,1960]);
  assert.deepEqual(environmentBand(3840,[0,0,0.25,1],90,true),[0,1440]);
  assert.deepEqual(environmentBand(3840,[0.75,0,0.25,1],90,true),[2400,1440]);
  assert.equal(environmentBand(3840,crop,82,false),null);
  assert.equal(environmentBand(3840,crop,45,true),null);
  assert.equal(environmentBand(3840,[0,0.1,1,0.8],90,true),null);
});

test("touch views retire idle resources sooner and limit speculative decodes", () => {
  assert.equal(deviceBudget({},true).parallel,1);
  assert.equal(deviceBudget({deviceMemory:8},true).parallel,2);
  assert.ok(deviceBudget({},true).idleMs < deviceBudget({},false).idleMs);
  assert.equal(deviceBudget({deviceMemory:2},true).lookAhead,0);
});

function scene(version,extra={}){
  return {native:true,manifest:{version,capabilities:{materials:true,sky:true,...extra}},
    resources:{version:2,maps:Object.fromEntries(requiredMaps.map(k=>[k,{}]))}};
}

test("eligibility requires registered data, not a scene label or a supplied command",()=>{
  const map=scene(2,{smoke:true,water:true,river:true,window:true});
  map.flags={smokePlumes:true,riverChannel:true};
  const original=structuredClone(map);
  assert.deepEqual(demandPlan(map).active,["sky","stars","weather"]);
  assert.deepEqual(map,original);
  map.resources.maps.river={};
  map.resources.clouds={};
  map.smoke={points:[{strength:1}]};
  map.seasonId="1";
  assert.deepEqual(demandPlan(map,{surfaces:true,room:true}).skipped,["winter","emitters"]);
  assert.equal(demandPlan(map,{lights:true}).flags.cityLights,true);
  assert.equal(demandPlan(map,{lights:true,fallback:true}).flags.cityLights,false);
  assert.equal(demandPlan(map,{surfaces:true,fallback:true}).flags.roomOptics,false);
  assert.equal(demandPlan(map,{visible:false}).flags.cloudVolume,false);
  map.sceneIssue="fault";
  assert.equal(demandPlan(map).active.length,0);
  assert.equal(new Set(demandRules.flatMap(r=>r.systems)).size,15);
});
test("legacy and seasonal snow have independent sources",()=>{
  const v1=scene(1);
  v1.resources.maps.winter={};
  assert.ok(demandPlan(v1).flags.winterAtlas);
  v1.manifest.version=2;
  assert.ok(!demandPlan(v1).flags.winterAtlas);
  assert.equal(deviceBudget({connection:{saveData:true}}).parallel,1);
  assert.ok(deviceBudget({hardwareConcurrency:4}).idleMs<deviceBudget().idleMs);
});
test("solar windows use real altitude and clear air retains valley fog",()=>{
  assert.deepEqual(skyNeeds(40),{dusk:false,night:false});
  assert.deepEqual(skyNeeds(-8),{dusk:true,night:true});
  assert.deepEqual(skyNeeds(-20),{dusk:false,night:true});
  assert.equal(skyNeeds(16,2).dusk,true);
  const c={low:0,mid:0,high:0,mist:0};
  const air={cloudLayout:[1,0,0,0],valley:[0,0]};
  assert.equal(requiresVolume(c,air),false);
  air.valley[0]=0.1;
  assert.equal(requiresVolume(c,air),true);
});
test("retired work, context recreation and bounded retry", async()=>{
  const gone=[],disposed=[];
  let time=0,count=0,finish;
  const slot=residence({now:()=>time,idleMs:10,
    load:async()=>{if(!count++)throw Error("offline");return new Promise(r=>{finish=r;});},
    install:x=>x,release:x=>disposed.push(x),discard:x=>gone.push(x)});
  slot.tick(true);slot.tick(true);await turn();
  assert.equal(slot.state,"retry");
  slot.tick(true);await turn();assert.equal(count,1);
  time=1500;slot.tick(true);await turn();
  slot.evict();finish("old");await turn();
  assert.deepEqual(gone,["old"]);
  slot.tick(true);await turn();finish("native");await turn();
  assert.equal(slot.state,"staged");assert.equal(slot.tick(true),"native");
  time+=9;slot.tick(false);assert.equal(slot.state,"resident");
  time++;slot.tick(false);slot.close();slot.close();
  assert.deepEqual(disposed,["native"]);
  assert.equal(slot.state,"closed");
});

test("no emitter table on unregistered scenes or a bright noon",async()=>{
  const {prepareLights}=await import("../web/landscape/light-demand.js");
  assert.equal(await prepareLights({flags:{cityLights:false}}),null);
  const packet=await prepareLights({flags:{cityLights:true},lights:{},budget:deviceBudget(),
    climate:{sun:{alt:40}}});
  assert.equal(packet.initial,null);
});

test("only the v2 reader consults local city time at noon", async () => {
  const {prepareLights} = await import("../web/landscape/light-demand.js");
  const demand = {
    flags: {cityLights:true}, budget:deviceBudget(), climate:{sun:{alt:70}},
    timeMs: Date.parse("2026-06-21T12:00:00+08:00"),
    cityClock: {lat:30.27, lon:120.16, zone:"Asia/Shanghai"},
  };
  for (const version of [1, 2]) {
    const packet = await prepareLights({...demand, lights:{descriptor:{version}}});
    assert.equal(packet.initial, null);
    if (version === 1) assert.equal(packet.sample, null);
    else assert.equal(packet.sample(demand, demand.budget.lookAhead).wanted, false);
  }
});

test("a registered high window brings a wet low ceiling closer without relighting the decks", async () => {
  const {cloudModel}=await import("../web/landscape/cloud-model.js");
  const {climate}=await import("../web/landscape/climate.js");
  const {cloudProfile,cloudCapabilities}=await import("../sky/cloud-profile.js");
  const camera={bearing:210,horizon:.47,fov:75,relief:.04};
  const profile=cloudCapabilities(cloudProfile({preset:"window",baseM:1250},camera),
    {active:{sky:true},window:true,interior:true});
  const wet={
    ...climate({mode:"下雨",cloud_cover:99,cloud_cover_low:96,cloud_cover_mid:40,
      cloud_cover_high:52,relative_humidity_2m:98,visibility:2800,wind_speed_10m:28,
      wind_direction_10m:180,temperature_2m:15},35,121,Date.UTC(2026,7,1,10)),
    bearing:camera.bearing,rain:.9,snowing:0,mist:0,
  };
  const frame=(heightM,weather=wet,deck=profile)=>cloudModel(deck,
    {...weather,...(heightM===undefined?{}:{windowWeather:{heightM}})},null,1);
  const base=frame(), high=frame(90), higher=frame(180);
  assert.deepEqual(base.windowCloud,[0,0,0,0]);
  for (const h of [0,-1,Infinity,NaN]) assert.deepEqual(frame(h),base);
  assert.ok(high.windowCloud[0]>.9 && high.windowCloud[2]>0);
  assert.ok(Math.abs((base.cloudLayout[1]-high.windowCloud[3])*profile.rangeM-90)<1e-6);
  assert.ok(higher.windowCloud[3]<high.windowCloud[3]);
  assert.ok(higher.windowCloud[1]>high.windowCloud[1]);
  // The camera crosses the estimated base without a clamped plateau.
  let previous = high.windowCloud;
  for (let eye = 100; eye <= 900; eye += 10) {
    const cloud = frame(eye).windowCloud;
    assert.ok(cloud[1] > previous[1] && cloud[3] < previous[3]);
    previous = cloud;
  }
  const extreme=frame(900).windowCloud;
  assert.ok(extreme[1]<.5 && extreme[3]>0);
  const {windowCloud,...rest}=high;
  assert.deepEqual({...rest,windowCloud:base.windowCloud},base);
  const clear={...wet,low:0,rain:0,mist:0,high:.22,humidity:.95};
  assert.deepEqual(frame(90,clear),frame(undefined,clear));
  const snow=frame(90,{...wet,rain:0,snowing:1});
  assert.ok(snow.windowCloud[0]>.7);
  const ridge={...profile,ridge:true};
  assert.deepEqual(frame(90,wet,ridge),frame(undefined,wet,ridge));
  assert.deepEqual(frame(90,wet,null),frame(undefined,wet,null));
});

test("closer low parcels keep the pressure wind sign and independent upper tracks", async () => {
  const {cloudMotion}=await import("../web/landscape/cloud-state.js");
  const flow=cloudMotion();
  const weather={bearing:0,windEast:2,windNorth:-1,lowWindEast:18,lowWindNorth:-6,
    midWindEast:-20,midWindNorth:8,highWindEast:28,highWindNorth:12,windowWeather:{heightM:90}};
  const {cloudDrift,cirrusDrift}=flow(weather,1);
  assert.ok(cloudDrift[0]>0 && cloudDrift[1]<0);
  assert.ok(cloudDrift[2]<0 && cloudDrift[3]>0);
  assert.ok(cirrusDrift[0]>0 && cirrusDrift[1]>0);
  const [x,y,m,n]=cloudDrift;
  flow({...weather,lowWindEast:-18,lowWindNorth:6},0);
  assert.deepEqual(cloudDrift,[x,y,m,n]);
  flow({...weather,lowWindEast:-18,lowWindNorth:6},1);
  assert.deepEqual(cloudDrift,[0,0,2*m,2*n]);
});

test("mobile lighting can shrink without moving registered traffic or shrinking desktop", () => {
  const full = [3840, 2160], half = [1920, 1080];
  assert.deepEqual(mobileTargets(full, false, true), { light: half, scene: half });
  assert.deepEqual(mobileTargets(full, true, true), { light: half, scene: full });
  assert.deepEqual(mobileTargets(full, false, false), { light: full, scene: full });
  assert.deepEqual(mobileTargets([512, 384], true, true).scene, [512, 384]);
  assert.equal(wallpaperRatio(390, 844, .59, 3, false), 3);
  assert.equal(mobileSceneRatio(390, 844, 1, true, false, 1), 1);
  for (const [w,h] of [[390,844], [768,896], [844,390]]) {
    const ratio = mobileSceneRatio(w, h, 1, false, true, 2);
    assert.ok(Math.abs(w * h * ratio * ratio - 980000) < 1);
    assert.ok(mobileSceneRatio(w, h, .78, false, true, 2) < ratio);
  }
});

test("mobile precipitation follows a 30 Hz clock and reacts to late GPU work", () => {
  for (const hz of [60, 75, 90, 120, 144]) {
    const clock = weatherPacing(() => true);
    const interval = clock.interval(false, true, 1, -Infinity, 100);
    assert.equal(interval, 1000 / 30);
    assert.equal(clock.paired, true);
    assert.equal(clock.interval(true, true, 1, -Infinity, 100), 250);
    assert.equal(clock.interval(false, true, 100, 101, 105, true), 50);
    let last = 100, frames = 0;
    for (let i = 1; i <= hz * 5; i++) {
      const now = 100 + i * 1000 / hz;
      if (!clock.due(now, last, interval)) continue;
      last = now;
      frames++;
    }
    assert.equal(frames, 150);
    assert.ok(clock.due(8000, last, interval));
    assert.ok(!clock.due(8010, 8000, interval));
    let quality = 1;
    for (let i = 0; i < 5; i++)
      quality = clock.observe(interval, interval, 1, quality, true);
    assert.equal(quality, 0.78);
  }
  assert.equal(weatherPacing().interval(false, true, 1, -Infinity, 100), 1000 / 60);
});

test("rounded display clocks do not trigger a false quality drop", () => {
  const clock = weatherPacing(() => true);
  let last = 100, frames = 0;
  for (let i = 1; i <= 2100; i++) {
    const now = Math.floor((100 + i * 16.666) * 10) / 10;
    if (!clock.due(now, last, 1000 / 30)) continue;
    assert.ok(now - last < 34);
    assert.equal(clock.observe(1000 / 30, now - last, 2, 1), 1);
    last = now;
    frames++;
  }
  assert.equal(frames, 1050);
});

test("a mobile lake queues at most two frames and never blocks", () => {
  let sequence = 0, done = false;
  const freed = [];
  const q = lakeQueue({
    TIMEOUT_EXPIRED: 0,
    fenceSync: () => ++sequence,
    flush() {},
    clientWaitSync(id, flags, wait) {
      assert.equal(wait, 0);
      return Number(done);
    },
    deleteSync: id => freed.push(id),
  }, 2);
  q.submitted();
  assert.ok(q.ready());
  q.submitted();
  assert.ok(!q.ready());
  done = true;
  assert.ok(q.ready());
  assert.deepEqual(freed, [1]);
  q.submitted();
  q.clear();
  assert.deepEqual(freed.sort(), [1, 2, 3]);
});

test("source windows preserve reflected rows, off-axis views and native coordinates", () => {
  const crop = [0.37, 0, 0.26, 1];
  assert.deepEqual(environmentBand(3840, crop, 82), [940, 1960]);
  assert.deepEqual(photoWindow(3840, 2160, crop, 82), [896, 0, 2048, 2160]);
  for (const x of [0, 0.1, 0.4, 0.74]) {
    const [left, top, width, height] = photoWindow(3840, 2160, [x, 0, .26, 1], 82);
    assert.ok(left >= 0 && left <= x * 3840);
    assert.ok(left + width >= (x + .26) * 3840 && left + width <= 3840);
    assert.equal(top, 0);
    assert.equal(height, 2160);
  }
  const wide = [0, .25, 1, .5];
  assert.equal(photoWindow(3840, 2160, wide, 82), null);
  assert.deepEqual(photoWindow(3840, 2160, wide, 82, false), [0, 384, 3840, 1408]);
  assert.equal(photoWindow(3840, 2160, crop, 42), null);
  assert.equal(photoWindow(3840, 2160, [NaN, 0, .4, 1], 82), null);
  assert.equal(photoWindow(3840, 2160, [0, 0, 1, 1], 82), null);
});

test("physical receiver columns include mirrored rays or keep the entire source", () => {
  const axis = [0, 1, 0], crop = [.37, 0, .26, 1];
  assert.equal(receiverInset(3840, crop, axis, false), 1408);
  assert.equal(receiverInset(3840, [.1, 0, .26, 1], axis, false), 320);
  assert.equal(receiverInset(3840, crop, axis, true), 0);
  assert.equal(receiverInset(3840, crop, [.1, .99, 0], false), 0);
  assert.equal(receiverInset(3840, [0, .2, 1, .6], axis, false), 0);
});

test("pressure reduces intermediate pixels, never the registered overlay or desktop", () => {
  const full = [3840, 2160];
  assert.deepEqual(mobileTargets(full, true, true, .78), { light: [1600, 900], scene: full });
  assert.deepEqual(mobileTargets(full, false, true, .59).scene, [1280, 720]);
  assert.deepEqual(mobileTargets(full, true, false, .59), { light: full, scene: full });
});

test("desktop load only scales intermediate targets and recovers after stable frames", () => {
  const full = [3840, 2160];
  const pace = weatherPacing(() => true, () => false);
  let quality = 1;
  for (const goal of [1, .78, .59]) {
    for (let i = 0; i < 5; i++) quality = pace.observe(1000/30, 60, 40, quality);
    assert.equal(quality, goal);
    assert.equal(pace.spaced, true);
  }
  for (const q of [quality, .78, 1]) {
    assert.deepEqual(outputSize(1920, 1080, wallpaperRatio(1920, 1080, q, 2, false)), full);
    assert.deepEqual(mobileTargets(full, true, true, q).scene, full);
  }
  for (const goal of [.78, 1, 1]) {
    for (let i = 0; i < 910; i++) quality = pace.observe(1000/30, 1000/30, 8, quality);
    assert.equal(quality, goal);
  }
  assert.equal(pace.spaced, false);
});

test("a 4K desktop meeting the 30 Hz budget keeps every spatial sample", () => {
  const pace = weatherPacing(() => true, () => false);
  let quality = pace.reset();
  const tick = 1000 / 30;
  for (let i=0; i<2000; i++) {
    quality = pace.observe(tick, i%2 ? 17 : 50, i%2 ? 31 : 2, quality);
    assert.equal(quality, 1);
    assert.equal(pace.spaced, false);
  }
  // A steady 24 Hz is too slow even if no individual gap exceeds 48 ms.
  for (let i=0; i<50; i++) quality = pace.observe(tick, 1000/24, 1, quality);
  assert.equal(pace.spaced, true);
  assert.ok(quality < 1);
  for (let i=0; i<3000; i++) quality = pace.observe(tick, i%2 ? 17 : 50, 3, quality);
  assert.equal(quality, 1);
  assert.equal(pace.spaced, false);
});

test("sustained pressure and recovery always run, including after a viewport reset", () => {
  const pace = weatherPacing();
  for (const modest of [false, true]) {
    let q = pace.reset(modest);
    assert.equal(q, modest ? .78 : 1);
    assert.equal(pace.spaced, modest);
    for (let i = 0; i < 50; i++) q = pace.observe(1000/30, 80, 40, q);
    assert.equal(q, .59);
    for (let i = 0; i < 900; i++) q = pace.observe(1000/30, 1000/30, 3, q);
    assert.equal(q, 1);
    assert.equal(pace.spaced, false);
  }
});

test("a private GPU keeps compiler safety without a sampling penalty", () => {
  const gpu = name => adapterProfile({getExtension:()=>name && {},getParameter:()=>name},"Windows");
  assert.equal(gpu(null), "unknown");
  assert.equal(gpu("ANGLE (NVIDIA, RTX 4080 Direct3D11)"), "standard");
  assert.equal(gpu("ANGLE (AMD, Radeon D3D11)"), "standard");
  const pace = weatherPacing();
  assert.equal(pace.reset(gpu(null)==="modest"),1);
  let q=pace.reset(gpu("ANGLE (Intel, Iris Plus 655 Direct3D11)")==="modest");
  assert.equal(q, .78);
  for(let i=0;i<760;i++) q=pace.observe(1000/30, i%150===0 ? 71 : 1000/30, 3, q);
  assert.equal(q,1);
  assert.equal(pace.spaced,false);
});

test("temporal reuse at full resolution yields immediately to weather, light or scene changes", () => {
  const schedule=passes();
  const draw=(now, extra={})=>schedule({now, size:[3840,2160], spaced:true,
    quality:1, lightDir:[0,0,1,0], weather:"clear", ...extra}).environment;
  assert.ok(draw(0));
  assert.ok(!draw(33));
  assert.ok(draw(67));
  assert.ok(draw(70, {weather:"fog"}));
  assert.ok(draw(72, {weather:"fog",lightDir:[1,0,0,0]}));
  assert.ok(draw(74,{force:true}));
});

test("mobile land detail follows the visible crop and backs off before effects", () => {
  const clock = weatherPacing(() => true);
  const desktop = weatherPacing(() => true, () => false);
  const tick = 1000 / 30;
  const ratio = () => mobileSceneRatio(390, 844, 1, clock.detailed, false, 3);
  assert.equal(ratio(), 2);
  for (let i = 0; i < 110; i++) {
    clock.observe(tick, tick, 3, 1);
    desktop.observe(tick, tick, 3, 1);
  }
  assert.equal(desktop.detailed, false);
  assert.ok(ratio() > 2.8 && ratio() <= 3);
  assert.equal(mobileSceneRatio(844, 390, 1, true, false, 3), ratio());
  assert.ok(mobileSceneRatio(390, 844, 1, true, true, 3) < ratio());
  for (let i = 0; i < 5; i++) assert.equal(clock.observe(tick, tick, 3, 1, true), 1);
  assert.equal(ratio(), 2);
  for (let i = 0; i < 150; i++) clock.observe(tick, tick, 3, 1);
  assert.equal(clock.detailed, false);
  const full = [3840, 2160], light = [1920, 1080];
  assert.deepEqual(mobileBackdrop(full, light, 900, 1800, [.375, 0, .25, 1]), [3600, 2025]);
  assert.deepEqual(mobileBackdrop(full, light, 1096, 2372, [.375, 0, .25, 1]), full);
});

test("the 4K window can present faster than 30 Hz without speeding up idle or mobile", () => {
  const pace=weatherPacing(()=>true,()=>false);
  assert.equal(pace.due(117,100,1000/30,true),true);
  assert.equal(pace.due(108,100,1000/30,true),false);
  assert.equal(pace.due(117,100,250,true),false);
  assert.equal(pace.due(117,100,1000/30,false),false);
  assert.equal(pace.due(134,100,1000/30,false),true);
});

test("optical frames keep a shallow queue before a sample, and release completed jobs", () => {
  let next = 0, done = 0;
  const deleted = [];
  const queue = lakeQueue({
    TIMEOUT_EXPIRED: 9,
    fenceSync: () => ++next,
    flush() {},
    clientWaitSync(sync, flags, timeout) {
      assert.equal(flags, 0);
      assert.equal(timeout, 0);
      return sync > done ? 9 : 1;
    },
    deleteSync: id => deleted.push(id),
  }, 2);
  assert.equal(queue.delay(16, true), 0);
  queue.submitted();
  assert.equal(queue.delay(16, false), 0);
  assert.equal(queue.delay(28, false), 0);
  assert.ok(queue.delay(28, true) > 0);
  assert.equal(queue.delay(33, true), 0);
  queue.submitted();
  assert.equal(queue.delay(32, false), Infinity);
  assert.equal(queue.delay(32, true), 6);
  done = 1;
  assert.equal(queue.delay(32, true), 6);
  assert.equal(queue.delay(38, true), 0);
  done = 2;
  assert.equal(queue.delay(16, true), 0);
  queue.submitted();
  assert.equal(queue.delay(31, true), 1);
  assert.equal(queue.delay(32, true), 0);
  queue.clear();
  assert.deepEqual(deleted, [1,2,3]);
});

test("an optical retry draws at the current clock once, never after a newer refresh or disposal", () => {
  let now = 120, wait = 3;
  const jobs = [], draws = [], cancelled = [];
  const paint = windowPaintTask((...pair) => draws.push(pair), () => wait, () => now,
    (run, delay) => jobs.push({run, delay}), id => cancelled.push(id));
  paint.submit(now, 100, 33);
  const stale = jobs[0];
  paint.submit(now = 136, 100, 33);
  assert.deepEqual(cancelled, [1]);
  wait = 0;
  stale.run();
  assert.equal(draws.length, 0);
  now += jobs[1].delay;
  jobs[1].run();
  jobs[1].run();
  assert.deepEqual(draws, [[139,33]]);
  wait = 3;
  paint.submit(156, 139, 33);
  paint.cancel();
  jobs[2].run();
  assert.equal(draws.length, 1);
  paint.submit(206, 139, 33);
  assert.deepEqual(draws[1], [206,33]);
});

test("outdoor desktop ticks retain 30 Hz on rounded clocks without catch-up bursts", () => {
  for (const rate of [60,75,90,120,144]) {
    const clock = weatherPacing();
    const step = clock.interval(false, false, 0, -Infinity, 100);
    let last = 100, ticks = 0;
    for (let i = 1; i <= rate * 10; i++) {
      const now = 100 + Math.round(i * 1000 / rate) + [0,1,-1,0][i%4];
      if (!clock.due(now, last, step)) continue;
      assert.ok(now - last > 19);
      ticks++;
      last = now;
    }
    assert.equal(ticks, 300);
    assert.equal(clock.due(11000, last, step), true);
    assert.equal(clock.due(11012, 11000, step), false);
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import { excludeTraffic, measureRoads, prepareRoads, roadFlow, trafficVolume, trailLength } from "../web/landscape/road-trails.js";
import { bankSources } from "../web/landscape/city-irradiance.js";
import { prepareRiverAtlas } from "../web/landscape/river-bank.js";

function fixture() {
  const data = {
    version: 2, source: "master", revision: "camera", raw: "lights", atlasRaw: "atlas",
    width: 320, height: 24, count: 2, atlas: { width: 320 },
  };
  const plan = {
    version: 1, source:data.source, revision:data.revision, raw:data.raw,
    atlasRaw:data.atlasRaw, width:data.width, height:data.height,
    roads: [{ path: [[0,10,2,1],[319,10,2,1]], tiles: [1], gap: 2,
      speed: 12, gain: 1, toward: -1, reflection: .4 }],
  };
  const values = Float32Array.of(0,6,320,8,0,0,8,0,0,0,0,0, 80,10,1,1,0,8,3,0,0,0,0,0);
  const pixels = new Uint8Array(320 * 9 * 4).fill(255);
  pixels[(4 * 320 + 80) * 4 + 3] = 0;
  return { plan, data, values, pixels };
}

test("road survey requires matching scene and light plates and excludes lamp-only tiles", () => {
  const { plan, data, values, pixels } = fixture();
  for (const key of ["revision", "source", "raw", "atlasRaw", "width", "height"])
    assert.throws(() => prepareRoads({ ...plan, [key]: "other" }, data, values, pixels));
  for (const tiles of [[0], [2], [3], []]) {
    plan.roads[0].tiles = tiles;
    assert.throws(() => prepareRoads(plan, data, values, pixels));
  }
});

test("a mixed plate is attenuated only on the road, and a lamp in its path is protected", () => {
  const { plan, data, values, pixels } = fixture();
  const copy = pixels.slice();
  const { adjusted, bounds: [x,y,w], mask } = prepareRoads(plan, data, values, pixels);
  assert.deepEqual(pixels, copy);
  assert.equal(mask[(10-y)*w+80-x], 0);
  assert.equal(mask[(10-y)*w+81-x], 255);
  assert.ok(adjusted[4*(4*320+81)] < pixels[4*(4*320+81)]);
  assert.equal(adjusted[4*81], pixels[4*81]);
  assert.deepEqual(adjusted.subarray(4*8*320), pixels.subarray(4*8*320));
});

test("the moving reflection slot leaves every fixed river light intact", () => {
  const { data, values, pixels } = fixture();
  const levels = Float32Array.of(.47, .76);
  const old = bankSources(data, values, pixels)(levels, .3);
  const live = bankSources(data, values, pixels, true)(levels, .3);
  const stride = data.width * 4;
  assert.ok(old.some(v => v > 0));
  assert.deepEqual(old.subarray(stride), live.subarray(3*stride));
});

test("seeded traffic pauses, runs in opposite directions and varies headway", () => {
  const { plan, data, values, pixels } = fixture();
  const survey = prepareRoads(plan, data, values, pixels);
  const flow = roadFlow(survey, 107);
  const positions = (f, t) => f.buffer.slice(0, 12*f.sample(t, 1, 1));
  const start = positions(flow, 0);
  assert.deepEqual(positions(flow, 0), start);
  assert.deepEqual(positions(roadFlow(survey, 107), 0), start);
  assert.notDeepEqual(positions(roadFlow(survey, 108), 0), start);
  const next = positions(flow, .01);
  const signs = new Set(), gaps = new Set();
  for (let i = 0; i < start.length; i += 12) {
    const dx = start[i+2];
    signs.add(dx);
    assert.equal(dx, start[i+11] === 1 ? -1 : 1);
    assert.ok((next[i]-start[i]) * dx > 0);
    if (i > 0 && dx === start[i-10]) gaps.add(Math.round(Math.abs(start[i]-start[i-12])));
  }
  assert.equal(signs.size, 2);
  assert.ok(gaps.size >= 4);
  assert.ok(trafficVolume("2026-07-22T03:00") < trafficVolume("2026-07-22T20:30") / 2);
  assert.equal(trafficVolume("2026-07-22T00:00"), trafficVolume("2026-07-22T24:00"));
});

test("daylight is opt-in, and dusk uses the same positions as night lighting", () => {
  const { plan, data, values, pixels } = fixture();
  const first = plan.roads[0];
  const plain = roadFlow(prepareRoads(plan, data, values, pixels), 99);
  assert.equal(plain.sample(0, 1, 1, true), 0);
  first.daylight = .9;
  first.beam = 1.29;
  const moving = roadFlow(prepareRoads(plan, data, values, pixels), 99);
  const n = moving.sample(0, 1, .35, true);
  assert.ok(n > 0);
  const day = moving.buffer.slice(0, n*12);
  assert.equal(n, moving.sample(0, 1, .75));
  for (let k=0;k<day.length;k+=12) {
    assert.deepEqual(day.slice(k, k+4), moving.buffer.slice(k, k+4));
    assert.equal(day[k+7], 0);
    assert.ok(moving.buffer[k+7] > 0);
  }
  for (const patch of [{beam:1.6}, {daylight:-.1}, {daylight:1.01}])
    assert.throws(() => prepareRoads({...plan,roads:[{...first,...patch}]}, data, values, pixels));
});

test("both local rush periods build denser queues without changing the speed of the clock", () => {
  const { plan, data, values, pixels } = fixture();
  const survey = prepareRoads(plan, data, values, pixels);
  function density(clock) {
    const flow = roadFlow(survey, 403);
    const level = trafficVolume("2026-07-22T"+clock);
    let total = 0;
    for (let i=0;i<2400;i++) {
      const count = flow.sample(i/10,level,1);
      if (i>=400) total += count;
      for (let k=12;k<count*12;k+=12) {
        const dx = flow.buffer[k+2];
        if (dx!==flow.buffer[k-10]) continue;
        const space = (flow.buffer[k-12]-flow.buffer[k])*dx;
        assert.ok(space>0, "no overtaking");
        // The exposed tail must end before the next car's head.
        assert.ok(flow.buffer[k-8]<space);
      }
    }
    return total/2000;
  }
  const am=density("08:00"), pm=density("18:20"), day=density("12:00");
  const evening=density("20:30"), night=density("03:00");
  assert.ok(Math.min(am,pm)>1.2*evening);
  assert.ok(evening>day && day>night*2);
  assert.ok(Math.abs(trafficVolume("2026-07-22T17:59")-trafficVolume("2026-07-22T18:00"))<.001);
});

test("a slow light has no tail, fast trails are bounded by exposure and clearance", () => {
  for (const v of [0, 3, 12, 16]) assert.equal(trailLength(v), 0);
  assert.ok(trailLength(16.01) < .001);
  assert.ok(trailLength(18) < trailLength(23));
  assert.ok(trailLength(23) < trailLength(30));
  assert.equal(trailLength(90), 5.5);
  assert.ok(trailLength(50, 3) < 3);
});

test("the actual travel in screen space determines exposure, even on a shared dusk tick", () => {
  const { plan, data, values, pixels } = fixture();
  const route = plan.roads[0];
  route.direction = 1;
  route.daylight = .8;
  route.speed = 28;
  const survey = prepareRoads(plan, data, values, pixels);
  const flow = roadFlow(survey, 321);
  const count = flow.sample(0,1,1);
  const first = flow.buffer.slice(0, count*12);
  flow.sample(.01,1,.22,true);
  assert.equal(flow.sample(.01,1,1),count);
  const frame = flow.buffer.slice(0,count*12);
  for(let k=0;k<frame.length;k+=12) {
    const dx = frame[k]-first[k];
    const expected = trailLength(dx/.01);
    assert.ok(Math.abs(expected-frame[k+4])<.002);
  }
  flow.sample(.01,1,1);
  assert.deepEqual(flow.buffer.slice(0,count*12),frame);
  route.path = [[0,10,2,.42],[319,10,2,.42]];
  const far = roadFlow(prepareRoads(plan, data, values, pixels),321);
  for(let i=0;i<30;i++){
    const n=far.sample(i/30,1,1);
    for(let k=0;k<n*12;k+=12)assert.equal(far.buffer[k+4],0);
  }
});

function carriageway(patch={}) {
  const { plan,data,values,pixels } = fixture();
  Object.assign(plan.roads[0], {
    lanes:3, slowAt:.54, congestion:1, speed:24, gap:1.7, direction:1,
    daylight:.9, path:[[0,10,6,1],[319,10,6,1]],
  },patch);
  return prepareRoads(plan,data,values,pixels);
}

test("lane layout and bottlenecks are bounded, and old surveys default to a single lane", () => {
  for(const patch of [{lanes:0},{lanes:2.5},{lanes:4},{slowAt:0},{slowAt:1},
    {congestion:-.01},{congestion:1.01}]) assert.throws(()=>carriageway(patch));
  const {plan,data,values,pixels}=fixture();
  const {roads:[road]}=prepareRoads(plan,data,values,pixels);
  assert.equal(road.lanes,1);
  assert.equal(road.congestion,0);
});

test("three independent lanes queue, brake and restart without passing through a leader", () => {
  const flow=roadFlow(carriageway(),476);
  const volume=trafficVolume("2026-10-15T18:20");
  let previous=new Map(),abreast=0,queued=0,restarts=0,mixed=0;
  for(let s=0;s<1000;s++){
    const time=s/10,n=flow.sample(time,volume,1);
    const points=flow.buffer.slice(0,n*12);
    assert.equal(flow.sample(time,volume,1,true),n);
    const rows=[[],[],[]], current=new Map();
    let stopped=false,fast=false;
    for(let k=0;k<n*12;k+=12){
      const x=points[k],y=points[k+1],row=rows[Math.floor((y-10)/2)];
      assert.ok(x>=0&&x<=319&&row);
      assert.equal(x,flow.buffer[k]);
      assert.equal(y,flow.buffer[k+1]);
      if(row.length)assert.ok(row.at(-1)-x>8,"stationary clearance");
      row.push(x);
      // On this straight test road the sub-lane offset identifies a car.
      const prior=previous.get(y),idle=prior&&prior.x===x;
      if(prior)assert.ok(x>=prior.x&&x-prior.x<3.4);
      else if(s)assert.ok(x<3.4,"at most one frame of travel from the entry");
      if(idle&&x>25&&x<294){
        assert.equal(points[k+4],0);
        if(points[k+6]>flow.buffer[k+9]*1.2){queued++;stopped=true;}
      }
      const wasStopped=prior?.stopped||idle;
      const moving=prior&&x-prior.x>.5;
      if(wasStopped&&moving)restarts++;
      fast ||= prior&&x-prior.x>1;
      current.set(y,{x,stopped:wasStopped&&!moving});
    }
    if(stopped&&fast)mixed++;
    if(rows[0].some(x=>rows.slice(1).every(r=>r.some(y=>Math.abs(y-x)<6))))abreast++;
    previous=current;
  }
  assert.ok(abreast>0&&queued>0&&restarts>0&&mixed>0);
});

test("braking affects tail lights only and leaves departures and daylight positions unchanged", () => {
  const red=roadFlow(carriageway(),321);
  const white=roadFlow(carriageway({toward:1}),321);
  let braked=false;
  for(let s=0;s<550;s++){
    // Include throttled frames, and a switch from a queue to lighter traffic.
    const t=s*.23,v=s<440?1.42:.75;
    const n=red.sample(t,v,1);
    assert.equal(n,white.sample(t,v,1));
    for(let k=0;k<n*12;k+=12){
      assert.ok(Number.isFinite(white.buffer[k]+white.buffer[k+6]));
      assert.equal(red.buffer[k],white.buffer[k]);
      assert.equal(red.buffer[k+1],white.buffer[k+1]);
      assert.ok(red.buffer[k+6]>=white.buffer[k+6]);
      if(red.buffer[k+6]>1.3*white.buffer[k+6])braked=true;
    }
  }
  assert.ok(braked);
});

test("an inset bend can reuse the old light plate without restoring fixed light streaks", () => {
  const original=carriageway();
  const platePath=[[0,10,6,1],[319,10,6,1]];
  const path=[[0,10,4,1],[160,11,3,1],[319,10,4,1]];
  const inset=carriageway({platePath,path});
  assert.deepEqual(inset.adjusted,original.adjusted);
  assert.deepEqual(inset.mask,original.mask);
  assert.equal(inset.roads[0].spans.length,2);
  assert.equal(inset.roads[0].spans[1].r,3);
  assert.throws(()=>carriageway({platePath:[[0,10,2,1],[340,10,2,1]]}));
});

test("surveys reject accidental editor data and oversized or unbound paths", () => {
  for(const patch of [{notes:"draft"},{tiles:[1,1]}, {path:[[0,1,2,1,9],[319,1,2,1]]},
    {platePath:[[0,1,2,1],[400,1,2,1]]}, {path:Array(129).fill([1,1,1,1])}])
    assert.throws(()=>carriageway(patch));
  const { plan,data,values,pixels }=fixture();
  assert.throws(()=>prepareRoads({...plan,atlas:data.atlas},data,values,pixels));
});

test("only installed catalog entries can register effects and removal clears them", async () => {
  const {readEffects,effectsFor,sceneSurface}=await import("../web/landscape/scene-effects.js");
  const hash="b".repeat(64), revision="c".repeat(64);
  const map={hash,revision,native:true,source:"template",path:"/api/files/"+hash+".png",resources:{camera:{bearing:90}}};
  const sceneEffects={source:hash,revision,version:1,lights:{version:2},spec:{},trails:{roads:[]}};
  const row={wallSky:map,wall:map.path,sceneEffects};
  assert.equal(effectsFor(map),null);
  assert.throws(()=>readEffects({wallpapers:[{...row,wallSky:{...map,seasonId:hash}}]}));
  const result=readEffects({wallpapers:[row]});
  assert.equal(result.wallpapers[0].sceneEffects,undefined);
  assert.equal(effectsFor(map).trails,sceneEffects.trails);
  assert.deepEqual(sceneSurface(map),{surfaceKey:revision,lighting:true});
  for(const patch of [{draft:true},{native:false},{source:"vision"},{sceneIssue:"expired"},{path:"/other"}])
    assert.equal(sceneSurface({...map,...patch}).lighting,false);
  assert.equal(sceneSurface(map,undefined,true).lighting,false);
  assert.equal(effectsFor({...map,revision:hash}),null);
  assert.equal(effectsFor({...map,resources:{camera:{bearing:45}}}),null);
  readEffects({wallpapers:[]});
  assert.equal(effectsFor(map),null);
  assert.deepEqual(sceneSurface(map),{surfaceKey:undefined,lighting:false});
});

test("bank colour follows only the lamp's own unclipped skirt, without moving the core", () => {
  const { data, values, pixels } = fixture();
  values[14] = 3;
  const offset = data.width * 8 * 4;
  const stride = data.width * 4;
  function read(rgb, alpha, level = 1, haze = 0) {
    pixels.set([...rgb, alpha, 255, 255, 255, 255, 5, 90, 220, 0], offset);
    const refresh = bankSources(data, values, pixels);
    return refresh([0, level], haze).slice();
  }
  const white = read([220, 120, 31], 0);
  const warm = read([220, 120, 31], 147);
  const i = 2 * stride + 4 * 81;
  assert.deepEqual(warm.subarray(0, 2 * stride), white.subarray(0, 2 * stride));
  assert.equal(warm[i - stride], 81.5);
  assert.deepEqual([...white.subarray(i, i + 3)], [1, 1, 1]);
  assert.deepEqual(read([255, 120, 31], 147), white);
  assert.equal(warm[i], 1);
  assert.ok(warm[i] > warm[i + 1] && warm[i + 1] > warm[i + 2]);
  const dim = read([220, 120, 31], 147, .6, .8);
  const off = read([220, 120, 31], 147, 0);
  for (let k = i; k < i + 3; k++) {
    assert.equal(off[k], 0);
    assert.ok(Math.abs(dim[k] - warm[k] * .6 * (1 - .53 * .8)) < 1e-6);
  }
});

function opticalHeaders(width, spans) {
  const pixels = new Uint8Array((spans + 1) * width * 4);
  const index = (x, run) => (run * width + x) * 4;
  return {
    atlas: { width, spans, height: spans + 1, pixels },
    set(x, run, y, previous = 0) {
      pixels.set([y & 255, y >> 8, previous & 255, previous >> 8], index(x, run));
    },
    read(out, x, run) {
      const k = index(x, run), p = out.pixels;
      return [p[k] + p[k + 1] * 256, p[k + 2] + p[k + 3] * 256];
    },
  };
}

test("river projection rejects isolated dry runs without repainting wet tiles or joining real banks", () => {
  const { atlas, set, read } = opticalHeaders(96, 3);
  for (let x = 0; x < atlas.width; x++) {
    set(x, 0, 601);
    if (x > 48) set(x, 1, 732, 669);
    else if (x >= 15 && x < 30) set(x, 1, 631, 630);
  }
  set(35, 1, 660, 649);
  set(77, 2, 811, 801);
  atlas.pixels.fill(43, atlas.width * atlas.spans * 4);
  const snapshot = atlas.pixels.slice();
  const result = prepareRiverAtlas(atlas, 1000);
  assert.deepEqual(snapshot, atlas.pixels);
  assert.notEqual(result.pixels, atlas.pixels);
  assert.deepEqual(read(result, 35, 1), [601, 0]);
  assert.deepEqual(read(result, 19, 1), [601, 0]);
  assert.deepEqual(read(result, 77, 2), [732, 669]);
  assert.deepEqual(read(result, 76, 1), [732, 669]);
  assert.deepEqual(result.pixels.slice(-atlas.width * 4), snapshot.slice(-atlas.width * 4));
  const single = { ...atlas, spans: 1 };
  assert.equal(prepareRiverAtlas(single, 1000), single);
});

test("pier contact and deck clearance survive missing upper water and unrelated lower slits", () => {
  const { atlas, set, read } = opticalHeaders(190, 3);
  for (let x = 0; x < atlas.width; x++) {
    const pier = Math.abs(x - 62) <= 3 || Math.abs(x - 117) <= 3;
    const soffit = pier ? 662 : 648;
    if (x >= 84 && x < 99) set(x, 0, soffit);
    else {
      set(x, 0, 540);
      set(x, 1, soffit, 625);
    }
  }
  set(92, 1, 780, 766);
  const result = prepareRiverAtlas(atlas, 1000);
  for (let x = 82; x < 104; x++) {
    const j = x >= 84 && x < 99 ? 0 : 1;
    assert.deepEqual(read(result, x, j), [648, 625]);
    assert.equal(result.planes[2 * x + 1], 662);
  }
  assert.deepEqual(read(result, 92, 1), [648, 625]);
  assert.equal(result.planes[2 * (117 + 3) + 1], 662);
  assert.equal(result.planes[2 * (117 + 4) + 1], 0);
});

test("the sloping underside bridges the piers independently of the deck and rail heights", () => {
  const { atlas, set } = opticalHeaders(190, 2);
  for (let x = 0; x < atlas.width; x++) {
    const y = 650 - Math.floor(x / 10);
    const pier = Math.abs(x - 60) <= 3 || Math.abs(x - 120) <= 3;
    set(x, 0, 505);
    set(x, 1, y + (pier ? 15 : 0), y - (x % 8 ? 16 : 31));
  }
  const { planes, soffits } = prepareRiverAtlas(atlas, 1000);
  for (const x of [60, 90, 120]) {
    const expected = 650 - x / 10;
    assert(Math.abs(soffits[x] - expected) < 1.5);
    assert(Math.abs(planes[2*x+1] - expected - 15) < 1.5);
    if (x === 90) assert(Math.abs(planes[2*x] - soffits[x]) < 1.5);
    else assert(planes[2*x] - soffits[x] > 13);
  }
  assert.equal(soffits[50], 0);
  assert.equal(soffits[132], 0);
});

test("traffic restores both registered paths from a clean native-resolution GPU copy", async () => {
  const {roadBackdrop,roadRect} = await import("../web/landscape/road-backdrop.js");
  const lamps = {dayBounds:[18,30,21,10],roadBounds:[110,56,22,11]};
  const size = [140,98];
  assert.equal(roadRect(size,{}),null);
  assert.deepEqual(roadRect(size,lamps),[0,6,140,85]);
  const copies = [], storage = [], binds = [];
  const gl = {
    FRAMEBUFFER:1, READ_FRAMEBUFFER:2, DRAW_FRAMEBUFFER:3, RENDERBUFFER:4,
    RGBA8:5, FRAMEBUFFER_COMPLETE:6, NEAREST:7, COLOR_BUFFER_BIT:8,
    bindFramebuffer(...args){ binds.push(args); },
    bindRenderbuffer(){}, framebufferRenderbuffer(){},
    checkFramebufferStatus(){return this.FRAMEBUFFER_COMPLETE;},
    renderbufferStorage(...args){ storage.push(args); },
    blitFramebuffer(...args){ copies.push(args); },
  };
  const restore = roadBackdrop(gl, name=>name);
  assert(!restore("scene",size,lamps,false));
  for (const refresh of [true,false,false,true])
    assert(restore("scene",size,lamps,refresh));
  assert.deepEqual(storage,[[4,5,140,85]]);
  assert.deepEqual(copies[0],[0,6,140,91,0,0,140,85,8,7]);
  assert.deepEqual(copies[1],[0,0,140,85,0,6,140,91,8,7]);
  assert.deepEqual(copies[2],copies[1]);
  assert.deepEqual(copies[3],copies[0]);
  assert.deepEqual(binds.at(-1),[1,"scene"]);
});

test("day traffic excludes only surveyed pavement from the static luminance guide", () => {
  const {plan,data,values,pixels}=fixture();
  const guide=new Uint8Array(data.width*data.height*4).fill(121);
  const apply=()=>excludeTraffic(guide,data.width,data.height,prepareRoads(plan,data,values,pixels));
  apply();
  assert.ok(guide.every(n=>n===121));
  Object.assign(plan.roads[0],{daylight:.9,path:[[0,10,5,1],[319,10,2,.6]]});
  apply();
  const sample=(x,y)=>guide[(y*data.width+x)*4+3];
  assert.equal(sample(15,5),0);
  assert.equal(sample(280,5),121);
  assert.equal(sample(280,10),0);
  assert.equal(sample(15,16),121);
  assert.ok(guide.every((n,i)=>i%4===3 || n===121));
  const before=guide.slice();
  apply();
  assert.deepEqual(guide,before);
});

test("day vehicles foreshorten end-on without shrinking across the lane or moving the lights", () => {
  function sample(dx,dy,scale=1,camera) {
    const {plan,data}=fixture();
    plan.height=data.height=320;
    Object.assign(plan.roads[0],{
      daylight:.9,speed:28,path:[[12,12,6,scale],[12+dx,12+dy,6,scale]],
    });
    const flow=roadFlow(measureRoads(plan,data),137,camera);
    const count=flow.sample(0,1,1,true);
    const day=flow.buffer.slice(0,12*count);
    assert.equal(flow.sample(0,1,1),count);
    const spans=[];
    for(let i=0;i<day.length;i+=12) {
      assert.deepEqual(day.slice(i,i+4),flow.buffer.slice(i,i+4));
      if(day[i+6]>.89)spans.push(day.slice(i,i+12));
    }
    assert.ok(spans.length>3);
    return spans;
  }
  const side=sample(280,0),oblique=sample(224,168),end=sample(0,280);
  assert.equal(end.length,side.length);
  assert.equal(oblique.length,side.length);
  assert.ok(end.some(b=>b[3]===1)&&end.some(b=>b[3]===-1));
  for(const [k,profile] of side.entries()) {
    assert.ok(end[k][4]<oblique[k][4] && oblique[k][4]<profile[4]);
    assert.equal(end[k][5],profile[5]);
    assert.ok(Math.abs(end[k][4]/profile[4]-profile[10])<1e-6);
  }
  const near=sample(0,280,1,{horizon:0,focal:500});
  const far=sample(0,280,1,{horizon:150,focal:500});
  assert.ok(near.every((p,i)=>p[4]>=far[i][4]));
  assert.ok(near.some((p,i)=>p[4]>far[i][4]));
  assert.ok(Math.max(...sample(280,0,.4).map(p=>p[4]))<Math.min(...side.map(p=>p[4])));
});

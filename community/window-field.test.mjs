import test from "node:test";
import assert from "node:assert/strict";
import { Color, Vector3 } from "three";
import {
  contactDistance,
  measureSky,
  windowField,
} from "../web/landscape/photo-surfaces/portal.js";

const view = {
  width: 2,
  height: 1,
  horizon: 0.5,
  version: 1,
  data: new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]),
};
const open = {
  width: 2,
  height: 1,
  data: new Uint8Array([255, 255, 0, 255, 255, 255, 0, 255]),
};
const size = new Vector3(5, 3, 4);
const bounds = [0, 0, 1, 1];

test("registered diffuse source keeps left and right, rejects an occluded sky", () => {
  const read = (a) =>
    measureSky(view, a, size, bounds)?.map((c) => c.toArray());
  assert.deepEqual(read(open), [
    [1, 0, 0],
    [0, 0, 1],
  ]);
  const masked = { ...open, data: open.data.slice() };
  masked.data[0] = 0;
  assert.deepEqual(read(masked), [
    [0, 0, 1],
    [0, 0, 1],
  ]);
  masked.data[4] = 0;
  assert.equal(read(masked), undefined);
  masked.data[2] = 127;
  assert.deepEqual(read(masked), [
    [1, 0, 0],
    [1, 0, 0],
  ]);
});

test("no fabric footprint means no proxy. A contact in front is nearer than the window", () => {
  const kind = new Uint8Array(4 * 8 * 8);
  const distance = () => contactDistance(kind, 8, 8, 0.75, 4);
  kind[3] = 255;
  assert.equal(distance(), 0);
  kind[4 * 7 * 8 + 3] = 255;
  assert.equal(distance(), 2);
});

test("low sun at the window survives the day grade and fades with angle, horizon and cloud", () => {
  const u = { uIncidentPass: { value: true } };
  const field = windowField(u, open, { window: bounds, floor: { line: .8 },
    glazing: { distance: 4 } }, 5, 3, new Uint8Array(8), 2, 1);
  const light = { sunTint: [1, .65, .2], sceneLight: [0, .95, 0] };
  const read = (y, cover = .18, beam = .95, z = -.99) => {
    field.update(view, light, new Vector3(-.06, y, z), cover, null, [1, 1, 1], beam);
    return u.uGrazingReturn.value;
  };
  assert.equal(read(.085), .95);
  assert.equal(read(.008), .95);
  assert.ok(read(.003) > 0 && read(.003) < .95);
  assert.ok(read(.085, .54) > 0 && read(.085, .54) < .95);
  assert.equal(read(.085, .93), 0);
  assert.equal(read(.085, .18, 0), 0);
  assert.equal(read(.085, .18, .95, .99), 0);
  assert.equal(read(.57), 0);
  assert.equal(read(-.02), 0);
  read(.085);
  field.update(null);
  assert.equal(u.uGrazingReturn.value, 0);
});

test("room keeps twilight colour without a sunbeam and resets on missing or inactive probe", () => {
  const u = { uIncidentPass: { value: true } };
  assert.equal(windowField(u, null), undefined);
  const field = windowField(
    u,
    open,
    { window: bounds, floor: { line: 0.75 }, glazing: { distance: 4 } },
    5,
    3,
    new Uint8Array(8),
    2,
    1,
  );
  const light = { sunTint: [1, 0.8, 0.6], sceneLight: [0, 1, 0] };
  const a = new Vector3(0, -0.5, -0.5);
  field.update(view, light, a, 0.75);
  assert.deepEqual(field.stats().beam, [0, 0, 0]);
  assert.ok(u.uSkyAverage.value > 0);
  assert.equal(u.uSkyScatter.value, 0.75);
  a.set(0, 0.5, 0.5);
  field.update(view, light, a, 0.2);
  assert.deepEqual(field.stats().beam, [0, 0, 0]);
  a.z = -0.5;
  field.update(view, light, a, 0.2);
  assert.deepEqual(field.stats().beam, light.sunTint);
  const dark = { ...view, data: new Uint8Array(8) };
  field.update(dark, light, a, 0.2);
  assert.equal(u.uSkyAverage.value, 0);
  field.update(null, light, a, 0.2);
  assert.equal(field.stats(), undefined);
  u.uIncidentPass.value = false;
  field.update(view, light, a, 0.2);
  assert.equal(field.stats(), undefined);
});

import { roomProgram, roomLight, seatRoughness } from "../web/landscape/photo-surfaces/interior.js";

test("electric fill meters daylight, civil time and weather independently", () => {
  assert.equal(roomLight({},null,null,true), undefined);
  const control=(h,sky=.06,alt=-18,cloud=.1,rain=0,beam=0) =>
    roomProgram(h,alt,sky,sky,cloud,0,rain,beam);
  assert.equal(control(12,.50,55,0,0,.94).task,0);
  assert.ok(control(12,.18,55,.9,.6).task > 0);
  assert.ok(control(12,.18,55,.9,.6).task < control(21).task);
  assert.ok(control(21).task > control(21,.19).task);
  assert.ok(control(21,.06,-18,.91,.75).task>control(21).task);
  assert.ok(control(2).indirect>control(2).task);
  assert.ok(control(21).task>control(2).task*3);
  assert.ok(control(6).task>control(2).task);
  assert.ok(Math.abs(control(23.9999).task-control(0).task)<.001);
  assert.deepEqual(control(null),control(undefined));
  assert.equal(control(null).task,control(21).task);
  assert.ok(roomProgram(19,-4,.01,.2,.7,0,0,0).balance>0);
  assert.ok(roomProgram(19,-4,.2,.01,.7,0,0,0).balance<0);
});

test("an independently measured aperture works without exterior glass and clears on missing inputs",()=>{
  const u={uIncidentPass:{value:false}};
  const field=windowField(u,open,{window:bounds,floor:{line:.8},glazing:{distance:4}},5,3,new Uint8Array(8),2,1);
  field.update(view);
  assert.ok(field.meter());
  assert.equal(field.stats(),undefined);
  field.update(null);
  assert.equal(field.meter(),null);
});

test("high and low daylight share one aperture and leave the lamp meter intact", () => {
  const sky = { ...view, height: 2, data: new Uint8Array([
    0,0,255,255, 0,0,255,255,
    255,0,0,255, 0,255,0,255
  ]) };
  const lobes = {};
  const mean = measureSky(sky,open,size,bounds,lobes);
  assert.deepEqual(mean,measureSky(sky,open,size,bounds));
  assert.ok(lobes.lower[0].x > lobes.upper[0].x);
  assert.ok(lobes.upper[1].z > lobes.lower[1].z);
  assert.ok(lobes.lower[1].y > lobes.lower[0].y);
  for (const side of [0,1]){
    const aperture={...open,data:open.data.slice()};
    aperture.data[side*4]=0;
    measureSky(sky,aperture,size,bounds,lobes);
    for(const band of [lobes.lower,lobes.upper]){
      assert.deepEqual(band[0],band[1]);
      assert.notEqual(band[0],band[1]);
    }
  }
  const u = {uIncidentPass:{value:false}};
  const field=windowField(u,open,{window:bounds,floor:{line:.8},glazing:{distance:4}},5,3,new Uint8Array(8),2,1);
  const args=[sky,{sunTint:[1,.9,.8],sceneLight:[1,.8,0]},new Vector3(0,.5,.5),.3];
  field.update(...args,null,[1,1,1]);
  assert.equal(u.uDiffuseActive.value,true);
  assert.equal(u.uPortalActive.value,false);
  assert.deepEqual(field.meter(),mean);
  assert.deepEqual(u.uRayTint.value.toArray(),[0,0,0]);
  field.update(...args);
  assert.equal(u.uDiffuseActive.value,false);
  field.update(null);
  assert.equal(field.meter(),null);
});

import { glassFlow } from "../web/glassFlow.js";
import { motionRandom } from "../web/landscape/cloud-state.js";

const rain = { rain: true, snow: false, intensity: 0.91, temperature: 23 };
const snow = { rain: false, snow: true, intensity: 0.55, temperature: -3 };

function shower(impact, seconds = 30, density = 1, weather = rain) {
  const flow = glassFlow(motionRandom(912));
  const arrivals = new Set();
  let left = 0, peak = 0;
  for (let i = 0; i < seconds * 30; i++) {
    flow.step(weather, 1920, 1080, 1.19, 1 / 30, 0, density, impact);
    assert.ok(flow.incoming.length <= 16);
    assert.ok(flow.trails.length <= 80);
    assert.ok(flow.specks.length <= 256);
    peak = Math.max(peak, flow.drops.length);
    for (const d of flow.drops) {
      if (!arrivals.has(d) && d.x < 960) left++;
      arrivals.add(d);
    }
  }
  return { flow, count: arrivals.size, peak, left };
}

test("incident flux, not outdoor precipitation alone, determines window strikes", () => {
  const front = shower({ load: 0.85, cross: 0 });
  const back = shower({ load: 0.025, cross: 0 });
  const right = shower({ load: 0.25, cross: 36 });
  const left = shower({ load: 0.25, cross: -36 });
  assert.ok(front.count > 2 * right.count);
  assert.ok(right.count > 4 * back.count);
  assert.ok(right.left > right.count / 2);
  assert.ok(left.left < left.count / 2);
  assert.equal(shower({ load: 0, cross: 50 }).count, 0);
  assert.ok(front.peak > 36 && front.peak <= 56);
  assert.ok(shower({ load: 1, cross: -40 }, 30, 0.36).peak <= 34);
});

test("the glass retains wet trails after rain stops, drains and clears on resize", () => {
  const { flow } = shower({ load: 1, cross: 12 }, 12);
  const { drops, trails, specks, incoming } = flow;
  const wet = new Set(drops);
  const dry = { rain: false, snow: false, intensity: 0 };
  function dryStep(width = 1920) {
    flow.step(dry, width, 1080, 1.19, 1 / 30, 0, 1, { load: 1, cross: 12 });
  }
  dryStep();
  assert.ok(drops.length && trails.some(t => t.points.length > 2) && specks.length);
  assert.equal(incoming.length, 0);
  for (let i = 0; i < 30 * 22; i++) {
    dryStep();
    assert.ok(drops.every(d => wet.has(d)));
  }
  assert.equal(drops.length + trails.length + specks.length, 0);
  for (let i = 0; i < 90; i++)
    flow.step(rain, 1920, 1080, 1.19, 1 / 30, 0, 1, { load: 1, cross: 12 });
  assert.ok(drops.length);
  dryStep(1440);
  assert.equal(drops.length + trails.length + specks.length + incoming.length, 0);
});

test("unregistered glass and snow retain their original contact model", () => {
  const legacy = shower(undefined);
  assert.ok(legacy.count > 0 && legacy.peak <= 36);
  assert.equal(shower({ load: NaN, cross: -30 }).count, legacy.count);
  const oldSnow = shower(undefined, 25, 1, snow);
  const newSnow = shower({ load: 1, cross: 36 }, 25, 1, snow);
  assert.ok(oldSnow.count);
  assert.equal(oldSnow.count, newSnow.count);
  assert.deepEqual(oldSnow.flow.drops, newSnow.flow.drops);
  assert.ok(newSnow.flow.drops.every(d => d.ice && d.impact.ice));
});

import { previewDay, windowTrack, visibleSun } from "../web/previewConditions.js";

test("sun preview follows the physical aperture without moving civil sunset", () => {
  const map = {
    hash: "792d0d50d902713adf07d7c0d8f5a5a12dbad7409905f42084962f4231fa40ef",
    width: 3200, height: 1800, cols: 320, rows: 180,
    windowWeather: { heightM: 90 },
    resources: { camera: { bearing: 247.5, horizon: .51, fov: 82 } },
    runs: [0, 320 * 180], regions: { protected: [0, 1] },
  };
  const city = { lat: 30.27, lon: 120.16 };
  const autumn = previewDay(city, "autumn", 2026);
  const track = windowTrack(autumn, map);
  const a = visibleSun(track, 1920, 1080);
  assert.ok(a.start > autumn.noon && a.minute < a.end && a.end < autumn.sunset);
  assert.ok(visibleSun(track, 3318, 1350).start > a.start);
  assert.ok(visibleSun(track, 1920, 1080, 2).start > a.start);
  const summer = windowTrack(previewDay(city, "summer", 2026), map);
  assert.ok(visibleSun(summer, 1920, 1080));
  assert.equal(visibleSun(summer, 1920, 1686), null);
  assert.equal(windowTrack(autumn, { ...map, windowWeather: null }), null);
  const blocked = { ...map, regions: { protected: map.runs } };
  assert.equal(visibleSun(windowTrack(autumn, blocked), 1920, 1080), null);
});

test("visible solar interval never jumps an occluder or includes a clipped limb", () => {
  const track = {
    aspect: 2,
    points: [40, 41, 43, 44, 45, 46].map((m) => ({
      m, x: m === 46 ? .747 : .5, y: .4, rx: .005, ry: .01,
    })),
  };
  const { start, end } = visibleSun(track, 900, 900);
  assert.deepEqual([start,end], [43,45]);
});

import {roomReflectance} from "../web/landscape/photo-surfaces/interior.js";

test("diffuse room return meters only valid, opaque guide pixels", () => {
  const field = (...a) => ({
    width: a.length, height: 1,
    data: Uint8Array.from(a.flatMap(x => [0, 0, 0, x])),
  });
  const guide = field(128, 255, 0, 255);
  assert.equal(roomReflectance(guide, field(0, 255, 0, 1)), .25);
  assert.equal(roomReflectance(guide, field(0, 0, 0, 1)), .625);
  assert.equal(roomReflectance(guide, field(1, 255, 0, 255)), .18);
  assert.equal(roomReflectance(null, null), .18);
});

test("the lamp meter never adds a second cloud gain, nor exceeds rated output", () => {
  const lamp = (cloud, rain, sky=.12) => roomProgram(21,-20,sky,sky,cloud,0,rain,0);
  assert.equal(lamp(0,0).task,lamp(1,0).task);
  assert.equal(lamp(1,0,1).task,0);
  assert.ok(lamp(1,1,0).task <= 1);
  assert.ok(lamp(1,1,0).indirect <= 1);
});

test("daylight recovers the absolute aperture level without dimming the sun or the night", () => {
  const u = {
    uIncidentPass: { value: true },
    skyMean: { value: new Vector3(.56, .71, .87) },
  };
  const field = windowField(u, open, { window: bounds, floor: { line: .8 },
    glazing: { distance: 4 } }, 5, 3, new Uint8Array(8), 2, 1);
  const read = (code, energy, day = 1) => {
    const sky = { ...view, data: new Uint8Array(8).fill(code) };
    const light = { sceneLight: [day, .8, 0], sunTint: [1, .9, .8],
      skyFill: [1, 1, 1, energy] };
    field.update(sky, light, new Vector3(0, .5, -.5), .5, null, [1, 1, 1]);
    return field.stats();
  };
  const bright = read(190, 1);
  const cloud = read(190, .2);
  const dim = read(132, .2);
  assert.deepEqual(bright.daylight, [1, 1, 1]);
  assert.deepEqual(bright.sky, cloud.sky);
  assert.deepEqual(bright.beam, dim.beam);
  for (let i = 0; i < 3; i++) {
    assert.ok(dim.daylight[i] > 0 && dim.daylight[i] < cloud.daylight[i]);
    assert.ok(cloud.daylight[i] < bright.daylight[i]);
  }
  assert.ok(dim.daylight[2] / dim.daylight[0] > cloud.daylight[2] / cloud.daylight[0]);
  assert.deepEqual(read(20, 0, 0).daylight, [1, 1, 1]);
  assert.deepEqual(read(132, undefined).daylight, [1, 1, 1]);
  assert.ok(read(0, 0).daylight.every(x => x > 0 && x < 1));
  field.update(null);
  assert.deepEqual(u.uDayReturn.value.toArray(), [1, 1, 1]);
});

test("daytime electric fill stays below the twilight output and fades continuously", () => {
  const at = alt => roomProgram(20, alt, .12, .12, 1, 0, .8, 0);
  assert.ok(Math.abs(at(50).task / at(4).task - .27) < .0001);
  assert.ok(at(50).indirect < at(10).indirect && at(10).indirect < at(4).indirect);
  assert.equal(at(-18).task, at(4).task);
  for (const alt of [4, 16]) assert.ok(Math.abs(at(alt - .01).task - at(alt + .01).task) < .001);
});

test("glass shows electric return progressively as the aperture darkens", () => {
  const program = (sky, hour = 20, sun = 45) =>
    roomProgram(hour, sun, sky, sky, .6, 0, .6, 0);
  const steps = [.5, .4, .3, .2, .1, 0].map(s => program(s));
  assert.equal(program(.65).glass, 0);
  assert.ok(steps[0].task > 0);
  for (let i = 1; i < steps.length; i++) {
    assert.ok(steps[i].glass > steps[i-1].glass);
    assert.ok(steps[i].glass <= steps[i].indirect / Math.PI);
    assert.equal(steps[i].glass, steps[i].indirect * steps[i].accent / Math.PI);
    assert.ok(steps[i].warmth >= steps[i-1].warmth);
  }
  assert.ok(program(.03, 20, -18).glass > program(.03, 2, -18).glass);
  assert.equal(roomProgram(12, 60, .31, .31, 0, 0, 0, 1).glass, 0);
});

test("invalid room meters and a local emitter clear the previous pane return", () => {
  const u = {
    uRoomSize: { value: new Vector3(5,3,4) }, uNear: { value: 2 },
    uKind: { value: {image: { data: new Uint8Array(16), width: 2, height: 2 }} },
  };
  let sky = [new Vector3(.01,.02,.03), new Vector3(.02,.03,.04)];
  const room = roomLight(u, {meter: () => sky}, {
    ceiling: [0,0,1,.1],roomFloor: [.2,.8,.8,1],floor: {line:.8,coat:.3,roughness:.3},
    weave: {sheen:.5, textileColor:0xb49d9f}
  },true);
  assert.deepEqual(room.lamps.uSeatCloth.value, [...new Color(0xb49d9f).toArray(), seatRoughness]);
  assert.equal(room.lamps.uLampFinish.value[2], .5);
  const state = {climate:{sun:{alt:-14}},light:{sceneLight:[0,0,0,1]}};
  const update = () => room.update(state, [1,1,1]);
  update();
  assert.ok(room.lamps.uLampGlass.value > 0);
  state.light.localEmitter = [1,1,1,1];
  update();
  assert.equal(room.lamps.uLampGlass.value, 0);
  delete state.light.localEmitter;
  update();
  assert.ok(room.stats().glass > 0);
  sky = null;
  update();
  assert.equal(room.lamps.uLampGlass.value, 0);
  assert.equal(room.stats(), null);
});

import test from "node:test";
import assert from "node:assert/strict";
import { riverGeometry } from "../web/landscape/river-geometry.js";
import { withOrderedDepth } from "../web/landscape/photo-surfaces/sightline.js";
import { twilightLight, meterView, sceneLevel } from "../web/landscape/twilight.js";
import { lightField, catalogGain } from "../web/landscape/city-irradiance.js";
import { climateTrack } from "../web/landscape/conditions.js";
import { weatherProfile } from "../web/weatherProfile.js";
import { previewDay, previewReading } from "../web/previewConditions.js";
import { citySlot } from "../web/landscape/light-demand.js";
import { wallHeights, opticalRange, frameOptics, opticalColumn, sourceDepth, surfaceRatios, packViewZones, fitWaterPlane } from "../web/landscape/photo-surfaces/segment.js";

test("day traffic, headlights and the city atlas follow the same moving fog as their background", () => {
  const calls = [];
  const record = (name) => (...args) => calls.push([name, ...args.slice(-2)]);
  const scope = (build) => ({ value: build(), close() {} });
  const dispose = [];
  const slot = citySlot(null, scope, dispose, { budget: { lookAhead: 0 }, status: {} }, {
    dayTraffic: () => ({ render: record("day") }),
    initial: {
      table: {},
      factory: () => ({ traffic: record("night"), draw: record("atlas") }),
    },
  });
  const air = [0.05, 2.4, 2, 0];
  const budget = { climate: { sun: { alt: -1 } } };
  slot.update(budget, true);
  for (const frame of [[0, 0, .46, 1.5], [.2, -.1, .46, 1.5]]) {
    slot.draw(budget, [1800, 1200], null, air, frame);
    slot.traffic(budget, air, frame);
    assert.deepEqual(calls.splice(0), ["atlas", "day", "night"].map(name => [name, air, frame]));
  }
  dispose.forEach(close => close());
});

test("relative depth has a bounded clear reference, independent of cloud amount", () => {
  const ranges = [0, 250, 1500, 5000, 10000, 20000, 50000, 130000];
  const loss = ranges.map(v => opticalColumn(v, 0)[0]);
  assert(loss.every((v, i) => v > 0 && (!i || v <= loss[i - 1])));
  assert(Math.abs(Math.exp(-4.37 * loss.at(-1)) - .86) < 1e-6);
  assert.deepEqual(opticalColumn(NaN, 0), opticalColumn(20000, 0));
  assert.deepEqual(opticalColumn(150000, 0), opticalColumn(130000, 0));
  assert.deepEqual(opticalColumn(0, 1).slice(0, 2), [0, 1]);
});

test("optical pass borrows R only; no change to the original depth or occlusion", () => {
  const pixels = new Uint8Array([255, 20, 1, 0, 120, 45, 9, 180, 7, 40, 5, 255]);
  const data = sourceDepth(pixels, 1, 3);
  assert.deepEqual(Array.from(data), [255, 120, 7]);
  data[1] = 0;
  assert.equal(pixels[4], 120);
  assert.equal(sourceDepth(pixels, 3, 2), undefined);
});

test("a partial or invalid exposure never enables the new transfer", () => {
  const white = [1, 1, 1];
  const groups = { structure: white, glazing: white, canopy: white };
  assert.equal(surfaceRatios(), undefined);
  assert.equal(surfaceRatios(groups), undefined);
  assert.equal(surfaceRatios({...groups, rock: [1, NaN, 1]}), undefined);
  assert.equal(surfaceRatios({...groups, rock: [-1, 1, 1]}), undefined);
  assert.deepEqual(surfaceRatios({...groups, rock: white}).gain_structure, [1, 1, 1, 0]);
});

test("a registered facade removes only the proxy column and keeps the measured beam", () => {
  const white = [1, 1, 1];
  const groups = { structure: white, glazing: white, canopy: white, rock: white };
  const day = previewDay({ lat: 31, lon: 104 }, "summer", 2026);
  const { live } = previewReading({ weather: "clear", minute: 720 }, day);
  const { gain_structure, gain_glazing } = surfaceRatios(groups, .87);
  assert.deepEqual(gain_structure, [1, 1, 1, .87]);
  assert.equal(gain_glazing[3], frameOptics(live, {})[0]);
  assert.equal(white.length, 3);
  assert.deepEqual(surfaceRatios(groups, .87).gain_rock,[1,1,1,0]);
  assert.deepEqual(surfaceRatios(groups, .87, true).gain_rock,[1,1,1,1]);
  assert.deepEqual(surfaceRatios(groups, 0, true).gain_rock,[1,1,1,0]);
  for (const invalid of [undefined, 0, NaN, 2.1, -1]) {
    assert.deepEqual(surfaceRatios(groups, invalid), surfaceRatios(groups));
  }
  for (const path of [.12, 1, 2.5, 4.37]) {
    const transfer = visibility => Math.min(1, Math.exp((gain_glazing[3] - opticalColumn(visibility, 0)[0]) * path));
    assert.equal(transfer(live.visibility), 1);
    assert.equal(transfer(130000), 1);
    assert.ok(transfer(3000) < transfer(9000) && transfer(9000) < 1);
  }
});

test("optical view preserves sky, water, opacity and the original mask", () => {
  const zones = Uint8Array.of(3, 7, 13, 18, 5, 30, 1, 2);
  const packed = packViewZones(zones, Uint8Array.of(0, 180));
  assert.deepEqual([...packed], [3, 7, 0, 18, 5, 30, 180, 2]);
  assert.deepEqual([...zones], [3, 7, 13, 18, 5, 30, 1, 2]);
  assert.throws(() => packViewZones(zones, Uint8Array.of(0)));
});

test("rain uses observed range first, otherwise interpolates between rate references", () => {
  assert.equal(opticalRange(4700, 25), 4700);
  assert.equal(opticalRange(null, 0), 20000);
  assert.equal(opticalRange(null, 2.5), 5900);
  assert.equal(opticalRange(null, 12.5), 2800);
  assert.equal(opticalRange(null, 25), 1900);
  assert(opticalRange(undefined, .6) > opticalRange(undefined, 3));
  assert(opticalRange(undefined, 3) > opticalRange(undefined, 9));
  assert.equal(opticalRange(0, 1), 1);
});

test("rain attenuates near and far outdoor paths and preserves the legacy night response", () => {
  const transmission = ([haze,,,rain], z) =>
    Math.exp(-haze*(.52*z+2.05*z*z+1.8*z**4)-rain*z);
  for (const z of [.05,.25,.5,.75,1]) {
    let last = 1;
    for (const visibility of [130000,24000,7600,4600,3100,1000,500,100,1]) {
      const wet = opticalColumn(visibility,0,.91);
      const t = transmission(wet,z);
      assert(t <= last + 1e-12 && t >= .05-1e-12);
      assert(t <= transmission(opticalColumn(visibility,0),z)+1e-12);
      last = t;
    }
  }
  assert.equal(opticalColumn(250,1,.9)[3],0);
  assert.deepEqual(frameOptics({visibility:3100},{rain:.91,sun:{alt:-18}}),opticalColumn(3100,0));
  const low = opticalColumn(3100,0,.91);
  assert(transmission(low,.1) > transmission(low,.6));
  assert(transmission(low,.6) < transmission(opticalColumn(3100,0),.6));
  assert.equal(transmission(low,0),1);
});

test("a calibrated window keeps the rain column at night without changing dry scenes", () => {
  const weather = {visibility: 3100};
  const windowWeather = {heightM: 82, exposure: .9};
  const frame = (alt, rain, mist = 0) =>
    frameOptics(weather, {sun: {alt}, windowWeather, rain, mist});
  const day = frame(36, .91);
  assert.equal(day[2], 2);
  assert(day[3] > 0);
  for (const alt of [12, 0, -6, -18, -42]) {
    assert.deepEqual(frame(alt, .91), day);
    assert.deepEqual(frame(alt, 0), opticalColumn(weather.visibility, 0));
  }
  assert(frame(-18, .2)[3] < day[3]);
  assert.deepEqual(frame(-18, .91, 1), [0, 1, 2, 0]);
  assert.deepEqual(frame(-18, 0, .9), frame(36, 0, .9));
  assert.equal(frame(-18, 0, .9)[3], 0);
  const fade = frame(-18, .91, .5);
  assert.equal(fade[0], day[0] / 2);
  assert.equal(fade[3], day[3] / 2);
});

test("the inverse visibility track follows the existing weather clock, including a mid-fade change", () => {
  const track=climateTrack(), now=Date.UTC(2026,5,22,4);
  const location=visibility=>({live:{mode:"下雨",weather_code:63,visibility,rain:.75,interval:900},lat:31,lon:120,config:{}});
  const read=(l,t)=>track(l,weatherProfile({},l.live),250,now+t,t,false).value;
  const dry=location(24000),wet=location(3100),other=location(5600);
  const a=read(dry,0);
  assert.equal(read(wet,100).inverseRange,a.inverseRange);
  const mid=read(wet,925);
  assert(Math.abs(mid.inverseRange-.5*(1/24000+1/3100))<1e-10);
  assert.deepEqual(frameOptics(wet.live,mid),frameOptics(other.live,mid));
  assert.equal(read(other,925).inverseRange,mid.inverseRange);
  assert.equal(read(other,2750).inverseRange,1/5600);
  const missing=location(undefined);
  assert.equal(track(missing,weatherProfile({},missing.live),250,now+3000,3000,true).value.inverseRange,1/opticalRange(null,3));
});

test("registered water calibrates the reflected foot only from pure wet pixels", () => {
  const w = 32, h = 16;
  const mask = new Uint8Array(w * h * 4), depth = new Uint8Array(w * h);
  for (let i = 0; i < depth.length; ++i) {
    const y = Math.floor(i / w);
    mask[4 * i + 1] = i % w < 9 ? 255 : 254;
    depth[i] = i % w < 9 ? 192 - 3 * y : y * 9;
  }
  const [bias, scale, precision, enabled] = fitWaterPlane(mask, depth, w, h);
  assert.equal(enabled, 1);
  for (let y = 0; y < h; ++y)
    assert.ok(Math.abs(bias + scale * depth[y * w] / 255 - (y + .5)) < 1e-6);
  assert.ok(precision > 0 && precision < .5);
  assert.equal(mask[4 * 9 + 1], 254);
});

test("absent, sparse, reversed or noisy water never invents a depth scale", () => {
  const mask = new Uint8Array(16 * 16 * 4), depth = new Uint8Array(16 * 16);
  const rejected = d => assert.deepEqual(fitWaterPlane(mask, d, 16, 16), [0, 0, 0, 0]);
  rejected(null);
  rejected(depth.subarray(1));
  mask.fill(255, 0, 31 * 4);
  rejected(depth.map((v, i) => 255 - i));
  mask.fill(255);
  rejected(depth);
  rejected(depth.map((v, i) => Math.floor(i / 16)));
  rejected(depth.map((v, i) => 255 - i % 16 * 8 - Math.floor(i / 16)));
});

test("indirect city light integrates active cores at source resolution, excluding beacon pulses", () => {
  function sample(scale) {
    const data = {width: 8*scale, height: 2*scale, atlas: {width: 3*scale}, count: 3};
    const records = new Uint16Array(36);
    const pixels = new Uint8Array(12*scale*scale);
    for (let i = 0; i < 3; i++) {
      records.set([[0, 7, 4][i]*scale, (i%2)*scale, scale, scale, i*scale, 0], i*12);
      for (let y = 0; y < scale; y++) for (let x = 0; x < scale; x++) {
        const offset = 4*(y*3*scale+i*scale+x);
        pixels[offset+i] = i === 1 ? 128 : 255;
        pixels[offset+3] = 255;
      }
    }
    records[34] = 1;
    const probe = lightField(data, records, pixels);
    probe.levels.fill(1);
    probe.refresh(0);
    return probe;
  }
  const probe = sample(1), sectors = probe.field.sectors;
  assert.equal(sectors.length,32);
  assert.equal(sectors[0],.5);
  assert.equal(sectors[3],.25);
  const c = 128/255;
  assert(Math.abs(sectors[29]-.5*(c/(1+catalogGain*(1-c)))**2)<1e-6);
  assert.equal(sectors[31],.75);
  assert(sectors.slice(4,28).every(x=>x===0));
  const original = sectors.slice();
  probe.pulse(0,0);
  assert.deepEqual(sectors,original);
  assert.deepEqual(sample(2).field.sectors,original);
  probe.levels[0]=.5;
  probe.refresh(0);
  assert.equal(sectors[0],.25);
  probe.levels.fill(0);
  probe.refresh(0);
  assert(sectors.every(x=>x===0));
});


test("one exposure meters steady emitter energy and projected moonlight", () => {
  const dark = twilightLight({ sun: { alt: -20 } });
  const bins = new Float32Array(32);
  const meter = (moon, altitude, cover = 0) => meterView(dark, bins, moon, altitude, cover);
  assert.deepEqual(meter(1, -30), dark);
  assert.deepEqual(meter(0, 60), dark);
  assert.ok(meter(1, 60)[3] < meter(1, 15)[3]);
  assert.ok(meter(1, 60, 1)[3] > meter(1, 60)[3]);
  bins[3] = 0.8;
  assert.deepEqual(meter(0, 0), dark, "vertical moment is not luminance");
  bins[0] = 0.01;
  const first = meter(0, 0);
  bins[0] = 0;
  bins[28] = 0.01;
  assert.deepEqual(first, meter(0, 0), "moving the same flux must not pump exposure");
  assert.ok(first[3] < dark[3]);
  const day = twilightLight({ sun: { alt: 38 } });
  assert.equal(meterView(day, bins, 1, 60, 0), day);
  for (const curve of [first, meter(1, 45), meter(1, 45, 1)]) {
    const g = curve[3];
    assert.ok(Number.isFinite(g) && g >= 0);
    for (const y of [0, 0.08, 0.4, 1]) {
      const x = sceneLevel(y, curve[2], g);
      assert.ok(Math.abs(x * (1 + g) / (1 + g*x) - y) < 1e-9);
    }
  }
});

test("terrain meters the atmosphere at ground height and keeps solar and diffuse energy separate", async () => {
  const { registerHooks } = await import("node:module");
  const { readFileSync } = await import("node:fs");
  const hooks = registerHooks({
    load(url, context, next) {
      if (!url.endsWith(".glsl?raw")) return next(url, context);
      const text = readFileSync(new URL(url), "utf8");
      return { format: "module", shortCircuit: true, source: `export default ${JSON.stringify(text)}` };
    },
  });
  try {
    const { groundLight } = await import("../web/landscape/material.js");
    const { cloudIrradiance } = await import("../web/landscape/cloud-irradiance.js");
    const { heights } = await import("../web/landscape/sky-light.js");
    const luma = ([r, g, b]) => 0.2126*r + 0.7152*g + 0.0722*b;
    const white = groundLight(90);
    const ref = white.diffuseGround[3];
    assert(ref > 0);
    assert(Math.abs((luma(white.solarGround) + .5*luma(white.diffuseGround))/ref - 1) < 1e-9);
    for (const alt of [-9, -2, 0, 1, 5, 8, 15]) {
      const { solarGround, diffuseGround } = groundLight(alt);
      const sample = cloudIrradiance(heights[3], alt);
      assert.deepEqual(solarGround, [...sample.beam, sample.visible]);
      assert.deepEqual(diffuseGround, [...sample.fill, ref]);
      assert([...solarGround, ...diffuseGround].every(x => Number.isFinite(x) && x >= 0));
    }
    const low = groundLight(4);
    assert(low.solarGround[0] > low.solarGround[1] && low.solarGround[1] > low.solarGround[2]);
    assert(luma(low.diffuseGround) < luma(white.diffuseGround));
    const twilight = groundLight(-2);
    assert.equal(luma(twilight.solarGround), 0);
    assert(luma(twilight.diffuseGround) > 0);
  } finally {
    hooks.deregister();
  }
});

test("wet windows retain finite visibility from a nearby bridge out to an obscured ridge", () => {
  const transmission = (v, rain, z) => {
    const [x, , , w] = frameOptics({visibility:v}, {windowWeather:{heightM:80}, rain});
    const u = Math.max(0,Math.min(1,(z-.28)/.54));
    const wet = z*(.36+.64*u*u*(3-2*u));
    return Math.exp(-x*(.52*z+2.05*z*z+1.8*z**4)-w*wet);
  };
  for (const v of [500, 2100, 3100, 5000, 20000, 130000]) {
    for (const z of [.12, .4, .7, .9, .98]) {
      let previous = 1;
      for (const rain of [0, .1, .5, .9, 1]) {
        const next = transmission(v,rain,z);
        assert(next <= previous + 1e-12);
        assert(next >= transmission(v,rain,z+.01));
        assert(next >= transmission(v/2,rain,z));
        previous = next;
      }
    }
  }
  assert(transmission(2100,1,.92) < .05);
  assert(transmission(2100,1,.25) > .5);
  assert(transmission(20000,1,.92) > .4);
});

test("dense window fog keeps responding to measured range after the mist fraction saturates", () => {
  const fog = visibility => frameOptics({visibility}, {windowWeather:{}, rain:0, mist:1});
  const transmission = (v,z) => Math.exp(-fog(v)[1]*(.52*z+2.05*z*z+1.8*z**4));
  assert(transmission(250,.20) > .55);
  assert(transmission(250,.60) < .05);
  for (const z of [.05,.25,.5,.9]) {
    assert(transmission(100,z) < transmission(250,z));
    assert(transmission(250,z) < transmission(500,z));
  }
  // An outdoor camera has no wet-window remap, but sees the same fog.
  for (const v of [100, 250, 500, 850, 3100]) {
    for (const alt of [-40, 0, 55]) {
      const outside = frameOptics({visibility:v}, {mist:1, sun:{alt}});
      assert.deepEqual(outside, [0, fog(v)[1], 1, 0]);
      assert.equal(frameOptics({visibility:v}, {mist:0, sun:{alt}})[1], 0);
    }
  }
  assert.deepEqual(frameOptics({visibility:500},{mist:1,windowWeather:{},inverseRange:1/250}),fog(250));
});

test("a planar skyline occluded by an inverted roof is ordered once for both GL contexts", async () => {
  const {skylineOrder,withOrderedDepth} = await import("../web/landscape/photo-surfaces/sightline.js");
  const w=70, h=100;
  const raw=new Uint8Array(w*h*4).fill(255);
  for (let x=0;x<w;++x) {
    for (let y=30;y<h;++y) {
      const k=(y*w+x)*4;
      let wall=x<15 ? 133 : x<30 ? 211 : x<45 ? 225-y : x===50 ? 133 : 255;
      if(x===7 && y>=48) wall=60;
      raw[k]=y<60 ? wall : y<80 ? 175 : 140;
      raw[k+1]=x;
      raw[k+2]=y;
    }
  }
  const original=raw.slice();
  const r=sourceDepth(raw,w,h);
  const spans=skylineOrder(r,w,h);
  assert.equal(spans.length,14);
  assert.deepEqual(skylineOrder(raw,w,h),spans);
  let retained;
  withOrderedDepth(raw,w,h,()=>{
    retained=sourceDepth(raw,w,h);
    assert.deepEqual(skylineOrder(retained,w,h),[]);
    for(let k=0;k<raw.length;k++){
      const x=(k>>2)%w,y=Math.floor((k>>2)/w);
      if(k%4===0 && x<15 && x!==7 && y>=30 && y<60)
        assert.equal(raw[k],176);
      else assert.equal(raw[k],original[k]);
    }
  });
  assert(retained[59*w] > retained[60*w] && retained[60*w] > retained[80*w]);
  assert.deepEqual(raw,original);
  assert.throws(()=>withOrderedDepth(raw,w,h,()=>{throw Error("GPU upload")}),/GPU upload/);
  assert.deepEqual(raw,original);
});

test("a sloping roof keeps both edges, including isolated sky coverage and two-code mullions", async () => {
  const {skylineOrder} = await import("../web/landscape/photo-surfaces/sightline.js");
  const w=40,h=120;
  const r=new Uint8Array(w*h).fill(255);
  for(let x=5;x<35;x++){
    const roof=x===5 ? 40 : 30;
    for(let y=roof;y<100;y++)r[y*w+x]=x===34 && y%2 ? 159 : 170;
    for(let y=100;y<h;y++)r[y*w+x]=183-Math.floor((y-99)/2);
  }
  r[45*w+5]=255;
  const spans=skylineOrder(r,w,h);
  assert.equal(spans.length,30);
  assert(spans.every(s=>s.end===100 && s.back>182));
  assert.equal(spans[0].top,40);
  assert.equal(spans.at(-1).x,34);
});

test("only a descending, unresolved facade beside measured walls inherits their depth order", () => {
  const w = 160, h = 120;
  for (const level of [7, 37]) {
    const raw = new Uint8Array(w*h*4).fill(255);
    const relief = new Uint8Array(w*h);
    for (let y=0;y<h;++y) for (let x=0;x<w;++x) {
      const i = y*w+x;
      const wall = x<32 || x>=43 && x<62;
      // Two known walls bracket an unresolved strip. Another strip has
      // no neighbours and the adjacent upright face has constant range.
      relief[i] = wall ? 240-y : level;
      raw[4*i] = wall ? 52 : x>=62 && x<76 ? 165 : 200-Math.floor(y/2);
      raw[4*i+1] = x%3 ? 150 : 175;
    }
    relief[50*w+38] = 0;
    relief[50*w+39] = 0;
    raw[4*(50*w+40)+3] = 128;
    const original = raw.slice();
    const unchanged = () => assert.deepEqual(raw,original);
    withOrderedDepth(raw,w,h,unchanged);
    withOrderedDepth(raw,w,h,unchanged,new Uint8Array(w*h).fill(level));
    assert.throws(() => withOrderedDepth(raw,w,h,patch => {
      const z = raw[4*(50*w+37)];
      assert(z>52 && z<120);
      assert.equal(raw[4*(50*w+38)],z);
      for (const x of [20,39,40,48,70,140])
        assert.equal(raw[4*(50*w+x)],original[4*(50*w+x)]);
      let offset=0;
      for (const {x,top,end} of patch.spans)
        for (let y=top;y<end;++y)
          assert.equal(patch.saved[offset++],original[4*(y*w+x)]);
      assert.equal(offset,patch.saved.length);
      throw Error("GPU upload");
    },relief),/GPU upload/);
    unchanged();
  }
});

// Ray intersections on a synthetic range plate.
{
  const w = 32,
    h = 120,
    fit = [160, -255, 1, 1];
  function fixture() {
    const zones = new Uint8Array(4 * w * h),
      depth = new Uint8Array(w * h).fill(255);
    const paint = (x, top, end, d) => {
      for (let y = top; y < end; y++) depth[y * w + x] = d;
    };
    for (let i = 90 * w; i < depth.length; i++) zones[4 * i + 1] = 255;
    return {
      zones,
      depth,
      paint,
      project: (d = depth, patch) =>
        riverGeometry(zones, d, w, h, fit, 0.4, patch),
    };
  }
  function planes(data, x) {
    const k = 4 * (3 * w + x);
    return Array.from({ length: data[k] }, (_, j) => {
      const i = 4 * (4 * w + data[k + 3] + j);
      return Array.from(data.slice(i, i + 4));
    });
  }

  test("displaced ordering never moves the surveyed wall or changes its source", () => {
    const { depth, paint, project } = fixture();
    for (let x = 1; x < w - 1; x++) {
      paint(x, 25, 60, 80);
      paint(x, 60, 90, 108);
    }
    const raw = new Uint8Array(depth.length * 4);
    depth.forEach((z, i) => (raw[4 * i] = z));
    const before = raw.slice();
    withOrderedDepth(raw, w, h, (patch) => {
      const staged = sourceDepth(raw, w, h);
      assert.equal(staged[30 * w + 10], 109);
      const data = project(staged, patch);
      assert.deepEqual(planes(data, 10), [[25, 60, 80, 109]]);
      assert.deepEqual(planes(project(), 10)[0].slice(0, 3), [25, 60, 80]);
      assert.deepEqual(
        Array.from(data.slice(4 * (3 * w + 10) + 1, 4 * (3 * w + 10) + 3)),
        [25, 60],
      );
      assert.equal(staged[30 * w + 10], 109);
    });
    assert.deepEqual(raw, before);
  });
  test("a foreground adjustment never suppresses fine tracing over the far bank", () => {
    const {depth,paint,project} = fixture();
    paint(10,25,60,80);
    const staged = depth.slice();
    for(let y=25;y<60;y++) staged[y*w+10]=109;
    for(let y=100;y<110;y++) staged[y*w+10]=45;
    const patch = {
      spans:[{x:10,top:25,end:110}],
      saved: Uint8Array.from({length:85},(_,i) => depth[(25+i)*w+10]),
    };
    const data = project(staged,patch);
    assert.deepEqual(planes(data,10),[[25,60,80,109]]);
    const header=4*(3*w+10);
    assert.deepEqual(Array.from(data.slice(header+1,header+3)),[25,60]);
  });
  test("profiles follow arbitrary column positions and rank by contact instead of height", () => {
    const { paint, project } = fixture();
    for (const x of [0, 5, 9, 30, 31]) {
      paint(x, 10, 35, 99);
      paint(x, 35, 39, 76);
      paint(x, 40, 53, 90);
    }
    const data = project();
    assert(data.slice(0, 12 * w).every((v) => !v));
    for (const x of [0, 5, 9, 30, 31])
      assert.deepEqual(planes(data, x), [
        [35, 39, 84, 76],
        [40, 53, 70, 90],
        [10, 35, 61, 99],
      ]);
    assert.deepEqual(planes(data, 1), []);
  });
  test("sky and water split the intervals, foreground and missing fits are rejected", () => {
    const { zones, depth, paint, project } = fixture();
    paint(3, 10, 35, 255);
    paint(8, 10, 34, 60);
    paint(9, 10, 30, 132);
    paint(6, 60, 66, 102);
    paint(7, 10, 11, 80);
    assert.equal(project(), null);
    paint(16, 10, 37, 80);
    zones[(20 * w + 16) * 4] = 255;
    zones[(31 * w + 16) * 4 + 1] = 255;
    assert.deepEqual(planes(project(), 16), [
      [10, 20, 80, 80],
      [21, 31, 80, 80],
      [32, 37, 80, 80],
    ]);
    assert.equal(riverGeometry(zones, depth, w, h, [0, 0, 0, 0], 0.4), null);
    assert.equal(riverGeometry(zones, depth, w, h, fit, NaN), null);
    assert.equal(riverGeometry(zones, depth.slice(1), w, h, fit, 0.4), null);
  });
}

// Same apparent wall, different setbacks and arbitrary image columns.
// Generate the data analytically so a shoreline mirror cannot pass.
{
  const w = 192, h = 160, fit = [195, -255, 1, 1];
  const horizon = 0.25, fov = 76, f = w / (fov * Math.PI / 180);
  const tangent = row => f * Math.tan((row - horizon * h) / f);
  function plate() {
    const zones = new Uint8Array(4 * w * h);
    const depth = new Uint8Array(w * h).fill(255);
    const surface = new Uint8Array(4 * w * h);
    for (let i = 120 * w; i < w * h; i++) zones[4 * i + 1] = 255;
    function wall(x, foot, top = 48, end = 88, range = 128) {
      for (let y = top; y < end; y++) {
        const i = y * w + x;
        depth[i] = range;
        surface.set([128, 251, Math.round(tangent(foot) - tangent(y + .5)), 255], 4 * i);
      }
    }
    function project(height = wallHeights(surface, w, h), angle = fov) {
      return riverGeometry(zones, depth, w, h, fit, horizon, null, height, angle);
    }
    function spans(data, x) {
      const k = 4 * (3 * w + x);
      return Array.from({ length: Math.floor(data[k]) }, (_, j) => {
        const start = 4 * (4 * w + data[k + 3] + j);
        return Array.from(data.slice(start, start + 4));
      });
    }
    return { zones, depth, surface, wall, project, spans };
  }
  test("registered heights disambiguate identical range bins without moving the bank", () => {
    const { wall, project, spans, depth, surface } = plate();
    const examples = [[0, 100], [12, 109], [90, 102], [w - 1, 100]];
    for (const [x, foot] of examples) wall(x, foot);
    for (let y = 67; y < 88; y++) depth[y * w + 90] -= 5;
    const original = [depth.slice(), surface.slice()];
    const data = project();
    for (const [x, foot] of examples) {
      const [span, extra] = spans(data, x);
      assert.equal(extra, undefined);
      assert.deepEqual(span.slice(0, 2), [48, 88]);
      assert(Math.abs(span[2] - foot) < .5);
      assert(span[3] < 0);
    }
    assert.deepEqual([depth, surface], original);
  });
  test("an unbroken range with valid support, vegetation, upward faces and near-side extrapolations abstain", () => {
    const { wall, project, spans, zones, surface } = plate();
    wall(12, 105, 48, 88, 100);
    wall(13, 124);
    wall(14, 98);
    wall(15, 101);
    for (let y = 48; y < 88; y++) {
      zones[4 * (y * w + 14) + 2] = 255;
      surface[4 * (y * w + 15) + 1] = 128;
    }
    const data = project();
    assert.deepEqual(data, project(null));
    assert.deepEqual(spans(data, 12), [[48, 88, 95, 100]]);
    assert.equal(wallHeights(surface.subarray(1), w, h), undefined);
  });
  test("occlusion splits a facade and missing calibration preserves the previous solver", () => {
    const { wall, project, spans, zones } = plate();
    wall(19, 105);
    for (let y = 58; y < 62; y++) zones[4 * (y * w + 19) + 2] = 255;
    const fitted = spans(project(), 19).filter(s => s[3] < 0);
    assert.equal(fitted.length, 1);
    assert.deepEqual(fitted[0].slice(0, 2), [62, 88]);
    assert.deepEqual(project(undefined, NaN), project(null));
    assert.deepEqual(project(new Uint8Array(1)), project(null));
  });
}

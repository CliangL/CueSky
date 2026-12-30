import { PerspectiveCamera, Vector3 } from "three";
import { projectSky } from "../web/skyProjection.js";
import { decode, focalWidth, illumination, project } from "../web/landscape/regions.js";
import { lakeForcing } from "../web/landscape/lake-gusts.js";
import { openForecast } from "../web/openForecast.js";
import { fallbackCity, weatherMode, weatherTitle } from "../web/weatherInput.js";
import { weatherKey, weatherReceivedAt, weatherStore } from "../web/weatherStore.js";

import {test} from "node:test";
import assert from "node:assert/strict";
import {createEnvironment,createEnvironmentTrack} from "../web/environment.js";

const config={city:"成都",lat:30.67,lon:104.06,landscape:true};
test("weather cards and sky reject the same bad readings, keep zeros and report missing detail", async (t) => {
  const raw = {source:"open-meteo", weather_code:1, temperature_2m:-3,
    wind_speed_10m:-1, cloud_cover:130, relative_humidity_2m:102,
    cloud_cover_high:0, wind_speed_300hPa:0, elevation:-2, detail:"basic"};
  const store = weatherStore(async () => raw, new EventTarget());
  t.after(store.subscribe("city", () => {}));
  await new Promise(resolve => setImmediate(resolve));
  const live = store.snapshot("city");
  assert.equal(live.temperature_2m, -3);
  assert.equal(live.elevation, -2);
  assert.equal(live.cloud_cover_high, 0);
  assert.equal(live.wind_speed_300hPa, 0);
  for (const key of ["wind_speed_10m", "cloud_cover", "relative_humidity_2m"])
    assert.equal(live[key], null);
  assert.equal(raw.wind_speed_10m, -1);
  assert.match(weatherTitle(live), /基础/);
  assert.match(weatherTitle({...live, detail:"layers"}), /光照估算/);
  assert.match(weatherTitle({source:"met-norway",wind_speed_10m:3}), /高空风缺测/);
  assert.doesNotMatch(weatherTitle({...live, detail:undefined}), /高空风缺测/);
  assert.match(weatherTitle({...live, detail:undefined, wind_speed_300hPa:55}), /高空风缺测/);
});
function frame(time, changes={}, preview=false) {
  const now=Date.parse("2026-"+time+":00+08:00");
  const live={mode:"晴天",timezone:"Asia/Shanghai",cloud_cover:12,temperature_2m:22,...changes};
  const {options,profile}=createEnvironment().update({
    config,now,live,preview:preview ? {now,live} : null
  });
  return createEnvironmentTrack()(options,profile,null,now,0,false);
}
test("shared sky and lighting use local time and preserve optional layers",()=>{
  for(const time of ["03-21T06:50","07-15T12:00","10-15T18:00","12-21T23:00"]){
    const real=frame(time), simulation=frame(time,{},true), previous=frame(time,{source:"open-meteo"});
    assert.equal(previous.observation.source,"open-meteo");
    assert.equal(simulation.observation.source,"preview");
    assert.deepEqual(real.value,simulation.value);
    assert.deepEqual(real.lightDir,previous.lightDir);
    assert.deepEqual(real.galactic,previous.galactic);
    assert.deepEqual(real.value,previous.value);
  }
  assert.equal(frame("07-15T12:00").phase,"day");
  assert.equal(frame("12-21T23:00").phase,"night");
  const rainy=frame("07-15T12:00",{mode:"大雨",precipitation:12,cloud_cover:98,wind_speed_300hPa:90});
  assert.ok(rainy.value.cover>frame("07-15T12:00").value.cover);
  assert.equal(rainy.observation.readings.wind_speed_300hPa,90);
});
test("missing optional observations trigger fallbacks without changing zero or negative temperatures",()=>{
  const {readings}=frame("01-15T12:00",{cloud_cover:-1,temperature_2m:-10,wind_speed_10m:0,wind_direction_10m:400,
    precipitation:-1,elevation:-40,relative_humidity_2m:110,direct_radiation_instant:Infinity}).observation;
  for(const k of ["wind_direction_10m","cloud_cover","precipitation","relative_humidity_2m","direct_radiation_instant"])
    assert.equal(readings[k],null);
  assert.equal(readings.temperature_2m,-10);
  assert.equal(readings.elevation,-40);
  assert.equal(readings.wind_speed_10m,0);
});

test('the first live report replaces only an unseen ambient placeholder; later forecasts keep the original transition', async()=>{
  const {firstObservation} = await import('../web/landscape/opening-index.js');
  const now=Date.parse('2026-07-15T14:00:00+08:00');
  const env=createEnvironment();
  const map={revision:'current'};
  const read=live=>env.update({config,now,live,map,bg:'wall'});
  const ambient=read(undefined);
  const weather=read({source:'met-norway',mode:'多云',wind_speed_10m:10,wind_direction_10m:98,cloud_cover:63});
  const next=read({source:'open-meteo',mode:'晴天',wind_speed_10m:18,wind_direction_10m:215,cloud_cover:2});
  const start=(prev=ambient.options,live=weather.options,poster='')=>firstObservation(prev,live,poster);
  assert(start());
  assert(!firstObservation(ambient.options,weather.options,undefined));
  assert(!start(undefined,undefined,'leaving'));
  assert(!start(weather.options,next.options));
  assert(!start(ambient.options,ambient.options));
  assert(!start(ambient.options,{...weather.options,bg:'next'}));
  for(const change of [{lat:1},{lon:1},{city:'重庆'},{source:'preview'},{source:'studio'}]){
    assert(!start(ambient.options,{...weather.options,environment:{...weather.options.environment,...change}}));
  }
  const compare=createEnvironmentTrack(),track=createEnvironmentTrack();
  const sample=(fn,{options,profile},tick,firstObservation=false)=>fn({...options,firstObservation},profile,map,now,tick,false);
  sample(track,ambient,0);
  const atStart=sample(track,weather,100,start());
  assert.deepEqual(atStart.value,sample(compare,weather,100).value);
  assert.equal(atStart.transitioning,false);
  assert(sample(track,next,360,start(weather.options,next.options)).transitioning);
  assert(!sample(track,next,2050).transitioning);
});

test('public model snow reaches the same photo selector as measured and preview readings', async () => {
  const { modelWeather } = await import('../preview/full/weather.js');
  const { selectionForFrame } = await import('../web/season-selection.js');
  const when = '2026-01-15T02:00:00Z', now = Date.parse(when);
  const data = modelWeather({ properties: { meta: { updated_at: when }, timeseries: [{
    time: when, data: { instant: { details: { air_temperature: -6, relative_humidity: 98 } },
      next_1_hours: { summary: {symbol_code: 'heavysnow'}, details: {precipitation_amount: 3} } },
  }] } }, now);
  const choose = selectionForFrame(({evidence}) => ({evidence}));
  function evidence(extra = {}, receipt = now, delta = 0) {
    const {options, profile} = createEnvironment().update({config, live: {...data, ...extra}, now});
    const f = createEnvironmentTrack()(options, profile, null, now, 0, false);
    return choose({...f, observation: {...f.observation, receivedAtMs: receipt}, timeMs: now + delta}).evidence;
  }
  const actual = evidence({history:[{date:'2026-01-14',mean:-6}]});
  assert.equal(actual.atMs, now);
  assert.equal(actual.depthCm, null);
  assert(actual.intensity > 0);
  assert.deepEqual(actual, evidence({source:'open-meteo'}));
  assert.equal(evidence({snow_depth:0}).depthCm, 0);
  assert.equal(evidence({snow_depth:0.11}).depthCm, 11);
  assert.equal(evidence({snow_depth:-1}).depthCm, null);
  assert.equal(evidence({time:'2026-01-15T10:01'}).atMs, null);
  assert.equal(evidence({source:'unrecognised'}).atMs, null);
  assert.equal(evidence({}, now, 3600000).atMs, null);
  assert.equal(evidence({}, now + 1).atMs, null);
});

test('last quarter of an hour still uses an observation available at receipt', async () => {
  const { modelWeather } = await import('../preview/full/weather.js');
  const row = (time) => ({time, data: {instant:{details:{air_temperature:1}},
    next_1_hours:{summary:{symbol_code:'fair_day'}}}});
  const updated_at = '2026-01-15T02:00:00Z';
  const timeseries = [row('2026-01-15T03:00:00Z'), row(updated_at)];
  const read = (at) => modelWeather({properties:{meta:{updated_at}, timeseries}}, Date.parse(at)).time;
  assert.equal(read('2026-01-15T02:59:59Z'), '2026-01-15T10:00');
  assert.equal(read('2026-01-15T03:00:00Z'), '2026-01-15T11:00');
});

test('one active sky per desktop: project once, preserve phase on remount and isolate preview', async () => {
  const {skyTimeline} = await import('../web/landscape/cloud-state.js');
  const host = {}, a = skyTimeline(host), b = skyTimeline();
  const frame = (bearing, speed = 30, source = 'met-norway', lat = 30.27) => ({
    observation: {lat, lon: 120.16, source}, profile: {flash:true},
    value: {bearing, windEast:speed, windNorth:0, gust:0},
  });
  const start = a(frame(0),0);
  assert.deepEqual(start.layers, b(frame(0),0).layers);
  assert.deepEqual(start.shapeSeed, b(frame(98),0).shapeSeed);
  assert.deepEqual(start.layers, a(frame(0,0),0.1).layers);
  let east, side;
  for (let i=0; i<10; i++) east = a(frame(0),0.1);
  for (let i=0; i<60; i++) side = b(frame(90),1/60);
  const resumed = skyTimeline(host)(frame(90),0);
  const near = (x,y) => assert(Math.abs(x-y) < 1e-10, `${x} != ${y}`);
  for (const [key, offset] of [['cloudDrift',0],['cloudDrift',2],['cirrusDrift',0]]) {
    const x = east.layers[key][offset] - start.layers[key][offset];
    assert(x>0);
    near(resumed.layers[key][offset], start.layers[key][offset]);
    near(resumed.layers[key][offset+1], x);
    near(side.layers[key][offset+1], x);
  }
  near(east.flow, resumed.forward);
  assert.deepEqual(a(frame(0),30).layers, east.layers);
  assert.equal(a(frame(0,30,'preview'),0.2).time,0.2);
  assert.deepEqual(a(frame(0),0).layers, east.layers);
  for(let i=0;i<10;i++) east = a(frame(0,-30),0.1);
  near(east.layers.cirrusDrift[0], start.layers.cirrusDrift[0]);
  assert.notDeepEqual(a(frame(0,30,'met-norway',35),0).shapeSeed, start.shapeSeed);
  assert.equal(skyTimeline()(frame(0),0).time, 0);
});

test('lightning, shower, fog, star and meteor state survive camera switches', async () => {
  const {skyTimeline} = await import('../web/landscape/cloud-state.js');
  const layer={}, first=skyTimeline(layer), second=skyTimeline();
  const sample=(sky,bearing,dt,enabled=true)=>sky({observation:{lat:31,lon:121},
    profile:{flash:true},value:{windEast:1,windNorth:2,bearing}},dt,enabled);
  let one,two;
  for (let i=0;i<15;i++) {one=sample(first,20,.1);two=sample(second,110,.1);}
  assert(one.strike);
  for (const k of ['strike','fog','stars','shower','time']) assert.deepEqual(one[k],two[k]);
  const remount = sample(skyTimeline(layer),110,0);
  assert.equal(remount.meteor,one.meteor);
  assert.equal(remount.strike,one.strike);
  assert.equal(sample(first,20,0,false).strike,null);
  for(let i=0;i<10;i++) one=sample(first,20,.1);
  assert.equal(one.strike,null);
});

test('high cloud weather is continuous across dates, camera changes and suspended frames', async () => {
  const {skyTimeline} = await import('../web/landscape/cloud-state.js');
  const utc = Date.UTC(2026, 11, 24, 0);
  const frame = (timeMs, bearing = 0, speed = 20) => ({
    timeMs, observation: {lat:30.27,lon:120.16,source:'met-norway'},
    value: {bearing,windEast:3,windNorth:4,highWindEast:speed,highWindNorth:0},
  });
  const cold = (at) => skyTimeline()(frame(at), 0).layers.iceCycle;
  for (const boundary of [utc, utc + 12*3600000, utc + 16*3600000]) {
    const before = cold(boundary - 1), after = cold(boundary + 1);
    assert(before.every((x,i)=>Math.abs(x-after[i]) < 1e-6));
    assert.deepEqual(after, cold(boundary + 1));
    assert.notDeepEqual(after, cold(boundary + 86400001));
  }
  const clock=skyTimeline(), next=utc+86400000;
  const start=clock(frame(utc),0).layers;
  const a=clock(frame(utc+100),.1).layers;
  const b=clock(frame(utc+100,110),0).layers;
  assert.deepEqual(a.iceFrame.slice(2), b.iceFrame.slice(2));
  assert.notDeepEqual(a.iceFrame.slice(0,2), b.iceFrame.slice(0,2));
  assert.deepEqual(b.iceCycle, cold(utc+100));
  assert.deepEqual(clock(frame(next,110),30).layers,b);
  const resume=clock(frame(next,110,0),.1).layers;
  assert.deepEqual(resume.iceFrame,b.iceFrame);
  assert(resume.iceCycle.slice(0,3).every((x,i)=>Math.abs(x-b.iceCycle[i])<.001));
  const reversed=clock(frame(next,0,-20),.1).layers;
  assert.deepEqual(reversed.iceFrame,start.iceFrame);
});

const localNow = Date.parse("2026-12-25T20:30:00+08:00");
const atCity = { city: "成都", lat: 30.67, lon: 104.06, landscape: true };
const input = {
  time: "2026-12-25T20:30",
  temperature_2m: 4.9,
  weather_code: 1,
  is_day: 0,
  interval: 900,
  cloud_cover: 43,
  cloud_cover_low: 0,
  cloud_cover_mid: 43,
  cloud_cover_high: 1,
  direct_radiation_instant: 0,
  diffuse_radiation_instant: 0,
  wind_speed_10m: 2.3,
  wind_direction_10m: 29,
  wind_speed_850hPa: 15.7,
  wind_direction_850hPa: 36,
  wind_speed_600hPa: 43.7,
  wind_direction_600hPa: 283,
  wind_speed_300hPa: 190,
  wind_direction_300hPa: 280,
};
const localModel = (patch = {}) =>
  openForecast({ current: { ...input, ...patch }, timezone: "Asia/Shanghai" });
function sampleInput(live, map = {}) {
  const { profile, options } = createEnvironment().update({
    config: atCity,
    now: localNow,
    live,
    map,
  });
  return createEnvironmentTrack()(options, profile, map, localNow, 0, false);
}

test("missing and calm winds animate only the lake, including a zero preview slider", () => {
  const calm = { wind_speed_10m: 0, wind_gusts_10m: 0, wind_direction_10m: 90 };
  const missing = sampleInput(null);
  const still = frame("07-15T12:00", calm);
  const preview = frame("07-15T12:00", calm, true);
  assert.equal(missing.observation.readings.wind_speed_10m, null);
  for (const scene of [missing, still, preview]) {
    const c = scene.value;
    assert.equal(Math.hypot(c.windEast, c.windNorth, c.lowWindEast, c.lowWindNorth), 0);
    const lake = lakeForcing(c, c.bearing);
    assert.ok(Math.abs(lake.mean - 10) < 1e-8);
    assert.ok(lake.peak > lake.mean && lake.directional > 0);
  }
  for (const scene of [still, preview])
    assert.equal(scene.observation.readings.wind_speed_10m, 0);
  const wind = (speed, gust) => lakeForcing(frame("07-15T12:00", {
    ...calm, wind_speed_10m: speed, wind_gusts_10m: gust,
  }).value, 180);
  assert.equal(wind(0, 24).peak, 24);
  assert.equal(wind(2, 4).mean, 2);
  assert.equal(wind(18, 26).peak, 26);
});

test("same input across templates: code 1 keeps measured cover, three pressure winds and zero irradiance", () => {
  for (const is_day of [0, 1])
    for (const map of [
      { revision: "A" },
      { resources: { version: 2 } },
      { revision: "new" },
    ]) {
      const data = localModel({ is_day });
      assert.match(weatherTitle(data), /Open-Meteo.*模型预报.*20:30.*43%/);
      const {
        profile,
        value,
        observation: o,
      } = sampleInput({ ...data, mode: "晴天" }, map);
      assert.equal(profile.mode, "晴间多云");
      assert.equal(profile.night, !is_day);
      assert.deepEqual(
        [profile.cover, value.cover, value.low, value.mid, value.high],
        [0.43, 0.43, 0, 0.43, 0.01],
      );
      assert.ok(value.fairSky < 1);
      assert.equal(o.rawCode, 1);
      assert.equal(o.kind, "model");
      assert.equal(o.validAtMs, localNow);
      assert.equal(o.accumulation, "preceding");
      assert.deepEqual(o.windBasis, ["level", "level", "level"]);
      assert.ok(o.missing.includes("visibility"));
      assert.equal(o.readings.direct_radiation_instant, 0);
      assert.ok(!o.missing.includes("diffuse_radiation_instant"));
      assert.deepEqual(
        ["wind", "lowWind", "midWind", "highWind"].map(
          (k) => +Math.hypot(value[k + "East"], value[k + "North"]).toFixed(2),
        ),
        [2.3, 15.7, 43.7, 190],
      );
    }
  const partial = sampleInput(
    localModel({
      surface_pressure: 800,
      wind_speed_600hPa: 0,
      wind_direction_600hPa: null,
      wind_direction_300hPa: null,
    }),
  );
  assert.deepEqual(partial.observation.windBasis, [
    "surface",
    "level",
    "surface",
  ]);
  assert.equal(partial.value.midWindNorth, 0);
  assert.throws(
    () =>
      openForecast({
        current: input,
        current_units: { wind_speed_10m: "m/s" },
      }),
    /单位/,
  );
});

test("unknown, missing and clear are distinct; no double counting across precipitation phases", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 94, 100].map(weatherMode), [
    "晴天",
    "晴间多云",
    "多云",
    "阴天",
    "未知",
    "未知",
    "未知",
  ]);
  const missing = sampleInput(null);
  assert.equal(missing.observation.kind, "ambient");
  assert.equal(missing.profile.mode, "未知");
  assert.equal(missing.observation.readings.cloud_cover, null);
  assert.ok(
    missing.profile.cover > 0 && missing.profile.cover === missing.value.cover,
  );
  assert.deepEqual(missing.observation.windBasis, [
    "missing",
    "missing",
    "missing",
  ]);
  const unknown = sampleInput(localModel({ weather_code: 101 }));
  assert.equal(unknown.value.greySky + unknown.value.fairSky, 0);
  assert.equal(unknown.profile.effectRate, 0);
  const clear = sampleInput(localModel({ weather_code: 0, cloud_cover: 12 }));
  assert.equal(clear.profile.cover, 0.12);
  assert.equal(clear.profile.night, true);
  assert.equal(
    sampleInput(localModel({ weather_code: 2, cloud_cover: 0 })).profile.cover,
    0,
  );
  const rain = sampleInput(
    localModel({
      weather_code: 63,
      rain: 0.5,
      showers: 0.25,
      precipitation: 0.75,
    }),
  );
  assert.equal(rain.profile.effectRate, 3);
  const snow = sampleInput(
    localModel({ weather_code: 73, snowfall: 0.25, precipitation: 2 }),
  );
  assert.equal(snow.profile.effectRate, 1);
  assert.equal(snow.profile.surfaceRain, 0);
  assert.equal(snow.profile.rateEstimated, false);
});

test("cached code is corrected once, offline/old and future frames cannot indefinitely refresh it", async (t) => {
  let tick = localNow,
    next = { ...localModel(), mode: "晴天" };
  const store = weatherStore(
    async () => {
      if (!next) throw Error("offline");
      return next;
    },
    new EventTarget(),
    () => tick,
  );
  t.after(store.subscribe("x", () => {}));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(store.snapshot("x").mode, "晴间多云");
  tick += 900000;
  next = { ...next, stale: true };
  await store.retry("x");
  assert.equal(weatherReceivedAt(store.snapshot("x")), localNow);
  next = null;
  await store.retry("x");
  assert.equal(store.snapshot("x").stale, true);
  tick += 2700000;
  next = localModel();
  await store.retry("x");
  assert.equal(store.snapshot("x"), null);
  next = localModel({ time: "2026-12-25T22:00" });
  await store.retry("x");
  assert.equal(store.snapshot("x"), null);
});

test("fixed photo rays agree with Three.js, including at the frame edges", () => {
  const rad = Math.PI / 180;
  for (const [bearing, fov, horizon] of [[110,68,.65],[247.5,82,.51],[350,75,.6]]) {
    const aspect = 16/9;
    const area = {bearing, fov, horizon, aspect};
    const vertical = 2*Math.atan(Math.tan(fov*rad/2)/aspect)/rad;
    const camera = new PerspectiveCamera(vertical, aspect, .01, 100);
    camera.setViewOffset(16,9,0,(.5-horizon)*9,16,9);
    assert.ok(Math.abs(camera.projectionMatrix.elements[0]/2-focalWidth(fov)) < 1e-10);
    for (const yaw of [-fov/2, 0, fov/2, 61]) {
      for (const alt of [0,12,23,52]) {
        const az = (bearing+yaw+360)%360;
        const [x,y] = project({az,alt},area);
        const point = new Vector3().setFromSphericalCoords(1,(90-alt)*rad,(180-yaw)*rad);
        const ndc = point.project(camera);
        assert.ok(Math.abs(x-(ndc.x+1)/2)<1e-9 && Math.abs(y-(1-ndc.y)/2)<1e-9);
      }
    }
    const ray = {sun:{az:bearing+170,alt:15},moon:{az:bearing,alt:0},windEast:3,windNorth:4};
    const {sun,moon,speed} = illumination(ray,area,0);
    assert.ok(sun.every(Number.isFinite) && (sun[0]<0 || sun[0]>1));
    assert.deepEqual(moon,[.5,horizon]);
    assert.equal(speed,5);
  }
});

test("new plates fit one fixed sky before cropping, without changing the source camera", () => {
  const camera = Object.freeze({bearing:99, fov:72, horizon:.65});
  const map = {v:1, cols:16, rows:8, runs:[0,64], width:1600, height:900,
    resources:{version:2,camera}};
  const sky = decode(map).skyCamera;
  assert.equal(sky.fov,180);
  assert.equal(sky.bearing,99);
  assert.ok(sky.horizon > .5 && sky.horizon < .65);
  assert.deepEqual(projectSky(map,1600,900).camera,sky);
  assert.deepEqual(projectSky(map,1440,1080,10).camera,sky);
  const {sun,moon} = illumination({sun:{az:54,alt:9},moon:{az:144,alt:9},
    windEast:0,windNorth:0},sky,0);
  assert.equal(sun[0],.25);
  assert.equal(moon[0],.75);
  assert.equal(sun[1],moon[1]);
  assert.ok(decode({...map,runs:[0,48]}).skyCamera.horizon < sky.horizon);
  const window = {...map,type:"interior",runs:[16,48]};
  assert.equal(decode(window).skyCamera.horizon,camera.horizon);
  assert.equal(decode(window).skyCamera.fov,180);
  const legacy = {...window,hash:"792d0d50d902713adf07d7c0d8f5a5a12dbad7409905f42084962f4231fa40ef"};
  assert.equal(decode(legacy).skyCamera,null);
  assert.equal(projectSky(legacy,1600,900).camera.fov,72);
  assert.equal(decode({...map,resources:{camera:{...camera,fov:180}}}).skyCamera,null);
  assert.equal(decode({...map,resources:{}}).skyCamera,null);
});

import { windowProfile, windowRain } from "../web/windowWeather.js";
import { velocity } from "../web/landscape/climate.js";
const glassMap = {
  type:"interior", native:true, hash:"a".repeat(64), revision:"b".repeat(64),
  manifest:{version:2,capabilities:{window:true}},
  resources:{version:2,camera:{bearing:247.5}},
  windowWeather:{version:1,source:"a".repeat(64),revision:"b".repeat(64),
    bearing:247.5,heightM:90,exposure:1,normalDeg:247.5},
};
test("window exposure is opt-in and bound to a matching indoor view",()=>{
  const read = changes => windowProfile({...glassMap,windowWeather:{...glassMap.windowWeather,...changes}});
  assert.ok(read({}));
  for(const invalid of [{source:"e".repeat(64)},{revision:"d".repeat(64)},
    {bearing:247},{heightM:"90"},{url:"unexpected"},{normalDeg:null},{version:2},{revision:"lens-B"},{heightM:NaN},{heightM:-1},
    {heightM:651},{exposure:-.5},{exposure:1.2},{normalDeg:360},{normalDeg:"50"}])
    assert.equal(read(invalid),undefined);
  for(const map of [null,{}, {...glassMap,windowWeather:null}, {...glassMap,type:"outdoor"},
    {...glassMap,resources:{version:2}}, {...glassMap,resources:{version:1,camera:{bearing:90}}}])
    assert.equal(windowProfile(map),undefined);
  assert.equal(windowRain({}, {rain:true},0),undefined);
});
test("window wind projection and catch respond to aspect, height and shelter without changing forecast",()=>{
  const wet={rain:true,intensity:.8};
  const at=(heading, changes={}, speed=20, conditions=wet)=>{
    const [windEast,windNorth]=velocity(speed,heading);
    const site=windowProfile({...glassMap,windowWeather:{...glassMap.windowWeather,...changes}});
    const c=Object.freeze({windEast,windNorth,gust:0,bearing:247.5,windowWeather:site});
    return windowRain(c,conditions,0);
  };
  const front=at(247.5),back=at(67.5),left=at(157.5),right=at(337.5);
  assert.ok(front.normal>20 && back.normal<0 && Math.abs(front.cross)<1e-6);
  assert.ok(left.cross>0 && right.cross<0);
  assert.ok(front.load>left.load && left.load>back.load);
  assert.ok(at(247.5,{heightM:10}).load<front.load);
  assert.ok(at(247.5,{normalDeg:67.5}).load<front.load);
  assert.equal(at(247.5,{exposure:0}).load,0);
  assert.equal(at(247.5,{},20,{rain:false}).load,0);
  assert.equal(at(247.5,{},0).load,at(67.5,{},0).load);
  assert.ok(at(247.5,{},100,{rain:true,intensity:1}).load<=1);
});
test("the window profile does not follow the forecast onto another wallpaper",()=>{
  const now=Date.parse("2026-07-15T12:05:00+08:00");
  const live={mode:"下雨",weather_code:65,rain:9,wind_speed_10m:36,wind_direction_10m:248,
    timezone:"Asia/Shanghai",cloud_cover:96};
  const {options,profile}=createEnvironment().update({config,now,live,preview:{now,live}});
  const track=createEnvironmentTrack();
  const high=track(options,profile,glassMap,now,0,false);
  const old=track(options,profile,{...glassMap,windowWeather:undefined},now,0,false);
  assert.equal(high.value.windowWeather.heightM,90);
  assert.equal(old.value.windowWeather,undefined);
  const {windowWeather,...base}=high.value;
  assert.deepEqual(base,old.value);
});

import { bindWindowWeather } from "../sky/window-weather.js";
test("packaged window data stays bound to the source, revision, window and outward bearing",()=>{
  const {windowWeather: site, ...map}=glassMap;
  assert.deepEqual(bindWindowWeather(site,map),site);
  assert.deepEqual(bindWindowWeather(site,{...map,seasonId:"c".repeat(64)}),site);
  for (const change of [{native:false},{draft:true},{hash:"a".repeat(63)+"b"},
    {revision:"1".repeat(64)},{type:"outdoor"},{manifest:{version:2,capabilities:{window:false}}},
    {resources:{version:2,camera:{bearing:138}}}])
    assert.throws(()=>bindWindowWeather(site,{...map,...change}));
  for(const data of [null,[],{...site,unexpected:true},{...site,normalDeg:-1},
    {...site,bearing:248},{...site,exposure:Infinity},{...site,heightM:"90"}])
    assert.throws(()=>bindWindowWeather(data,map));
  for(const k of Object.keys(site)){
    const missing={...site};delete missing[k];
    assert.throws(()=>bindWindowWeather(missing,map));
  }
});

test("unspecified city uses the picker grid and retains saved coordinates", async () => {
  const { cityGroups } = await import("../web/cityDirectory.js");
  const picked = cityGroups[0].cities.find(c => c.city === fallbackCity.city);
  assert.equal(weatherKey(), weatherKey(picked.lat, picked.lon));
  assert.equal(weatherKey(30.67, 104.06), "lat=30.67&lon=104.06");
  const { options } = createEnvironment().update({ config: {}, live: { mode: "晴天" } });
  assert.equal(options.lat, picked.lat);
  assert.equal(options.lon, picked.lon);
});

test("diffuse daylight limits the solar disc without inventing clouds or changing the provider", () => {
  const clear = { source:"open-meteo", weather_code:0, cloud_cover:0,
    cloud_cover_low:0, cloud_cover_mid:0, cloud_cover_high:0 };
  const dim = { ...clear, direct_radiation_instant:0, diffuse_radiation_instant:140 };
  const { value, observation } = frame("07-15T12:00", dim);
  assert.equal(observation.rawCode, 0);
  assert.deepEqual([value.cover,value.low,value.mid,value.high], [0,0,0,0]);
  assert.equal(value.direct, 0);
  assert.ok(value.skyObscurity > .65);
  assert.equal(value.obscurity, 0);
  for (const input of [clear, { ...dim, diffuse_radiation_instant:0 },
                        { ...dim, direct_radiation_instant:null },
                        { ...dim, direct_radiation_instant:780 }]) {
    const { value: day } = frame("07-15T12:00",input);
    assert.equal(day.direct, 1);
    assert.equal(day.skyObscurity, 0);
  }
  assert.equal(frame("07-15T23:00",dim).value.skyObscurity,0);
  assert.equal(frame("07-15T12:00",{...clear,relative_humidity_2m:99}).value.skyObscurity,0);
  const wetAir = frame("07-15T12:00",{...clear,relative_humidity_2m:91,visibility:9800});
  const dryAir = frame("07-15T12:00",{...clear,visibility:9800});
  assert.ok(wetAir.value.skyObscurity > dryAir.value.skyObscurity);
  assert.equal(wetAir.value.obscurity, dryAir.value.obscurity);
  assert.match(weatherTitle({...clear,visibility:9800}),/能见度 9.8 km/);
});

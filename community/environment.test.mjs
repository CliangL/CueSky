import {test} from "node:test";
import assert from "node:assert/strict";
import {createEnvironment,createEnvironmentTrack} from "../web/environment.js";

const config={city:"成都",lat:30.67,lon:104.06,landscape:true};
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

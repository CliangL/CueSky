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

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

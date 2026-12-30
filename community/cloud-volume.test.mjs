import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

test("the cloud pass reacquires both noise volumes after a shared 3D display LUT", async () => {
  const hooks = registerHooks({
    load(url, context, next) {
      if (!url.endsWith(".glsl?raw")) return next(url, context);
      const source = readFileSync(new URL(url), "utf8");
      return { format: "module", shortCircuit: true, source: "export default " + JSON.stringify(source) };
    },
  });
  const { cloudVolume } = await import("../web/landscape/cloud-volume.js")
    .finally(() => hooks.deregister());
  const volumes = [], planes = [], uploads = [], sizes = [];
  let slot, frames = 0;
  const gl = {
    TEXTURE0: 0, TEXTURE_2D: 2, TEXTURE_3D: 3,
    FRAMEBUFFER_COMPLETE: 1,
    activeTexture(unit) { slot = unit; },
    bindTexture(target, texture) {
      (target === gl.TEXTURE_3D ? volumes : planes)[slot] = texture;
    },
    texImage3D(...args) {
      uploads.push(args[3]);
      volumes[slot].source = args.at(-1);
    },
    texImage2D(...args) { planes[slot].source = args.at(-1); },
    texParameteri() {}, generateMipmap() {}, texStorage2D() {},
    bindFramebuffer() {}, framebufferTexture2D() {}, viewport(x,y,w,h) {sizes.push([w,h]);},
    checkFramebufferStatus() { return gl.FRAMEBUFFER_COMPLETE; },
  };
  const inputs = { body: {}, detail: {}, weather: {} };
  const volume = cloudVolume(gl, () => ({}), () => () => {
    assert.equal(volumes[0].source, inputs.body);
    assert.equal(volumes[1].source, inputs.detail);
    assert.equal(planes[13].source, inputs.weather);
    ++frames;
  }, inputs);
  const sky = { cover: [1, 0, 1, 0], cloudLayout: [1, 0, 0, 0],
    skyLens: [.5], valley: [0, 0], climate: [0] };
  volume.prepare();
  const atlas = planes[13];
  volume.draw(sky);
  const photo = planes[0] = {}, zones = planes[1] = {};
  // A display pass may select arbitrary units, even across a clear interval.
  for (const unit of [0, 1]) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_3D, { source: "display LUT" });
  }
  volume.draw({ ...sky, cover: [0, 0, 0, 0] });
  volume.draw({ ...sky, cover: [.08, .08, 0, 0] });
  assert.equal(frames, 2);
  volume.draw(sky,true);
  volume.draw(sky,false);
  assert.deepEqual(sizes,[[1536,1536],[1536,1536],[768,768],[1536,1536]]);
  assert.equal(planes[0], photo);
  assert.equal(planes[1], zones);
  assert.equal(planes[13], atlas);
  assert.deepEqual(uploads, [128, 32]);
});

test("middle deck geometry follows weather through twilight while low clouds still lift", async () => {
  const { cloudModel } = await import("../web/landscape/cloud-model.js");
  const profile = { baseM: 1600, rangeM: 5400, thickness: .32, pool: 1, waterMist: .5, ridge: true };
  const sky = (alt, weather = {}) => cloudModel(profile, {
    cover: .45, mid: .45, high: 0, low: 0, greySky: 0, temperature: 11,
    humidity: .54, mist: 0, rain: 0, snowing: 0, windEast: 5, windNorth: 12,
    gust: 0, direct: .7, obscurity: 0, bearing: 0,
    sun: { alt, az: 100 }, moon: { alt: 20, az: 270 }, ...weather,
  });
  for (const alt of [-70, -6, 0, 6, 13, 20, 30]) {
    assert.equal(sky(alt).middleLift, 1);
    for (const key of ["greySky", "mist", "rain", "snowing"])
      assert.equal(sky(alt, { [key]: 1 }).middleLift, 0);
    assert.equal(sky(alt, { greySky: .5, mist: .5, rain: .5 }).middleLift, .125);
  }
  assert.equal(sky(30, { snowing: .5 }).middleLift, .5);
  assert.equal(sky(-70).cloudForm[3], 0);
  assert.equal(sky(30).cloudForm[3], 1);
  const low = { mid: 0, low: .45 };
  assert.ok(sky(30, low).cloudLayout[1] > sky(-70, low).cloudLayout[1]);
});

test("a dense lower deck passes moving diffuse light while eclipsing direct rays", () => {
  const read = name => readFileSync(new URL("../web/landscape/" + name + ".glsl", import.meta.url), "utf8");
  const march = read("cloud-march"), optics = read("cloud-optics"), sky = read("atmosphere");
  // Use the 3D parcel already sampled for low-level shear. No additional
  // ray march, texture reads, or change to the middle and high channels.
  assert.match(march, /erosion0=[^;]*eddy[^;]*lift0[^;]*curl0;/);
  assert.match(march, /layer==0\?lowDiffuseGap\(erosion0,trans,sheet\):0\./);
  assert.match(march, /opacity=mix\(alpha,1\.-gap,seal\)/);
  assert.match(march, /gain=\(1\.-seal\*trans\)\*phase/);
  // The plate, the calibrated atlas and the non-volume fallback must
  // all preserve thinner portions of the bank.
  assert.match(optics, /deck\.y=mix\(deck\.y,m\.y,[^;]*lowCanopy\(\)\)/);
  assert.match(optics, /opacity=mix\(opacity,m\.y,lowCanopy\(\)\)/);
  assert.match(optics, /gap=lowDiffuseGap\(-roll[^;]*scud/);
  assert.match(optics, /deck\.y=mix\(deck\.y,1\.,lowCanopy\(\)\)/);
  // Discs and starlight must be obscured before the independently
  // advected middle cloud and the translucent foreground are composed.
  const dome = sky.slice(sky.indexOf("vec3 skydome("));
  const stages = ["sky=moonLight(", "sky=mix(sky,fill,canopy)", "mid=middleCloud(", "sky=alpineAir("];
  let end = -1;
  for (const stage of stages) {
    const position = dome.indexOf(stage);
    assert.ok(position > end, stage);
    end = position;
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { environmentPasses } from "../web/landscape/environment-passes.js";

test("calibrated environment preserves native strips, the reflection crop and river bindings", () => {
  const river = {}, scene = {}, frame = {}, texture = {};
  const own = kind => kind === "Texture" ? texture : frame;
  let bound = river, target = scene, clipped = true, fail = false;
  let box = [318, 0, 2500, 2160], view, alloc = 0;
  const gl = {
    TEXTURE0: 100, TEXTURE_BINDING_2D: 1, FRAMEBUFFER_BINDING: 2, SCISSOR_BOX: 3,
    RGBA32F: 32, FRAMEBUFFER_COMPLETE: 9,
    getParameter(key) { return [null, bound, target, new Int32Array(box)][key]; },
    activeTexture(unit) { assert.equal(unit, 112); },
    bindTexture(_, t) { bound = t; },
    bindFramebuffer(_, f) { target = f; },
    texParameteri() {},
    texImage2D(_, level, fmt, w, h) {
      assert.deepEqual([level, fmt, w, h], [0, 32, 3840, 256]);
      alloc++;
    },
    framebufferTexture2D(_a, _b, _c, t) { assert.equal(t, texture); },
    checkFramebufferStatus() { return 9; },
    viewport(...rect) { view = rect; },
    isEnabled() { return clipped; },
    enable() { clipped = true; },
    disable() { clipped = false; },
    scissor(...rect) { box = rect; },
  };
  const calls = [];
  const program = source => () => {
    assert.equal(bound, texture);
    const ray = source.startsWith("#define AIR_RAYS\n");
    assert.equal(target, ray ? frame : scene);
    assert(clipped);
    if (fail && !ray) throw Error("interrupted");
    calls.push([ray, ...view, ...box]);
  };
  const draw = environmentPasses(gl, own, program, "surface");
  draw({}, 3840, 2160);
  assert.equal(calls.length, 18);
  for (let i = 0; i < 9; i++) {
    const y = i * 256, h = Math.min(256, 2160 - y);
    assert.deepEqual(calls[2*i], [true, 0, -y, 3840, 2160, 318, 0, 2500, h]);
    assert.deepEqual(calls[2*i+1], [false, 0, 0, 3840, 2160, 318, y, 2500, h]);
  }
  assert.deepEqual(box, [318, 0, 2500, 2160]);
  assert(clipped);
  const reference = calls.splice(0);
  const parameter = gl.getParameter;
  gl.getParameter = key => {
    assert.notEqual(key, gl.SCISSOR_BOX, "unexpected GPU synchronization");
    return parameter(key);
  };
  draw({}, 3840, 2160, box);
  assert.deepEqual(calls, reference);
  assert.deepEqual(box, [318, 0, 2500, 2160]);
  gl.getParameter = parameter;
  fail = true;
  clipped = false;
  assert.throws(() => draw({}, 3840, 2160), /interrupted/);
  assert.equal(alloc, 1);
  assert.equal(bound, river);
  assert.equal(target, scene);
  assert(!clipped);
  assert.deepEqual(view, [0, 0, 3840, 2160]);
  // The scratch buffer can be much smaller. It must cover the full sky
  // rather than blending the cropped strip with undefined edge texels.
  clipped = true;
  const allocations = [], passes = [];
  gl.RGBA16F = 16;
  gl.texImage2D = (_, level, fmt, w, h) => allocations.push([fmt,w,h]);
  const run = environmentPasses(gl, own, () => u => {
    passes.push([u.reducedAir, target === scene, clipped, ...view]);
  }, "surface");
  run({},3840,2160,box,true);
  assert.deepEqual(passes, [[1,false,false,0,0,1280,720],[1,true,true,0,0,3840,2160]]);
  assert.equal(bound, river);
  assert.equal(target, scene);
  run({},3840,2160,box,true);
  run({},3840,2160,box,false);
  assert.deepEqual(allocations,[[16,1280,720],[32,3840,256]]);
  assert.equal(passes.at(-1)[0],0);
});

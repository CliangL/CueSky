import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { prepareRiverAtlas, uploadRiverBank } from "../web/landscape/river-bank.js";
import { riverGeometry } from "../web/landscape/river-geometry.js";

// A setback facade behind two piers, a deck and a clear span. The
// atmospheric ordering changes halfway up the building. Only the relief
// fit sees a single upright face both above and below the obstruction.
function crossing() {
  const width = 140, height = 1000, focal = 3800;
  const pixels = new Uint8Array(8 * width);
  const zones = new Uint8Array(4 * width * height);
  const relief = new Uint8Array(width * height);
  const depth = new Uint8Array(width * height).fill(255);
  for (let x = 0; x < width; ++x) {
    const pier = Math.abs(x - 60) <= 3 || Math.abs(x - 110) <= 3;
    const lower = pier ? 666 : 648;
    pixels.set([560 & 255, 560 >> 8, 0, 0], 4 * x);
    pixels.set([lower & 255, lower >> 8, 632 & 255, 632 >> 8], 4 * (width + x));
    for (let y = 560; y < height; ++y)
      if (y < 632 || y >= lower) zones[4 * (width * y + x) + 1] = 255;
    if (x > 90) continue;
    for (let y = 352; y < 552; ++y) {
      const i = width * y + x;
      relief[i] = 557 - y;
      depth[i] = y < 448 ? 155 : 164;
    }
  }
  const channelAtlas = prepareRiverAtlas({ width, spans: 2, pixels }, height);
  const geometry = riverGeometry(zones, depth, width, height, [695, -255, 1, 1],
    .4, null, relief, width * 180 / (Math.PI * focal));
  const gl = {
    texParameteri() {},
    texImage2D(...args) { assert.equal(args.at(-1), geometry); },
    getParameter() {},
  };
  uploadRiverBank(gl, { width, height, geometry, channelAtlas }, {});
  return { width, geometry };
}

test("bridge upload keeps the opening, solid deck, supports and distant face on separate planes", () => {
  const { width, geometry } = crossing();
  const row = (x, y) => {
    const k = 4 * (width * y + x);
    return Array.from(geometry.subarray(k, k + 4));
  };
  assert.deepEqual(row(80, 0), [648, 648, 0, 666]);
  assert.deepEqual(row(60, 0), [666, 648, 0, 666]);
  assert.deepEqual(row(40, 0), [0, 0, 0, 0]);
  assert.equal(row(100, 3)[0], 0);
  const [count, , , offset] = row(80, 3);
  assert.equal(count, 1.5);
  const [roof, base, foot, code] = row(offset, 4);
  assert.deepEqual([roof, base], [352, 552]);
  assert.ok(Math.abs(foot - 557) < 1);
  assert.ok(code < 0);
});

test("ice contact occludes the reflected ray before air and fog, without repainting dry coverage", () => {
  const shader = readFileSync(new URL("../web/landscape/river.glsl", import.meta.url), "utf8");
  const surface = shader.slice(shader.indexOf("vec3 riverSurface("));
  // Both the clear-air and the fog-only variants must attenuate the
  // contact. An edge applied after either pass cuts through its veil.
  const calls = [...surface.matchAll(/\b(riverContact|waterSegment|photoWaterFog)\s*\(/g)];
  assert.deepEqual(calls.map(m => m[1]), ["riverContact", "waterSegment", "photoWaterFog"]);
  const contact = shader.slice(shader.indexOf("vec3 riverContact("), shader.indexOf("vec3 riverColumn("));
  assert.match(contact, /inout\s+float\s+bankShare/);
  assert.match(contact, /bankShare\s*\*=\s*1\.\s*-\s*occlusion/);
  assert.match(contact, /bank\s*\*\s*\(1\.\s*-\s*weight\)/);
});

test("the display pass cannot reapply daylight gain to a mixed, fully resolved shore", () => {
  const shader = readFileSync(new URL("../web/landscape/photo-surfaces/projection.js", import.meta.url), "utf8");
  // With a registered river the legacy share is zero for every R8
  // coverage, including 127 and 128. A legacy liquid keeps its own area.
  const gain = shader.slice(shader.indexOf("vec2 areas="), shader.indexOf("vec3 gain=mix("));
  assert.match(gain, /float legacyArea=1\.-areas\.g\*uWaterPass;/);
  assert.match(gain, /if\(uAir\.z>0\. && axis\.a>=\.5\)legacyArea=areas\.g\*\(1\.-uWaterPass\);/);
  assert.match(gain, /float matchDay=mix\(1\.,uDay,axis\.a\)\*legacyArea;/);
});

test("frozen river relief stays anchored to the plate and distinct from the moving current", () => {
  const source = readFileSync(new URL("../web/landscape/river.glsl", import.meta.url), "utf8");
  const relief = source.slice(source.indexOf("RiverSheet riverSheet("), source.indexOf("vec3 riverSky("));
  assert.doesNotMatch(relief, /riverClock|riverVelocity|riverWaves|riverBand/);
  assert.match(relief, /climate\.z/);
  assert.equal(relief.match(/strainAt\(/g)?.length, 2);
  const surface = source.slice(source.indexOf("vec3 riverSurface("));
  assert.match(surface, /if\(sheet>0\.\)\{\s*plate=riverSheet\(at,pixel,range,/);
  assert.match(surface, /water=mix\(water,slab,sheet\)/);
});

test("stationary ice samples the live sky and shares the shoreline survey with snow", () => {
  const source = readFileSync(new URL("../web/landscape/river.glsl", import.meta.url), "utf8");
  const surface = source.slice(source.indexOf("vec3 riverSurface("));
  assert.match(surface, /openOptics \|\| sheet>0\./);
  assert.match(surface, /riverDomeSky\(p,.*plate\.tilt/);
  assert.match(surface, /riverIce\(p,flow,affinity,channelDepth\)/);
  assert.match(surface, /shelf=.*channelDepth/);
  assert.doesNotMatch(surface, /seasonChannelDepth\(/);
});

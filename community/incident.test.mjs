import { test } from "node:test";
import assert from "node:assert/strict";
import {
  diskVisibility,
  incidentMaterial,
} from "../web/landscape/photo-surfaces/incident.js";

test("Only measured glass participates, preserving authored orientation", () => {
  const planes = Uint8Array.of(41, 124, 18, 128, 59, 12, 140, 0);
  const kinds = Uint8Array.of(0, 255, 0, 0, 250, 0, 0, 0);
  const zones = new Uint8Array(8);
  const create = () => incidentMaterial(planes, kinds, zones, 2, 1, 1.5);
  assert.equal(create(), null);
  kinds[0] = 128;
  const spec = create();
  assert.deepEqual(
    spec.texture(),
    Uint8Array.of(41, 124, 18, 64, 59, 12, 140, 0),
  );
  assert.equal(planes[3], 128);
  assert.ok(Math.abs(spec.f0 - 0.04) < 1e-9);
  for (const fn of ["F_Schlick", "V_GGX_SmithCorrelated", "D_GGX"])
    assert.ok(spec.brdf.includes("float " + fn + "("));
  assert.throws(() => incidentMaterial(planes, kinds, zones, 2, 2, 1.5));
});

test("A bright mullion retains the pane axis without gaining direct glass area", () => {
  const planes = Uint8Array.of(
    38, 128, 67, 255, 38, 128, 154, 255, 201, 128, 79, 128, 128, 128, 186, 255,
  );
  const kinds = new Uint8Array(planes.length);
  kinds[0] = kinds[8] = 255;
  const occluded = new Uint8Array(planes.length);
  const material = incidentMaterial(planes, kinds, occluded, 4, 1, 1.52);
  const packed = material.texture();
  assert.deepEqual(packed, Uint8Array.of(
    38, 128, 67, 255, 38, 128, 154, 0, 201, 128, 79, 128, 128, 128, 186, 0,
  ));
  // An occluded observer does not switch off the sun on other buildings.
  const low = material.illumination([0.5, 0.5, 5], [0.5, 82]);
  const high = material.illumination([0.5, 0.5, 42], [0.5, 82]);
  assert.equal(low.solarDisk[0], 0);
  assert.ok(low.solarGlass[0] > low.solarGlass[1]);
  assert.ok(low.solarGlass[1] > low.solarGlass[2]);
  assert.ok(low.solarGlass[2] < high.solarGlass[2]);
});

test("Solar disk integrates an occluding edge including partial coverage", () => {
  const w = 800,
    h = 400,
    zones = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w / 2; x++) zones[4 * (y * w + x)] = 255;
  const visibility = (x, alt = 3) =>
    diskVisibility(zones, w, h, [x, 0.48, alt], 70, [0.8, 0.9]);
  assert.equal(visibility(0.1), 1);
  assert.ok(visibility(0.499) > 0.5 && visibility(0.499) < 1);
  assert.ok(Math.abs(visibility(0.5) - 0.5) < 1e-6);
  assert.equal(visibility(0.9), 0);
  assert.equal(visibility(-1.8), 0);
  assert.equal(visibility(0.1, -1), 0);
  assert.equal(visibility(0.1, 90), 0);
});

test("Sun behind observer can still light a facade without entering the room", () => {
  const solid = new Uint8Array(64 * 32 * 4).fill(255);
  const material = incidentMaterial(solid, solid, solid, 64, 32, 1.52);
  const sun = material.illumination([-1, 0.4, 6], [0.5, 75]);
  assert.equal(sun.solarDisk[0], 0);
  assert.ok(sun.solarGlass[0] > sun.solarGlass[2]);
  assert.ok(sun.solarGlass.every(Number.isFinite));
  assert.deepEqual(material.sunlight(-2).slice(0, 3), [0, 0, 0]);
});

test("An unobserved oblique disk defers to the room portal, a measured wall blocks it", () => {
  const solid = new Uint8Array(256 * 128 * 4).fill(255);
  const wall = new Uint8Array(solid.length);
  const material = incidentMaterial(solid, solid, wall, 256, 128, 1.45);
  const room = (x) => {
    material.illumination([x, 0.4, 5], [0.5, 80]);
    assert.equal(material.aperture, 0);
    return material.roomBeam;
  };
  assert.equal(room(0.5), 0);
  assert.ok(Math.abs(room(1) - 0.5) < 1e-6);
  assert.equal(room(1.25), 1);
  assert.equal(room(2), 0);
});

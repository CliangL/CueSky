// Versioned image-space calibration. Coordinates are fractions of the
// upright, uncropped source. No paths, shader names or executable settings.
function fields(value, allowed) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    throw Error("Invalid scene calibration fields");
}

const fraction = (n) => Number.isFinite(n) && n >= 0 && n <= 1;

function projectionFor(value, horizon) {
  fields(value, ["scale", "zenith", "anchor", "portraitAnchor"]);
  const { scale, zenith, anchor, portraitAnchor } = value;
  // Even at a very wide crop, the top ray must reach the zenith before
  // the asymptote of the inverse projection. Scale is UV per degree.
  if (
    ![scale, zenith, anchor, portraitAnchor].every(fraction) ||
    Math.max(zenith, anchor) >= horizon ||
    90 * scale <= horizon - Math.min(zenith, anchor)
  )
    throw Error("Invalid scene projection");
  return { scale, zenith, anchor, portraitAnchor };
}

function basinFor(value) {
  fields(value, ["basin"]);
  const { basin } = value;
  // 33 projected sections, from the far bank towards the viewer. A shelf
  // may end outside the frame. Strict spacing must survive GPU conversion.
  if (
    !Array.isArray(basin) ||
    basin.length !== 33 * 4 ||
    !basin.every(Number.isFinite)
  )
    throw Error("Invalid lake basin");
  for (let i = 0; i < basin.length; i += 4) {
    const [left, channel, right, peak] = basin.slice(i, i + 4).map(Math.fround);
    if (!(
      left > 0 &&
      left < channel &&
      channel < right &&
      Number.isFinite(right) &&
      peak >= Math.fround(0.39) &&
      peak <= 1
    ))
      throw Error("Invalid lake basin section");
  }
  return { basin: basin.slice() };
}

function opticsFor(value) {
  fields(value, ["cirrusExtent", "deckExtent"]);
  const { cirrusExtent, deckExtent } = value;
  // The sampling kernel leaves space for the atlas border at each end.
  if (
    ![cirrusExtent, deckExtent].every(fraction) ||
    cirrusExtent <= 0 ||
    deckExtent <= 0.013
  )
    throw Error("Invalid optical atlas");
  return { cirrusExtent, deckExtent };
}

export function sceneCalibration(input, camera, maps, manifestVersion = 1) {
  if (input === undefined) return;
  fields(input, ["version", "projection", "hydrology", "optics"]);
  if (
    input.version !== 1 ||
    !["bearing", "fov", "horizon", "relief"].every((k) =>
      Number.isFinite(camera?.[k]),
    )
  )
    throw Error("Scene calibration needs version 1 and a complete camera");
  const result = { version: 1 };
  if (input.projection !== undefined)
    result.projection = projectionFor(input.projection, camera.horizon);
  if (
    // A seasonal lake meters its current neutral plate. Atlas metadata
    // always requires the actual optical atlas, including on V2.
    ((input.hydrology !== undefined && manifestVersion !== 2) ||
      input.optics !== undefined) &&
    !maps?.optics
  )
    throw Error("Calibrated water and sky require an optics map");
  if (input.hydrology !== undefined)
    result.hydrology = basinFor(input.hydrology);
  if (input.optics !== undefined) result.optics = opticsFor(input.optics);
  return result;
}

// Shared schema for manifest-2 data. Positions and horizontal
// lengths here are in thousandths of the upright frame, unlike projection.
// A fixture may validate the schema without turning on any runtime feature.
export const extensionLimits = Object.freeze({
  maxFalling: 5,
  defaultFalling: 5,
  smokePoints: 32,
  controlPoints: 1024,
  speed: 60,
  discharge: 1,
  slope: 1,
  freeze: true,
});
const location = (n) => Number.isFinite(n) && n >= 0 && n <= 1000;
const positive = (n) =>
  Number.isFinite(n) && Number.isFinite(Math.fround(n)) && Math.fround(n) > 0;
function points(list, size, validate, label, min = 0) {
  if (
    !Array.isArray(list) ||
    list.length < min ||
    list.length > extensionLimits.controlPoints
  )
    throw Error("Invalid " + label + " count");
  const seen = new Set();
  return Array.from(list, (p) => {
    if (
      !Array.isArray(p) ||
      p.length !== size ||
      !location(p[0]) ||
      !location(p[1]) ||
      !validate(p)
    )
      throw Error("Invalid " + label + " point");
    const key = p[0] + "," + p[1];
    if (seen.has(key)) throw Error("Duplicate " + label + " point");
    seen.add(key);
    return [...p];
  });
}
function flowFor(input, waterAt) {
  fields(input, [
    "centerline",
    "drops",
    "rocks",
    "speed",
    "discharge",
    "slope",
    "freeze",
    "seed",
    "reflection",
  ]);
  const {
    centerline,
    drops = [],
    rocks = [],
    speed = extensionLimits.speed,
    discharge = extensionLimits.discharge,
    slope = extensionLimits.slope,
    freeze = extensionLimits.freeze,
    reflection = [],
  } = input;
  if (Object.hasOwn(input, "seed") && !fraction(input.seed))
    throw Error("Invalid river seed");
  if (
    !(speed === 0 || positive(speed)) ||
    !positive(discharge) ||
    !positive(slope) ||
    typeof freeze !== "boolean"
  )
    throw Error("Invalid flow speed, discharge, slope or freeze");
  const inWater = ([x, y]) => !waterAt || waterAt(x, y) === true;
  const width = ([, , r]) => location(r) && r > 0;
  return {
    centerline: points(
      centerline,
      3,
      (p) => width(p) && inWater(p),
      "centerline",
      2,
    ),
    drops: points(drops, 3, (p) => fraction(p[2]) && inWater(p), "drops"),
    rocks: points(rocks, 3, width, "rocks"),
    speed,
    discharge,
    slope,
    freeze,
    ...(Object.hasOwn(input, "seed") && { seed: input.seed }),
    reflection: points(
      reflection,
      4,
      (p) => inWater(p) && location(p[2]) && location(p[3]),
      "reflection",
    ),
  };
}
export function extensionCalibration(scene, { waterAt } = {}) {
  const result = {};
  if (Object.hasOwn(scene, "water")) {
    fields(scene.water, ["flow"]);
    if (scene.waterType !== "river") throw Error("Water flow requires a river");
    result.water = { flow: flowFor(scene.water.flow, waterAt) };
  }
  if (Object.hasOwn(scene, "smoke")) {
    fields(scene.smoke, ["points"]);
    const list = scene.smoke.points;
    if (!Array.isArray(list) || list.length > extensionLimits.smokePoints)
      throw Error("Invalid smoke points");
    const values = Array.from(list, (p) => {
      fields(p, ["x", "y", "strength"]);
      return [p.x, p.y, p.strength];
    });
    result.smoke = {
      points: points(values, 3, (p) => fraction(p[2]), "smoke").map(
        ([x, y, strength]) => ({ x, y, strength }),
      ),
    };
  }
  if (Object.hasOwn(scene, "foliage")) {
    fields(scene.foliage, ["maxFalling"]);
    const { maxFalling = extensionLimits.defaultFalling } = scene.foliage;
    if (
      !Number.isInteger(maxFalling) ||
      maxFalling < 0 ||
      maxFalling > extensionLimits.maxFalling
    )
      throw Error("Invalid maxFalling");
    result.foliage = { maxFalling };
  }
  return result;
}

// Match the Float32 attribute and shader multiply before choosing the
// top-left source texel. Clamp 1000 to the last pixel on each axis.
export function smokeTexel({ width, height }, { x, y }) {
  const index = (n, size) =>
    Math.min(size - 1, Math.floor(Math.fround(Math.fround(n / 1000) * size)));
  return index(x, width) + index(y, height) * width;
}

// Only keep validated runtime extensions.
export function validateExtensions(scene, version) {
  if (version !== 1 && version !== 2)
    throw Error("Unsupported manifest version");
  if (!scene || typeof scene !== "object") throw Error("Invalid scene");
  for (const name of ["seasonPack", "river", "maxFalling"]) {
    if (Object.hasOwn(scene, name))
      throw Error("Reserved scene extension: " + name);
  }
  if (version !== 2)
    for (const name of ["water", "foliage", "smoke"])
      if (Object.hasOwn(scene, name))
        throw Error("Reserved scene extension: " + name);
  return extensionCalibration(scene);
}

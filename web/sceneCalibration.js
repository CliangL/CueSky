import { sceneCalibration } from "../sky/calibration.js";
const calibrated = new WeakMap();
export function calibrationFor(map) {
  const resources = map?.resources;
  if (map?.manifest === undefined && resources?.calibration === undefined)
    return {};
  if (resources?.version !== 2 || !resources.calibration) return {};
  // The camera, crop and both water passes share one decoded packet. A new
  // revision replaces the map without pinning the previous textures.
  const cached = calibrated.get(map);
  if (
    cached &&
    cached.revision === map.revision &&
    cached.resources === resources
  )
    return cached.value;
  const { camera, maps } = resources;
  const capabilities = map.manifest?.capabilities;
  const enabled = (key) => !map.manifest || capabilities?.[key] === true;
  let calibration;
  try {
    calibration = sceneCalibration(
      resources.calibration,
      camera,
      maps,
      map.manifest?.version,
    );
  } catch {
    // A stale browser cache must not apply untrusted projection values.
    return {};
  }
  const { projection, hydrology, optics } = calibration;
  const hasShore =
    map.waterType === "lake" &&
    map.type === "outdoor" &&
    map.regions?.water?.length &&
    map.runs?.length &&
    map.shore > 0 &&
    map.shore < 1;
  const value = {
    lens:
      projection && enabled("projection") ? { ...camera, ...projection } : null,
    basin:
      hasShore && hydrology && enabled("basin")
        ? new Float32Array(hydrology.basin)
        : null,
    optics: map.runs?.length && enabled("opticalAtlas") ? optics : null,
  };
  calibrated.set(map, { revision: map.revision, resources, value });
  return value;
}

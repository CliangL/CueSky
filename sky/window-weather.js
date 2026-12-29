// Optional, signed calibration for one indoor camera. No URLs, fallback
// dimensions, project notes, or weather readings belong in the descriptor.
const digest = /^[a-f0-9]{64}$/;
const fields = ["version", "source", "revision", "bearing", "heightM", "exposure", "normalDeg"];
const direction = n => Number.isFinite(n) && n >= 0 && n < 360;

export function bindWindowWeather(data, map) {
  if (!map?.native || map.draft || map.type !== "interior" ||
      map.resources?.version !== 2 || map.manifest?.version !== 2 ||
      !map.manifest.capabilities?.window || !data || typeof data !== "object" ||
      Array.isArray(data) || Object.keys(data).length !== fields.length ||
      !fields.every(k => Object.hasOwn(data, k)) || data.version !== 1 ||
      typeof data.source !== "string" || !digest.test(data.source) || data.source !== map.hash ||
      typeof data.revision !== "string" || !digest.test(data.revision) || data.revision !== map.revision ||
      !direction(data.bearing) || data.bearing !== map.resources.camera?.bearing ||
      !direction(data.normalDeg) || !Number.isFinite(data.heightM) ||
      data.heightM < 0 || data.heightM > 650 ||
      !Number.isFinite(data.exposure) || data.exposure < 0 || data.exposure > 1)
    throw Error("窗景受雨参数与母版、修订或镜头不匹配");
  return data;
}

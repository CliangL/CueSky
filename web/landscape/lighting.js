// A single per-view light packet. The author supplies geometry, never weather.
// x = daylight weight, y = direct beam, z = sky strength, w = camera gain.
import { smooth } from "./climate.js";

// Only an audited panoramic lake guarantees that there is no protected
// foreground (sky/audit.js). Keep all other mask and ice paths intact.
export function openRainVariant(map, area, graph) {
  return !!(
    map.native &&
    map.audit &&
    map.manifest?.version === 1 &&
    area.panorama &&
    area.waterType === "lake" &&
    !area.interior &&
    !map.regions?.protected &&
    map.resources?.maps?.optics &&
    graph.clouds &&
    !graph.splitLake
  );
}

function emitter(value) {
  if (
    Array.isArray(value) &&
    value.length === 4 &&
    [0, 1, 2, 3].every(
      (i) => Number.isFinite(value[i]) && value[i] >= 0 && value[i] <= 1,
    ) &&
    value[2] >= 0.01 &&
    value[2] <= 0.5
  )
    return value.slice();
  return [0, 0, 0, 0];
}

export function lighting(c, lamp) {
  const daylight = smooth(4, 16, c.sun.alt);
  const warmth = 1 - smooth(8, 48, c.sun.alt);
  const up = Math.max(0, Math.sin((c.sun.alt * Math.PI) / 180));
  const reference = 55 + 70 * up;
  const horizontal = c.beamFlux * up + c.diffuseFlux;
  const energy = Math.min(1.5, horizontal / (800 * up + reference));
  // Calibrate the photographic diffuse floor separately from the beam.
  // Real zero irradiance is allowed. The photograph retains indirect fill.
  const sky = Math.sqrt(Math.min(1.6, c.diffuseFlux / reference));
  const strength =
    0.49 + 0.39 * sky + 0.28 * Math.sqrt(energy) + 0.08 * c.cover;
  const fill = [
    0.58 + 0.12 * c.cover,
    0.66 + 0.06 * c.cover,
    0.78 - 0.03 * c.cover,
  ].map((v) => strength * v);
  // The measured beam already includes regional extinction. Estimate
  // the mean shadow from layer overlap, using the weaker cirrus opacity.
  const meanShadow = Math.min(
    c.cover,
    1 - (1 - 0.68 * c.low) * (1 - 0.46 * c.mid) * (1 - 0.21 * c.high),
  );
  return {
    // A fraction of a stop for shaded terrain. Only the day branch
    // adapts here. Twilight and night keep the original sensor response.
    sceneLight: [
      daylight,
      c.beamFlux / 800,
      c.diffuseFlux / 100,
      2 ** (daylight * (0.13 - 0.08 * Math.sqrt(energy))),
    ],
    skyFill: [...fill, energy],
    sunTint: [
      1,
      0.975 - 0.11 * warmth,
      0.93 - 0.23 * warmth,
      smooth(0, 15, c.moon.alt),
    ],
    localEmitter: emitter(lamp),
    skyBounce: [
      ...fill.map((v, i) => 0.62 * v + [0.1, 0.085, 0.062][i] * energy),
      meanShadow,
    ],
  };
}

export function presentation(daylight, shade) {
  if (Number.isFinite(shade))
    return { shade: Math.min(1, Math.max(0, shade / 100)), veil: 1 };
  const day = Math.max(0, Math.min(1, daylight));
  return { shade: 0.22 - 0.14 * day, veil: 1 - 0.62 * day };
}

export function updatePresentation(layer, daylight, shade) {
  const style = layer.style;
  if (!Number.isFinite(daylight)) {
    style.removeProperty("--sky-shade");
    style.removeProperty("--sky-veil");
    return;
  }
  const result = presentation(daylight, shade);
  style.setProperty("--sky-shade", result.shade.toFixed(4));
  style.setProperty("--sky-veil", result.veil.toFixed(4));
  return result.shade;
}

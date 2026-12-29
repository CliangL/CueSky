import { decodeHalf } from "./takram/half.js";
// Takram three-atmosphere 0.19.1, AtmosphereParameters + Bruneton
// GetSunAndSkyScalarIlluminance. Notices accompany the two packed tables.
import { smooth } from "./climate.js";
import { heights } from "./sky-light.js";
import { irradiance, transmittance, maxHeight } from "./takram/cloud-light.js";

const ground = 6360000,
  top = 6420000;
const limb = Math.sqrt(top * top - ground * ground);
const solar = [1.474, 1.8504, 1.91198];
const sunlight = [98242.786222, 69954.398112, 66475.012354];
const skylight = [114974.916437, 71305.954816, 65310.548555];
const luma = (a) => 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
const scale = luma(sunlight);
const clamp = (x) => Math.min(1, Math.max(0, x));

// Keep half subnormals at the terminator. Decode once on first use,
// without assuming browser support for Float16Array. The UV domain of
// each table is still the *original* texture including the removed rows.
function sampler([width, height, encoded]) {
  let values;
  return (u, v) => {
    if (!values) {
      values = decodeHalf(encoded);
    }
    const x = clamp(u) * (width - 1),
      y = clamp(v) * (height - 1);
    const i = Math.min(width - 2, Math.floor(x));
    const j = Math.min(values.length / (3 * width) - 2, Math.floor(y));
    const row = (k) => values[k] + (values[k + 3] - values[k]) * (x - i);
    return [0, 1, 2].map((c) => {
      const a = (j * width + i) * 3 + c;
      const lo = row(a);
      return lo + (row(a + 3 * width) - lo) * (y - j);
    });
  };
}
const tau = sampler(transmittance),
  indirect = sampler(irradiance);

export function cloudIrradiance(height, altitude) {
  if (!(height >= 0 && height <= maxHeight))
    throw RangeError("Cloud height outside LUT");
  const r = ground + height,
    rho = Math.sqrt(r * r - ground * ground);
  const mu = Math.sin((altitude * Math.PI) / 180),
    a = r * mu;
  const start = top - r,
    ray = Math.sqrt(top * top - r * r + a * a) - a;
  const halfDisc = (0.004675 * ground) / r;
  const visible = smooth(-halfDisc, halfDisc, mu + rho / r);
  const t = tau((ray - start) / (limb + rho - start), rho / limb);
  const e = indirect(0.5 + 0.5 * mu, height / (top - ground));
  // No cosine of a ground normal on droplets. The indirect lookup is
  // hemispherical, converted to scalar irradiance before colour matching.
  return {
    beam: t.map((x, i) => (x * visible * solar[i] * sunlight[i]) / scale),
    fill: e.map((x, i) => (x * 2 * Math.PI * skylight[i]) / scale),
    visible,
  };
}

// The column in cloud-march traverses 1 + depth relative to its base.
// Low cloud follows this frame's actual model. Mid/ice only have nominal
// centres; do not invent observations or use the photo's horizon pixels.
export function cloudBoundaries(base, thickness) {
  const pairs = [];
  let upper = 0;
  for (const [i, depth] of [thickness ?? 0.3, 0.31, 0.078].entries()) {
    const estimate = heights[i] / (1 + 0.5 * depth);
    const lower = Math.max(upper, i === 0 ? (base ?? estimate) : estimate);
    upper = lower * (1 + depth);
    pairs.push(lower + heights[3], upper + heights[3]);
  }
  return pairs;
}

// Bruneton GetTransmittance to a finite distance, on a spherical shell.
// Cache an angular profile per set of cloud heights. Table spacing is
// quadratic in sin(elevation) for additional precision at grazing angles.
function topTransmission(height, mu) {
  const r = ground + height;
  const rho = Math.sqrt(r * r - ground * ground);
  const ray = Math.sqrt(top * top - r * r + (r * mu) ** 2) - r * mu;
  return tau((ray - (top - r)) / (limb + rho - (top - r)), rho / limb);
}
let distances, visibility;
export function airToDeck(levels) {
  if (distances && distances.every((h, i) => h === levels[i]))
    return visibility;
  const eye = heights[3],
    r = ground + eye;
  const samples = [];
  for (let i = 0; i <= 16; i++) {
    const mu = (i / 16) ** 2;
    const start = topTransmission(eye, mu);
    for (let k = 0; k < 3; k++) {
      const h = (levels[k * 2] + levels[k * 2 + 1]) / 2,
        b = ground + h;
      const end = topTransmission(
        h,
        Math.sqrt(1 - (1 - mu * mu) * (r / b) ** 2),
      );
      // Attenuate contrast by visible transmittance. Applying channel
      // ratios directly to display RGB would give the horizon a colour seam.
      samples.push(
        luma(start.map((t, j) => clamp(t / Math.max(end[j], 1e-12)))),
      );
    }
    samples.push(0);
  }
  distances = levels.slice();
  visibility = samples;
  return samples;
}

export function cloudLighting(c, base, thickness) {
  const cloudBeam = [],
    cloudFill = [];
  const mid = c.mid ?? 0,
    high = c.high ?? 0;
  const through = 1 - 0.19 * high;
  // Existing upper-deck and weather losses affect only the solar shaft.
  // Keep them separate from the two clear-atmosphere RGB samples.
  // The deck's own extinction is integrated along its signed light ray.
  // Counting its reported cover a second time would suppress lit edges.
  const shafts = [through * (1 - 0.49 * mid), through, 1];
  const wet = Math.max(c.rain ?? 0, 0.65 * (c.snowing ?? 0));
  const fade = (1 - 0.8 * (c.mist ?? 0)) * (1 - 0.53 * wet);
  const levels = cloudBoundaries(base, thickness);
  for (const [i, z] of levels.entries()) {
    const { beam, fill } = cloudIrradiance(z, c.sun.alt);
    const white = cloudIrradiance(z, 90);
    cloudBeam.push(...beam, shafts[i >> 1] * fade);
    cloudFill.push(...fill, luma(white.beam) + luma(white.fill));
  }
  return { cloudBeam, cloudFill, cloudSight: airToDeck(levels) };
}

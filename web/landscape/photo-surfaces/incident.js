// Use the renderer's own GGX functions, in the pass which already owns
// the moving cloud and relief shadow maps. Three.js r186, MIT.
import { facadePixels } from "./coverage.js";
import { ShaderChunk } from "three";
import { cloudIrradiance } from "../cloud-irradiance.js";
import { heights } from "../sky-light.js";
import { smooth } from "../climate.js";
function scalar(chunk, name) {
  const start = chunk.indexOf("float " + name + "(");
  const end = chunk.indexOf("\n}", start);
  if (start < 0 || end < 0)
    throw Error("Unsupported Three.js BRDF function " + name);
  return chunk.slice(start, end + 2);
}

// Project the finite disk through the same lens and measured open-sky
// fractions as the image. Only the *observer and room* use this value.
// A tower elsewhere in the view has its own illumination and shadow.
// Integrate a second, unknown fraction outside the photograph. Receivers
// already trace through a measured portal and must not be blacked out by
// the observer's limited field of view.
function diskSample(zones, w, h, [x, y, elevation], fov, warp, camera) {
  if (!(fov > 0) || elevation <= 0 || elevation >= 90) return [0, 0];
  const rad = Math.PI / 180,
    alt = elevation * rad;
  const r = (0.004675 * w) / (fov * rad);
  let rx = r / Math.max(0.001, Math.cos(alt));
  let ry =
    warp?.[0] > 0
      ? (0.004675 * h) / warp[1] / (1 + (alt / (warp[0] * warp[1])) ** 2) ** 1.5
      : r;
  if (camera?.[0] > 0) {
    const forward = Math.cos(camera[1]);
    if (forward <= 0) return [0, 0];
    const scale = 0.004675 * w * camera[0] / forward;
    rx = scale / (forward * Math.cos(alt));
    ry = scale / Math.cos(alt) ** 2;
  }
  x = x * w - 0.5;
  y = y * h - 0.5;
  if (x < -rx - 1 || x > w + rx || y < -ry - 1 || y > h + ry) return [0, 1];
  let unknown = 0;
  function sample(u, v, weight) {
    if (u >= 0 && u < w && v >= 0 && v < h)
      return weight * zones[4 * (v * w + u)];
    unknown += weight;
    return 0;
  }
  const taps = Math.min(32, Math.max(6, Math.ceil(2 * r)));
  let total = 0,
    count = 0;
  for (let j = 0; j < taps; j++)
    for (let i = 0; i < taps; i++) {
      const a = (2 * i + 1) / taps - 1,
        b = (2 * j + 1) / taps - 1;
      if (a * a + b * b > 1) continue;
      const u = x + rx * a,
        v = y + ry * b,
        col = Math.floor(u),
        row = Math.floor(v),
        s = u - col,
        t = v - row;
      total +=
        sample(col, row, (1 - t) * (1 - s)) +
        sample(col + 1, row, (1 - t) * s) +
        sample(col, row + 1, t * (1 - s)) +
        sample(col + 1, row + 1, t * s);
      ++count;
    }
  return [total / (255 * count), unknown / count];
}

export function diskVisibility(zones, w, h, sun, fov, warp) {
  return diskSample(zones, w, h, sun, fov, warp)[0];
}

export function incidentBrdf() {
  return [
    "#define INCIDENT_MATERIAL\n#define pow2 sq\n#define EPSILON 1.e-6\n#define RECIPROCAL_PI (1./PI)",
    scalar(ShaderChunk.common, "F_Schlick"),
    scalar(ShaderChunk.lights_physical_pars_fragment, "D_GGX"),
    scalar(
      ShaderChunk.lights_physical_pars_fragment,
      "V_GGX_SmithCorrelated",
    ),
    "#undef pow2\n#undef EPSILON\n#undef RECIPROCAL_PI\n",
  ].join("\n");
}

export function incidentMaterial(planes, kind, zones, w, h, ior, prepacked) {
  const count = w * h;
  if (
    planes.length !== 4 * count ||
    kind.length !== 4 * count ||
    zones.length !== 4 * count
  )
    throw Error("Missing facade registration");
  let active = false;
  for (let i = 0; i < count; ++i)
    if (kind[4 * i] && planes[4 * i + 3]) {
      active = true;
      break;
    }
  if (!active) return null;
  const f0 = ((ior - 1) / (ior + 1)) ** 2;
  return {
    // The native texture is packed once on upload, from the validated
    // upright source arrays. Alpha is absolute visible pane area.
    texture() {
      const bytes = prepacked ?? facadePixels(kind, new Uint8Array(planes));
      prepacked = null;
      return bytes;
    },
    w,
    h,
    f0,
    brdf: incidentBrdf(),
    aperture: 0,
    roomBeam: 0,
    sunColour: [1, 1, 1],
    illumination(sun, lens, warp, camera) {
      const alt = sun[2];
      const [seen, unobserved] = diskSample(zones, w, h, sun, lens[1], warp, camera);
      this.aperture = seen;
      const angle = camera?.[1] ?? ((sun[0] - 0.5) * lens[1] * Math.PI) / 180;
      this.roomBeam = Math.cos(angle) > 0 ? Math.min(1, seen + unobserved) : 0;
      const rgb = this.sunlight(alt);
      this.sunColour = rgb.slice(0, 3);
      return { solarGlass: rgb, solarDisk: [this.aperture, 0, 0, 0] };
    },
    sunlight(alt) {
      const response = cloudIrradiance(heights[3], alt);
      const white = cloudIrradiance(heights[3], 90).beam;
      // Use chromatic transmittance, not a second estimate of DNI.
      const beam = response.beam.map((x, i) => x / white[i]);
      const peak = Math.max(1e-6, ...beam);
      const fade = smooth(0, 0.2679, alt);
      return [...beam.map((x) => (fade * x) / peak), f0];
    },
  };
}

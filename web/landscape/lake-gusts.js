import { observedWind } from "./conditions.js";
import { lakeWind } from "./wave-spectrum.js";

// Mean wind and peak wind can cross zero at different times when a new
// observation reverses the wind. Keep the FFT on the peak vector so its
// directional lobe fades through calm instead of snapping to the mean.
export function lakeForcing(c, bearing) {
  const { east, north, peakEast, peakNorth, ambient } = observedWind(c);
  const mean = Math.hypot(east, north) + ambient;
  const directed = Math.hypot(peakEast, peakNorth);
  const peak = Math.max(mean, directed + ambient);
  return {
    mean,
    peak,
    direction: lakeWind(peakEast, peakNorth, bearing),
    directional: peak ? directed / peak : 0,
  };
}

// A half-metre grid holds only wind envelopes. The two FFT bands and
// full-resolution reflection shader still resolve individual wave crests.
// Same shore coordinates as lakeSlope, independent of the display crop.
const width = 96,
  height = 192,
  count = width * height;
const cell = 0.5,
  left = -24,
  far = -72;
export const gustBounds = [left, far, width * cell, height * cell];
const limit = 49;
const smooth = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v * v * (3 - 2 * v));

// The cache wraps; the wind does not. Hash signed world coordinates so
// a steady crosswind brings in fresh lanes after travelling 128 metres.
// Keep a one-cell rim for bilinear interpolation at either edge.
const side = 256;
const wrap = side - 1;
function exposureMap(random) {
  const map = new Float32Array(side * side);
  const seed = (random() * 2 ** 32) >>> 0;
  let firstX, firstZ;
  function noise(x, z, band) {
    let h = seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(z, 0x85ebca77) ^ band;
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
    return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
  }
  function lane(x, z, band) {
    const i = Math.floor(x),
      j = Math.floor(z),
      u = smooth(x - i),
      v = smooth(z - j);
    const a = noise(i, j, band) * (1 - u) + noise(i + 1, j, band) * u;
    const b = noise(i, j + 1, band) * (1 - u) + noise(i + 1, j + 1, band) * u;
    return a + (b - a) * v;
  }
  function paint(x, z) {
    const value =
      0.39 * lane(x / 32, z / 64, 0x41389) +
      0.33 * lane(x / 16, z / 16, 0xa743) +
      0.19 * lane(x / 8, z / 16, 0x197b) +
      0.09 * lane(x / 4, z / 8, 0xcf53);
    map[(z & wrap) * side + (x & wrap)] = smooth((value - 0.275) / 0.45);
  }
  // A sub-cell update is free. After a step, only paint the strips that
  // just entered the visible area. A reset may need a complete window.
  return (x, z) => {
    if (x === firstX && z === firstZ) return map;
    const lastX = x + width;
    const lastZ = z + height;
    for (let j = z; j <= lastZ; j++) {
      if (firstZ === undefined || j < firstZ || j > firstZ + height) {
        for (let i = x; i <= lastX; i++) paint(i, j);
      } else if (x < firstX) {
        for (let i = x; i <= lastX && i < firstX; i++) paint(i, j);
      } else {
        for (let i = Math.max(firstX + width + 1, x); i <= lastX; i++)
          paint(i, j);
      }
    }
    firstX = x;
    firstZ = z;
    return map;
  };
}

function launch(random, dx, dz, velocity, peak) {
  // Pick a path through the visible water, including the narrower
  // portrait view. The patch approaches it from upwind.
  const duration = 8 + 6 * random();
  const approach = Math.min(14, duration * velocity * 0.44);
  const thickness =
    (2.1 + random() * 2.7 + 0.04 * peak) * (1 + 0.64 * Math.abs(dz));
  const span = (8 + 8 * random()) * (1 + 0.45 * Math.abs(dx));
  return {
    x: 14 * random() - 6 - dx * approach,
    z: 54 * random() - 45 - dz * approach,
    dx,
    dz,
    duration,
    thickness,
    span,
    bow: (random() - 0.5) * 1.3,
    phase: random() * 6.283,
    strength: 0.62 + 0.38 * random(),
    age: 0,
  };
}

// A curved, broken leading edge and a longer downwind wake. Rasterise
// only the local footprint. Overlap is bounded by the reported peak.
function sweep(target, patch) {
  const { x, z, dx, dz, thickness, span, phase, age, duration } = patch;
  const gain =
    patch.strength *
    smooth(age / 1.25) *
    smooth((duration - age) / (duration * 0.33));
  const reach = span + thickness;
  const i0 = Math.max(0, Math.floor((x - reach - left) / cell));
  const i1 = Math.min(width, Math.ceil((x + reach - left) / cell));
  const j0 = Math.max(0, Math.floor((z - reach - far) / cell));
  const j1 = Math.min(height, Math.ceil((z + reach - far) / cell));
  for (let j = j0; j < j1; j++) {
    const rz = far + (j + 0.5) * cell - z;
    for (let i = i0; i < i1; i++) {
      const rx = left + (i + 0.5) * cell - x;
      const side = (rz * dx - rx * dz) / span;
      const along = (rx * dx + rz * dz) / thickness;
      if (Math.abs(side) >= 1 || Math.abs(along) > 2) continue;
      const bend =
        0.26 * Math.sin(5.7 * side + phase + age * 0.39) +
        0.11 * Math.sin(13.4 * side - phase + age * 0.73);
      const u = along + patch.bow * side * side + bend;
      const a = u * (u > 0 ? 1.42 : 0.86);
      const radius = a * a + side * side;
      if (radius >= 1) continue;
      const texture =
        0.85 +
        0.11 * Math.cos(10 * side + phase - age * 0.62) +
        0.04 * Math.sin(19 * side + 3 * u + phase);
      const k = j * width + i;
      const weight = gain * texture * smooth((1 - radius) * 1.25);
      target[k] += (1 - target[k]) * weight;
    }
  }
}

export function createLakeGusts(random = Math.random) {
  const pixels = new Uint8Array(count * 2);
  const drive = new Float32Array(count);
  const memory = new Float32Array(count * 2);
  const fronts = [];
  let sampleExposure,
    x = 0,
    z = 0;
  let last,
    wait = 0,
    active = false,
    sleeping = false;

  function update(time, forcing, reduced = false) {
    const {
      direction: [dx, dz],
      directional = 1,
    } = forcing;
    const mean = Math.min(limit, forcing.mean),
      peak = Math.min(limit, forcing.peak);
    // Sheltered patches retain a light background sea. In high, steady
    // winds the lake cannot go flat between passing gusts.
    const base =
      mean *
      (0.23 + 0.69 * smooth(mean / 15)) *
      (1 - (0.31 * (peak - mean)) / Math.max(1, peak));
    const floor = Math.sqrt(base / limit);
    const ceiling = Math.sqrt(peak / limit);
    const reset = last === undefined || reduced || time < last;
    if (reset) {
      fronts.length = 0;
      wait = 0.7 + random() * 0.9;
      x = z = 0;
    }
    // Use the accumulated animation clock. Skipped renders on a busy
    // frame must not halve the speed. The clock pauses in a hidden tab.
    const dt = reset ? 0 : Math.min(0.25, time - last);
    last = time;
    if (!reset && (!dt || (!peak && sleeping))) return false;
    const velocity =
      Math.min(8, (0.14 * mean + 0.86 * peak) / 3.6) * directional;
    if (peak > 0 && (dx || dz)) {
      wait -= dt;
      if (wait <= 0 && fronts.length < 4) {
        fronts.push(launch(random, dx, dz, velocity, peak));
        wait = (4.4 + random() * 7.6) / (0.72 + 0.9 * smooth(peak / 32));
      }
    } else {
      if (fronts.length) wait = 0.7 + random() * 0.9;
      fronts.length = 0;
    }
    drive.fill(0);
    for (let n = fronts.length - 1; n >= 0; n--) {
      const p = fronts[n];
      p.age += dt;
      if (p.age >= p.duration) {
        fronts.splice(n, 1);
        continue;
      }
      // A fresh heading gradually takes over. Do not rotate or advect
      // the already deposited wave energy with the new wind.
      const alignment = p.dx * dx + p.dz * dz;
      if (alignment < -0.25) {
        // A reversed gust dies in place. An interpolated zero vector
        // would expand the footprint to the whole bounding rectangle.
        fronts.splice(n, 1);
        wait = Math.min(wait, 0.5);
        continue;
      }
      const angle =
        Math.atan2(p.dz, p.dx) +
        Math.atan2(p.dx * dz - p.dz * dx, alignment) *
          (1 - Math.exp(-dt / 0.75));
      p.dx = Math.cos(angle);
      p.dz = Math.sin(angle);
      p.x += p.dx * velocity * dt;
      p.z += p.dz * velocity * dt;
      sweep(drive, p);
    }
    // Advect the forcing, not the waves. Bilinear sampling at fractional
    // cell offsets avoids a pop each time a lane enters the next cell.
    const patchy = mean > 0 && (dx || dz);
    if (patchy) {
      sampleExposure ??= exposureMap(random);
      const travel = (dt * Math.min(2.2, mean * 0.075) * directional) / cell;
      x -= dx * travel;
      z -= dz * travel;
    }
    const strong = smooth(mean / 24);
    const ix = Math.floor(x),
      iz = Math.floor(z);
    const exposure = patchy ? sampleExposure(ix, iz) : null;
    const u = x - ix,
      v = z - iz;
    // Short ripples lead and settle quickly. Longer gravity waves lag
    // the front, then spend several seconds dying away at each location.
    const riseShort = reset ? 1 : 1 - Math.exp(-dt / 0.18),
      fallShort = reset ? 1 : 1 - Math.exp(-dt / 0.68);
    const riseLong = reset ? 1 : 1 - Math.exp(-dt / 0.9),
      fallLong = reset ? 1 : 1 - Math.exp(-dt / 2.3);
    let max = 0;
    for (let j = 0; j < height; j++) {
      const row = ((j + iz) & wrap) * side;
      const next = (row + side) & (side * side - 1);
      for (let col = 0; col < width; col++) {
        const i = j * width + col;
        let fine = floor,
          swell = floor;
        if (patchy) {
          const a = (col + ix) & wrap;
          const b = (a + 1) & wrap;
          const top = exposure[row + a] * (1 - u) + exposure[row + b] * u;
          const bottom = exposure[next + a] * (1 - u) + exposure[next + b] * u;
          const open = top + (bottom - top) * v;
          // Short waves need active air flow, whereas longer waves also
          // travel into sheltered lanes. High winds close up the gaps.
          fine = Math.min(
            ceiling,
            floor * (0.22 + 0.23 * strong + open * (1.5 - 0.55 * strong)),
          );
          swell = Math.min(
            ceiling,
            floor * (0.74 + 0.06 * strong + open * 0.44),
          );
          // As a measured heading disappears, leave the uniform breeze
          // in place and let the travelling lanes lose their contrast.
          fine = floor + (fine - floor) * directional;
          swell = floor + (swell - floor) * directional;
        }
        const k = i * 2;
        const front = drive[i] * directional;
        const ds = fine + (ceiling - fine) * front - memory[k],
          dl = swell + (ceiling - swell) * front - memory[k + 1];
        memory[k] += ds * (ds > 0 ? riseShort : fallShort);
        memory[k + 1] += dl * (dl > 0 ? riseLong : fallLong);
        pixels[k] = Math.round(memory[k] * 255);
        pixels[k + 1] = Math.round(memory[k + 1] * 255);
        max = Math.max(max, pixels[k], pixels[k + 1]);
      }
    }
    active = max > 0;
    sleeping = !peak && !active;
    return true;
  }
  return {
    width,
    height,
    pixels,
    update,
    // A quiet map still needs an upload when its last byte turns zero.
    // Conversely, a paused clock can retain a nonzero wave field.
    get active() {
      return active;
    },
  };
}

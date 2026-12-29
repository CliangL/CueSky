// Particle consumers read only R. Match the depth texture's mip level and
// pixel centres; odd filter footprints stay on the original GPU path.
export function particleDepthSource({ width, height }, rect) {
  const step =
    2 ** Math.max(0, Math.ceil(Math.log2(Math.max(width, height) / 960)));
  if (!rect[2] || [width, height, ...rect].some((v) => v % step)) return;
  return (pixels) => makeDepth(width, height, step, rect, pixels);
}

// Average 2x2 and quantize after each level, as for RGBA8 mip generation.
// After the first level the prefix can be safely reduced in place.
function reduce(src, stride, w, h, step) {
  let out = src;
  for (let size = step; size > 1; size /= 2) {
    if (stride !== 1) out = new Uint8Array((w * h) / 4);
    let k = 0;
    const row = w * stride;
    for (let y = 0; y < h; y += 2) {
      for (let x = 0, i = y * row; x < w; x += 2, i += 2 * stride) {
        out[k++] =
          (src[i] +
            src[i + stride] +
            src[i + row] +
            src[i + row + stride] +
            2) >>
          2;
      }
    }
    src = out;
    w /= 2;
    h /= 2;
    stride = 1;
  }
  return out;
}

// weight(p) >= .5 in season-compose.glsl. Expand the angle sums so no
// per-pixel trigonometry is needed on a moving crown's transition frame.
function axis(n, offset, scale, bend) {
  const table = new Float64Array(4 * n);
  for (let i = 0; i < n; i++) {
    const p = (offset + i + 0.5) / scale;
    table.set(
      [Math.sin(p), Math.cos(p), Math.sin(bend(p)), Math.cos(bend(p))],
      i * 4,
    );
  }
  return table;
}

function makeDepth(width, height, step, [x, y, w, h], pixels) {
  const master = new Uint8Array(w * h);
  for (let row = 0; row < h; row++) {
    let i = ((y + row) * width + x) * 4;
    for (let col = 0; col < w; col++, i += 4) master[row * w + col] = pixels[i];
  }
  const grid = { w: width / step, h: height / step };
  const data = (grid.data = new Uint8Array(grid.w * grid.h * 4));
  const base = reduce(pixels, 4, width, height, step);
  for (let k = 0; k < data.length; k += 4)
    data[k] = base[step === 1 ? k : k / 4];
  const xs = axis(w, x, 127, (p) => -0.5 * Math.cos(p));
  const ys = axis(h, y, 85, (p) => 0.8 * Math.sin(p));
  const scratch = new Uint8Array(master.length);
  function update(a = master, b = master, progress) {
    if (a === b || progress <= 0.45 || progress >= 0.55) {
      scratch.set(progress >= 0.55 ? b : a);
    } else {
      const threshold = (progress - 0.5) / 0.02;
      for (let j = 0, k = 0; j < ys.length; j += 4) {
        for (let i = 0; i < xs.length; i += 4, k++) {
          const phase =
            xs[i] * ys[j + 3] +
            xs[i + 1] * ys[j + 2] +
            ys[j] * xs[i + 3] +
            ys[j + 1] * xs[i + 2];
          scratch[k] = threshold >= phase ? b[k] : a[k];
        }
      }
    }
    reduce(scratch, 1, w, h, step);
    for (let j = 0, k = 0; j < h / step; j++) {
      let at = 4 * ((y / step + j) * grid.w + x / step);
      for (let i = 0; i < w / step; i++, at += 4) data[at] = scratch[k++];
    }
  }
  function layer() {
    let gate, distance;
    return {
      take(role, src) {
        if (role !== "depth" && role !== "coverage") return;
        if (src?.length !== master.length * 4) throw Error("季节遮挡裁片无效");
        const values = new Uint8Array(master.length);
        for (let i = 0; i < values.length; i++)
          values[i] =
            role === "depth"
              ? src[4 * i]
              : +(src[4 * i] >= 128 && src[4 * i + 2] === 0);
        if (role === "depth") distance = values;
        else gate = values;
      },
      finish() {
        if (!gate && !distance) return master;
        if (!gate || !distance) throw Error("季节遮挡裁片不完整");
        for (let i = 0; i < gate.length; i++)
          if (!gate[i]) distance[i] = master[i];
        gate = null;
        return distance;
      },
    };
  }
  return { grid, update, layer };
}

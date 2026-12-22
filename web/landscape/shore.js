// Both rain contact and terrain rendering compare the registered far bank
// to the same water mask before applying any crop or blur.
export function waterline({ cols, rows, shore }, contains) {
  const lips = [];
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < rows; y++) {
      if (!contains(x + y * cols)) continue;
      lips.push(y / rows);
      break;
    }
  }
  lips.sort((a, b) => a - b);
  const median = lips[Math.floor(lips.length / 2)];
  return {
    median,
    aligned: shore > 0 && shore < 1 && Math.abs(shore - median) < 0.03,
  };
}

// Write only the alpha channel. The input is the full uncropped mask, so a
// phone crop and a desktop view see the same ice front. The frame itself does
// not seed ice. Only water cells touching a non-water neighbour are shoreline.
export function mapShore(area, details) {
  const { w, h, data, active, aspect } = area;
  if (!active?.water) return;
  const count = w * h;
  const d = new Float32Array(count);
  // Measure in vertical grid units. An AI mask can be square even when the
  // source photograph is a wide panorama.
  const step = Number.isFinite(aspect) && aspect > 0 ? (aspect * h) / w : 1;
  let hasBank = false;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let left = -Infinity;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const p = 4 * i + 1;
      if (
        data[p] >= 128 &&
        ((x && data[p - 4] < 128) ||
          (x + 1 < w && data[p + 4] < 128) ||
          (y && data[p - w * 4] < 128) ||
          (y + 1 < h && data[p + w * 4] < 128))
      ) {
        left = x;
        hasBank = true;
      }
      d[i] = ((x - left) * step) ** 2;
    }
    let right = Infinity;
    for (let x = w - 1; x >= 0; x--) {
      const i = row + x;
      if (d[i] === 0) right = x;
      else d[i] = Math.min(d[i], ((right - x) * step) ** 2);
    }
  }
  if (!hasBank) {
    for (let i = 0; i < count; i++)
      details[i * 4 + 3] = data[i * 4 + 1] >= 128 ? 255 : 0;
    return;
  }

  // Exact squared Euclidean distance in O(w*h). Build the lower envelope of
  // rowCost[r] + (y-r)^2 for each column, then visit its intervals in order.
  const row = new Int32Array(h);
  const cost = new Float32Array(h);
  const start = new Float64Array(h);
  let maxSq = 0;
  for (let x = 0; x < w; x++) {
    let k = -1;
    for (let y = 0; y < h; y++) {
      const v = d[x + y * w];
      if (!Number.isFinite(v)) continue;
      let split;
      while (k >= 0) {
        const r = row[k];
        split = 0.5 * ((v - cost[k]) / (y - r) + y + r);
        if (split > start[k]) break;
        k--;
      }
      k++;
      row[k] = y;
      cost[k] = v;
      start[k] = k ? split : -Infinity;
    }
    let j = 0;
    for (let y = 0; y < h; y++) {
      while (j < k && start[j + 1] <= y) j++;
      const i = x + y * w;
      const sq = data[4 * i + 1] < 128 ? 0 : cost[j] + (y - row[j]) ** 2;
      d[i] = sq;
      if (sq > maxSq) maxSq = sq;
    }
  }
  const scale = maxSq > 0 ? 255 / Math.sqrt(maxSq) : 0;
  for (let i = 0; i < count; i++)
    details[4 * i + 3] = Math.round(Math.sqrt(d[i]) * scale);
}

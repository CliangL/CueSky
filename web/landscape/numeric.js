// The RGBA channels of scene maps are four independent measurements.
// Reconstruct the scanlines without ever converting them to display colours.
function unfilter(row, prev, kind) {
  if (kind === 0) return;
  if (kind === 1) {
    for (let i = 4; i < row.length; i++) row[i] += row[i - 4];
  } else if (kind === 2) {
    for (let i = 0; i < row.length; i++) row[i] += prev[i];
  } else if (kind === 3) {
    for (let i = 0; i < row.length; i++)
      row[i] += ((i < 4 ? 0 : row[i - 4]) + prev[i]) >>> 1;
  } else if (kind === 4) {
    for (let i = 0; i < 4; i++) row[i] += prev[i];
    for (let i = 4; i < row.length; i++) {
      const a = row[i - 4],
        b = prev[i],
        c = prev[i - 4];
      const pa = Math.abs(b - c),
        pb = Math.abs(a - c);
      const pc = Math.abs(a + b - 2 * c);
      row[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    }
  } else throw Error("未知的 PNG 行滤波方式");
}

const adam7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

// IDAT is one zlib stream. Limit decompressed data to exactly the rows
// of the validated IHDR. Only two work rows are needed for each pass.
export async function decodeRows(
  compressed,
  width,
  height,
  interlaced = false,
) {
  const source =
    compressed instanceof Blob ? compressed : new Blob([compressed]);
  const reader = source
    .stream()
    .pipeThrough(new DecompressionStream("deflate"))
    .getReader();
  const pixels = new Uint8Array(width * height * 4);
  let block = new Uint8Array(0),
    pos = 0;
  async function more() {
    const next = await reader.read();
    if (next.done) throw Error("场景贴图缺少像素");
    block = next.value;
    pos = 0;
  }
  try {
    for (const [left, top, dx, dy] of interlaced ? adam7 : [[0, 0, 1, 1]]) {
      if (left >= width || top >= height) continue;
      const stride = 4 * Math.ceil((width - left) / dx);
      let row = new Uint8Array(stride),
        prev = new Uint8Array(stride);
      for (let y = top; y < height; y += dy) {
        if (pos === block.length) await more();
        const kind = block[pos++];
        let filled = 0;
        while (filled < stride) {
          if (pos === block.length) await more();
          const n = Math.min(stride - filled, block.length - pos);
          row.set(block.subarray(pos, pos + n), filled);
          pos += n;
          filled += n;
        }
        unfilter(row, prev, kind);
        if (dx === 1) pixels.set(row, y * width * 4);
        else {
          let at = (y * width + left) * 4;
          for (let i = 0; i < stride; i += 4, at += 4 * dx) {
            pixels[at] = row[i];
            pixels[at + 1] = row[i + 1];
            pixels[at + 2] = row[i + 2];
            pixels[at + 3] = row[i + 3];
          }
        }
        [prev, row] = [row, prev];
      }
    }
    if (pos !== block.length || !(await reader.read()).done)
      throw Error("场景贴图像素过多");
    return pixels;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

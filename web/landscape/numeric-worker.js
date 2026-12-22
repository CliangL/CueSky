import { decodeRows } from "./numeric.js";

self.onmessage = async ({ data }) => {
  try {
    const { stream, width, height, interlaced } = data;
    const pixels = await decodeRows(stream, width, height, interlaced);
    self.postMessage(pixels, [pixels.buffer]);
  } catch {
    self.postMessage(null);
  }
};

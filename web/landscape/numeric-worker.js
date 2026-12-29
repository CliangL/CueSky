import { coverageRows, facadePixels, floorPixels } from "./photo-surfaces/coverage.js";
import { decodeRows } from "./numeric.js";

self.onmessage = async ({ data }) => {
  try {
    const { stream, width, height, interlaced } = data;
    const pixels = data.kind
      ? coverageRows(data.kind, data.plane, width, data.floor, data.start, data.rows)
      : await decodeRows(stream, width, height, interlaced);
    if (data.packFacade && data.kind) {
      // Compute occlusion before replacing the plane alpha with coverage.
      const first = data.start * width * 4;
      const mask = data.zone && floorPixels(data.kind.subarray(first),
        data.plane.subarray(first), data.zone, width, data.zone.length / (width * 4));
      const plane = facadePixels(data.kind, data.plane);
      const transfer = [pixels.buffer, plane.buffer];
      if (mask) transfer.push(mask.buffer);
      self.postMessage({ pixels, plane, mask }, transfer);
    } else self.postMessage(pixels, [pixels.buffer]);
  } catch {
    self.postMessage(null);
  }
};

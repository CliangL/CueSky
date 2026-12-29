// Standalone renders have no foreground controls to protect. Both the
// shader sampler and the 2D pass accept the same transparent texture.
export function emptyMask() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  return { canvas, version: 0 };
}

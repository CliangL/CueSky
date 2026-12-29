// Loaded only after selection of a registered channel. Shared helpers for
// the short opening pass stay independently addressable by the bundler.
export { riverGeometry } from "./river-geometry.js";
export { riverSettings, uploadRiverBank, prepareRiverAtlas } from "./river-bank.js";
export { default as waves } from "./river-wave.glsl?raw";
export { default as rain } from "./river-rain.glsl?raw";
export { default as surface } from "./river.glsl?raw";
export { default as optics } from "./river-optics.glsl?raw";

import catalogue from "./hyg.txt?raw";
export { default as galaxyUrl } from "./milkyway.jpg?inline";
import faint from "./hyg-faint.txt?raw";
import vertex from "./star-vertex.glsl?raw";
import starlight from "./starlight.glsl?raw";
import {
  meteorTrack,
  skyTransmission,
  starOrientation,
  stellarLens,
} from "./nocturne.js";

export function nightSky(gl, own, program) {
  const meteorClock = meteorTrack();
  const phase = Math.random() * 512;
  const draw = program(starlight, vertex);
  const vao = own("VertexArray");
  const buffer = own("Buffer");
  let count = 0;
  function prepare() {
    // Keep the catalogue local, decoded once and resident on the GPU.
    const data = new Float32Array(
      [catalogue, faint]
        .map((source) => source.slice(source.indexOf("\n") + 1).trim())
        .join("\n")
        .split(/\s+/)
        .map(Number),
    );
    count = data.length / 4;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindVertexArray(null);
  }
  function sample(uniforms, budget) {
    const c = budget.climate;
    uniforms.clocks = starOrientation(c, budget.timeMs ?? Date.now());
    uniforms.stellarLens = stellarLens(
      uniforms.skyLens[0],
      uniforms.lensWarp,
      uniforms.crop,
    );
    const visible = skyTransmission(c);
    const moon = c.moon.lit * Math.max(0, Math.min(1, (c.moon.alt + 1) / 16));
    const t = uniforms.air[0];
    const enabled = budget.animateSky && !!uniforms.features[1];
    const event = meteorClock(
      t,
      visible * (1 - 0.38 * moon),
      uniforms.crop,
      uniforms.camera[0],
      enabled,
    );
    uniforms.nocturne = [
      visible,
      moon,
      enabled ? t + phase : 0,
      event?.alpha ?? 0,
    ];
    uniforms.meteor = event?.ray ?? [0, 0, 0, 0];
  }
  function render(uniforms, budget, [width, height]) {
    if (uniforms.nocturne[0] < 0.001 || !uniforms.features[1]) return;
    if (!count) prepare();
    uniforms.plateSize = [width, height, 1 / width, 1 / height];
    gl.bindVertexArray(vao);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    draw(uniforms, count);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }
  return { sample, render };
}

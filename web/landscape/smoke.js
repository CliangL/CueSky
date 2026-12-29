import vertex from "./smoke-vertex.glsl?raw";
import fragment from "./smoke.glsl?raw";
import noise from "./psrdnoise2.glsl?raw";
import { smooth } from "./climate.js";

const count = 40;

export function smokePass(
  gl,
  own,
  program,
  points,
  { afterCompose = false } = {},
) {
  // The calibration and the depth atlas share a top-left origin. Keep the
  // source fixed, including when the physical viewport is cropped.
  const data = new Float32Array(points.length * count * 4);
  let offset = 0;
  for (const { x, y, strength } of points) {
    const seed = (x * 0.0137 + y * 0.0719) % 1;
    for (let i = 0; i < count; i++) {
      data[offset++] = x / 1000;
      data[offset++] = y / 1000;
      data[offset++] = strength;
      data[offset++] = (seed + i / count) % 1;
    }
  }
  const draw = program(noise + "\n" + fragment, vertex);
  const vao = own("VertexArray");
  const buffer = own("Buffer");
  const oldArray = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
  const oldVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(oldVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, oldArray);

  let previous;
  // A pass owned by one material graph has a fixed predecessor. Cache its
  // restore state only for that graph's lifetime. A standalone caller may
  // supply a different program, vertex array or blend function on each draw.
  let cached;
  function capture() {
    const program = gl.getParameter(gl.CURRENT_PROGRAM);
    const array = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    const enabled = gl.isEnabled(gl.BLEND);
    const src = gl.getParameter(gl.BLEND_SRC_RGB);
    const dst = gl.getParameter(gl.BLEND_DST_RGB);
    const srcAlpha = gl.getParameter(gl.BLEND_SRC_ALPHA);
    const dstAlpha = gl.getParameter(gl.BLEND_DST_ALPHA);
    return () => {
      gl.blendFuncSeparate(src, dst, srcAlpha, dstAlpha);
      if (!enabled) gl.disable(gl.BLEND);
      gl.bindVertexArray(array);
      gl.useProgram(program);
    };
  }
  const plume = [0, 0, 0, 0];
  const windTrail = [0, 0, 0, 0];
  function render(uniforms, budget, width, height) {
    const state = budget.climate.smoke;
    if (!state?.strength || !budget.animateSky) {
      previous = undefined;
      return;
    }
    const time = uniforms.air[0];
    // Integrate in animation seconds. A reset must not inherit an old gust.
    const dt = time - previous;
    const continuous = dt >= 0 && dt < 2;
    const k = continuous ? -Math.expm1(-dt / 0.46) : 1;
    const lag = continuous ? -Math.expm1(-dt / 1.24) : 1;
    previous = time;
    const scale = 1 / Math.max(9, state.speed);
    plume[0] += (state.across * scale - plume[0]) * k;
    plume[1] += (state.alongView * scale - plume[1]) * k;
    plume[2] += (state.windStrength - plume[2]) * k;
    windTrail[0] += (plume[0] - windTrail[0]) * lag;
    windTrail[1] += (plume[2] - windTrail[1]) * lag;
    // Display thresholds, not a physical wind limit for actual chimneys.
    windTrail[2] += (state.speed - windTrail[2]) * k;
    const speed = windTrail[2];
    const shear = smooth(9, 28, speed);
    plume[3] = state.strength * (1 - smooth(16, 38, speed));
    if (plume[3] <= 0) return;
    const restore = afterCompose ? (cached ??= capture()) : capture();
    gl.bindVertexArray(vao);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    try {
      draw(
        {
          ...uniforms,
          plume,
          windTrail,
          smokeView: [width, height, time, shear],
        },
        data.length / 4,
      );
    } finally {
      restore();
    }
  }
  return { render };
}

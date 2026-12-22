// Positions, offsets and limits are upright master pixels. Integrate in
// animation seconds; changing the date cannot teleport a branch.
const clip = (v) => Math.max(-1, Math.min(1, v));
const calm = () => ({ x: 0, y: 0, u: 0, v: 0 });
function spring(s, x, y, frequency, damping, dt) {
  const k = frequency * frequency * dt,
    d = 2 * damping * frequency * dt;
  s.u += (x - s.x) * k - d * s.u;
  s.v += (y - s.y) * k - d * s.v;
  s.x += dt * s.u;
  s.y += dt * s.v;
}

/*!
psrdnoise2.glsl

Authors: Stefan Gustavson (stefan.gustavson@gmail.com)
and Ian McEwan (ijm567@gmail.com)
Version 2021-12-02, published under the MIT license (see below)

Copyright (c) 2021 Stefan Gustavson and Ian McEwan.

Permission is hereby granted, free of charge, to any person obtaining a
copy of this software and associated documentation files (the "Software"),
to deal in the Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, sublicense,
and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included
in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL
THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.
*/

// JS adaptation of ./psrdnoise2.glsl for the fixed period (4, 2).
// Evaluate 16 x 4 velocities per frame, shared by every rendering pass and
// leaf emission. The rotated gradient is a 2D curl, the value modulates lift.
function gustField(across, along, angle) {
  const field = new Float32Array(128);
  for (let i = 0; i < 64; i++) {
    const x = (i & 15) * 0.25 - across * 0.38,
      y = (i >> 4) * 0.5 + along * 0.31;
    const u = x + 0.5 * y,
      a = Math.floor(u),
      b = Math.floor(y),
      side = u - a >= y - b ? 1 : 0;
    let n = 0,
      dx = 0,
      dy = 0;
    for (let k = 0; k < 3; k++) {
      const vy = b + (k === 1 ? 1 - side : k >> 1),
        vx = a + (k === 1 ? side : k >> 1) - 0.5 * vy;
      const rx = x - vx,
        ry = y - vy;
      const w = 0.8 - rx * rx - ry * ry;
      if (w <= 0) continue;
      const iv = vy & 1,
        iu = vx - 4 * Math.floor(vx / 4) + 0.5 * iv;
      const h = ((iu * 51 + 2) * iu + iv) % 289;
      const psi = (((h * 34 + 10) * h) % 289) * 0.07482 + angle;
      const gx = Math.cos(psi),
        gy = Math.sin(psi);
      const dot = rx * gx + ry * gy;
      const w3 = w * w * w,
        w4 = w3 * w,
        dw = -8 * w3 * dot;
      n += w4 * dot;
      dx += w4 * gx + dw * rx;
      dy += w4 * gy + dw * ry;
    }
    field[i * 2] = clip(10.9 * (0.74 * n + 0.21 * dy));
    field[i * 2 + 1] = clip(-10.9 * 0.27 * dx);
  }
  return field;
}

// Two velocities per vec4. The shear avoids a repeating row of crowns.
function localGust(field, x, y) {
  const u = x / 96 + y / 480,
    v = y / 112 - x / 1072;
  const i = Math.floor(u),
    j = Math.floor(v);
  const a = u - i,
    b = v - j;
  function sample(col, row, channel) {
    return field[((row & 3) * 16 + (col & 15)) * 2 + channel];
  }
  function line(row, channel) {
    return (1 - a) * sample(i, row, channel) + a * sample(i + 1, row, channel);
  }
  return [
    (1 - b) * line(j, 0) + b * line(j + 1, 0),
    (1 - b) * line(j, 1) + b * line(j + 1, 1),
  ];
}

export function crownWind() {
  const arm = calm(),
    tip = calm();
  let across = 0,
    along = 0,
    angle = 0;
  return function update({ wind, alongView, dt, reduced }) {
    if (reduced) {
      Object.assign(arm, calm());
      Object.assign(tip, calm());
      return { bend: [0, 0, 0, 0], wave: [0, 0, 0, 0] };
    }
    // Both camera components already include the current gust.
    const scale = 1 / Math.max(32, Math.hypot(wind, alongView));
    const x = wind * scale,
      y = alongView * scale;
    const seconds = Math.max(0, Math.min(0.1, dt));
    const steps = Math.ceil(seconds * 120);
    for (let i = 0; i < steps; i++) {
      const h = seconds / steps;
      spring(arm, x, y, 8, 0.71, h);
      spring(tip, arm.x, arm.y, 13, 0.49, h);
      across += arm.x * h * 2.45;
      along += arm.y * h * 1.9;
      angle += h * 0.95;
    }
    const power = Math.max(Math.hypot(arm.x, arm.y), Math.hypot(tip.x, tip.y));
    if (
      !x &&
      !y &&
      power < 0.0002 &&
      Math.hypot(arm.u, arm.v, tip.u, tip.v) < 0.002
    ) {
      Object.assign(arm, calm());
      Object.assign(tip, calm());
      return { bend: [0, 0, 0, 0], wave: [0, 0, 0, 0] };
    }
    return {
      bend: [arm.x, arm.y, tip.x, tip.y],
      wave: [across, along, power, seconds],
      gust: gustField(across, along, angle),
    };
  };
}

// Keep in sync with canopyOffset in canopy.glsl. Positive crosswind carries
// the tree right. Positive along-view wind bends a branch away from the eye.
export function crownOffset(
  { x, y, pivot: [px, py], range, gain, shelter },
  { bend, wave, gust },
  t,
) {
  if (!gust || !gain) return [0, 0];
  const r = Math.min(1, Math.hypot(x - px, y - py) / 76);
  const reach = r * r * (3 - 2 * r),
    phase = 0.012 * px + 0.021 * py - wave[0] + 0.46 * wave[1];
  const [push, lift] = localGust(gust, x, y);
  const twig = Math.sin(
    0.081 * x + 0.047 * y + phase * 1.8 + 1.4 * lift - t * 4.7,
  );
  const force = reach * gain * (1 - 0.76 * shelter);
  const yaw = bend[0] + (bend[2] - bend[0]) * reach;
  const pitch = bend[1] + (bend[3] - bend[1]) * reach;
  return [
    range[0] *
      clip(
        force *
          (yaw * (0.83 + 0.78 * push) +
            pitch * 0.38 * lift +
            wave[2] * 0.13 * twig),
      ),
    range[1] *
      clip(
        force *
          (-pitch * (0.8 + 0.46 * push) +
            wave[2] * (0.29 * twig + 0.83 * lift)),
      ),
  ];
}

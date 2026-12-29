// The top edge can stick to the glass while the leading edge moves down.
// Store the separation in radii, so release and contraction are independent
// of the display resolution and the number of frames since impact.
const { sin, cos, exp, min, max } = Math;
const clamp = (x) => min(1, max(0, x));

export function advanceContact(d, dx, dy, dt) {
  const drag = 1 - exp(-dt * (dy > 0 ? 7 : 12));
  d.stretch = min(2.45, d.stretch * (1 - drag) + dy / d.r);
  d.bend = max(-0.48, min(0.48, d.bend * (1 - drag) - dx / d.r));
  d.travel += dy / d.r;
}

export function footprint(d, water) {
  if (d.tiny) return { load: 0.1, stretch: 0, bend: 0, grain: 0, thaw: 0 };
  const mass = clamp((0.65 * d.r) / d.pin);
  const sag = clamp((d.age - d.ice) / max(0.2, d.hold - d.ice));
  return {
    load: (0.22 + 0.78 * mass) * (0.46 + 0.54 * sag),
    stretch: d.stretch,
    bend: d.bend,
    grain: d.travel,
    thaw: d.ice ? (1 - water) * (1 - water) + 0.32 * exp(-d.travel * 1.5) : 0,
  };
}

// Horizontal cross sections of a thickness field. The two edges see
// different pinning sites. Keep those sites fixed when the drop is at rest.
// The wide lower lobe feeds a thin, bent neck at the receding contact line.
export function contactRows(rows, seed, state, wet, tiny) {
  const { load, stretch, bend, grain, thaw } = state;
  const f = seed * 6.283185;
  const lean = sin(2.1 * f + 0.9),
    side = cos(3 * f - 0.8);
  const grip = tiny ? 0.14 : 0.26 + 0.36 * load + 0.17 * side;
  const top = 1 + grip + stretch + 0.23 * thaw;
  const pad = tiny ? 0.32 : 0.16;
  const height = top + 1 + 2 * pad;
  const dy = height / rows.length;
  const run = clamp(stretch / 1.45);
  const irregular =
    (tiny ? 0.48 : 1 - 0.48 * run) * (1 + 0.6 * wet + 0.48 * thaw);
  const tip = 0.32 * lean * (1 - run) + bend * 1.24;
  const bridge = 0.21 + 0.26 * load + 0.12 * side;
  const drift = 0.14 * grain;
  for (let j = 0; j < rows.length; j++) {
    const y = (j + 0.5) * dy - top - pad;
    const t = clamp((Math.sqrt(y * y + 0.095) - y) / (2 * top));
    const z = y < 0 ? max(-1, y / top) : min(1, y);
    // The head stays round underneath. The rear contact narrows sooner as
    // the tail extends, then reconnects to the deposited wet film.
    const base = Math.sqrt(max(0, 1 - z * z));
    const funnel = 1 / (1 + 1.86 * y * y * t * top);
    const back = (1 - bridge * t) * (1 - 0.83 * run * (1 - funnel));
    const shoulder = (0.96 + 0.06 * side) * (1 - 0.09 * load * z);
    const pinch = 1 - 0.16 * load * exp(-((t - 0.67) ** 2) * 42);
    const half = base * back * shoulder * pinch;
    const c =
      tip * t * t + (0.1 * lean * sin(4 * z + f) + 0.075 * side * z) * (1 - t);
    const sample = y + drift;
    const left =
      irregular *
      (0.076 * sin(3.7 * sample + f) + 0.022 * cos(8.5 * sample + 3 * f));
    const right =
      irregular *
      (0.072 * cos(4.5 * sample - 1.7 * f) + 0.022 * sin(9.8 * sample + f));
    // Meltwater initially follows remnants of the crystal instead of
    // materialising as a circular bead at its centre.
    const arm = thaw * 0.16 * exp(-((z + 0.24 + 0.3 * side) ** 2) * 30);
    const a = half * (1 + left + arm * (1 - lean));
    const b = half * (1 + right + arm * (1 + lean));
    const row = rows[j];
    row.center = c + (b - a) * 0.5;
    row.width = (a + b) * 0.5;
    row.y = y;
  }
  return { top: top + pad, height, dy };
}

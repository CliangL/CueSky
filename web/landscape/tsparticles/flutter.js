/*!
 * Adapted from tsParticles, Copyright (c) 2020 Matteo Bruni, MIT.
 * See ./LICENSE and https://github.com/tsparticles/tsparticles/tree/main/updaters
 * wobble/src/Utils.ts, roll/src/Utils.ts, roll/src/RollUpdater.ts.
 *
 * The local clock supplies seconds rather than frame factors. Return the
 * wobble velocity to the host so its swept contact test sees all motion.
 * Keep roll on its own clock, even when lateral wind changes direction.
 */
const tau = Math.PI * 2;
export function flutter(p, dt) {
  p.wobble = (p.wobble + p.swing * dt) % tau;
  p.roll = (p.roll + p.spin * dt) % tau;
  const dx = p.glide * Math.cos(p.wobble);
  const dy = p.glide * Math.abs(Math.sin(p.wobble));
  const face = Math.sin(p.roll);
  return { dx, dy, face };
}

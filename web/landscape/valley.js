// Follow the current city, not the browser's civil clock. The morning
// pool is distinct from wind-driven stratus, which can persist all day.
const smooth = (a, b, x) => {
  const k = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

export function valleyWeather(c, motion) {
  const phase = motion?.fog ?? 0.5;
  const { alt, az } = c.sun;
  const rising = smooth(-0.35, 0.35, Math.sin((az * Math.PI) / 180));
  const dawn = rising * smooth(-19, -3, alt) * (1 - smooth(10, 25, alt));
  // Use a bounded dryness proxy, not an estimate of observed fog depth.
  // Cold air close to saturation favours pooling, but deep freezes and
  // ground-level mixing limit the supply of suspended water.
  const temperature = Math.max(-25, Math.min(45, c.temperature));
  const deficit = (1 - c.humidity) * (15 + 0.12 * temperature);
  const moist = 1 - smooth(0.35, 4.4, deficit);
  const liquid = 0.27 + 0.73 * smooth(-25, -2, temperature);
  const wind = Math.hypot(c.windEast, c.windNorth) + 0.18 * c.gust;
  const quiet = 1 - smooth(3, 17, wind);
  const lift = smooth(-2, 16, alt) * (0.45 + 0.55 * c.direct);
  const cool = 0.16 * (1 - smooth(-5, 5, alt));
  const pool =
    Math.max(cool, dawn) *
    moist *
    quiet *
    liquid *
    (1 - lift) *
    (1 - 0.55 * c.low);

  // Low cloud can wrap the slopes even when wind prevents a cold pool.
  // High cirrus and poor visibility in dry air are not condensation.
  const bank = Math.max(
    smooth(0.1, 0.88, c.low) * (0.32 + 0.68 * moist),
    0.64 * (c.rain ?? 0),
    0.38 * (c.snowing ?? 0),
    0.68 * moist * smooth(0.18, 0.88, c.obscurity),
  );
  // The broad fog pass already extinguishes distant light in dense fog.
  // Keep a single phase through weather changes and viewport resizes.
  const gaps = 1 - smooth(0.08, 0.84, c.mist ?? 0);
  return [pool * gaps, bank * gaps, lift, phase];
}

// Camera-space height and thickness proxies. No observed ceiling is
// available. Keep this smooth when humidity, precipitation and wind are
// interpolated during a city change; never create a missing deck here.
export function lowerAir(c) {
  const rain = c.rain ?? 0;
  const snow = c.snowing ?? 0;
  const damp = smooth(0.58, 0.97, c.humidity);
  const closed = smooth(0.15, 0.9, c.low);
  const wet = Math.max(rain, 0.64 * snow, c.mist ?? 0);
  const lift = smooth(1, 23, c.sun.alt) * c.direct;
  const subsidence =
    closed * (0.034 * damp + 0.029 * wet - 0.019 * lift * (1 - damp));
  const breeze = Math.hypot(c.windEast, c.windNorth);
  const shear = Math.hypot(
    (c.lowWindEast ?? c.windEast) - c.windEast,
    (c.lowWindNorth ?? c.windNorth) - c.windNorth,
  );
  // Suspended fragments under a wet cloud base; quieter diffused light
  // under snowfall. Shear separates the thinner fragments from the body.
  const fragments =
    closed *
    (0.11 +
      0.13 * damp +
      0.34 * rain +
      0.17 * snow +
      0.09 * smooth(3, 38, shear));
  const broken =
    (0.25 + 0.75 * smooth(2, 22, breeze)) * (1 - 0.65 * (c.mist ?? 0));
  return [subsidence, Math.min(0.74, fragments), damp, broken];
}

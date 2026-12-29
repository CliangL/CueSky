import { siderealAngle } from "./climate.js";

const rad = Math.PI / 180;
const turn = (v) => v - 360 * Math.floor(v / 360);
const msPerDegree = 86400000 / 360.98564736629;
// J2000 reference field of the bright Galactic centre, matching the atlas.
// https://science.nasa.gov/asset/hubble/compass-and-scale-file-for-galactic-center/
const ra = 15 * (17 + 45 / 60 + 36 / 3600);
const dec = -(28 + 55 / 60 + 58.8 / 3600) * rad;

// The band spans the entire celestial sphere. Only its centre has a single
// unambiguous geometric rise and set. The photographed skyline, extinction
// and daylight may hide this direction long after it crosses the horizon.
export function galacticCentre(lat, lon, now, sidereal) {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180 ||
    !Number.isFinite(now)
  )
    return null;
  const phi = lat * rad;
  const hour = turn((sidereal ?? siderealAngle(now, lon)) - ra + 180) - 180;
  const x = Math.cos(dec) * Math.cos(hour * rad);
  const east = -Math.cos(dec) * Math.sin(hour * rad);
  const north = Math.cos(phi) * Math.sin(dec) - Math.sin(phi) * x;
  const up = Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * x;
  const az = turn(Math.atan2(east, north) / rad);
  const alt = Math.atan2(up, Math.hypot(east, north)) / rad;
  const crossing = -Math.tan(phi) * Math.tan(dec);
  if (Math.abs(crossing) >= 1)
    return { az, alt, horizon: crossing < 0 ? "above" : "below" };
  const half = Math.acos(crossing) / rad;
  // Keep the whole current passage together, even across local midnight.
  // Once the centre sets, show the next passage.
  const transit = now + ((hour >= half ? 360 : 0) - hour) * msPerDegree;
  return {
    az,
    alt,
    horizon: "crosses",
    rise: transit - half * msPerDegree,
    transit,
    set: transit + half * msPerDegree,
  };
}

export function galacticTimes(centre, zone) {
  const options = {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  };
  let formatter;
  if (zone) {
    try {
      formatter = new Intl.DateTimeFormat("zh-CN", {
        ...options,
        timeZone: zone,
      });
    } catch {
      // An unrecognised city time zone must not be labelled local time.
    }
  }
  const cityZone = Boolean(formatter);
  formatter ??= new Intl.DateTimeFormat("zh-CN", options);
  const events =
    centre.horizon === "crosses"
      ? [centre.rise, centre.transit, centre.set].map((ms) =>
          formatter.format(Math.round(ms / 60000) * 60000),
        )
      : [];
  return { events, cityZone };
}

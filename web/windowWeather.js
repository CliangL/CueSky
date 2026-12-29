import { bindWindowWeather } from "../sky/window-weather.js";
import { projectSurfaceWind } from "./landscape/climate.js";
import { surfaceVelocity } from "./landscape/regions.js";

// Optional scene calibration. The camera and outward normal have distinct
// bearings for oblique views. Never infer a floor from the skyline pixels.
export function windowProfile(map) {
  if (!map?.windowWeather) return;
  let site;
  try {
    site = bindWindowWeather(map.windowWeather, map);
  } catch {
    // Package import rejects bad data. A stale in-memory camera falls back.
    return;
  }
  const { heightM, exposure, normalDeg } = site;
  // Bounded urban wind profile. Keep the observation and all three upper
  // winds untouched. The local correction is for precipitation near the pane.
  const gain=Math.min(1.96,(Math.max(3,heightM)/10)**.19);
  return {heightM,exposure,normalDeg,gain};
}

export function windowRain(climate, profile, t, pattern=1) {
  const site=climate?.windowWeather;
  if (!site) return;
  const {heightM,exposure,normalDeg,gain}=site;
  const velocity=surfaceVelocity(climate,t);
  const view=projectSurfaceWind(velocity,climate.bearing);
  const facade=projectSurfaceWind(velocity,normalDeg);
  const cross=view.across*gain, along=view.alongView*gain;
  const normal=-facade.alongView*gain;
  // Continuous wind-driven catch with residual eddies on a leeward face.
  // Normal incidence dominates. Tangential rain can graze the side jamb.
  const side=Math.abs(facade.across)*gain;
  const spray=.078+.19*(1-Math.exp(-side/24));
  const driven=1.08*(1-Math.exp(-Math.max(0,normal)/23));
  const catchment=driven+spray*(.24+.76*Math.exp(Math.min(0,normal)/10));
  const intensity=profile?.rain ? Math.max(0,profile.intensity) : 0;
  const load=Math.min(1,Math.pow(intensity,1.18)*catchment*exposure*
    Math.sqrt(Math.max(0,pattern)));
  return {cross,along,normal,load,heightM,exposure};
}

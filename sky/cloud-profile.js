// Authored distances are scene-scale estimates above / away from the eye,
// not a forecast or a survey. No executable parameters or resource URLs.
export const cloudProfiles = {
  alpine: {
    baseM: 1650,
    rangeM: 4800,
    thickness: 0.32,
    evolution: 0.78,
    pool: 1,
    waterMist: 0.55,
  },
  coast: {
    baseM: 930,
    rangeM: 8500,
    thickness: 0.25,
    evolution: 0.94,
    pool: 0,
    waterMist: 0.78,
  },
  plain: {
    baseM: 1450,
    rangeM: 6400,
    thickness: 0.43,
    evolution: 1,
    pool: 0,
    waterMist: 0,
  },
  city: {
    baseM: 1550,
    rangeM: 2400,
    thickness: 0.3,
    evolution: 0.82,
    pool: 0,
    waterMist: 0,
  },
  window: {
    baseM: 1350,
    rangeM: 4000,
    thickness: 0.29,
    evolution: 0.72,
    pool: 0,
    waterMist: 0,
  },
};
export const cloudBounds = {
  baseM: [400, 3200],
  rangeM: [600, 30000],
  thickness: [0.12, 0.65],
  evolution: [0.15, 2],
  pool: [0, 1],
  waterMist: [0, 1],
};
export function cloudProfile(input, camera) {
  if (input === undefined) return;
  if (
    !camera ||
    !["bearing", "horizon", "fov", "relief"].every((k) =>
      Number.isFinite(camera[k]),
    ) ||
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    typeof input.preset !== "string" ||
    !Object.hasOwn(cloudProfiles, input.preset)
  )
    throw Error("Clouds need a known preset and a calibrated camera");
  const out = { preset: input.preset, ...cloudProfiles[input.preset] };
  for (const [key, value] of Object.entries(input)) {
    if (key === "preset") continue;
    if (
      !Object.hasOwn(cloudBounds, key) ||
      !Number.isFinite(value) ||
      value < cloudBounds[key][0] ||
      value > cloudBounds[key][1]
    )
      throw Error("Invalid cloud setting: " + key);
    out[key] = value;
  }
  return out;
}

// A profile may only narrow what the visible regions actually support.
export function cloudCapabilities(profile, area) {
  if (!profile || !area?.active.sky || (area.interior && !area.window))
    return null;
  const ridge = !!area.active.mountain && !area.interior;
  return {
    ...profile,
    ridge,
    pool: ridge && area.mist ? profile.pool : 0,
    waterMist: area.active.water && !area.interior ? profile.waterMist : 0,
  };
}

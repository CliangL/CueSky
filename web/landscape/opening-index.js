// Only a currently installed catalogue may supply the optional index. Never
// consult imported desktop data, named routes or query parameters for it.
export let installed;
export function setOpenings(index) {
  installed = index;
}
export function openingChoice(index, map, environment, season, manual) {
  const entries = index?.[map?.revision];
  if (
    !Array.isArray(entries) ||
    !entries.length ||
    !map.native ||
    map.draft ||
    map.sceneIssue
  )
    return;
  const { ice, windEast, windNorth, sun, beamFlux, diffuseFlux, bearing } =
    environment.value;
  if (
    ice !== 0 ||
    environment.observation.source === "ambient" ||
    ![windEast, windNorth, sun.alt, beamFlux, diffuseFlux, bearing].every(
      Number.isFinite,
    )
  )
    return;
  const caps = map.manifest.capabilities;
  if (
    !caps.water ||
    caps.window ||
    (!caps.river && !(map.waterType === "lake" && caps.basin))
  )
    return;
  const { phase } = environment;
  if (!["day", "twilight", "night"].includes(phase)) return;
  if (!map.seasonId && (phase === "night" || environment.value.snowCover > 0))
    return;
  const photo = map.seasonId
    ? season?.choose(environment, manual).selectedPhoto
    : null;
  if (map.seasonId && !photo) return;
  // Without seasonal plates, day identifies the original source. Only the
  // current environment may transform it from daylight into twilight.
  const matches = entries.filter(
    (r) => r.photo === photo && r.phase === (map.seasonId ? phase : "day"),
  );
  if (matches.length !== 1) return;
  const [ref] = matches;
  const base = photo
    ? season.stills?.find((s) => s.photo === photo && s.phase === phase)?.hash
    : map.hash;
  if (!base) return;
  return { ref, photo, phase: ref.phase, base };
}

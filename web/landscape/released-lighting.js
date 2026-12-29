import { digest, requiredMaps } from "../../sky/maps.js";

// wallpaper.select and the offline renderer validate checkPacket first.
// Eligibility is shared across signed revisions. This does not authorize a
// package, enable a draft, or make the seasonal player optional.
export function releasedLighting(map, mobile = false) {
  const { manifest, resources, seasonId } = map ?? {};
  if (
    mobile ||
    !map?.native ||
    map.draft ||
    map.sceneIssue ||
    map.source !== "template" ||
    !digest.test(map.revision) ||
    !digest.test(map.hash) ||
    manifest?.id !== map.hash ||
    !manifest.capabilities?.materials ||
    resources?.version !== 2 ||
    !resources.camera ||
    !requiredMaps.every((key) => resources.maps?.[key])
  )
    return false;
  if (manifest.version === 1)
    return seasonId == null && !!map.audit && !!resources.maps.optics;
  return (
    manifest.version === 2 &&
    digest.test(seasonId) &&
    !resources.maps.optics &&
    !resources.maps.winter
  );
}

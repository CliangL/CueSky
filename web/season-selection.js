import { createPhotoChoice } from "../sky/photo-choice.js";
import { packRoutes, stageSeasonPhoto, validateSeason } from "../sky/season.js";
import { localGrowth } from "./landscape/growth.js";
import { photoEvidence } from "./photo-observation.js";

// Bind once per scene revision. The source is the approved, original photo.
// The renderer will have to verify the separate neutral asset before display.
export function seasonSelector(pack, context) {
  validateSeason(pack, context);
  return selector(pack, context.approved);
}

// Workbench-only. Do not expose a replacement argument on seasonSelector.
export function draftSelection(pack, context, change) {
  const { draft, photos } = stageSeasonPhoto(pack, context, change);
  return { draft, choose: selector(draft, photos) };
}

function selector(pack, photos) {
  const choose = createPhotoChoice({
    source: pack.source,
    revision: pack.revision,
    version: pack.version,
    photos,
    noDormancy: pack.noDormancy,
    routes: packRoutes(pack),
  });
  return selectionForFrame(choose);
}

// Also used offline before the attachment set has been assembled. No asset
// reads, weather requests or writes to the live observation store.
export function selectionForFrame(choose) {
  let last, decision;
  return (frame, manual = null) => {
    const { observation, localTime, timeMs } = frame;
    const preview = observation.source === "preview";
    const date = localTime?.slice(0, 10);
    const city = JSON.stringify([
      observation.city,
      observation.lat,
      observation.lon,
    ]);
    const same = last?.observation === observation && last.date === date;
    // Weather changes, day boundaries and timers must be checked even while
    // the background is static. Never advance a timer with animation ticks.
    if (
      same &&
      last.profile === frame.profile &&
      last.manual === manual &&
      last.timeMs === timeMs
    )
      return decision;
    const growth = same ? last.growth : localGrowth(observation, localTime);
    const evidence = photoEvidence(frame);
    decision = {
      ...choose({ city, timeMs, growth, evidence, preview, manual }),
      weatherSource: observation.source,
      observedLocal: observation.observedLocal,
      evidence,
      localGrowth: growth,
    };
    last = {
      observation,
      profile: frame.profile,
      date,
      timeMs,
      manual,
      growth,
    };
    return decision;
  };
}

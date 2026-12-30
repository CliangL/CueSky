// The saved seconds are the centre of a range. Zero is always manual.
export const photoIntervals = [0, 5, 15, 30, 60, 300];
export function dwellRange(seconds) {
  const spread = Math.round(seconds / 3);
  return [seconds - spread, seconds + spread];
}

export function dwellTime(seconds, random = Math.random) {
  const [min, max] = dwellRange(seconds);
  return Math.round(1000 * (min + (max - min) * random()));
}

// Draw without replacement. Start a new round only after every available
// picture has appeared. The first draw cannot repeat the last one.
export function photoRound(count, current, firstRound, random = Math.random) {
  const order = [];
  for (let i = 0; i < count; i++) if (i !== current) order.push(i);
  if (!order.length) return order;
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  // pop() consumes from the right. Keep the old picture in later rounds,
  // but insert it before the final array element.
  if (!firstRound) order.splice(Math.floor(random() * order.length), 0, current);
  return order;
}

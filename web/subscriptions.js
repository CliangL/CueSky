const bbcChinese = "https://feeds.bbci.co.uk/zhongwen/trad/rss.xml";
// Known legacy BBC links redirect twice. Keep saved widget IDs intact and
// request the final public URL without enabling redirects for arbitrary feeds.
export function feedAddress(url) {
  return url === "https://www.bbc.com/zhongwen/simp/index.xml" ||
    url === "https://feeds.bbci.co.uk/zhongwen/simp/rss.xml"
    ? bbcChinese
    : url;
}

export const starterFeeds = [
  { title: "Solidot", url: "https://www.solidot.org/index.rss" },
  { title: "少数派", url: "https://sspai.com/feed" },
  { title: "BBC", url: bbcChinese },
];

// Version 1 is the unedited seed. Both saving and restoring advance it.
// An empty saved list, even on a first sync, means the user unsubscribed.
export function initialFeeds({ feeds, version, _sync }) {
  if (Array.isArray(feeds)) {
    if (feeds.length || version !== 1 || _sync) return feeds;
  } else if (Array.isArray(_sync?.base?.desktop?.feeds)) {
    return structuredClone(_sync.base.desktop.feeds);
  }
  return structuredClone(starterFeeds);
}

export function missingStarterFeeds(feeds) {
  const existing = new Set(feeds.map((f) => feedAddress(f.url)));
  return structuredClone(starterFeeds.filter((f) => !existing.has(f.url)));
}

// Include unsubscribed sources as suggestions only. A saved empty list must
// stay empty until the user explicitly subscribes again.
export function subscriptionRows(feeds) {
  const builtin = [],
    custom = [];
  for (const feed of feeds) {
    const source = starterFeeds.find((s) => s.url === feedAddress(feed.url));
    (source ? builtin : custom).push({ feed, source });
  }
  const missing = missingStarterFeeds(feeds);
  for (const source of missing) builtin.push({ source });
  const order = (row) =>
    starterFeeds.findIndex((s) => s.url === row.source.url);
  builtin.sort((a, b) => order(a) - order(b));
  return { builtin, custom, missing };
}

export function unsubscribe({ feeds, widgets }, feed) {
  return {
    feeds: feeds.filter((row) => row !== feed),
    widgets: (widgets ?? []).map((w) =>
      w.kind === "资讯聚合" && w.feed === feed.url ? { ...w, feed: "" } : w,
    ),
  };
}

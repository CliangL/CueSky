// SPDX-License-Identifier: MPL-2.0
import { Resolver } from "node:dns/promises";
import { get } from "node:https";
import { BlockList, isIPv4, isIP } from "node:net";

const maxBytes = 2 * 1024 ** 2;
const resolver = new Resolver({ timeout: 2000, tries: 1 });

// Only direct, authenticated HTTPS requests to public DNS names. Pin one
// validated A record on the actual TLS connection, including for built-ins.
const blocked = new BlockList();
for (const [bits, a, b = 0, c = 0] of [
  [8, 0],
  [8, 10],
  [10, 100, 64],
  [8, 127],
  [16, 169, 254],
  [12, 172, 16],
  [24, 192, 0, 0],
  [24, 192, 0, 2],
  [24, 192, 88, 99],
  [16, 192, 168],
  [15, 198, 18],
  [24, 198, 51, 100],
  [24, 203, 0, 113],
  [3, 224],
])
  blocked.addSubnet([a, b, c, 0].join("."), bits);

// Only fixed reader headers plus the caller's per-source headers are sent.
// The fixed ones are applied last, so a source can never replace them.
export async function readFeed(url, dns = resolver, connect = get, headers = {}) {
  const ips = await dns.resolve4(url.hostname);
  if (!ips.length || ips.some((ip) => !isIPv4(ip) || blocked.check(ip)))
    throw Error();
  const res = await new Promise((resolve, reject) => {
    connect(
      url,
      {
        agent: false,
        family: 4,
        lookup: (_, options, done) => done(null, ips[0], 4),
        signal: AbortSignal.timeout(6000),
        headers: {
          ...headers,
          "User-Agent": "CueSky",
          "Accept-Encoding": "identity",
        },
      },
      resolve,
    ).on("error", reject);
  });
  try {
    if (
      res.statusCode !== 200 ||
      Number(res.headers["content-length"]) > maxBytes
    )
      throw Error();
    const chunks = [];
    let bytes = 0;
    for await (const data of res) {
      bytes += data.length;
      if (bytes > maxBytes) throw Error();
      chunks.push(data);
    }
    return Buffer.concat(chunks).toString("utf8");
  } finally {
    res.destroy();
  }
}

// This factory is also bundled in the Pages worker without Node's DNS or TLS dependencies.
// `read` takes the validated URL and optional per-source request headers.
export function feedService(isIP, read) {
  const hot = "https://weibo.com/ajax/side/hotSearch";
  // Weibo answers 403 to requests that do not come from its own pages. A
  // fixed referrer is enough; no cookie or visitor data is ever sent.
  const hotHeaders = { Referer: "https://weibo.com/" };
  const hourly =
    "https://raw.githubusercontent.com/justjavac/weibo-trending-hot-search/master/README.md";
  const headlines = "https://www.chinanews.com.cn/rss/scroll-news.xml";
  function feedURL(value) {
    if (!value || value.length > 2048 || /[\s\\#]/.test(value)) throw Error();
    const url = new URL(value);
    const host = url.hostname;
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      isIP(host) ||
      !host.includes(".") ||
      host.length > 253 ||
      host
        .split(".")
        .some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)) ||
      /\.(?:localhost|local|lan|internal|home|arpa|onion)$/.test(host)
    )
      throw Error();
    return url;
  }

  const entities = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
  };
  function plain(value) {
    return value
      .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, s) => {
        const n = s[1] === "x" ? parseInt(s.slice(2), 16) : Number(s.slice(1));
        return (
          entities[s] ?? (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "")
        );
      })
      .trim();
  }

  function field(part, name) {
    const tag = new RegExp("<" + name + "\\b[^>]{0,256}>", "i").exec(part);
    if (!tag) return "";
    const start = tag.index + tag[0].length;
    const raw = part.slice(start, start + 4096);
    const end = raw.search(new RegExp("</" + name + ">", "i"));
    if (end === -1) return "";
    return plain(
      raw
        .slice(0, end)
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
        .replace(/<[^>]{0,1024}>/g, ""),
    );
  }

  function time(value) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
  }

  // Read only the text fields used by the widget. No XML entity resolution,
  // HTML rendering, enclosures, redirects, or requests for article links.
  function parseFeed(xml, base) {
    if (
      !/<(?:rss|feed|rdf:RDF)\b/i.test(xml) ||
      /<!(?:DOCTYPE|ENTITY)/i.test(xml)
    )
      throw Error();
    const [header, ...entries] = xml.split(
      /<(?:item|entry)\b[^>]{0,2048}>/i,
      121,
    );
    const source = field(header, "title").slice(0, 50) || base.hostname;
    const rows = [];
    for (const entry of entries) {
      const title = field(entry, "title").slice(0, 180);
      if (!title) continue;
      const alt = entry
        .match(/<link\b[^>]{1,4096}>/gi)
        ?.find(
          (tag) =>
            /\bhref\s*=/i.test(tag) &&
            (!/\brel\s*=/i.test(tag) ||
              /\brel\s*=\s*["']alternate["']/i.test(tag)),
        );
      const link = alt
        ? plain(alt.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1] ?? "")
        : field(entry, "link");
      if (!link || link.length > 2048 || !URL.canParse(link, base)) continue;
      const url = new URL(link, base);
      if (
        !["https:", "http:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        continue;
      rows.push({
        title,
        source,
        url: url.href,
        time: time(
          field(entry, "pubDate") ||
            field(entry, "published") ||
            field(entry, "updated") ||
            field(entry, "dc:date"),
        ),
      });
      if (rows.length === 60) break;
    }
    if (!rows.length) throw Error();
    return rows;
  }

  async function load(source) {
    if (source !== "weibo") {
      const url = feedURL(source === "news" ? headlines : source);
      return parseFeed(await read(url), url);
    }
    try {
      const data = JSON.parse(await read(feedURL(hot), hotHeaders)).data
        .realtime;
      const format = new Intl.NumberFormat("zh-CN", { notation: "compact" });
      const rows = data
        .filter((i) => typeof i?.word === "string" && i.word)
        .slice(0, 50);
      if (rows.length)
        return rows.map((i) => ({
          title: i.word.slice(0, 180),
          url:
            "https://s.weibo.com/weibo?q=" +
            encodeURIComponent(i.word.slice(0, 180)),
          source: format.format(i.num || i.raw_hot || 0),
        }));
    } catch {
      // Anonymous access can be rate-limited. Show the mirror's own timestamp.
    }
    const md = await read(feedURL(hourly));
    const stamp = time(md.match(/最后更新时间 (.+?) -->/)?.[1]);
    const rows = [];
    for (const [, title] of md.matchAll(
      /^\d+\. \[(.{1,180}?)\]\(https:\/\/s\.weibo\.com\/[^\s]+\)/gm,
    )) {
      rows.push({
        title,
        url: "https://s.weibo.com/weibo?q=" + encodeURIComponent(title),
        source: "小时榜",
        time: stamp,
      });
      if (rows.length === 50) break;
    }
    if (!rows.length || !stamp) throw Error();
    return rows;
  }

  function createNews() {
    const cache = new Map();
    let busy = 0,
      starts = [];
    return async (req, res) => {
      const send = (status, data) =>
        res
          .writeHead(status, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "private, no-store",
          })
          .end(JSON.stringify(data));
      const site = req.headers["sec-fetch-site"];
      if (req.method !== "GET" || (site && site !== "same-origin"))
        return send(403, { error: "仅支持本站访问" });
      let source;
      try {
        const value = decodeURIComponent(req.headers["x-cuesky-feed"] || "");
        source = ["news", "weibo"].includes(value) ? value : feedURL(value).href;
      } catch {
        return send(400, { error: "请填写有效的公开 HTTPS 订阅地址" });
      }
      const now = Date.now();
      for (const [key, item] of cache) if (item.until <= now) cache.delete(key);
      if (!cache.has(source)) {
        starts = starts.filter((start) => now - start < 60000);
        if (busy >= 6 || starts.length >= 40)
          return send(429, { error: "请稍后重试" });
        starts.push(now);
        busy++;
        if (cache.size >= 64) cache.delete(cache.keys().next().value);
        const item = { until: now + 300000 };
        item.result = load(source)
          .catch(() => {
            item.until = Date.now() + 15000;
            return null;
          })
          .finally(() => {
            busy--;
          });
        cache.set(source, item);
      }
      const rows = await cache.get(source).result;
      return rows
        ? send(200, rows)
        : send(502, { error: "无法读取来源，请检查订阅地址或稍后重试" });
    };
  }
  return { createNews, parseFeed, feedURL };
}
export const { createNews, parseFeed, feedURL } = feedService(isIP, (url, headers) =>
  readFeed(url, resolver, get, headers),
);

// The Pages transport only accepts public web origins. Never forward cookies,
// credentials or redirects. Parse the response using the same limits as Node.
export function newsEdge(core, transport = fetch) {
  const read = async (url, headers) => {
    const response = await transport(url.href, {
      redirect: "manual", credentials: "omit", signal: AbortSignal.timeout(6500),
      headers: {
        Accept: "application/rss+xml, application/atom+xml, application/xml, application/json, text/plain, */*",
        ...headers,
      },
    });
    const limit = 2 * 1024 ** 2;
    if (!response.ok || !response.body || Number(response.headers.get("content-length")) > limit) {
      await response.body?.cancel();
      throw Error();
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let total = 0, text = "";
    try {
      for (;;) {
        const {done, value} = await reader.read();
        if (done) return text + decoder.decode();
        total += value.byteLength;
        if (total > limit) throw Error();
        text += decoder.decode(value, {stream:true});
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  };
  // URL canonicalizes shorthand and hexadecimal IP literals before this test.
  const handler = core(host => host.includes(":") || /^[\d.]+$/.test(host), read).createNews();
  return async request => {
    const headers = Object.fromEntries(request.headers);
    const origin = new URL(request.url).origin;
    if (headers.origin && headers.origin !== origin) return new Response(null, {status:403});
    let response;
    await handler({ method:request.method, headers }, {
      writeHead(status, headers) {
        return { end(body) { response = new Response(body, { status, headers }); } };
      },
    });
    return response;
  };
}

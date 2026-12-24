// SPDX-License-Identifier: MPL-2.0
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { isIP } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { feedService, feedURL, parseFeed, readFeed } from "./news.mjs";
import { createCueServer } from "./server.mjs";
import { demoApi } from "../preview/full/runtime.js";

const base = "https://example.invalid/articles";
const rss = [
  "<rss><channel><title>Example &amp; Co</title><item>",
  "<title><![CDATA[<b>新闻</b> &#x26; 1]]></title>",
  "<link>https://example.invalid/post?a=1&amp;b=2</link>",
  "<pubDate>Tue, 22 Dec 2026 05:28:39 +0800</pubDate></item>",
  "<item><title>skip</title><link>javascript:void(0)</link></item>",
  "</channel></rss>",
].join("");
const hourly = [
  "<!-- 最后更新时间 Tue Dec 22 2026 05:28:39 GMT+0800 -->",
  "1. [热点](https://s.weibo.com//weibo?q=one)",
].join("\n");

test("RSS and Atom keep only plain titles, usable article links and dates", () => {
  assert.deepEqual(parseFeed(rss, feedURL(base)), [
    {
      source: "Example & Co",
      title: "新闻 & 1",
      url: "https://example.invalid/post?a=1&b=2",
      time: "2026-12-21T21:28:39.000Z",
    },
  ]);
  const atom = [
    "<feed><title>Events</title><entry><title>Preview</title>",
    "<link rel='self' href='self'/><link rel='alternate' href='/preview'/>",
    "<updated>2026-12-21T21:00Z</updated></entry></feed>",
  ].join("");
  assert.deepEqual(parseFeed(atom, feedURL(base)), [
    {
      source: "Events",
      title: "Preview",
      url: "https://example.invalid/preview",
      time: "2026-12-21T21:00:00.000Z",
    },
  ]);
  for (const xml of [
    "<html>Login</html>",
    "<rss/>",
    "<!DOCTYPE feed>" + atom,
    "<!ENTITY e>" + rss,
  ])
    assert.throws(() => parseFeed(xml, feedURL(base)));
});

test("RSS accepts only public HTTPS hosts and blocks mixed or non-public DNS answers", async () => {
  for (const bad of [
    "http://example.invalid",
    "https://127.0.0.1",
    "https://localhost",
    "https://name@invalid.example/",
    base + "#x",
    base + "\n",
    "https://example.invalid:9000",
    "https:" + "//[::1]",
    "https:" + "//2130706433",
    "https:" + "//nas." + "local",
  ])
    assert.throws(() => feedURL(bad));
  let attempts = 0;
  for (const ip of [
    "127.0.0.1",
    "169.254.169.254",
    "198.18.0.1",
    "224.0.0.1",
    "::1",
    [10, 0, 0, 1].join("."),
    [192, 168, 0, 1].join("."),
    [100, 80, 0, 1].join("."),
  ]) {
    await assert.rejects(
      readFeed(
        feedURL(base),
        {
          resolve4: async () => ["93.184.216.34", ip],
        },
        () => {
          attempts++;
        },
      ),
    );
  }
  assert.equal(attempts, 0);
});

test("TLS connection pins DNS, accepts no redirects and caps streamed bytes", async () => {
  const dns = { resolve4: async () => ["93.184.216.34"] };
  let calls = 0;
  function connect(statusCode, body) {
    return (url, options, reply) => {
      calls++;
      assert.equal(url.href, base);
      assert.equal(options.agent, false);
      assert.equal(options.family, 4);
      options.lookup(url.hostname, {}, (err, ip) => {
        assert.ifError(err);
        assert.equal(ip, "93.184.216.34");
      });
      reply(
        Object.assign(Readable.from([body]), {
          statusCode,
          headers: { location: "https://127.0.0.1" },
        }),
      );
      return new EventEmitter();
    };
  }
  assert.equal(
    await readFeed(feedURL(base), dns, connect(200, Buffer.from(rss))),
    rss,
  );
  await assert.rejects(
    readFeed(feedURL(base), dns, connect(302, Buffer.alloc(0))),
  );
  await assert.rejects(
    readFeed(feedURL(base), dns, connect(200, Buffer.alloc(2 * 1024 ** 2 + 1))),
  );
  assert.equal(calls, 3);
});

test("per-source headers never replace the fixed reader headers", async () => {
  const dns = { resolve4: async () => ["93.184.216.34"] };
  let sent;
  const connect = (url, options, reply) => {
    sent = options.headers;
    reply(
      Object.assign(Readable.from([Buffer.from(rss)]), {
        statusCode: 200,
        headers: {},
      }),
    );
    return new EventEmitter();
  };
  assert.equal(
    await readFeed(feedURL(base), dns, connect, {
      Referer: "https://weibo.com/",
      "User-Agent": "other",
      "Accept-Encoding": "gzip",
    }),
    rss,
  );
  assert.deepEqual(sent, {
    Referer: "https://weibo.com/",
    "User-Agent": "CueSky",
    "Accept-Encoding": "identity",
  });
});

test("desktop API uses a same-origin header, shares cached requests and falls back to the hourly chart", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "cuesky-news-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const seen = [];
  const news = feedService(isIP, async (url, headers) => {
    seen.push([url.hostname, headers]);
    if (url.hostname === "weibo.com") throw Error();
    if (url.hostname === "raw.githubusercontent.com") return hourly;
    if (url.pathname === "/bad") return "<html>Login</html>";
    return rss;
  }).createNews();
  const server = await createCueServer({
    root,
    dataDir: join(root, "data"),
    news,
    accountsEnabled: true,
    weather: false,
    loadLibrary: async () => null,
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => new Promise((done) => server.close(done)));
  const origin = "http://127.0.0.1:" + server.address().port;
  const fetchReal = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (path, options) => {
    assert.equal(path, "/api/news");
    return fetchReal(origin + path, options);
  });
  const query = (source) =>
    demoApi("news?source=" + encodeURIComponent(source));
  const [a, b] = await Promise.all([query("weibo"), query("weibo")]);
  assert.deepEqual(a, b);
  assert.equal(a[0].source, "小时榜");
  assert.equal(a[0].time, "2026-12-21T21:28:39.000Z");
  assert.deepEqual(seen, [
    ["weibo.com", { Referer: "https://weibo.com/" }],
    ["raw.githubusercontent.com", undefined],
  ]);
  assert.equal((await query("news"))[0].title, "新闻 & 1");
  assert.equal((await query(base))[0].source, "Example & Co");
  await assert.rejects(query("https://example.invalid/bad"), /无法读取来源/);
  await assert.rejects(query("https://127.0.0.1"), /HTTPS/);
  assert.equal((await fetch("/api/news")).status, 400);
  assert.equal(seen.length, 5);
});

test("live hot list, third-party refusal and rate limits", async () => {
  const news = feedService(isIP, async (url) =>
    url.hostname === "weibo.com"
      ? JSON.stringify({ data: { realtime: [{ word: "热点", num: 65 }] } })
      : rss,
  ).createNews();
  async function request(value, site) {
    const output = {};
    await news(
      {
        method: "GET",
        headers: {
          "x-cuesky-feed": encodeURIComponent(value),
          "sec-fetch-site": site,
        },
      },
      {
        writeHead(status) {
          output.status = status;
          return this;
        },
        end(body) {
          output.body = JSON.parse(body);
        },
      },
    );
    return output;
  }
  assert.equal((await request("weibo", "cross-site")).status, 403);
  const result = await request("weibo", "same-origin");
  assert.equal(result.body[0].source, "65");
  assert.equal(result.body[0].title, "热点");
  for (let i = 0; i < 39; i++)
    assert.equal((await request(base + i)).status, 200);
  assert.equal((await request(base)).status, 429);
  assert.equal((await request("weibo")).status, 200);
});

import { newsEdge } from "./news.mjs";
test("Pages serves real tab shapes and admits only bounded public HTTPS feeds", async () => {
  let requests = 0;
  const edge = newsEdge(feedService, async (href, opt) => {
    requests++;
    assert.equal(opt.redirect, "manual");
    assert.equal(opt.credentials, "omit");
    assert.equal(opt.headers.Referer, href.includes("weibo.com") ? "https://weibo.com/" : undefined);
    if (href.includes("moved")) return new Response(null, {status:302, headers:{location:base}});
    if (href.includes("oversize")) return new Response("x", { headers: { "content-length": 3e6 } });
    if (href.includes("weibo.com")) return Response.json({data:{realtime:[{word:"热榜",num:5}]}});
    return new Response(rss);
  });
  const run = (feed,site="same-origin") => edge(new Request("https://example.invalid/api/news", {
    headers: {"X-CueSky-Feed":encodeURIComponent(feed),"sec-fetch-site":site}
  }));
  for (const key of ["weibo","news",base]) {
    const res = await run(key);
    assert.equal(res.status,200);
    assert((await res.json())[0].title);
  }
  assert.equal((await run("news")).status,200);
  assert.equal((await run(base,"cross-site")).status,403);
  assert.equal((await run("https://127.0.0.1/feed")).status,400);
  assert.equal((await run(new URL("//[::1]/feed", base).href)).status,400);
  assert.equal(requests,3);
  assert.equal((await run(base+"/oversize")).status,502);
  assert.equal((await run(base+"/moved")).status,502);
});

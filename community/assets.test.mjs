import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setImmediate as turn } from "node:timers/promises";
import { download } from "../web/landscape/assets.js";

const data = Uint8Array.from([1, 2, 3, 4, 5, 6]);
function spec(bytes) {
  return {
    bytes: bytes.length,
    hash: createHash("sha256").update(bytes).digest("hex"),
  };
}
const tag = '"' + spec(data).hash + '"';
const png = { "content-type": "image/png", etag: tag };
const signal = new AbortController().signal;

test("HTTP NAS pages verify scene maps even without WebCrypto", async (t) => {
  t.mock.getter(globalThis, "crypto", () => ({}));
  const corrupted = data.slice();
  corrupted[0] ^= 1;
  transport(t, (n) => new Response(n === 1 ? data : corrupted, { headers: png }));
  assert.deepEqual(await download(spec(data), signal), data);
  await assert.rejects(download(spec(data), signal), /场景贴图校验失败/);
});

// The real reader and abort signals run normally. Only advance wall timers.
function transport(t, reply) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push({ url, ...init });
    return reply(requests.length);
  });
  return requests;
}

test("slow but progressing maps keep a single full, cacheable request", async (t) => {
  let body;
  const requests = transport(
    t,
    () =>
      new Response(
        new ReadableStream({
          start(c) {
            body = c;
          },
        }),
        { headers: png },
      ),
  );
  const pending = download(spec(data), signal);
  for (const byte of data) {
    await turn();
    t.mock.timers.tick(35000);
    body.enqueue(Uint8Array.of(byte));
  }
  body.close();
  assert.deepEqual(await pending, data);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].cache, "default");
  assert.equal(requests[0].headers.Range, undefined);
});

test("stalled unpartitioned map resumes once without caching the tail", async (t) => {
  const requests = transport(t, (n) =>
    n === 1
      ? new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(data.slice(0, 2));
            },
          }),
          { headers: png },
        )
      : new Response(data.slice(2), {
          status: 206,
          headers: { ...png, "content-range": "bytes 2-5/6" },
        }),
  );
  const pending = download(spec(data), signal);
  await turn();
  t.mock.timers.tick(45000);
  await turn();
  assert.equal(requests[0].signal.reason.name, "TimeoutError");
  t.mock.timers.tick(400);
  assert.deepEqual(await pending, data);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].cache, "no-store");
  assert.equal(requests[1].headers.Range, "bytes=2-");
  assert.equal(requests[1].headers["If-Range"], tag);
});

test("network reset keeps completed parts and the interrupted part prefix", async (t) => {
  const boundary = 6 * 1024 ** 2;
  const all = new Uint8Array(boundary + data.length);
  all.set(data, boundary);
  const headers = { "content-type": "application/octet-stream" };
  let body;
  const requests = transport(t, (n) => {
    if (n === 1) return new Response(all.subarray(0, boundary), { headers });
    if (n === 2)
      return new Response(
        new ReadableStream({
          start(c) {
            body = c;
            c.enqueue(data.slice(0, 2));
          },
        }),
        { headers },
      );
    return new Response(data.slice(2), {
      status: 206,
      headers: {
        ...headers,
        "content-range": "bytes 2-5/6",
      },
    });
  });
  const pending = download(spec(all), signal);
  await turn();
  body.error(new TypeError("interrupted"));
  await turn();
  t.mock.timers.tick(400);
  assert.deepEqual(await pending, all);
  assert.deepEqual(
    requests.map((r) => r.url.slice(-5)),
    ["0.bin", "1.bin", "1.bin"],
  );
  assert.equal(requests[2].headers.Range, "bytes=2-");
});

for (const mode of [
  "full",
  "wrong range",
  "changed tag",
  "corrupt",
  "unauthorized",
  "short again",
]) {
  test("short response retry: " + mode, async (t) => {
    const requests = transport(t, (n) => {
      if (n === 1) return new Response(data.slice(0, 2), { headers: png });
      if (mode === "full") return new Response(data, { headers: png });
      if (mode === "unauthorized") return new Response(null, { status: 401 });
      const tail = data.slice(2, mode === "short again" ? 5 : 6);
      if (mode === "corrupt") tail[0] ^= 1;
      return new Response(tail, {
        status: 206,
        headers: {
          ...png,
          etag: mode === "changed tag" ? '"other"' : tag,
          "content-range":
            mode === "wrong range" ? "bytes 0-3/6" : "bytes 2-5/6",
        },
      });
    });
    const pending = download(spec(data), signal);
    await turn();
    t.mock.timers.tick(400);
    if (mode === "full") assert.deepEqual(await pending, data);
    else
      await assert.rejects(
        pending,
        mode === "corrupt"
          ? /校验失败/
          : mode === "short again"
            ? /不完整/
            : /响应无效/,
      );
    assert.equal(requests.length, 2);
    assert.equal(requests[1].headers.Range, "bytes=2-");
  });
}

test("cancel during retry delay stops immediately", async (t) => {
  const requests = transport(t, () => new Response(null, { status: 503 }));
  const abort = new AbortController();
  const pending = download(spec(data), abort.signal);
  await turn();
  abort.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(requests.length, 1);
});

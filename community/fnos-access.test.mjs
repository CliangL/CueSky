// SPDX-License-Identifier: MPL-2.0
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { localAddresses } from "./fnos-access.mjs";
import { createCueServer } from "./server.mjs";
import { accessUrls } from "../web/lanTarget.js";

const prefix = "/app/com-cliang-cuesky";
const host = "127.0.0.1";

test("fnOS: physical IPv4 before virtual adapters, default route first, explicit URLs keep their own paths", () => {
  const ip = (last) => [10, 1, 2, last].join(".");
  const nic = (i) => [{ address: ip(i) }];
  const devices = {
    docker0: nic(1),
    "br-c0ffeedeadbe": nic(2),
    tailscale0: nic(3),
    eth1: nic(4),
    "ens27-ovs": [
      ...nic(5),
      ...nic(4),
      { address: ip(6), internal: true },
      { address: "::1" },
    ],
    eth2: [{ address: "203.0.113.2" }],
  };
  const routes =
    "eth1 00000000 00000001 0003 0 0 30\nens27-ovs 00000000 00000002 0003 0 0 1";
  assert.deepEqual(localAddresses(devices, routes), [ip(5), ip(4)]);
  const lanUrl = "http://" + ip(5) + ":18888";
  const nativeAccess = { lanUrls: [lanUrl], configuredPublic: true };
  for (const publicUrl of [
    "https://example.com/",
    "https://example.com/portal/",
  ]) {
    for (const origin of [
      "https://example.invalid:5666",
      "http://" + ip(5) + ":5666",
    ]) {
      assert.deepEqual(
        accessUrls(origin, prefix, { lanUrl, publicUrl, nativeAccess }),
        { lan: lanUrl + "/", public: publicUrl },
      );
    }
  }
  assert.equal(
    accessUrls("https://example.invalid:5666", prefix, { lanUrl, nativeAccess })
      .public,
    "https://example.invalid:5666" + prefix + "/",
  );
});

async function reserve() {
  const probe = createServer();
  probe.listen(0, host);
  await once(probe, "listening");
  return probe;
}
const close = (service) => new Promise((done) => service.close(done));
async function freePort() {
  const probe = await reserve();
  const port = probe.address().port;
  await close(probe);
  return port;
}

test("fnOS: independent TCP changes safely via gateway, persist on restart and yield to the wizard", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "cue-access-"));
  const dataDir = join(root, "data"),
    socketPath = join(root, "app.sock"),
    port = await freePort();
  let service;
  const start = async () => {
    service = await createCueServer({
      root,
      dataDir,
      accountsEnabled: true,
      weather: false,
      loadLibrary: async () => null,
      fnosOnly: true,
      fnosSocket: socketPath,
      fnosPrefix: prefix,
      fnosHttp: { host, port },
    });
    await service.gatewayReady;
  };
  t.after(async () => {
    if (service?.listening) await close(service);
    await rm(root, { recursive: true, force: true });
  });
  await start();
  const origin = "http://example.invalid:5666";
  const headers = {
    host: "example.invalid",
    referer: origin + prefix + "/",
    origin,
    "x-trim-userid": "1000",
    "x-trim-isadmin": "true",
    "x-cuesky-action": "account",
    "x-cuesky-origin": origin,
    "content-type": "application/json",
  };
  const send = (path, body, extra) =>
    new Promise((ok, fail) => {
      const req = request(
        {
          socketPath,
          path: prefix + "/api/" + path,
          agent: false,
          method: body ? "POST" : "GET",
          headers: { ...headers, ...extra },
        },
        (res) => {
          let text = "";
          res.on("data", (chunk) => (text += chunk));
          res.on("end", () =>
            ok({
              status: res.statusCode,
              headers: res.headers,
              data: text && JSON.parse(text),
            }),
          );
        },
      );
      req.on("error", fail);
      req.end(body && JSON.stringify(body));
    });
  const current = async () => (await send("system")).data;
  const update = (port, publicUrl = "", extra) =>
    send("account/network", { port, publicUrl }, extra);
  const login = async (action) => {
    headers["x-cuesky-csrf"] = (await send("gateway/write-token")).data.token;
    const auth = await send("account/" + action, { password });
    assert.equal(auth.status, 200);
    headers.cookie = auth.headers["set-cookie"][0].split(";")[0];
  };
  const password = randomBytes(18).toString("hex");
  const url = (p) => "http://" + host + ":" + p;
  const listening = async (p) =>
    assert.equal(
      (
        await fetch(url(p) + "/api/account", {
          headers: { connection: "close" },
        })
      ).status,
      200,
    );
  const closed = (p) =>
    assert.rejects(fetch(url(p) + "/api/account"), error => error.cause?.code === "ECONNREFUSED");
  assert.equal((await update(null)).status, 403);
  await login("setup");
  assert.equal((await current()).port, port);
  assert.equal((await current()).publicUrl, origin + prefix + "/");
  await listening(port);
  assert.equal((await update(null, "", { cookie: "" })).status, 403);
  assert.equal((await update(null, "", { "x-cuesky-csrf": "" })).status, 403);
  assert.equal(
    (
      await fetch(url(port) + "/api/account/network", {
        method: "POST",
        headers: { origin: url(port), "content-type": "application/json" },
        body: "{}",
      })
    ).status,
    403,
  );
  for (const bad of [false, 0, 80, 1023, 65536, 1234.5, "1234"])
    assert.equal((await update(bad)).status, 400);
  for (const bad of [
    "http://localhost:1234",
    "javascript:void(0)",
    "https://name@invalid.example/",
    "https://example.com/?a=1",
    "https://example.com/#test",
  ])
    assert.equal((await update(port, bad)).status, 400);
  const occupied = await reserve();
  try {
    assert.equal((await update(occupied.address().port)).status, 409);
  } finally {
    await close(occupied);
  }
  await listening(port);
  const replacement = await freePort(),
    publicUrl = "https://example.com/portal/";
  const saved = await update(replacement, publicUrl);
  assert.equal(saved.status, 200);
  assert.equal(saved.data.port, replacement);
  assert.equal(saved.data.publicUrl, publicUrl);
  await listening(replacement);
  await closed(port);
  assert.equal((await current()).nativeAccess.configuredPort, replacement);
  assert.equal(
    (await readFile(join(dataDir, "cuesky.port"), "utf8")).trim(),
    String(replacement),
  );
  assert.equal(
    (await stat(join(dataDir, "cuesky.network.json"))).mode & 0o077,
    0,
  );
  await close(service);
  const wizard = (command) =>
    execFileSync(
      process.execPath,
      [join(import.meta.dirname, "fnos-access.mjs"), command],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          TRIM_PKGVAR: dataDir,
          CUESKY_FNOS_WIZARD_PORT: String(port),
        },
      },
    );
  assert.equal(wizard("start"), String(replacement));
  await start();
  await listening(replacement);
  await login("login");
  assert.equal((await current()).publicUrl, publicUrl);
  assert.equal((await update(null, publicUrl)).data.port, null);
  await closed(replacement);
  assert.equal(wizard("start"), "");
  assert.equal((await update(replacement, publicUrl)).data.port, replacement);
  await listening(replacement);
  await close(service);
  assert.equal(wizard("configure"), String(port));
  await start();
  await listening(port);
  await login("login");
  assert.equal((await current()).publicUrl, publicUrl);
});

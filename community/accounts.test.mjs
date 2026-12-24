import assert from "node:assert/strict";
import { randomBytes, scryptSync } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createAccounts } from "./accounts.mjs";

const fresh = () => randomBytes(24).toString("base64url");

async function directory(t) {
  const dataDir = await mkdtemp(join(tmpdir(), "cuesky-accounts-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  return dataDir;
}

async function fixture(t, options = {}) {
  const dataDir = options.dataDir ?? (await directory(t));
  const accounts = await createAccounts({ dataDir, ...options });
  const server = createServer(async (req, res) => {
    if (!(await accounts.handle(req, res, req.url)))
      res.writeHead(404).end("{}");
  });
  await new Promise((resolve, reject) =>
    server.on("error", reject).listen(0, "127.0.0.1", resolve),
  );
  t.after(async () => {
    accounts.close();
    await new Promise((resolve) => server.close(resolve));
  });
  const port = server.address().port;
  const origin = (options.secure ? "https:" : "http:") + "//127.0.0.1:" + port;
  function send(action = "", body, cookie = "", headers = {}) {
    const payload = typeof body === "string" ? body : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = request(
        {
          hostname: "127.0.0.1",
          port,
          method: payload === undefined ? "GET" : "POST",
          path: "/api/account" + (action ? "/" + action : ""),
          headers: {
            cookie,
            origin,
            "x-cuesky-action": "account",
            "content-type": "application/json",
            ...headers,
          },
        },
        (res) => {
          let result = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (result += chunk));
          res.on("end", () => {
            const setCookie = res.headers["set-cookie"]?.[0] ?? "";
            resolve({
              status: res.statusCode,
              data: JSON.parse(result),
              cookie: setCookie.split(";")[0],
              attributes: setCookie.split("; ").slice(1),
              cache: res.headers["cache-control"],
            });
          });
        },
      );
      req.on("error", reject);
      req.end(payload);
    });
  }
  return { send, dataDir, accounts };
}

test("untrusted devices cannot set a password; enforce method, origin, headers and JSON limits", async (t) => {
  const { send } = await fixture(t);
  const setup = { password: fresh() };
  assert.equal((await send("other")).status, 404);
  assert.equal((await send("setup")).status, 405);
  assert.equal((await send("", {})).status, 405);
  for (const headers of [
    { origin: "http://example.invalid" },
    { origin: "http://example.invalid", host: "example.invalid" },
    { "sec-fetch-site": "cross-site" },
    { "x-cuesky-action": "gallery" },
    { "x-real-ip": "127.0.0.1" },
    { forwarded: "for=127.0.0.1" },
    { "x-forwarded-for": "127.0.0.1" },
  ])
    assert.equal((await send("setup", setup, "", headers)).status, 403);
  assert.equal(
    (await send("setup", setup, "", { "content-type": "text/plain" })).status,
    415,
  );
  assert.equal((await send("setup", "{")).status, 400);
  assert.equal(
    (await send("setup", { ...setup, extra: "a".repeat(5000) })).status,
    413,
  );
  assert.equal(
    (await send("setup", { ...setup, remember: "yes" })).status,
    400,
  );
  assert.equal(
    (await send("setup", { ...setup, password: fresh().slice(0, 5) })).status,
    400,
  );
  assert.equal((await send("setup", { password: " ".repeat(16) })).status, 400);
});

test("secure origin, host cookie and absolute session expiry", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  let trusted = false;
  const { send } = await fixture(t, {
    secure: true,
    trustedDevice: () => trusted,
  });
  const host = "example.invalid";
  const body = { password: fresh() };
  assert.equal(
    (await send("setup", body, "", { host, origin: "http://example.invalid" }))
      .status,
    403,
  );
  const remote = { host, origin: "https://example.invalid" };
  assert.equal((await send("setup", body, "", remote)).status, 403);
  trusted = true;
  assert.equal(
    (await send("setup", body, "", { ...remote, "x-real-ip": "127.0.0.1" }))
      .status,
    403,
  );
  const login = await send("setup", body, "", {
    host,
    origin: "https://example.invalid",
  });
  assert.equal(login.status, 200);
  assert.ok(
    login.cookie.startsWith("__Host-") && login.attributes.includes("Secure"),
  );
  assert.equal(
    (await send("", undefined, login.cookie, { host })).data.authenticated,
    true,
  );
  t.mock.timers.tick(12 * 60 * 60 * 1000);
  assert.equal(
    (await send("", undefined, login.cookie, { host })).data.authenticated,
    false,
  );
});

test("fail closed for missing verifier, unexpected permissions, broken data or symlink", async (t) => {
  const dataDir = await directory(t);
  const folder = join(dataDir, "account"),
    file = join(folder, "admin.json");
  await mkdir(folder, { mode: 0o700 });
  const verify = () =>
    assert.rejects(createAccounts({ dataDir }), /管理员配置/);
  await verify();
  await writeFile(file, "invalid", { mode: 0o600 });
  await verify();
  await writeFile(file, "{}");
  await verify();
  await chmod(file, 0o644);
  await verify();
  await rm(file);
  await symlink(folder, file);
  await verify();
});

test("login rate limit is independent of proxy headers, then expires", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { send } = await fixture(t);
  const body = { password: fresh() };
  assert.equal((await send("setup", body)).status, 200);
  const failures = await Promise.all(
    Array.from({ length: 3 }, () => send("login", { password: fresh() })),
  );
  assert.deepEqual(failures.map((item) => item.status).sort(), [401, 401, 429]);
  for (let i = 0; i < 4; i++) {
    const denied = await send("login", { ...body, password: fresh() }, "", {
      "x-forwarded-for": "user" + i,
    });
    assert.equal(denied.status, 401);
    assert.deepEqual(
      denied.data,
      failures.find((item) => item.status === 401).data,
    );
  }
  assert.equal((await send("login", body)).status, 429);
  t.mock.timers.tick(60_001);
  assert.equal((await send("login", body)).status, 200);
});

test("fresh installation stays public without setup, retired code grants nobody access", async (t) => {
  const dataDir = await directory(t);
  const retired = join(dataDir, "setup-code");
  const code = fresh();
  await writeFile(retired, code, { mode: 0o600 });
  const { send, accounts } = await fixture(t, { dataDir });
  await assert.rejects(stat(retired), { code: "ENOENT" });
  const local = await send();
  assert.equal(local.cache, "no-store");
  assert.deepEqual(local.data, {
    initialized: false,
    authenticated: false,
    canSetup: true,
    admin: true,
    publicHome: true,
    remember: false,
    secure: false,
  });
  const remote = { host: "example.invalid", origin: "http://example.invalid" };
  const guest = await send("", undefined, "", remote);
  assert.deepEqual(guest.data, {
    ...local.data,
    canSetup: false,
    admin: false,
  });
  assert.equal(
    (await send("setup", { password: fresh(), code }, "", remote)).status,
    403,
  );
  assert.equal((await send("login", { password: fresh() })).status, 409);
  assert.equal((await send("access", { publicHome: false })).status, 409);
  assert.ok(accounts.isPublic() && !accounts.initialized());
  await assert.rejects(stat(join(dataDir, "account", "admin.json")), {
    code: "ENOENT",
  });
  accounts.close();
  const restarted = await fixture(t, { dataDir });
  assert.deepEqual((await restarted.send()).data, local.data);
  await assert.rejects(stat(retired), { code: "ENOENT" });
});

test("single password grants full access, setup is exclusive, rotating it revokes every older session", async (t) => {
  const password = fresh();
  const { send, dataDir, accounts } = await fixture(t);
  const installs = await Promise.all(
    [1, 2].map(() => send("setup", { password })),
  );
  assert.deepEqual(installs.map((entry) => entry.status).sort(), [200, 409]);
  const created = installs.find((entry) => entry.status === 200);
  assert.deepEqual(created.data, {
    initialized: true,
    authenticated: true,
    admin: true,
    publicHome: false,
    canSetup: false,
    secure: false,
    remember: false,
  });
  assert.ok(created.cookie);
  assert.deepEqual(created.attributes, [
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
  ]);
  assert.ok(accounts.initialized() && !accounts.isPublic());
  assert.equal((await send()).data.admin, false);
  assert.equal((await send("setup", { password })).status, 409);
  assert.equal((await send("access", { publicHome: true })).status, 401);
  assert.equal(
    (await send("password", { currentPassword: password, password: fresh() }))
      .status,
    401,
  );
  assert.equal(
    (await send("access", { publicHome: 1 }, created.cookie)).status,
    400,
  );
  const first = await send("login", { password, remember: true });
  assert.ok(
    first.cookie &&
      first.cookie !== created.cookie &&
      first.data.admin &&
      first.data.remember,
  );
  const next = fresh();
  assert.equal(
    (
      await send(
        "password",
        { currentPassword: fresh(), password: next },
        first.cookie,
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await send(
        "password",
        { currentPassword: password, password },
        first.cookie,
      )
    ).status,
    400,
  );
  const updated = await send(
    "password",
    { currentPassword: password, password: next },
    first.cookie,
  );
  assert.equal(updated.status, 200);
  assert.ok(updated.cookie && updated.cookie !== first.cookie);
  for (const old of [first.cookie, created.cookie])
    assert.equal((await send("", undefined, old)).data.authenticated, false);
  assert.equal(
    (await send("", undefined, updated.cookie)).data.authenticated,
    true,
  );
  assert.equal((await send("login", { password })).status, 401);
  const saved = join(dataDir, "account", "admin.json");
  assert.equal((await stat(saved)).mode & 0o777, 0o600);
  assert.equal((await stat(join(dataDir, "account"))).mode & 0o777, 0o700);
  const text = await readFile(saved, "utf8");
  assert.equal(JSON.parse(text).version, 2);
  assert.ok(!Object.hasOwn(JSON.parse(text), "username"));
  for (const value of [password, next, updated.cookie.split("=")[1]])
    assert.ok(!text.includes(value));
  accounts.close();
  const second = await fixture(t, { dataDir });
  assert.ok(second.accounts.initialized() && !second.accounts.isPublic());
  assert.equal((await second.send("login", { password })).status, 401);
  assert.equal((await second.send("login", { password: next })).status, 200);
});

test("access mode persists and rotates other logins, only explicitly remembered sessions survive restart", async (t) => {
  const { send, dataDir, accounts } = await fixture(t);
  // Use the same external host and port while the test sockets change.
  const headers = { host: "localhost:8080", origin: "http://localhost:8080" };
  const password = fresh();
  const setup = await send("setup", { password }, "", headers);
  const signed = await send("login", { password, remember: true }, "", headers);
  const opened = await send(
    "access",
    { publicHome: true },
    signed.cookie,
    headers,
  );
  assert.ok(
    opened.data.publicHome &&
      opened.data.admin &&
      opened.data.remember &&
      accounts.isPublic(),
  );
  assert.equal(
    (await send("", undefined, setup.cookie, headers)).data.admin,
    false,
  );
  const guest = await send("", undefined, "", headers);
  assert.ok(
    guest.data.publicHome && !guest.data.admin && !guest.data.authenticated,
  );
  assert.equal(
    (await send("access", { publicHome: false }, "", headers)).status,
    401,
  );
  accounts.close();

  const second = await fixture(t, { dataDir });
  assert.equal(second.accounts.isPublic(), true);
  const state = await second.send("", undefined, opened.cookie, headers);
  assert.ok(state.data.remember && state.data.admin);
  const closed = await second.send(
    "access",
    { publicHome: false },
    opened.cookie,
    headers,
  );
  assert.ok(
    !closed.data.publicHome &&
      closed.data.remember &&
      closed.data.authenticated,
  );
  const regular = await second.send("login", { password }, "", headers);
  second.accounts.close();
  const third = await fixture(t, { dataDir });
  assert.equal(third.accounts.isPublic(), false);
  assert.equal(
    (await third.send("", undefined, regular.cookie, headers)).data.admin,
    false,
  );
  assert.equal(
    (await third.send("", undefined, closed.cookie, headers)).data.admin,
    true,
  );
  const logout = await third.send("logout", {}, closed.cookie, headers);
  assert.ok(
    !logout.data.authenticated &&
      !logout.data.remember &&
      logout.attributes.includes("Max-Age=0"),
  );
  third.accounts.close();
  const fourth = await fixture(t, { dataDir });
  assert.equal(
    (await fourth.send("", undefined, closed.cookie, headers)).data
      .authenticated,
    false,
  );
});

test("existing v1 verifier accepts the original password alone without exposing the previous username", async (t) => {
  const dataDir = await directory(t);
  const folder = join(dataDir, "account");
  await mkdir(folder, { mode: 0o700 });
  const password = fresh(),
    salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32, {
    N: 32768,
    r: 8,
    p: 3,
    maxmem: 48 * 1024 * 1024,
  });
  const legacy = {
    version: 1,
    username: "管理者",
    publicHome: false,
    salt: salt.toString("hex"),
    hash: hash.toString("hex"),
  };
  await writeFile(join(folder, "admin.json"), JSON.stringify(legacy), {
    mode: 0o600,
  });
  const file = join(dataDir, "setup-code");
  await writeFile(file, fresh(), { mode: 0o600 });
  const { send, accounts } = await fixture(t, { dataDir });
  await assert.rejects(stat(file), { code: "ENOENT" });
  assert.ok(accounts.initialized() && !accounts.isPublic());
  assert.equal((await send("login", { password: fresh() })).status, 401);
  const login = await send("login", { password });
  assert.ok(
    login.data.admin &&
      login.data.authenticated &&
      !Object.hasOwn(login.data, "username"),
  );
  assert.equal(
    (await send("access", { publicHome: true }, login.cookie)).status,
    200,
  );
});

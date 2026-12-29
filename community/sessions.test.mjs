import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  chmod,
  link,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSessions } from "./sessions.mjs";

const fresh = () => randomBytes(32).toString("base64url");
const hour = 3600_000;
const request = (cookie = "", host = "localhost:8080", tls = false) => ({
  headers: { cookie, host },
  socket: { encrypted: tls },
});
function response() {
  return {
    setHeader(name, value) {
      assert.equal(name, "Set-Cookie");
      const [cookie, ...attributes] = value.split("; ");
      this.cookie = cookie;
      this.attributes = attributes;
    },
  };
}
async function fixture(t) {
  const folder = await mkdtemp(join(tmpdir(), "cuesky-sessions-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  let clock = Date.now();
  const version = fresh();
  const create = (options = {}) =>
    createSessions({
      folder,
      now: () => clock,
      version,
      secure: (req) => Boolean(req.socket.encrypted),
      ...options,
    });
  return {
    folder,
    file: join(folder, "sessions.json"),
    version,
    create,
    advance(ms) {
      clock += ms;
    },
  };
}
async function issue(service, remember, req = request()) {
  const res = response();
  await service.issue(req, res, remember);
  assert.ok(res.cookie);
  return res;
}

test("ordinary sessions use a session cookie, expire after 12 h and never survive restart", async (t) => {
  const { create, advance, folder } = await fixture(t);
  const service = await create();
  const { cookie, attributes } = await issue(service);
  assert.ok(cookie.startsWith("CueSky_8080="));
  assert.deepEqual(attributes, ["Path=/", "HttpOnly", "SameSite=Strict"]);
  const req = request(cookie);
  assert.equal(service.get(req), true);
  assert.equal(service.remember(req), false);
  assert.equal(service.get(request()), false);
  assert.equal(service.get(request(cookie + "a")), false);
  assert.equal(service.get(request(cookie, "localhost:8081")), false);
  advance(12 * hour - 1);
  assert.equal(service.get(req), true);
  advance(1);
  assert.equal(service.get(req), false);
  const active = request((await issue(service, false)).cookie);
  assert.deepEqual(await readdir(folder), []);
  service.close();
  assert.equal(service.get(active), false);
  assert.equal((await create()).get(active), false);
});

test("remembered TLS session stores only a digest, survives restart and lasts exactly 30 days", async (t) => {
  const { create, advance, file, version } = await fixture(t);
  const local = await create();
  const https = request("", "example.invalid", true);
  const { cookie, attributes } = await issue(local, true, https);
  assert.ok(cookie.startsWith("__Host-CueSky_443="));
  assert.deepEqual(attributes, [
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    "Max-Age=2592000",
    "Secure",
  ]);
  const req = request("other=unused; " + cookie, "example.invalid", true);
  assert.equal(local.get(req), true);
  const forged = request(
    cookie.replace("__Host-", ""),
    "example.invalid:443",
    false,
  );
  forged.headers["x-forwarded-proto"] = "https";
  assert.equal(local.get(forged), false);
  assert.equal(
    local.get(
      request(cookie.replace("_443=", "_8443="), "example.invalid:8443", true),
    ),
    false,
  );
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  const saved = await readFile(file, "utf8");
  assert.ok(!saved.includes(cookie.split("=")[1]) && !saved.includes(version));
  local.close();
  advance(30 * 24 * hour - 1);
  const restarted = await create();
  assert.equal(restarted.get(req), true);
  assert.equal(restarted.remember(req), true);
  advance(1);
  assert.equal(restarted.get(req), false);
  assert.equal(restarted.remember(req), false);
  restarted.close();
  assert.equal((await create()).get(req), false);
});

test("remembered fnOS sessions require the same administrator UID after restart", async t => {
  const {create, file} = await fixture(t);
  const service = await create();
  const uid = "164382059471";
  const gateway = (cookie, user = uid, role = "true", host = "fnos") => ({
    ...request(cookie),
    cueskyGateway: true, cueskyHost: host, cueskyPrefix: "/app/cuesky",
    headers: {cookie, "x-trim-userid": user, "x-trim-isadmin": role},
  });
  // The old UID-independent digest is still used by site gateways.
  const old = await issue(service, true, gateway("", uid, "true", "site"));
  const {cookie} = await issue(service, true, gateway(""));
  assert.ok(!(await readFile(file, "utf8")).includes(uid));
  service.close();
  const restarted = await create();
  assert.equal(restarted.remember(gateway(cookie)), true);
  assert.equal(restarted.get(gateway(cookie, uid, "false")), false);
  assert.equal(restarted.get(gateway(cookie, "123")), false);
  assert.equal(restarted.get(gateway(cookie, "")), false);
  assert.equal(restarted.get(gateway(cookie, uid, "true", "site")), false);
  assert.equal(restarted.get(gateway(old.cookie)), false);
  assert.equal(restarted.get(gateway(old.cookie, uid, "true", "site")), true);
  await assert.rejects(issue(restarted, true, gateway("", uid, "false")), /登录参数/);
  await assert.rejects(issue(restarted, true, gateway("", "invalid")), /登录参数/);
  await restarted.logout(gateway(cookie), response());
  assert.equal(restarted.get(gateway(cookie)), false);
  restarted.close();
});

test("rotation to an ordinary session and logout invalidate persistent tickets on disk", async (t) => {
  const { create } = await fixture(t);
  const service = await create();
  const old = request((await issue(service, true)).cookie);
  const second = request((await issue(service, true)).cookie);
  const active = request((await issue(service, false, old)).cookie);
  assert.equal(service.get(old), false);
  assert.equal(service.get(active), true);
  const exit = response();
  await service.logout(second, exit);
  assert.ok(exit.attributes.includes("Max-Age=0") && exit.cookie.endsWith("="));
  assert.equal(service.get(second), false);
  assert.equal(service.get(active), true);
  service.close();
  const restarted = await create();
  for (const req of [old, second, active])
    assert.equal(restarted.get(req), false);
});

test("restarting under changed credentials does not load or later revive older tickets", async (t) => {
  const { create } = await fixture(t);
  const first = await create();
  const req = request((await issue(first, true)).cookie);
  first.close();
  const second = await create({ version: fresh() });
  assert.equal(second.get(req), false);
  second.close();
  assert.equal((await create()).get(req), false);
});

test("concurrent issuance, removal and retained device cap commit one consistent snapshot", async (t) => {
  const { create, folder } = await fixture(t);
  const service = await create();
  const tickets = await Promise.all(
    Array.from({ length: 35 }, () => issue(service, true)),
  );
  const reqs = tickets.map(({ cookie }) => request(cookie));
  assert.equal(reqs.filter((req) => service.get(req)).length, 32);
  await Promise.all(
    reqs.slice(3, 8).map((req) => service.logout(req, response())),
  );
  assert.deepEqual(await readdir(folder), ["sessions.json"]);
  service.close();
  const restarted = await create();
  assert.equal(reqs.filter((req) => restarted.get(req)).length, 27);
  for (const req of reqs.slice(0, 8)) assert.equal(restarted.get(req), false);
});

test("reject unsafe paths, broken files and invalid remember flags", async (t) => {
  const { create, folder, file } = await fixture(t);
  const service = await create();
  await assert.rejects(issue(service, "true"), TypeError);
  service.close();
  await chmod(folder, 0o755);
  await assert.rejects(create(), /私有数据目录/);
  await chmod(folder, 0o700);
  await writeFile(file, "{}", { mode: 0o600 });
  await assert.rejects(create(), /格式异常/);
  await chmod(file, 0o644);
  await assert.rejects(create(), /权限异常/);
  await chmod(file, 0o600);
  const other = join(folder, "other");
  await link(file, other);
  await assert.rejects(create(), /权限异常/);
  await rm(file);
  await symlink(other, file);
  await assert.rejects(create(), /无法打开/);
});

test("password change revokes all ordinary and remembered sessions, including across restart", async (t) => {
  const { create } = await fixture(t);
  const service = await create();
  const ordinary = request((await issue(service)).cookie);
  const remembered = request((await issue(service, true)).cookie);
  assert.equal(service.get(ordinary), true);
  assert.equal(service.remember(remembered), true);
  const version = fresh();
  await service.invalidate(version);
  assert.equal(service.get(ordinary), false);
  assert.equal(service.get(remembered), false);
  assert.equal(service.remember(remembered), false);
  const replacement = request((await issue(service, true)).cookie);
  service.close();
  const restored = await create({ version });
  assert.equal(restored.get(remembered), false);
  assert.equal(restored.remember(replacement), true);
});

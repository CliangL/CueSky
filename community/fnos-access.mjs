// SPDX-License-Identifier: MPL-2.0
// The NAS runs the native service on the host. Docker/standalone/site
// listeners must not use the host interface list or this configuration.
import { networkInterfaces } from "node:os";
import { isIPv4 } from "node:net";
import { constants } from "node:fs";
import { open, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import {
  jsonBody,
  requireThat,
  RequestError,
  sameOrigin,
} from "./accounts.mjs";
import { addressKind } from "../web/lanTarget.js";

export function privateIPv4(ip) {
  return (
    isIPv4(ip) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip)
  );
}

// Prefer the current default route, while keeping the addresses of other
// physical LANs. Never derive the independent port from a proxy header.
export function localAddresses(interfaces, routes) {
  const defaults = new Map();
  for (const line of routes.trim().split("\n")) {
    const [name, dst, , flags, , , metric] = line.trim().split(/\s+/);
    if (
      dst === "00000000" &&
      parseInt(flags, 16) & 1 &&
      Number.isFinite(+metric)
    )
      defaults.set(name, Math.min(+metric, defaults.get(name) ?? Infinity));
  }
  const addresses = new Set();
  for (const name of Object.keys(interfaces).sort(
    (a, b) => (defaults.get(a) ?? Infinity) - (defaults.get(b) ?? Infinity),
  )) {
    if (
      /^(?:lo\d*$|docker|br-[\da-f]{8,}|veth|virbr|tailscale|zt[a-z\d]{6,}|tun|tap|utun|wg\d+|flannel|cni|kube|podman)/i.test(
        name,
      )
    )
      continue;
    for (const ip of interfaces[name] ?? [])
      if (!ip.internal && privateIPv4(ip.address)) addresses.add(ip.address);
  }
  return [...addresses];
}

function external(value) {
  if (value === "") return "";
  if (
    typeof value !== "string" ||
    value.length > 1024 ||
    !/^https?:\/\//i.test(value) ||
    /[\s\\?#]/.test(value)
  )
    return null;
  try {
    const url = new URL(value);
    if (
      url.href.length <= 1024 &&
      url.port !== "0" &&
      !url.username &&
      !url.password &&
      addressKind(url.hostname) === "public"
    )
      return url.href;
  } catch {}
  return null;
}
const valid = (p) =>
  p === null || (Number.isInteger(p) && p >= 1024 && p <= 65535);
const filename = "cuesky.network.json";
async function save(root, name, bytes) {
  const tmp = join(root, "." + name + "." + randomBytes(10).toString("hex"));
  try {
    await writeFile(tmp, bytes, { flag: "wx", mode: 0o600, flush: true });
    await rename(tmp, join(root, name));
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

// A later change in the fnOS wizard takes precedence. In particular an
// upgrade disabling the listener may not resurrect an earlier web override.
async function load(root, wizard, reset = false) {
  const settings = { wizard, port: wizard, publicUrl: "" };
  const file = await open(
    join(root, filename),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!file) return settings;
  try {
    const info = await file.stat();
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      info.mode & 0o077 ||
      info.size > 4096
    )
      throw Error("飞牛网络配置文件异常");
    const value = JSON.parse(await file.readFile("utf8"));
    if (
      !valid(value.wizard) ||
      !valid(value.port) ||
      external(value.publicUrl) === null
    )
      throw Error("飞牛网络设置无效");
    settings.publicUrl = external(value.publicUrl);
    if (!reset && wizard === value.wizard) settings.port = value.port;
    else await save(root, filename, JSON.stringify(settings));
    return settings;
  } finally {
    await file.close();
  }
}

// Called by cmd/main before the port availability / readiness checks. The
// shell never evaluates settings as code, or reads the public URL.
if (import.meta.main) {
  const port = Number(process.env.CUESKY_FNOS_WIZARD_PORT || 0) || null;
  const settings = await load(
    process.env.TRIM_PKGVAR,
    port,
    process.argv[2] === "configure",
  );
  if (settings.port) process.stdout.write(String(settings.port));
}

export async function nativeNetwork({
  root,
  wizard,
  accounts,
  currentPort,
  prepare,
  fallbackUrl,
  host,
}) {
  let settings = await load(root, wizard);
  let saving = false;
  async function describe(req, observed) {
    const port = currentPort();
    const direct = req.cueskyHost === "fnos-port";
    const local = direct ? ["http://" + req.headers.host] : [];
    if (port && !direct && host === "0.0.0.0" && accounts.initialized()) {
      const routes = await readFile("/proc/net/route", "utf8").catch(() => "");
      try {
        for (const ip of localAddresses(networkInterfaces(), routes))
          local.push("http://" + ip + ":" + port);
      } catch { /* The gateway can still be used if the OS hides its adapters. */ }
    }
    const publicUrl = settings.publicUrl || fallbackUrl || observed("public");
    return {
      port,
      lanUrl: local[0] || observed("lan"),
      publicUrl,
      nativeAccess: {
        port,
        configuredPort: settings.port,
        lanUrls: local,
        publicUrl: settings.publicUrl,
        configuredPublic: Boolean(settings.publicUrl || fallbackUrl),
        editable: req.cueskyGateway === true && accounts.initialized(),
      },
    };
  }

  async function change(req, res, observed) {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    const allowed = () =>
      req.cueskyGateway === true &&
      req.cueskyHost === "fnos" &&
      accounts.initialized() &&
      accounts.session(req);
    try {
      requireThat(req.method === "POST", 405, "不支持的操作");
      requireThat(
        allowed() &&
          req.cueskyProofValid === true &&
          sameOrigin(req, req.cueskySecure) &&
          req.headers["x-cuesky-action"] === "account",
        403,
        "请从飞牛网关以管理员身份登录 CueSky",
      );
      const { port, publicUrl } = await jsonBody(req, 4096);
      requireThat(allowed(), 403, "请重新登录");
      requireThat(valid(port), 400, "请填写 1024 至 65535 的整数");
      const url = external(publicUrl);
      requireThat(
        url !== null,
        400,
        "请输入完整的公网 HTTP 或 HTTPS 地址，不要包含账号、密码、参数或锚点",
      );
      requireThat(!saving, 409, "正在修改网络设置，请稍后重试");
      saving = true;
      let staged;
      try {
        const next = { wizard, port, publicUrl: url };
        // Bind before saving. Failure to bind or persist must leave the
        // existing working endpoint and its settings in place.
        if (port !== currentPort()) staged = await prepare(port);
        requireThat(allowed(), 403, "请重新登录");
        await save(root, filename, JSON.stringify(next));
        settings = next;
        staged?.commit();
        staged = undefined;
        await save(root, "cuesky.port", (port ?? "") + "\n").catch(() =>
          console.warn("无法更新飞牛的运行端口记录"),
        );
      } finally {
        staged?.abort();
        saving = false;
      }
      res.end(JSON.stringify(await describe(req, observed)));
    } catch (error) {
      req.resume();
      const known = error instanceof RequestError;
      res.statusCode = known ? error.status : 500;
      res.end(
        JSON.stringify({
          error: known ? error.message : "无法保存网络配置，请检查应用数据目录",
        }),
      );
    }
  }
  return { port: settings.port, describe, change };
}

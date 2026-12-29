// SPDX-License-Identifier: MPL-2.0
// The host initiates one long poll through docker exec. No TCP listener,
// shared host directory, engine socket, image or command arguments in the UI.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { socketRequest } from "./control.mjs";
import { sameOrigin, jsonBody, requireThat, RequestError } from "./accounts.mjs";

const socketPath = "/tmp/cuesky-update.sock";
if (import.meta.main) {
  const input = JSON.parse(process.argv[2]);
  // A detached docker exec can outlive the host command. Keep a lease via
  // stdin and require a separate claim before starting any host operation.
  process.stdin.once("end", () => process.exit(1));
  process.stdin.resume();
  const reply = await socketRequest(socketPath, "POST", input.claim ? "/claim" : "/wait", input, 34000);
  process.stdin.pause();
  if (reply.status !== 200) process.exit(1);
  process.stdout.write(reply.text, () => process.exit(0));
}

// `managed` names the external channel that owns program updates. The panel
// then only reports the running version and never checks, pauses or installs.
export function systemUpdate(accounts, updates, version, { managed } = {}) {
  let listener, waiting, result, busy, claimed = false, timeout;
  function expire() {
    if (busy) result = {id:busy.id,state:"disconnected",at:Date.now()};
    busy = null;
    claimed = false;
  }
  function listen(path = socketPath) {
    listener = createServer(async (req, res) => {
      try {
        if (req.method !== "POST" || !["/wait","/claim"].includes(req.url)) return res.writeHead(404).end();
        const info = await jsonBody(req, 1024);
        if (req.url === "/claim") {
          if (claimed || !busy || info.claim !== busy.id) return res.writeHead(409).end();
          claimed = true;
          clearTimeout(timeout);
          timeout = setTimeout(expire, 15*60*1000).unref();
          return res.end('{"ok":true}');
        }
        if (waiting) return res.writeHead(409).end();
        if (busy && !claimed) return res.end(JSON.stringify(busy));
        if (busy && info.result?.id !== busy.id) return res.writeHead(409).end();
        clearTimeout(timeout);
        busy = null;
        claimed = false;
        if (info.result && (!result || info.result.at >= result.at)) result = info.result;
        waiting = res;
        const timer = setTimeout(() => res.end("{}"), 25000);
        res.once("close", () => {
          clearTimeout(timer);
          if (waiting === res) waiting = null;
        });
      } catch { res.writeHead(400).end(); }
    });
    listener.on("error", () => console.warn("更新服务通道不可用"));
    listener.listen(path);
    return listener;
  }
  function close() {
    clearTimeout(timeout);
    waiting?.end("{}");
    listener?.close();
  }
  async function handle(req, res) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json");
    const owner = () => accounts?.initialized() && accounts.session(req);
    try {
      requireThat(owner(), 403, "请先设置访问密码并以管理员身份登录");
      requireThat(["GET","POST"].includes(req.method), 405, "不支持的操作");
      if (managed) {
        requireThat(req.method === "GET", 409, "程序更新由外部应用中心管理");
        return res.end(JSON.stringify({version, managed, enabled:false, auto:false,
          configurable:false, checkedAt:null, failed:false, latest:null,
          connected:false, result:null, busy:null}));
      }
      if (req.method === "POST") {
        requireThat(sameOrigin(req, !!req.socket.encrypted) &&
          req.headers["x-cuesky-action"] === "system-update" &&
          (!req.headers["sec-fetch-site"] || req.headers["sec-fetch-site"] === "same-origin"),
          403, "请从当前站点操作");
        const body = await jsonBody(req, 512);
        requireThat(owner(), 403, "登录已失效");
        requireThat(!busy, 409, "已有更新任务");
        const {action} = body;
        if (["check","pause","resume"].includes(action)) {
          requireThat(Object.keys(body).length === 1 && updates.info().enabled, 400, "更新中心未启用");
          if (action === "check") await updates.check(true);
          else await updates.automatic(action === "resume");
        } else {
          requireThat(action === "install" && Object.keys(body).length === 2, 400, "无效操作");
          const target = updates.version();
          requireThat(target && target === body.version, 409, "版本已变化，请重新检查");
          requireThat(waiting && !waiting.destroyed && !waiting.writableEnded, 503, "请先启动宿主机更新服务");
          busy = {id: randomUUID(), action, version:target};
          timeout = setTimeout(expire, 35000).unref();
          waiting.end(JSON.stringify(busy));
          waiting = null;
          res.statusCode = 202;
        }
      }
      res.end(JSON.stringify({version, ...updates.info(), latest:updates.version(),
        connected:!!waiting, result, busy}));
    } catch (err) {
      req.resume();
      res.statusCode = err instanceof RequestError ? err.status : 500;
      res.end(JSON.stringify({error:err instanceof RequestError ? err.message : "更新操作未完成"}));
    }
  }
  return {listen, close, handle};
}

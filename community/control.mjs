// SPDX-License-Identifier: MPL-2.0
// This client talks only to the narrow command broker, never a container engine.
import { request } from "node:http";
import { jsonBody, originFor, requireThat, RequestError } from "./accounts.mjs";

export function socketRequest(socketPath, method, path, body, timeout = 18000) {
  return new Promise((resolve, reject) => {
    const requestBody = body === undefined ? undefined : JSON.stringify(body);
    const req = request(
      {
        socketPath,
        method,
        path,
        agent: false,
        headers: requestBody ? { "Content-Type": "application/json" } : {},
      },
      (res) => {
        const chunks = [];
        let bytes = 0;
        res.on("data", (b) => {
          bytes += b.length;
          if (bytes > 1024 * 1024) res.destroy(Error("Response too large"));
          else chunks.push(b);
        });
        res.on("error", reject);
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            text: Buffer.concat(chunks).toString(),
          }),
        );
      },
    );
    const timer = setTimeout(() => req.destroy(Error("Timeout")), timeout);
    req.on("close", () => clearTimeout(timer));
    req.on("error", reject);
    req.end(requestBody);
  });
}
export function validCommand(body) {
  return (
    ["start", "stop", "restart"].includes(body?.action) &&
    typeof body.id === "string" &&
    /^[a-f0-9]{64}$/.test(body.id) &&
    typeof body.code === "string" &&
    body.code.length >= 24 &&
    body.code.length <= 256
  );
}
export async function control(req, res, socket, accounts) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  try {
    requireThat(socket, 404, "容器管理未启用");
    const owner = () => accounts.initialized() && accounts.session(req);
    requireThat(owner(), 403, "请先以管理员登录");
    const post = req.method === "POST";
    requireThat(post || req.method === "GET", 405, "不支持的操作");
    let command;
    if (post) {
      const origin = originFor(req, !!req.socket.encrypted);
      requireThat(
        origin &&
          req.headers.origin === origin.origin &&
          req.headers["x-cuesky-action"] === "containers" &&
          (!req.headers["sec-fetch-site"] ||
            req.headers["sec-fetch-site"] === "same-origin"),
        403,
        "请从当前站点操作",
      );
      const data = await jsonBody(req);
      requireThat(owner() && validCommand(data), 400, "请检查操作和独立授权码");
      command = { id: data.id, action: data.action, code: data.code };
    }
    const result = await socketRequest(socket, req.method, "/control", command);
    requireThat(result.status !== 403, 403, "操作未获授权");
    requireThat(result.status !== 429, 429, "操作过于频繁，请稍后再试");
    requireThat(result.status === 200, 502, "容器操作未确认，请刷新状态");
    const { items } = JSON.parse(result.text);
    if (!Array.isArray(items)) throw Error();
    res.end(
      JSON.stringify({
        items: items.map(({ id, name, state }) => ({ id, name, state })),
      }),
    );
  } catch (error) {
    req.resume();
    res.statusCode = error instanceof RequestError ? error.status : 502;
    res.end(
      JSON.stringify({
        error:
          error instanceof RequestError
            ? error.message
            : "未连接容器管理扩展，请检查服务",
      }),
    );
  }
}

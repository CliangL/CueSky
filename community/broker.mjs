// SPDX-License-Identifier: MPL-2.0
// Run separately on the administration host. No TCP listener, general proxy,
// dynamic resource paths, shell commands, or engine credentials in CueSky.
import { createServer } from "node:http";
import { lstatSync, readFileSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";
import { jsonBody } from "./accounts.mjs";
import { socketRequest, validCommand } from "./control.mjs";

export function createBroker({ engine, targets, code }) {
  if (
    !engine?.startsWith("/") ||
    typeof code !== "string" ||
    !/^[a-zA-Z0-9_-]{24,256}$/.test(code) ||
    !Array.isArray(targets) ||
    !targets.length ||
    targets.length > 16 ||
    targets.some(
      (t) =>
        typeof t?.id !== "string" ||
        !/^[a-f0-9]{64}$/.test(t.id) ||
        typeof t.name !== "string" ||
        !/^[\p{L}\p{N} ._-]{1,48}$/u.test(t.name),
    ) ||
    new Set(targets.map((t) => t.id)).size !== targets.length
  )
    throw Error("请检查容器扩展配置");
  const allowed = new Set(targets.map((t) => t.id));
  const expected = Buffer.from(code);
  const statuses = new Set([
    "created",
    "running",
    "paused",
    "restarting",
    "removing",
    "exited",
    "dead",
  ]);
  const running = new Set();
  let recent = [];
  async function status({ id, name }) {
    let state = "unknown";
    try {
      const result = await socketRequest(
        engine,
        "GET",
        "/containers/" + id + "/json",
        undefined,
        3000,
      );
      const container = JSON.parse(result.text);
      if (
        result.status === 200 &&
        container.Id === id &&
        statuses.has(container.State?.Status)
      )
        state = container.State.Status;
    } catch {}
    return { id, name, state };
  }
  return createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json");
    try {
      if (req.url !== "/control" || !["GET", "POST"].includes(req.method))
        return res.writeHead(404).end();
      if (req.method === "POST") {
        recent = recent.filter((t) => Date.now() - t < 60000);
        if (recent.length >= 10) return res.writeHead(429).end();
        recent.push(Date.now());
        const command = await jsonBody(req);
        if (!validCommand(command)) return res.writeHead(403).end();
        const { id, action } = command;
        const input = Buffer.from(command.code);
        if (
          input.length !== expected.length ||
          !timingSafeEqual(input, expected) ||
          !allowed.has(id)
        )
          return res.writeHead(403).end();
        if (running.has(id)) return res.writeHead(429).end();
        running.add(id);
        try {
          const result = await socketRequest(
            engine,
            "POST",
            "/containers/" + id + "/" + action,
            undefined,
            14000,
          );
          if (![204, 304].includes(result.status))
            return res.writeHead(502).end();
        } finally {
          running.delete(id);
        }
      }
      res.end(
        JSON.stringify({ items: await Promise.all(targets.map(status)) }),
      );
    } catch {
      req.resume();
      res.writeHead(502).end();
    }
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [file, socket] = process.argv.slice(2);
  const stat = lstatSync(file);
  if (
    !stat.isFile() ||
    stat.mode & 0o077 ||
    stat.size > 8192 ||
    !socket?.startsWith("/")
  )
    throw Error("扩展配置需为 0600 的独立文件，监听地址需是绝对路径");
  process.umask(0o117);
  const server = createBroker(JSON.parse(readFileSync(file, "utf8")));
  server.listen(socket);
  for (const signal of ["SIGTERM", "SIGINT"])
    process.once(signal, () => server.close());
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createBroker } from "./broker.mjs";
import { socketRequest } from "./control.mjs";

test("the optional broker controls only explicitly selected containers", async (t) => {
  if (process.platform === "win32") return t.skip("Unix socket");
  const dir = await mkdtemp(join(tmpdir(), "cs-"));
  const socket = join(dir, "control"),
    engine = join(dir, "engine");
  const id = "f".repeat(64),
    code = randomUUID();
  const history = [];
  const mock = createServer((req, res) => {
    if (req.method === "GET")
      return res.end(
        JSON.stringify({
          Id: id,
          State: { Status: "running" },
          other: "ignored",
        }),
      );
    history.push(req.url);
    res.writeHead(204).end();
  });
  const broker = createBroker({
    engine,
    code,
    targets: [{ id, name: "Demo" }],
  });
  t.after(async () => {
    broker.close();
    mock.close();
    await rm(dir, { force: true, recursive: true });
  });
  await new Promise((r) => mock.listen(engine, r));
  await new Promise((r) => broker.listen(socket, r));
  const perform = (part) =>
    socketRequest(socket, "POST", "/control", {
      id,
      action: "restart",
      code,
      ...part,
    });
  for (const bad of [
    { action: "create" },
    { code: randomUUID() },
    { id: "a".repeat(64) },
  ])
    assert.equal((await perform(bad)).status, 403);
  assert.deepEqual(history, []);
  for (const action of ["stop", "start", "restart"]) {
    const result = await perform({ action });
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.text).items, [
      { id, name: "Demo", state: "running" },
    ]);
    assert.equal(history.at(-1), "/containers/" + id + "/" + action);
  }
  await new Promise((r) => mock.close(r));
  assert.equal((await perform({})).status, 502);
  assert.equal(
    JSON.parse((await socketRequest(socket, "GET", "/control")).text).items[0]
      .state,
    "unknown",
  );
});

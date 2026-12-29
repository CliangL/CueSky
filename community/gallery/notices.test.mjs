import assert from "node:assert/strict";
import test from "node:test";
import { createNotices } from "./notices.mjs";

test("未开启、未配置来源和只读挂载均不轮询", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const [hours, configured, mounted] of [
    [0, true, false],
    [1, false, false],
    [1, true, true],
  ]) {
    let calls = 0;
    const n = createNotices({
      hours,
      configured,
      current: () => ({ mounted }),
      onChecked: () => assert.fail("disabled checks may not queue installs"),
      browse: async () => {
        calls++;
      },
    });
    n.start();
    t.mock.timers.tick(86400000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls, 0);
    await n.check();
    assert.equal(n.status(), null);
    n.stop();
  }
  assert.throws(() => createNotices({ hours: "oops" }), /整数/);
});

test("定时查询和手动查新合并，缓存按当前安装状态显示，失败保留上次结果", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const current = { entries: [{ id: "alpine", revision: 1 }] };
  const files = [
    { id: "alpine", revision: 2 },
    { id: "second", revision: 1 },
  ];
  let requests = 0;
  const seen = [];
  const n = createNotices({
    hours: 1,
    configured: true,
    current: () => current,
    onChecked: catalog => seen.push(catalog.files),
    browse: async () => {
      if (++requests > 1) throw Error("offline");
      return { files };
    },
  });
  n.start();
  assert.equal(n.status().checkedAt, null);
  t.mock.timers.tick(60000);
  await n.check();
  await flush();
  assert.equal(requests, 1);
  assert.deepEqual(n.status().updates, [files[0]]);
  assert.deepEqual(n.status().additions, [files[1]]);
  const at = n.status().checkedAt;
  current.entries = files;
  t.mock.timers.tick(3600000);
  await flush();
  assert.deepEqual(n.status(), {
    checkedAt: at,
    updates: [],
    additions: [],
    failed: true,
  });
  n.stop();
  t.mock.timers.tick(86400000);
  await flush();
  assert.equal(requests, 2);
  assert.deepEqual(seen, [files]);
});

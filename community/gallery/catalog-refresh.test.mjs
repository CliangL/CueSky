import test from "node:test";
import assert from "node:assert/strict";
import { catalogRefresh } from "../../web/catalogRefresh.js";

test("目录读取失败保留上次成功标记，同标记下次轮询可重试", async () => {
  let calls = 0;
  const check = catalogRefresh("old", async () => {
    if (++calls === 1) throw Error("offline");
    return "new";
  });
  assert.equal(await check("old"), false);
  await assert.rejects(check("new"), /offline/);
  assert.equal(calls, 1);
  assert.equal(await check("new"), true);
  assert.equal(await check("new"), false);
  assert.equal(calls, 2);
});

test("首次缺目录响应头时按第一份摘要核对，不反复读取", async () => {
  let calls = 0;
  const check = catalogRefresh(null, async () => { calls++; });
  assert.equal(await check(undefined), false);
  assert.equal(await check("first"), true);
  assert.equal(await check("first"), false);
  assert.equal(calls, 1);
});

test("前台恢复与定时轮询重叠时合并同一请求，随后只核对最新目录", async () => {
  const pending = Promise.withResolvers();
  let calls = 0;
  const check = catalogRefresh("old", () => ++calls === 1 ? pending.promise : Promise.resolve("latest"));
  const first = check("new");
  assert.equal(await check("new"), false);
  const middle = check("middle");
  const latest = check("latest");
  assert.equal(calls, 1);
  pending.resolve("new");
  assert.deepEqual(await Promise.all([first, middle, latest]), [true, false, true]);
  assert.equal(await check("latest"), false);
  assert.equal(calls, 2);
});

test("安装完成时等旧请求返回再刷新，以实际目录标记为准", async () => {
  const pending = Promise.withResolvers();
  let calls = 0;
  const check = catalogRefresh("old", () => ++calls === 1 ? pending.promise : Promise.resolve("installed"));
  const first = check("new");
  const install = check(null, true);
  assert.equal(calls, 1);
  pending.resolve("new");
  await Promise.all([first, install]);
  assert.equal(await check("installed"), false);
  assert.equal(calls, 2);
});

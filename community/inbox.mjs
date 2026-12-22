// SPDX-License-Identifier: MPL-2.0
// Deliberately volatile. No paths, extracted archives or executable responses.
import { randomUUID } from "node:crypto";
import { requireThat } from "./accounts.mjs";
const MiB = 1024 ** 2;
export const messageLimit = 6 * MiB;

export function inbox(clock = Date.now) {
  const entries = new Map();
  const purge = () => {
    for (const [id, item] of entries)
      if (item.expires <= clock()) entries.delete(id);
  };
  const sweep = setInterval(purge, 30000);
  sweep.unref();
  function handle(action, user, body, recipient) {
    purge();
    if (action === "send") {
      requireThat(recipient, 404, "未找到收件成员");
      const { kind, value, name } = body;
      requireThat(
        typeof value === "string" &&
          value.length > 0 &&
          ["file", "text"].includes(kind),
        400,
        "内容为空或格式有误",
      );
      let bytes;
      if (kind === "file") {
        requireThat(
          typeof name === "string" &&
            name.trim() &&
            name.length <= 128 &&
            !/[\\/\u0000-\u001f\u007f\u202a-\u202e]/.test(name),
          400,
          "文件名无效",
        );
        bytes = Buffer.from(value, "base64");
        requireThat(
          bytes.length && bytes.toString("base64") === value,
          400,
          "文件数据无效",
        );
      } else bytes = Buffer.from(value);
      requireThat(
        bytes.length <= (kind === "file" ? 4 * MiB : 65536),
        413,
        "文件上限 4 MiB，文本上限 64 KiB",
      );
      const all = [...entries.values()],
        mine = all.filter((e) => e.from === user.id);
      const size = (list) => list.reduce((n, e) => n + e.size, bytes.length);
      requireThat(
        mine.length < 12 &&
          size(mine) <= 12 * MiB &&
          all.length < 128 &&
          size(all) <= 48 * MiB,
        429,
        "暂存空间不足，请先删除或等待过期",
      );
      const item = {
        id: randomUUID(),
        from: user.id,
        to: recipient.id,
        sender: user.name,
        receiver: recipient.name,
        kind,
        name: kind === "file" ? name : "文本",
        size: bytes.length,
        expires: clock() + 15 * 60000,
        bytes,
      };
      entries.set(item.id, item);
    } else if (action !== "list") {
      const item = entries.get(body.id);
      requireThat(
        item && (item.from === user.id || item.to === user.id),
        404,
        "内容已过期或不可用",
      );
      if (action === "get")
        return {
          kind: item.kind,
          name: item.name,
          value: item.bytes.toString(item.kind === "file" ? "base64" : "utf8"),
        };
      requireThat(action === "remove", 404, "操作无效");
      entries.delete(item.id);
    }
    return {
      items: [...entries.values()]
        .filter((e) => e.from === user.id || e.to === user.id)
        .map(({ bytes, from, to, ...summary }) => summary)
        .reverse(),
    };
  }
  return {
    handle,
    close() {
      clearInterval(sweep);
      entries.clear();
    },
  };
}

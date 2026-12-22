// SPDX-License-Identifier: MPL-2.0
import { cpus, freemem, totalmem } from "node:os";
import { readFile, statfs } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

export function traffic(text) {
  let received = 0,
    sent = 0,
    interfaces = 0;
  for (const row of text.split("\n")) {
    const [name, fields] = row.trim().split(":");
    if (!fields || name === "lo") continue;
    const cells = fields.trim().split(/\s+/).map(Number);
    if (
      cells.length !== 16 ||
      !cells.every((n) => Number.isFinite(n) && n >= 0)
    )
      continue;
    received += cells[0];
    sent += cells[8];
    interfaces++;
  }
  return interfaces ? { received, sent } : null;
}
function clocks() {
  const stats = cpus();
  return {
    idle: stats.reduce((n, c) => n + c.times.idle, 0),
    total: stats.reduce(
      (sum, c) => sum + Object.values(c.times).reduce((a, b) => a + b, 0),
      0,
    ),
  };
}

export function monitor(folder) {
  let sampling, last;
  async function sample() {
    const before = clocks();
    const [disk, network] = await Promise.all([
      statfs(folder),
      readFile("/proc/net/dev", "utf8")
        .then(traffic)
        .catch(() => null),
      delay(280),
    ]);
    const after = clocks();
    const ticks = after.total - before.total;
    const cpu =
      ticks > 0
        ? Math.min(
            100,
            Math.max(
              0,
              Math.round((1 - (after.idle - before.idle) / ticks) * 100),
            ),
          )
        : null;
    last = {
      at: Date.now(),
      cpu,
      memory: { used: totalmem() - freemem(), total: totalmem() },
      disk: { free: disk.bavail * disk.bsize, total: disk.blocks * disk.bsize },
      network,
      container: process.env.CUESKY_CONTAINER === "1",
      uptime: Math.floor(process.uptime()),
    };
    return last;
  }
  return () =>
    last && Date.now() - last.at < 5000
      ? last
      : (sampling ??= sample().finally(() => {
          sampling = null;
        }));
}

import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, readFile } from "node:fs/promises";
import { join } from "node:path";

// The optional profile is local data, never part of a source or image build.
// Accept service identifiers only. Personal links are edited in the browser.
const sites = new Map(
  Object.entries({
    github: "https://github.com/",
    chatgpt: "https://chatgpt.com/",
    cloudflare: "https://www.cloudflare.com/",
    feishu: "https://www.feishu.cn/",
    bilibili: "https://www.bilibili.com/",
    youtube: "https://www.youtube.com/",
    zhihu: "https://www.zhihu.com/",
    tencent: "https://cloud.tencent.com/",
    aliyun: "https://www.aliyun.com/",
  }),
);
const digest = (data) => createHash("sha256").update(data).digest("hex");
const validTitle = (text) =>
  typeof text === "string" &&
  /^[\p{L}\p{N}][\p{L}\p{N} _·-]{0,39}$/u.test(text) &&
  text.trim() === text;

function verify(condition) {
  if (!condition) throw Error("Invalid shortcut profile");
}

// The artwork exporter emits a single still, with no metadata or animation.
function decodeTile(encoded) {
  verify(typeof encoded === "string" && encoded.length <= 256 * 1024);
  const b = Buffer.from(encoded, "base64");
  verify(
    b.length >= 50 &&
      b.toString("base64") === encoded &&
      b.toString("latin1", 0, 4) === "RIFF" &&
      b.readUInt32LE(4) === b.length - 8 &&
      b.toString("latin1", 8, 16) === "WEBPVP8X" &&
      b.readUInt32LE(16) === 10 &&
      b.readUInt32LE(20) === 16 &&
      b.readUIntLE(24, 3) === 191 &&
      b.readUIntLE(27, 3) === 191,
  );
  let offset = 30;
  for (const type of ["ALPH", "VP8 "]) {
    verify(b.toString("latin1", offset, offset + 4) === type);
    const count = b.readUInt32LE(offset + 4);
    verify(count > 0);
    offset += 8 + count + (count % 2);
  }
  verify(offset === b.length);
  return b;
}

export function parseStarter(profile) {
  verify(
    profile?.version === 1 &&
      Object.keys(profile).length === 2 &&
      Array.isArray(profile.items) &&
      profile.items.length > 0 &&
      profile.items.length <= 128,
  );
  const icons = new Map(),
    ids = new Set();
  const items = profile.items.map((entry) => {
    verify(
      Object.keys(entry).every((k) =>
        ["name", "group", "pin", "site", "webp"].includes(k),
      ),
    );
    const { name, group, pin, site, webp } = entry;
    verify(
      validTitle(name) &&
        validTitle(group) &&
        !["常用", "全部"].includes(group) &&
        typeof pin === "boolean" &&
        (site === undefined || sites.has(site)),
    );
    const id = "starter-" + digest(JSON.stringify([group, name])).slice(0, 16);
    verify(!ids.has(id));
    ids.add(id);
    const item = { id, name, group, pin, url: sites.get(site) ?? "" };
    if (webp !== undefined) {
      const bytes = decodeTile(webp);
      item.icon = "/starter-icons/" + digest(bytes) + ".webp";
      icons.set(item.icon, bytes);
    }
    return item;
  });
  return { items: Buffer.from(JSON.stringify(items)), icons };
}

async function customStarter(dir) {
  if (!dir) return;
  let file;
  try {
    file = await open(
      join(dir, "desktop-icons.json"),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const info = await file.stat();
    verify(info.isFile() && info.size <= 4 * 1024 * 1024);
    return parseStarter(JSON.parse(await file.readFile("utf8")));
  } catch (error) {
    if (error.code !== "ENOENT") console.warn("本地图标包无效，使用默认导航。");
  } finally {
    await file?.close();
  }
}

export async function loadStarter(dir) {
  const custom = await customStarter(dir);
  if (custom) return custom;
  const stock = JSON.parse(await readFile(new URL("./public-icons.json", import.meta.url), "utf8"));
  verify(stock.items.length === sites.size && stock.items.every(i => i.site && i.pin && i.webp));
  verify(new Set(stock.items.map(i => i.site)).size === sites.size);
  return parseStarter(stock);
}

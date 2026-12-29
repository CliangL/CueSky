import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createPublicKey } from "node:crypto";
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { checkCommitIdentities, checkHistory, checkSafety } from "./safety.mjs";

async function withFile(t, path, contents) {
  const root = await mkdtemp(join(tmpdir(), "kit-scan-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, contents);
  return root;
}

test("私有入口、地址和凭证不会进入输出，错误消息也不回显内容", async (t) => {
  // Construct synthetic negative fixtures at runtime, so the scanner can
  // distinguish them from actual tokens present in the published source.
  const samples = [
    ["https:" + "/" + "/private.invalid/example", /未经审核/],
    ["https:" + "/" + "/github.com@private.invalid", /未经审核/],
    [["10", "1", "2", "3"].join("."), /私有网络/],
    [["", "Users", "test", "source"].join("/"), /部署路径/],
    ["-----BEGIN " + "OPENSSH PRIVATE KEY-----", /密钥/],
    ["github_" + "pat_" + "x".repeat(60), /访问凭证/],
    [
      "data:image/" + "png;base64," + Buffer.from("unknown").toString("base64"),
      /未登记的内联/,
    ],
  ];
  for (const [content, expected] of samples) {
    const root = await withFile(t, "community/server.mjs", content);
    await assert.rejects(
      checkSafety(root),
      (error) =>
        expected.test(error.message) && !error.message.includes(content),
    );
  }
});

test("旧导出、测试及文档不能夹带制包、签发或发行命令", async (t) => {
  const gallery = "community/gallery/";
  for (const [file, content, reason] of [
    ["sources.mjs", 'generateKey' + 'PairSync("ed25519")', /私有制包/],
    ["sealed.mjs", "export async function se" + "al(input) {}", /私有制包/],
    ["sealed.test.mjs", "await se" + "al(inputs)", /私有制包/],
    ["channel.mjs", "import { createPrivate" + "Key } from 'node:crypto'", /私有制包/],
    ["cli.mjs", "signature = sig" + "n(null, data, key)", /私有制包/],
    ["channel.mjs", "function split" + "Packages() {}", /私有制包/],
    ["channel.test.mjs", 'run(["key' + 'gen"])', /私有发行/],
    ["README.md", "node gallery/cli.mjs " + "publish input", /私有发行/],
    ["README.md", "node gallery/channel.mjs " + "publish-" + "parts", /私有发行/],
    ["README.md", "node gallery/channel.mjs plan-" + "parts", /私有发行/],
  ]) {
    const root = await withFile(t, gallery + file, content);
    await assert.rejects(checkSafety(root, { sourceOnly: true }), (error) =>
      reason.test(error.message) && !error.message.includes(content));
  }
  const root = await withFile(t, gallery + "channel.mjs",
    'verify(null, bytes, publicKey, signature); await openSealed(input); run(["rollback"]);');
  await assert.rejects(checkSafety(root), /前端模块/);
});

test("核对所有作者和提交者，身份错误不回显个人信息", () => {
  const first = ["a".repeat(40), "Example", "23+example@users.noreply.github.com",
    "Example Bot", "example-bot[bot]@users.noreply.github.com"];
  const second = ["b".repeat(40), "公开署名", "example@users.noreply.github.com",
    "GitHub", "noreply@github.com"];
  const log = (fields) => first.join("\0") + "\n" + fields.join("\0");
  assert.equal(checkCommitIdentities(""), 0);
  assert.equal(checkCommitIdentities(log(second)), 2);
  for (const [index, value, role] of [
    [1, "example@" + "workstation", "作者"],
    [2, "example@machine." + "local", "作者"],
    [3, "machine." + "local", "提交者"],
    [4, "example@example.invalid", "提交者"],
    [4, "user@users.noreply.github.com.invalid", "提交者"],
  ]) {
    assert.throws(() => checkCommitIdentities(log(second.with(index, value))),
      (error) => error.message.includes(role) && error.message.includes("b".repeat(12)) &&
        !error.message.includes(value));
  }
});

test("完整仓库核验不能降级成归档扫描", async (t) => {
  const root = await withFile(t, "package.json", "{}");
  await assert.rejects(checkSafety(root, { requireHistory: true }), /Git 历史/);
  await mkdir(join(root, ".git"));
  await assert.rejects(checkSafety(root), /完整 Git 历史/);
});

test("仅允许唯一的发行公钥，不能夹带第二段数据", async (t) => {
  // Public verification bytes from the first RFC 8032 Ed25519 test vector.
  const publicPem = createPublicKey({
    format: "jwk",
    key: {
      kty: "OKP",
      crv: "Ed25519",
      x: Buffer.from(
        "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
        "hex",
      ).toString("base64url"),
    },
  }).export({ type: "spki", format: "pem" });
  const file = "community/publisher.pub";
  const root = await withFile(t, file, publicPem);
  // A valid key passes the file gate, then this intentionally partial tree
  // fails the independent module inventory.
  await assert.rejects(checkSafety(root), /前端模块/);
  await writeFile(join(root, file), publicPem.repeat(2));
  await assert.rejects(checkSafety(root), /发行公钥/);
  await writeFile(join(root, file), "invalid");
  await assert.rejects(checkSafety(root), /公钥/);
});

test("仅双语主页可以链接已核验的体验站及两个预览入口", async (t) => {
  const demo = "https:" + "//cuesky." + "pages.dev/";
  const link = (url) => "[Demo](" + url + ")";
  for (const name of ["README.md", "README.en.md"]) {
    const root = await withFile(t, name, [
      link(demo), link(demo + "#preview-jiangnan"), link(demo + "#preview-alpine"),
    ].join(" "));
    // The accepted link reaches the incomplete test tree's inventory check.
    await assert.rejects(checkSafety(root), /前端模块/);
    for (const url of [demo + "extra", demo + "#preview-other", demo + "#preview-alpine?x=1", demo + "?q=1", demo.replace("cuesky", "other")]) {
      await writeFile(join(root, name), link(demo) + " " + link(url));
      await assert.rejects(checkSafety(root), /私有网络/);
    }
  }
  await assert.rejects(
    checkSafety(await withFile(t, "community/server.mjs", link(demo))),
    /私有网络/,
  );
});

test("只允许双语主页链接本项目的中英文影片页", async (t) => {
  const film = "https:" + "//cliangl.github.io/CueSky/";
  const link = (url) => "[![CueSky](docs/screenshots/film.webp)](" + url + ")";
  for (const name of ["README.md", "README.en.md"]) {
    const root = await withFile(t, name, link(film) + " " + link(film + "?lang=en"));
    await assert.rejects(checkSafety(root), /前端模块/);
    for (const url of [film + "other", film + "?lang=en&extra=1", film.replace("CueSky", "elsewhere")]) {
      await writeFile(join(root, name), link(url));
      await assert.rejects(checkSafety(root), /未经审核/);
    }
  }
  await assert.rejects(
    checkSafety(await withFile(t, "community/server.mjs", link(film))),
    /未经审核/,
  );
});

test("群邀请只放行双语项目页中的指定 Markdown 链接", async (t) => {
  const invite = "https:" + "//t.me/+oIwRaWavrcQ3ZTM9";
  const link = (url) => "[Telegram](" + url + ")";
  for (const name of ["README.md", "README.en.md"]) {
    const root = await withFile(t, name, link(invite));
    await assert.rejects(checkSafety(root), /前端模块/);
    for (const extra of [invite, link(invite + "?next=1"), link(invite + "x")]) {
      await writeFile(join(root, name), link(invite) + " " + extra);
      await assert.rejects(checkSafety(root), /未经审核/);
    }
  }
  await assert.rejects(
    checkSafety(await withFile(t, "community/server.mjs", link(invite))),
    /未经审核/,
  );
});

test("不允许替换样例、额外壁纸、源映射、构建缓存或混入制作工程", async (t) => {
  for (const file of [
    "docs/telegram.jpg",
    "docs/screenshots/film.webp",
    "docs/screenshots/desktop.webp",
    "community/gallery/samples.json",
    "web/sample/lake.png",
    "web/sample/catalog.json",
    "dist/catalog.json",
    "dist/lake.png",
    "web/landscape/storm-deck.webp",
  ]) {
    await assert.rejects(
      checkSafety(await withFile(t, file, "substitution")),
      /静态资产/,
    );
  }
  for (const file of [
    "docs/screenshots/extra.webp",
    "wallpapers/secret.cuesky",
    "dist/assets/main.js.map",
    "community/gallery/key.pem",
    "project/bundle.json",
    "dist/.env",
    "web/%2e%2e.js",
    "web/extra.js",
  ]) {
    await assert.rejects(
      checkSafety(await withFile(t, file, "unknown")),
      /未通过|非交付目录|不安全|前端模块/,
    );
  }
});

test("阻断目录链接与硬链接", async (t) => {
  const root = await withFile(t, "package.json", "{}");
  await symlink(
    root,
    join(root, "dist"),
    process.platform === "win32" ? "junction" : "dir",
  );
  await assert.rejects(checkSafety(root, { sourceOnly: true }), /符号链接/);
  await rm(join(root, "dist"), { recursive: true, force: true });
  await link(join(root, "package.json"), join(root, "package-lock.json"));
  await assert.rejects(checkSafety(root), /链接/);
});

const root = resolve(import.meta.dirname, "..");
if (JSON.parse(await readFile(join(root, "package.json"))).name === "cuesky")
  test("离线检查独立源码归档和数学样例", async (t) => {
    const { cp } = await import("node:fs/promises");
    const stage = await mkdtemp(join(tmpdir(), "cue-source-"));
    t.after(() => rm(stage, { recursive: true, force: true }));
    const outside = new Set([".git", "node_modules", "dist"].map(n => join(root, n)));
    await cp(root, stage, { recursive: true, filter: p => !outside.has(p) });
    const result = await checkSafety(stage, { sourceOnly: true });
    assert.equal(result.commits, null);
    assert(result.client > 0 && result.pinned > 0 && !result.dist);
  });

// Exercise only the runtime COPY list, not the source checkout with all its
// dependencies. Artwork and generated assets are not needed for /healthz.
for (const variant of ["community", "fnos"]) {
  test(`${variant} runtime file list starts a standalone service`, async (t) => {
    const { cp } = await import("node:fs/promises");
    const { execFileSync } = await import("node:child_process");
    const root = resolve(import.meta.dirname, "..");
    const out = await mkdtemp(join(tmpdir(), "cue-runtime-"));
    t.after(() => rm(out, { recursive: true, force: true }));
    const recipe = await readFile(join(root, variant, "Dockerfile"), "utf8");
    const runtime = recipe.split(/^FROM /m).at(-1);
    for (const line of runtime.split("\n")) {
      if (!line.startsWith("COPY ") || line === "COPY --from=build /delivery/ ./") continue;
      const [, from, ...sources] = line.trim().split(/\s+/);
      assert.equal(from, "--from=build");
      const dest = sources.pop();
      assert.match(dest, /^\.\/(?:[a-z]+\/)*[a-z]*$/);
      await mkdir(join(out, dest), { recursive: true });
      for (const src of sources) {
        assert.match(src, /^\/app\/(?:[\w-]+\/)*[\w-]+(?:\.\w+)?$/);
        if (src === "/app/dist") continue;
        const path = src.slice(5);
        const target = dest.endsWith("/") ? dest + path.split("/").at(-1) : dest;
        await cp(join(root, path), join(out, target), { recursive: true });
      }
    }
    execFileSync(process.execPath, ["--input-type=module", "-e", `
      import { createCueServer } from './community/server.mjs';
      import { once } from 'node:events';
      const server = await createCueServer({ weather: false, feed: 'off' });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      try {
        const response = await fetch('http://127.0.0.1:' + server.address().port + '/healthz');
        if (response.status !== 204) throw Error('Unhealthy runtime');
      } finally { server.close(); }
    `], { cwd: out, env: { NODE_ENV: "production" }, timeout: 15000 });
  });
}

test("已删除的历史文件、旁支和提交说明也要审核", async (t) => {
  const dir = await withFile(t, "README.md", "Public note");
  const git = (...args) => execFileSync("git", ["-c", "commit.gpgsign=false",
    "-c", "core.hooksPath=/dev/null", ...args], {
    cwd: dir, stdio: "pipe",
    env: { ...process.env, GIT_AUTHOR_NAME: "CueSky", GIT_COMMITTER_NAME: "CueSky",
      GIT_AUTHOR_EMAIL: "noreply@github.com", GIT_COMMITTER_EMAIL: "noreply@github.com" },
  });
  git("init", "-b", "main"); git("add", "."); git("commit", "-m", "Clean");
  assert.equal(await checkHistory(dir), 1);
  git("checkout", "-b", "side");
  git("commit", "--allow-empty", "-m", "contact@example.invalid");
  git("checkout", "main");
  await assert.rejects(checkHistory(dir), /联系信息/);
  git("branch", "-D", "side");
  await writeFile(join(dir, "workshop.data"), "unreviewed");
  git("add", "."); git("commit", "-m", "Intermediate");
  git("rm", "workshop.data"); git("commit", "-m", "Remove");
  await assert.rejects(checkHistory(dir), /交付清单/);
});

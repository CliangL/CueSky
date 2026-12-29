// SPDX-License-Identifier: MPL-2.0
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assertPrefixSafe, buildClient } from "./build.mjs";

async function bundle(t, relative) {
  const dir = await mkdtemp(join(tmpdir(), "cuesky-build-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await buildClient(dir, relative);
  await checkCityChunks(dir);
  return dir;
}

// A filename in a preload table alone does not prove there is a live import.
// Both regular and prefix builds must keep the v2 atlas behind the lamp reader.
async function checkCityChunks(dir) {
  const assets = join(dir, "assets");
  const files = await readdir(assets);
  const chunk = (role) => {
    const names = files.filter(name => name.startsWith(role + "-") && name.endsWith(".js"));
    assert.equal(names.length, 1, role + " 应有唯一的脚本块");
    return names[0];
  };
  const entry = await readFile(join(dir, "index.html"), "utf8");
  for (const [owner, roles] of [["material", ["city-schedule", "city-lights"]], ["city-lights", ["city-atlas"]]]) {
    const code = await readFile(join(assets, chunk(owner)), "utf8");
    const lazy = [...code.matchAll(/\bimport\(\s*["'`]\.\/([\w-]+\.js)["'`]\s*\)/g)].map(m => m[1]);
    for (const role of roles) {
      const target = chunk(role);
      assert(lazy.includes(target), owner + " 应按需导入 " + role);
      assert(!entry.includes(target), "首页不应预载 " + role);
    }
  }
}

test("网关前缀构建：脚本里的资源按所在文件解析，首页保持根路径", async (t) => {
  const dir = await bundle(t, true);
  const assets = join(dir, "assets");
  const html = await readFile(join(dir, "index.html"), "utf8");
  const entry = /<script[^>]+src="\/assets\/(index-[\w-]+\.js)"/.exec(html)?.[1];
  assert(entry, "index.html 应以根路径引用入口脚本");

  // Every dependency named from a chunk resolves under the gateway prefix.
  // The landscape and material layers load through their own chunks' tables.
  const seen = new Set();
  let tables = 0;
  for (const name of await readdir(assets)) {
    if (!/\.js$/.test(name)) continue;
    const code = await readFile(join(assets, name), "utf8");
    const table = /__vite__mapDeps=[^[]*\[([^\]]*)\]/.exec(code)?.[1];
    if (table === undefined) continue;
    tables++;
    const importer = "https://example.invalid/app/cuesky/assets/" + name;
    for (const [, dep] of table.matchAll(/"([^"]+)"/g)) {
      seen.add(dep.replace(/^\.\//, ""));
      assert.equal(
        new URL(dep, importer).href,
        "https://example.invalid/app/cuesky/assets/" + dep.replace(/^\.\//, ""),
        `${name} 的依赖 ${dep} 必须解析到网关前缀之下`,
      );
    }
  }
  assert(tables >= 4, `带依赖表的块应不少于 4 个，实际 ${tables}`);
  for (const kind of [
    "weatherScene",
    "landscape",
    "material",
    "rainfall",
    "stars",
    "smoke",
  ])
    assert(
      [...seen].some((dep) => dep.startsWith(kind + "-")),
      `依赖表应包含 ${kind}`,
    );
  // The worker is not in a table: the chunk that needs it names it relative
  // to its own module address, which is under the prefix as well.
  let worker = false;
  for (const name of await readdir(assets)) {
    if (!/\.js$/.test(name)) continue;
    const code = await readFile(join(assets, name), "utf8");
    if (!code.includes("numeric-worker-")) continue;
    assert.match(
      code,
      /new URL\(`?numeric-worker-[\w-]+\.js`?,import\.meta\.url\)/,
      `${name} 应按自身模块地址引用 Worker`,
    );
    worker = true;
  }
  assert(worker, "应有块引用 Worker");
  // The stylesheet and every other asset follow the same rule.
  await assertPrefixSafe(dir);
  assert((await readdir(assets)).some((name) => /^numeric-worker-[\w-]+\.js$/.test(name)));
});

test("默认构建不受影响：入口与样式仍由 index.html 以根路径引用", async (t) => {
  const dir = await bundle(t, false);
  const html = await readFile(join(dir, "index.html"), "utf8");
  assert.match(html, /<script[^>]+src="\/assets\/index-[\w-]+\.js"/);
  assert.match(html, /<link[^>]+href="\/assets\/index-[\w-]+\.css"/);
  const assets = await readdir(join(dir, "assets"));
  assert(assets.some((name) => /^weatherScene-[\w-]+\.js$/.test(name)));
  assert(assets.some((name) => /^landscape-[\w-]+\.js$/.test(name)));
  assert(assets.some((name) => /^material-[\w-]+\.js$/.test(name)));
});

test("断言会拦住根路径资源引用", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "cuesky-assert-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { mkdir, writeFile } = await import("node:fs/promises");
  await mkdir(join(dir, "assets"));
  await writeFile(join(dir, "index.html"), '<script src="/assets/index-a.js"></script><link href="/assets/index-a.css">');
  const good = 'const a="./weatherScene-a.js",b=new URL("numeric-worker-a.js",import.meta.url);';
  await writeFile(join(dir, "assets", "index-a.js"), good);
  await assertPrefixSafe(dir);
  for (const bad of [
    'const d=["assets/weatherScene-a.js"];',
    'const w=new URL("/assets/numeric-worker-a.js",import.meta.url);',
  ]) {
    await writeFile(join(dir, "assets", "index-a.js"), bad);
    await assert.rejects(assertPrefixSafe(dir), /根路径/);
  }
  await writeFile(join(dir, "assets", "index-a.js"), good);
  await writeFile(join(dir, "index.html"), '<script src="./assets/index-a.js"></script><link href="./assets/index-a.css">');
  await assert.rejects(assertPrefixSafe(dir), /index\.html/);
});

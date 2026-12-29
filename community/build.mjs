import { feedService, newsEdge } from "./news.mjs";
import assert from "node:assert/strict";
import { cp, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "vite";
import { writeCredits } from "./rights/audit.mjs";

const root = join(import.meta.dirname, "..");
const out = join(root, "dist");
const read = (file) => readFile(join(root, file), "utf8");
const json = async (file) => JSON.parse(await readFile(file, "utf8"));
const manifest = await json(join(root, "package.json"));
assert.equal(manifest.name, "cuesky", "Run in the standalone source kit");

// A built asset named from a script or stylesheet must be written relative to
// the importing file. The fnOS unified gateway only forwards its own path
// prefix, so a root-relative name would be requested outside the app and never
// arrive. index.html keeps absolute paths, which the server rewrites.
export async function assertPrefixSafe(dir) {
  const files = (await readdir(join(dir, "assets"))).filter((name) =>
    /\.(?:js|css)$/.test(name),
  );
  assert(files.length > 0, "构建产物里没有脚本或样式");
  for (const name of files) {
    const text = await readFile(join(dir, "assets", name), "utf8");
    assert(
      !/["'`](?!\.{1,2}\/)\/?assets\//.test(text) &&
        !/url\(\s*["']?(?!\.{1,2}\/)\/?assets\//.test(text),
      `${name} 引用了根路径下的构建资源，网关前缀下无法加载`,
    );
  }
  const html = await readFile(join(dir, "index.html"), "utf8");
  assert(
    /<script[^>]+src="\/assets\//.test(html) &&
      /<link[^>]+href="\/assets\//.test(html),
    "index.html 的入口引用必须是根路径，由服务端加前缀",
  );
}

// With `relative` every asset referenced from a script or stylesheet resolves
// against the importing file, so the same bundle works under any path prefix.
// The default build is unchanged.
export async function buildClient(dir, relative = false) {
  await build({
    root: join(root, "web"),
    configFile: false,
    envDir: false,
    publicDir: false,
    ...(relative && {
      experimental: {
        renderBuiltUrl: (filename, { hostType }) =>
          hostType === "html" ? undefined : { relative: true },
      },
    }),
    build: {
      outDir: dir,
      emptyOutDir: true,
      sourcemap: false,
      assetsInlineLimit: 0,
    },
  });
  if (relative) await assertPrefixSafe(dir);
}

export async function buildAll(relative = process.env.CUESKY_RELATIVE_ASSETS === "1") {
  await buildClient(out, relative);
  for (const dir of ["public", "sample"])
    await cp(join(root, "web", dir), out, { recursive: true });
  writeCredits(root, out);
  await writeFile(join(out, "_worker.js"), await buildWorker());
}

export async function buildWorker() {
  const cities = await json(join(root, "cities-cn.json"));
  const coords = new Set([
    "30.27,120.16",
    "30.67,104.06",
    ...cities.map(([, , lat, lon]) => [lat.toFixed(2), lon.toFixed(2)].join(",")),
  ]);
  const workerModules = await Promise.all(
    ["web/weatherInput.js", "web/openForecast.js", "preview/full/weather.js",
      "preview/full/thermal-history.js", "preview/full/weather-edge.js"].map((name) =>
      read(name),
    ),
  );
  // Development builds must never send requests on behalf of the public project.
  const releaseAgent =
    process.env.CUESKY_PUBLIC_RELEASE === "1"
      ? `CueSky/${manifest.version} (https://github.com/CliangL/CueSky/issues)`
      : "";
  const worker =
    workerModules
      .map((source) =>
        source.replace(/^import [^\n]+\n/gm, "").replace(/^export /gm, ""),
      )
      .join("\n") +
    "\nconst weather = weatherEdge(new Set(" +
    JSON.stringify([...coords]) +
    "), " +
    JSON.stringify(releaseAgent) +
    ");\n" +
    "const feeds = (" + newsEdge.toString() + ")(" + feedService.toString() + ");\n" +
    "export default {enabled: weather.enabled, fetch(req, env, ctx) {return new URL(req.url).pathname === '/api/news' ? feeds(req) : weather.fetch(req, env, ctx)}};\n";
  return worker;
}

if (import.meta.main) await buildAll();

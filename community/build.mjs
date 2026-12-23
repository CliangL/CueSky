import { feedService, newsEdge } from "./news.mjs";
import assert from "node:assert/strict";
import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "vite";
import { writeCredits } from "./rights/audit.mjs";

const root = join(import.meta.dirname, "..");
const out = join(root, "dist");
const read = (file) => readFile(join(root, file), "utf8");
const json = async (file) => JSON.parse(await readFile(file, "utf8"));
const manifest = await json(join(root, "package.json"));
assert.equal(manifest.name, "cuesky", "Run in the standalone source kit");
await build({
  root: join(root, "web"),
  configFile: false,
  envDir: false,
  publicDir: false,
  build: {
    outDir: out,
    emptyOutDir: true,
    sourcemap: false,
    assetsInlineLimit: 0,
  },
});
for (const dir of ["public", "sample"])
  await cp(join(root, "web", dir), out, { recursive: true });
writeCredits(root, out);
const cities = await json(join(root, "cities-cn.json"));
const coords = new Set([
  "30.27,120.16",
  "30.67,104.06",
  ...cities.map(([, , lat, lon]) => [lat.toFixed(2), lon.toFixed(2)].join(",")),
]);
const workerModules = await Promise.all(
  ["weather.js", "thermal-history.js", "weather-edge.js"].map((name) =>
    read("preview/full/" + name),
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
  "export default {fetch(req, env, ctx) {return new URL(req.url).pathname === '/api/news' ? feeds(req) : weather.fetch(req, env, ctx)}};\n";
await writeFile(join(out, "_worker.js"), worker);

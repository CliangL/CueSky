import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openSealed } from "./gallery/sealed.mjs";
import { infoOrNull } from "./gallery/store.mjs";
import { validateCatalog, readPackStartup, readOpeningIndex } from "./validate.mjs";

const publisher = fileURLToPath(new URL("./publisher.pub", import.meta.url));

// The release archive adds the package beside dist. A clean source checkout
// still runs the test scene. A broken release must not silently show that scene.
// Changing the add-on feed's trust setting never replaces the bundled signer.
export async function packagedAlpine(root) {
  const directory = resolve(root, "../bundled");
  const folder = await infoOrNull(directory);
  if (!folder) return null;
  assert(folder.isDirectory(), "内置壁纸目录无效");
  const file = join(directory, "alpine.cuesky");
  assert((await infoOrNull(file))?.isFile(), "缺少内置壁纸");
  return { file, publicKey: publisher };
}

// Reopening an installation reads signed indexes, not the transfer bodies.
// Playback verifies each requested block before handing bytes to the server.
export async function openLibrary(packs, { check = false, builtin } = {}) {
  assert(
    Array.isArray(packs) &&
      (builtin || packs.length > 0) &&
      packs.length <= 128,
    "壁纸数量异常",
  );
  const catalog = { wallpapers: [] },
    files = new Map(),
    scenes = [],
    startup = new Map(),
    openings = Object.create(null),
    entries = [],
    ids = new Set(),
    seasons = new Set();
  async function close() {
    await Promise.all(scenes.map((s) => s.close()));
  }
  try {
    const all = builtin ? [builtin, ...packs] : packs;
    for (const [index, spec] of all.entries()) {
      const base = !!builtin && index === 0;
      const scene = await openSealed(spec);
      const { alpine, title, wallpapers } = scene.catalog;
      // Preserve an existing installation on disk. Its old default must never
      // shadow the application package or be exposed as removable artwork.
      if (builtin && !base && alpine) {
        await scene.close();
        continue;
      }
      scenes.push(scene);
      if (base) assert(alpine, "内置文件不是默认壁纸");
      const local = new Map();
      for (const [url, meta] of scene.files) {
        const existing = files.get(url);
        assert(
          !existing ||
            (meta.sha256 === existing.sha256 && meta.bytes === existing.bytes),
          "壁纸资源路径冲突",
        );
        const entry = {
          ...meta,
          read: (start, end) => scene.read(url, start, end),
        };
        local.set(url, entry);
        if (!existing) files.set(url, entry);
      }
      if (check && (!base || scene.startupFormat === 1)) {
        // validateCatalog reads every registered entry, checks its digest and
        // rejects unreferenced files. The reader authenticates every block.
        await validateCatalog(scene.catalog, local, {
          single: true, startupFormat: scene.startupFormat,
        });
      }
      if (scene.startupFormat === 1) {
        const map = scene.catalog.alpine ?? scene.catalog.wallpapers[0].wallSky;
        assert(!startup.has(map.hash), "首动场景冲突");
        startup.set(map.hash, () => readPackStartup(scene.catalog, local, scene.startupFormat));
        // Keep the reference set tied to this pack, never to a global file
        // lookup. Admission is strict. If optional bytes later deteriorate,
        // withhold this opening without taking down native playback.
        const refs = await readOpeningIndex(map, local).catch((error) => {
          if (check) throw error;
          console.warn("开场索引不可用，将使用完整壁纸");
        });
        if (refs) {
          assert(!openings[map.revision], "开场场景修订冲突");
          openings[map.revision] = refs;
        }
      }
      entries.push({
        ...(base ? { builtin: true } : spec.hash ? { hash: spec.hash } : {}),
        id: alpine ? "alpine" : wallpapers[0].id,
        title: alpine ? title : wallpapers[0].title,
        revision: scene.revision,
        bytes: (await stat(spec.file)).size,
      });
      if (alpine) {
        assert(!catalog.alpine, "默认壁纸重复");
        Object.assign(catalog, { alpine, title });
      } else {
        const row = wallpapers[0];
        assert(
          row.id !== "alpine" &&
            !ids.has(row.id) &&
            (row.sceneEffects || !seasons.has(row.wallSky.seasonId)),
          "季节壁纸重复",
        );
        ids.add(row.id);
        if (row.wallSky.seasonId) seasons.add(row.wallSky.seasonId);
        catalog.wallpapers.push(row);
      }
    }
    return { catalog, entries, files, startup, openings, close };
  } catch (error) {
    await close();
    throw error;
  }
}
export async function validatePacks(packs) {
  const library = await openLibrary(packs, { check: true });
  try {
    return library.catalog;
  } finally {
    await library.close();
  }
}
export async function mount(
  dataDir,
  { root, publicKey: key, packsDir, builtinFile } = {},
) {
  const { installed } = await import("./gallery/channel.mjs");
  const directory =
    packsDir ||
    process.env.CUESKY_PACKS ||
    fileURLToPath(new URL("../wallpapers", import.meta.url));
  const publicKey = key || process.env.CUESKY_TRUST || publisher;
  if (builtinFile === undefined && root)
    builtinFile = await packagedAlpine(root);
  const names = await readdir(directory, { withFileTypes: true }).catch(
    (error) => {
      if (error.code === "ENOENT" && !packsDir && !process.env.CUESKY_PACKS)
        return [];
      throw error;
    },
  );
  const loose = names
    .filter(
      (x) =>
        x.isFile() &&
        !x.name.startsWith(".") &&
        x.name.toLowerCase().endsWith(".cuesky"),
    )
    .map((x) => x.name)
    .sort()
    .map((name) => ({ file: join(directory, name), publicKey }));
  const options = { root, builtinFile, publicKey };
  if (loose.length) {
    const library = await prepareLibrary(loose, { ...options, mounted: true });
    if (!builtinFile || library.entries.length > 1) return library;
    // A folder containing just the legacy default must not disable management
    // of optional wallpapers after upgrading to an edition with a built-in.
    await library.close();
  }
  const current = await installed(dataDir);
  if (!current && !builtinFile) return null;
  const packs = current?.packs.map((p) => ({ ...p, publicKey })) ?? [];
  return prepareLibrary(packs, { ...options, check: false });
}

// Build a complete replacement before the installer commits its state file.
export async function prepareLibrary(
  packs,
  {
    root,
    mounted = false,
    check = true,
    builtinFile,
    publicKey = publisher,
  } = {},
) {
  const builtin =
    typeof builtinFile === "string"
      ? { file: builtinFile, publicKey }
      : builtinFile;
  const library = await openLibrary(packs, { check, builtin });
  try {
    if (!library.catalog.alpine) {
      const { title, alpine } = JSON.parse(
        await readFile(
          root
            ? join(root, "catalog.json")
            : new URL("../dist/catalog.json", import.meta.url),
          "utf8",
        ),
      );
      Object.assign(library.catalog, { title, alpine });
    }
    return { ...library, mounted };
  } catch (error) {
    await library.close();
    throw error;
  }
}

// Fixed reader fixtures from the v0.1.1 format. The two installable revisions
// share one solid RGB PNG across all six map roles. The remaining examples
// exercise container, channel and error handling, without any authoring tools.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import samples from "./samples.json" with { type: "json" };
import { sha } from "./store.mjs";

export const picture = gunzipSync(Buffer.from(samples.pictureGzip, "base64"));
export const mask = Buffer.from(samples.mask, "base64");
export const baseCatalog = samples.baseCatalog;
export const otherRow = samples.row;

export async function sampleKey(dir) {
  const file = join(dir, "public.pem");
  await writeFile(file, samples.publicKey);
  return file;
}

export function sampleBytes(name) {
  return Buffer.from(samples.packs[name], "base64");
}

export async function sampleFile(dir, name) {
  const file = join(dir, name + ".cuesky");
  await mkdir(dir, { recursive: true });
  await writeFile(file, sampleBytes(name));
  return file;
}

const objects = new Map(
  Object.keys(samples.packs).map((name) => [sha(sampleBytes(name)), name]),
);

export async function sampleFeed(dir, name) {
  const manifest = samples.feeds[name];
  await mkdir(join(dir, "objects"), { recursive: true });
  for (const { hash, parts } of manifest.release.files) {
    // Each segmented fixture fits in one part. Some releases intentionally
    // carry invalid metadata to exercise the reader after signature checks.
    const bytes = sampleBytes(objects.get(hash));
    if (parts) {
      await mkdir(join(dir, "parts"), { recursive: true });
      await writeFile(join(dir, "parts", hash + ".bin"), bytes);
    } else {
      await writeFile(join(dir, "objects", hash + ".cuesky"), bytes);
    }
  }
  await writeFile(join(dir, "release.json"), JSON.stringify(manifest));
  return structuredClone(manifest.release);
}

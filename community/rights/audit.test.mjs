import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { audit, missingEvidence, writeCredits } from "./audit.mjs";

const source = resolve(import.meta.dirname, "../..");

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "cuesky-rights-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const copy = (file) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    copyFileSync(join(source, file), join(root, file));
  };
  const pkg = { name: "cuesky", license: "MPL-2.0", devDependencies: {} };
  const lock = JSON.parse(
    readFileSync(join(source, "package-lock.json"), "utf8"),
  ).packages;
  const packages = { "": pkg };
  for (const name of [
    "@noble/hashes",
    "react",
    "react-dom",
    "scheduler",
    "lucide-react",
    "three",
    "vite",
  ]) {
    const path = "node_modules/" + name;
    copy(path + "/package.json");
    copy(path + (name === "vite" ? "/LICENSE.md" : "/LICENSE"));
    packages[path] = lock[path];
    if (name !== "scheduler") pkg.devDependencies[name] = lock[path].version;
  }
  writeFileSync(join(root, "package.json"), JSON.stringify(pkg));
  writeFileSync(join(root, "package-lock.json"), JSON.stringify({ packages }));
  for (const file of [
    "LICENSE",
    "NOTICE.txt",
    "community/rights/audit.mjs",
    "community/rights/credits.txt",
    "web/public/inter-numeric/OFL.txt",
    ...[
      "takram/LICENSE",
      "tsparticles/LICENSE",
      "psrdnoise2.glsl",
      "smoke.glsl",
      "hyg.txt",
      "hyg-faint.txt",
    ].map((f) => "web/landscape/" + f),
  ])
    copy(file);
  const out = join(root, "dist");
  writeCredits(root, out);
  return { root, out };
}

test("browser credits include adapted font and both Lucide licenses, verify the distributed bytes", (t) => {
  const { root, out } = fixture(t);
  const credits = readFileSync(join(out, "credits.txt"), "utf8");
  for (const name of [
    "Paul Miller",
    "Aaron212",
    "Feather",
    "Lucide",
    "ISC License",
    "NASA POWER",
    "Open-Meteo",
    "MET Norway",
    "Shota Matsuda",
    "three.js authors",
  ])
    assert(credits.includes(name));
  const report = audit(root);
  assert.equal(report.packages.length, 7);
  assert.equal(report.notices.length, 6);
  writeFileSync(join(out, "catalog/hyg-faint.txt"), "missing");
  assert.throws(() => audit(root), /hyg-faint/);
  writeCredits(root, out);
  assert.equal(audit(root).candidate, report.candidate);
  writeFileSync(join(out, "credits.txt"), "MIT");
  assert.throws(() => audit(root), /credits.txt/);
});

test("reject outdated dependencies and missing third-party notices before packaging", (t) => {
  const { root, out } = fixture(t);
  const path = join(root, "package-lock.json");
  const lock = JSON.parse(readFileSync(path));
  delete lock.packages["node_modules/react"].license;
  writeFileSync(path, JSON.stringify(lock));
  assert.throws(() => audit(root), /react/);
  assert.throws(() => writeCredits(root, out), /react/);
  writeFileSync(join(root, "community/rights/credits.txt"), "empty");
  assert.throws(() => writeCredits(root, out), /Aaron212/);
});

test("a passing technical audit never approves distribution and approvals are revision- and channel-specific", (t) => {
  const { root, out } = fixture(t);
  const { candidate } = audit(root);
  const missing = missingEvidence(root, candidate);
  assert(
    missing.includes("code") &&
      missing.includes("sample") &&
      missing.includes("cloudTexture"),
  );
  assert(missingEvidence(root, candidate, {}, "image").includes("sbom"));
  const review = {
    candidate,
    channel: "web",
    references: { sample: "test only" },
  };
  assert(!missingEvidence(root, candidate, review, "web").includes("sample"));
  assert(missingEvidence(root, candidate, review, "image").includes("sample"));
  writeFileSync(join(out, "index.html"), "updated");
  const next = audit(root).candidate;
  assert.notEqual(next, candidate);
  assert(missingEvidence(root, next, review, "web").includes("sample"));
});

test("local check and distribution decisions have separate exit codes", (t) => {
  const { root, out } = fixture(t);
  function run(...args) {
    return spawnSync(
      process.execPath,
      ["community/rights/audit.mjs", ...args],
      { cwd: root, encoding: "utf8" },
    );
  }
  const technical = run("--json");
  assert.equal(technical.status, 0, technical.stderr);
  assert(JSON.parse(technical.stdout).missing.includes("code"));
  assert.equal(run("--release").status, 2);
  assert.equal(run("--release", "--channel", "web").status, 2);
  assert.equal(run("--release", "--channel", "image").status, 2);
  rmSync(join(out, "inter-numeric/OFL.txt"));
  assert.equal(run("--release").status, 1);
});

test("MPL files and the corresponding source offer are distinct release checks", (t) => {
  const { root, out } = fixture(t);
  const { candidate } = audit(root);
  const credits = readFileSync(join(out, "credits.txt"), "utf8");
  for (const name of ["LICENSE.txt", "NOTICE.txt"]) {
    assert(credits.includes("/" + name));
    assert.deepEqual(
      readFileSync(join(out, name)),
      readFileSync(join(root, name === "LICENSE.txt" ? "LICENSE" : name)),
    );
  }
  for (const channel of ["web", "image"])
    assert(
      missingEvidence(root, candidate, {}, channel).includes("sourceOffer"),
    );
  assert(!missingEvidence(root, candidate).includes("sourceOffer"));
  writeFileSync(join(out, "NOTICE.txt"), "wrong");
  assert.throws(() => audit(root), /NOTICE/);
  writeFileSync(join(root, "LICENSE"), "fake MPL-2.0");
  assert.throws(() => writeCredits(root, out), /正文/);
  const manifest = JSON.parse(readFileSync(join(root, "package.json")));
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ ...manifest, license: "MIT" }),
  );
  assert.throws(() => audit(root), /许可标识/);
});

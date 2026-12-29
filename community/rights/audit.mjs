// Offline audit. No upload, licensing action or publication is performed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const libraries = {
  "@noble/hashes": "MIT",
  react: "MIT",
  three: "MIT",
  "react-dom": "MIT",
  scheduler: "MIT",
  "lucide-react": "ISC", // Its LICENSE includes the Feather MIT terms.
  vite: "MIT", // Includes helper code and its upstream notices.
};
const copies = {
  "inter-numeric/OFL.txt": "web/public/inter-numeric/OFL.txt",
  "catalog/hyg.txt": "web/landscape/hyg.txt",
  "catalog/hyg-faint.txt": "web/landscape/hyg-faint.txt",
};
const read = (root, name) => readFileSync(join(root, name), "utf8");
const json = (root, name) => JSON.parse(read(root, name));
function terms(value, words, label) {
  for (const w of words) assert(value.includes(w), label + " 缺少 " + w);
  return value.trim();
}

const mplSha256 =
  "fab3dd6bdab226f1c08630b1dd917e11fcb4ec5e1e020e2c16f83a0a13863e85";
function ownNotices(root) {
  const pkg = json(root, "package.json");
  const lock = json(root, "package-lock.json").packages[""];
  assert.equal(pkg.license, "MPL-2.0", "独立版许可标识不符");
  assert.equal(lock?.license, pkg.license, "锁文件许可不一致");
  const license = read(root, "LICENSE");
  assert.equal(
    hash(license.replaceAll("\r\n", "\n")),
    mplSha256,
    "MPL 2.0 正文不符",
  );
  const notice = read(root, "NOTICE.txt");
  terms(
    notice,
    [
      "SPDX-License-Identifier: MPL-2.0",
      "This Source Code Form",
      "web/",
      "sky/",
      "community/",
      "preview/full/",
      ".cuesky",
      "authoring system",
    ],
    "授权范围",
  );
  return { "LICENSE.txt": license, "NOTICE.txt": notice };
}

function declarations(root) {
  const own = ownNotices(root);
  const notices = [
    terms(
      read(root, "community/rights/credits.txt"),
      [
        "Aaron212",
        "David Nash",
        "CC BY-SA 4.0",
        "NASA/Goddard",
        "GeoNames",
        "Open-Meteo",
        "https://open-meteo.com/",
        "MET Norway",
        "NASA POWER",
        "https://creativecommons.org/licenses/by/4.0/",
      ],
      "资料署名",
    ),
  ];
  const lock = json(root, "package-lock.json").packages;
  for (const [name, license] of Object.entries(libraries)) {
    const pkg = "node_modules/" + name;
    const manifest = json(root, pkg + "/package.json");
    assert(
      manifest.name === name &&
        manifest.version === lock[pkg]?.version &&
        manifest.license === license &&
        lock[pkg].license === license,
      name + " 版本或许可变化",
    );
    const file = name === "vite" ? "LICENSE.md" : "LICENSE";
    const words = [
      "Copyright",
      "Permission is hereby granted",
      "THE SOFTWARE IS PROVIDED",
    ];
    if (name === "lucide-react")
      words.push("ISC License", "Feather", "MIT License");
    notices.push(
      name +
        " " +
        manifest.version +
        "\n" +
        terms(read(root, pkg + "/" + file), words, name),
    );
  }
  for (const [file, author] of [
    ["takram/LICENSE", "Shota Matsuda"],
    ["tsparticles/LICENSE", "Matteo Bruni"],
    ["psrdnoise2.glsl", "Stefan Gustavson and Ian McEwan"],
    ["smoke.glsl", "three.js authors"],
  ]) {
    let entry = read(root, "web/landscape/" + file);
    if (file === "psrdnoise2.glsl") entry = entry.split(/\r?\n\r?\n/, 1)[0];
    if (file === "smoke.glsl")
      entry = entry.match(/^\/\*[\s\S]+?\*\//)?.[0] ?? "";
    notices.push(
      file +
        "\n" +
        terms(
          entry,
          [
            author,
            "Copyright",
            "Permission is hereby granted",
            "THE SOFTWARE IS PROVIDED",
            "THE SOFTWARE.",
          ],
          file,
        ),
    );
  }
  const result = {
    ...own,
    "credits.txt":
      [
        "CueSky standalone runtime · MPL-2.0\nLicense: /LICENSE.txt\nScope and source availability: /NOTICE.txt",
        ...notices,
      ].join("\n\n") + "\n",
  };
  for (const [name, source] of Object.entries(copies)) {
    const body = read(root, source);
    terms(
      body,
      name.endsWith("OFL.txt")
        ? ["Aaron212", "SIL OPEN FONT LICENSE Version 1.1", "DISCLAIMER"]
        : [
            "David Nash",
            "CC BY-SA 4.0",
            "https://creativecommons.org/licenses/by-sa/4.0/",
          ],
      name,
    );
    result[name] = body;
  }
  return result;
}

export function writeCredits(root, out) {
  for (const [name, body] of Object.entries(declarations(root))) {
    const path = join(out, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  }
}

// The direct list is deliberately short. Validate the entire lock separately,
// including optional build tools targeting other platforms. Never infer the
// contents of a final image from the build-time dependency list.
function dependencyReport(root) {
  const pkg = json(root, "package.json");
  const lock = json(root, "package-lock.json").packages;
  assert.equal(pkg.name, "cuesky", "请在独立导出的 CueSky 目录中运行");
  for (const kind of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
  ]) {
    assert.deepEqual(
      pkg[kind] ?? {},
      lock[""][kind] ?? {},
      kind + " 与锁文件不一致",
    );
    for (const name of Object.keys(pkg[kind] ?? {}))
      assert(Object.hasOwn(libraries, name), "新增依赖尚未登记 " + name);
  }
  const packages = [];
  for (const [path, dep] of Object.entries(lock)) {
    if (!path) continue;
    assert(
      dep.license && dep.version && dep.integrity,
      "依赖信息不完整 " + path,
    );
    packages.push({
      path,
      version: dep.version,
      license: dep.license,
      optional: !!dep.optional,
    });
  }
  return packages;
}

const hash = (body) => createHash("sha256").update(body).digest("hex");

// Bind evidence to the exported candidate (including dist), not to a mutable
// name or version. Store the evidence itself outside that tree.
function fingerprint(root) {
  const result = createHash("sha256");
  function visit(parent) {
    for (const name of readdirSync(join(root, parent)).sort()) {
      if (!parent && [".git", "node_modules"].includes(name)) continue;
      const path = parent ? parent + "/" + name : name;
      const file = join(root, path);
      const stat = lstatSync(file);
      if (stat.isDirectory()) visit(path);
      else {
        assert(stat.isFile(), "不接受链接或特殊文件 " + path);
        result.update(JSON.stringify([path, hash(readFileSync(file))]) + "\n");
      }
    }
  }
  visit("");
  return result.digest("hex");
}

export function audit(root) {
  const packages = dependencyReport(root);
  const expected = declarations(root);
  for (const [name, body] of Object.entries(expected)) {
    assert(
      read(root, "dist/" + name) === body,
      "成品声明或独立资源不匹配 " + name,
    );
  }
  return {
    candidate: fingerprint(root),
    packages,
    notices: Object.keys(expected),
  };
}

// Administrative checklist only. A reference is an index to owner-supplied
// evidence. It cannot establish approval, copyright ownership or provenance.
export function missingEvidence(
  root,
  candidate,
  review = {},
  channel = "source",
) {
  assert(["source", "web", "image"].includes(channel), "未知交付渠道");
  const needs = [
    "code",
    "artwork",
    "cloudTexture",
    "skyAndData",
    "thirdParty",
    "sample",
  ];
  if (channel === "image") needs.push("baseImage", "sbom");
  if (channel !== "source") needs.push("weatherService", "sourceOffer");
  const missing = [];
  ownNotices(root);
  const refs =
    review?.channel === channel && review.candidate === candidate
      ? review.references
      : null;
  for (const key of needs) {
    if (typeof refs?.[key] !== "string" || !refs[key].trim()) missing.push(key);
  }
  return missing;
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      release: { type: "boolean" },
      evidence: { type: "string" },
      channel: { type: "string", default: "source" },
      json: { type: "boolean" },
    },
  });
  const root = resolve(import.meta.dirname, "../..");
  const report = audit(root);
  const review = values.evidence
    ? JSON.parse(readFileSync(values.evidence, "utf8"))
    : undefined;
  const missing = missingEvidence(
    root,
    report.candidate,
    review,
    values.channel,
  );
  if (values.json)
    console.log(
      JSON.stringify({ ...report, channel: values.channel, missing }, null, 2),
    );
  else {
    console.log(
      "核对通过",
      report.packages.length,
      "条锁定依赖，",
      report.notices.length,
      "份成品声明及摘编",
    );
    console.log("本地候选摘要", report.candidate);
    console.log(
      missing.length
        ? "待核 · " + missing.join(", ")
        : "凭据索引齐全，需发行者查验原件",
    );
  }
  if (values.release && missing.length) process.exitCode = 2;
}

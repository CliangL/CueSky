import {readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import assert from "node:assert/strict";

const root=join(import.meta.dirname,"..");
const read=file=>readFileSync(join(root,file),"utf8");
const {version}=JSON.parse(read("package.json"));
const lock=JSON.parse(read("package-lock.json"));
const apply=process.argv.includes("--sync");
const format=/^\d+\.\d+\.\d+(?:-[a-z]+\.\d+)?$/;
assert.match(version,format);
assert.match(lock.version,format);
const original=lock.version;
// Source builds may lead the installable release. Never advance Docker
// installation instructions merely because the development version changed.
function installVersion(file) {
  const pins = [...read(file).matchAll(/^release=v(\d+\.\d+\.\d+)$/gm)];
  assert.equal(pins.length, 1, file + ": missing or duplicate stable release");
  return pins[0][1];
}
const stable = installVersion("README.md");
assert.equal(installVersion("README.en.md"), stable, "Install guides disagree");
if (process.argv.includes("--release")) {
  assert.equal(stable, version, "Release requires matching install guides and images");
  // Keep the approved text intact. Flag a stale version before a formal release.
  const basis = read("fnos/manifest").match(/^desc=.*基于 CueSky ([0-9.]+(?:-[a-z]+\.\d+)?)。/m);
  if (basis) assert.equal(basis[1], version, "Review fnOS store version before release");
}
const installFiles = new Set(["community/compose.release.yaml", "community/UPGRADE.md", "community/SERVER.md"]);
const references={
  "README.md":3, "README.en.md":3, "NOTICE.txt":2,
  // The fnOS store introduction is approved copy, not a generated release pin.
  "fnos/Dockerfile":2,
  "community/Dockerfile":1,"community/compose.release.yaml":1,
  "community/UPGRADE.md":3, "community/SERVER.md":2
};
const changes=new Map();
// Keep the approved introduction and contact lines unchanged. The final
// section is generated from this release's plain-text update notes.
const manifest = read("fnos/manifest");
const notes = manifest.match(/^changelog=(.+)$/m)?.[1].trim();
assert(notes && !/[<>]/.test(notes), "Use plain text in the fnOS changelog");
const description = manifest.match(/^desc=(.+)$/m)?.[1];
const group = description?.match(/^(.+?<br>QQ 交流群：\d+)(?:<br>更新说明<br>.*)?$/)?.[1];
assert(group, "Review the approved fnOS introduction and QQ line");
const synced = group + "<br>更新说明<br>" + notes.replaceAll("&", "&amp;").replaceAll("　", "<br>");
if (synced !== description) {
  assert(apply, "Run npm run version:sync to update the fnOS description");
  changes.set("fnos/manifest", manifest.replace(/^desc=.+$/m, () => "desc=" + synced));
}
for(const [file,count] of Object.entries(references)){
  const body=read(file);
  const install=installFiles.has(file);
  const updated=apply && !install && original!==version ? body.replace(/(?<=\/tag\/v|\/tree\/v|--branch v|CueSky |cuesky:|image\.version="|upgrade\.sh |下载 v|Download v)\d+\.\d+\.\d+(?:-[a-z]+\.\d+)?/g, value=>value===original ? version : value) : body;
  const found=updated.match(/(?<=\/tag\/v|\/tree\/v|--branch v|CueSky |cuesky:|image\.version="|upgrade\.sh )\d+\.\d+\.\d+(?:-[a-z]+\.\d+)?/g);
  assert.deepEqual(found,Array(count).fill(install ? stable : version),file);
  if(updated!==body) changes.set(file,updated);
}
if(apply){
  lock.version=lock.packages[""].version=version;
  changes.set("package-lock.json",JSON.stringify(lock,null,2)+"\n");
  for(const [path,text] of changes) writeFileSync(join(root,path),text);
}
assert.equal(lock.version,version);
assert.equal(lock.packages[""].version,version);
console.log("CueSky",version,"| Docker install",stable);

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
const references={
  "README.md":3, "README.en.md":3, "NOTICE.txt":2,
  "community/Dockerfile":1,"community/compose.release.yaml":1,
  "community/UPGRADE.md":2, "community/SERVER.md":2
};
const changes=new Map();
for(const [file,count] of Object.entries(references)){
  const body=read(file);
  const updated=apply ? body.replaceAll(original,version) : body;
  const found=updated.match(/(?<=\/tag\/v|\/tree\/v|--branch v|CueSky |cuesky:|image\.version="|upgrade\.sh )\d+\.\d+\.\d+(?:-[a-z]+\.\d+)?/g);
  assert.deepEqual(found,Array(count).fill(version),file);
  if(updated!==body) changes.set(file,updated);
}
if(apply){
  lock.version=lock.packages[""].version=version;
  changes.set("package-lock.json",JSON.stringify(lock,null,2)+"\n");
  for(const [path,text] of changes) writeFileSync(join(root,path),text);
}
assert.equal(lock.version,version);
assert.equal(lock.packages[""].version,version);
console.log("CueSky",version);

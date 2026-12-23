// SPDX-License-Identifier: MPL-2.0
// Operator CLI for already verified offline Node bundles. No downloads.
import {cpSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,
  renameSync,rmdirSync,writeFileSync} from "node:fs";
import {join,resolve,sep} from "node:path";
import {pathToFileURL} from "node:url";
import {spawn} from "node:child_process";
import {once} from "node:events";
import assert from "node:assert/strict";

process.umask(0o077);
const [action,target]=process.argv.slice(2);
assert(["select","rollback","run","status"].includes(action) && process.env.CUESKY_HOME,
  "Set CUESKY_HOME and choose select <verified kit>, rollback, run or status");
const base=resolve(process.env.CUESKY_HOME);
mkdirSync(base,{mode:0o700,recursive:true});
const home=realpathSync(base);
assert(!(lstatSync(home).mode & 0o077),"Use a private directory");
const lock=join(home,"busy"),state=join(home,"selection.json");
const json=file=>JSON.parse(readFileSync(file,"utf8"));
const data=entry=>{
  assert(/^data-[a-zA-Z0-9]+$/.test(entry.folder));
  const path=join(home,entry.folder);
  assert(lstatSync(path).isDirectory());
  return path;
};
const service=entry=>join(entry.kit,"community/server.mjs");
async function probe(entry){
  const {createCueServer}=await import(pathToFileURL(service(entry)));
  const server=await createCueServer({accountsEnabled:true,weather:false,updateHours:0,
    dataDir:data(entry),root:join(entry.kit,"dist")});
  try{
    await once(server.listen(0,"127.0.0.1"),"listening");
    const get=path=>fetch("http://127.0.0.1:"+server.address().port+path,{signal:AbortSignal.timeout(8000)});
    assert.equal((await get("/healthz")).status,204);
    assert.ok((await get("/")).ok);
    assert.equal((await (await get("/catalog.json")).json()).alpine.width,3840);
  } finally {server.closeAllConnections();server.close()}
}
mkdirSync(lock);
try {
  const {current,previous}=existsSync(state)?json(state):{};
  if(action==="status"){
    console.log(JSON.stringify({current:current?.version,previous:previous?.version}));
  } else if(action==="run"){
    assert(current,"Select a release first");
    const child=spawn(process.execPath,[service(current)],{
      cwd:current.kit,stdio:"inherit",env:{...process.env,CUESKY_DATA:data(current)}
    });
    for(const sig of ["SIGINT","SIGTERM"])process.on(sig,()=>child.kill(sig));
    const [code]=await once(child,"exit");
    process.exitCode=code??1;
  } else {
    let next=previous;
    if(action==="select"){
      const kit=realpathSync(target);
      assert(kit!==home && !home.startsWith(kit+sep) && !kit.startsWith(home+sep));
      const pkg=json(join(kit,"package.json"));
      assert.equal(pkg.name,"cuesky");
      assert.ok(pkg.version && kit!==current?.kit,"Use a separate version directory");
      const dest=mkdtempSync(join(home,"data-"));
      if(current) cpSync(data(current),dest,{recursive:true,verbatimSymlinks:true,
        filter(file){assert(!lstatSync(file).isSymbolicLink(),"Unexpected link in data");return true}});
      next={kit,version:pkg.version,folder:dest.slice(home.length+1)};
    }
    assert(next,"No previous generation");
    await probe(next);
    const tmp=join(lock,"selection.json");
    writeFileSync(tmp,JSON.stringify({current:next,previous:current}),{flag:"wx"});
    renameSync(tmp,state);
    console.log("CueSky",next.version);
  }
} finally {rmdirSync(lock)}

// SPDX-License-Identifier: MPL-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createUpdates } from "./updates.mjs";
import { socketRequest } from "./control.mjs";
import { systemUpdate } from "./system-update.mjs";
import { approved } from "./update-host.mjs";

async function setup(t) {
  const dataDir = await mkdtemp(join(tmpdir(),"cs-"));
  const version = "0.2.0-beta.2", target = "0.2.0-beta.3";
  let offered = target, admin = true;
  const server = createServer((req,res) => {
    if (req.url === "/updates.json")
      res.end(JSON.stringify({schema:"cuesky-updates-v1",program:{version:offered}}));
    else service.handle(req,res);
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const base = "http://127.0.0.1:"+server.address().port;
  const config = {dataDir,version,base};
  const updates = createUpdates(config);
  const service = systemUpdate({initialized:()=>true,session:()=>admin},updates,version);
  const path = join(dataDir,"u");
  await once(service.listen(path),"listening");
  t.after(async()=>{
    updates.stop();service.close();server.close();
    await rm(dataDir,{recursive:true,force:true});
  });
  const send = async(body, origin=base) => {
    const r=await fetch(base,{method:body?"POST":"GET",headers:{
      Origin:origin,"Content-Type":"application/json","X-CueSky-Action":"system-update",
    },body:JSON.stringify(body)});
    return {status:r.status,body:await r.json()};
  };
  const poll=(body={})=>socketRequest(path,"POST",body.claim?"/claim":"/wait",body,4000);
  const ready=async()=>{
    for(let i=0;i<50;i++) {
      if((await send()).body.connected) return;
      await sleep(10);
    }
    assert.fail("agent not ready");
  };
  return {send,poll,ready,config,version,target,base,update:v=>offered=v,owner:v=>admin=v};
}

test("only a signed-in owner can request the exact available release",async t=>{
  const {send,owner,target}=await setup(t);
  owner(false);
  assert.equal((await send()).status,403);
  assert.equal((await send({action:"check"})).status,403);
  owner(true);
  assert.equal((await send({action:"check"},"https://example.invalid")).status,403);
  assert.equal((await send({action:"check"})).body.latest,target);
  const install={action:"install",version:target};
  assert.equal((await send({...install,image:"other"})).status,400);
  assert.equal((await send({...install,version:"99.0.1"})).status,409);
  assert.equal((await send(install)).status,503);
  assert.equal((await send({action:"rollback",version:target})).status,400);
});

test("a disconnected poll is redelivered, but only one agent can claim it",async t=>{
  const {send,poll,ready,base,target,version,update}=await setup(t);
  await send({action:"check"});
  const first=poll({previous:target});
  await ready();
  assert(!Object.hasOwn((await send()).body, "previous"));
  assert.equal((await send({action:"rollback",version:target})).status,400);
  const install={action:"install",version:target};
  assert.equal((await send(install)).status,202);
  const job=JSON.parse((await first).text);
  assert.deepEqual(JSON.parse((await poll()).text),job);
  assert.equal((await poll({claim:job.id})).status,200);
  assert.equal((await poll({claim:job.id})).status,409);
  assert.equal((await send(install)).status,409);
  assert.equal((await poll()).status,409);
  assert.equal(await approved(job,{version},base),true);
  update(version);
  assert.equal(await approved(job,{version},base),false);
  assert.equal(await approved({...job,action:"rollback"},{version,previous:target,previousId:"a".repeat(64)},base),false);
  const last=poll({result:{id:job.id,state:"restored",at:Date.now()}});
  await ready();
  const state=(await send()).body;
  assert.equal(state.busy,null);
  assert.equal(state.result.state,"restored");
  await send(install);
  await last;
});

test("auto check preference survives restart and explicit manual checks still work",async t=>{
  const {send,config,target}=await setup(t);
  assert.equal((await send({action:"pause"})).body.auto,false);
  const paused=createUpdates(config);
  t.after(()=>paused.stop());
  await paused.check();
  assert.equal(paused.version(),null);
  await paused.check(true);
  assert.equal(paused.version(),target);
  assert.equal((await send({action:"resume"})).body.latest,target);
  const managed=createUpdates({...config,hours:0});
  t.after(()=>managed.stop());
  assert.equal(managed.info().configurable,false);
  assert.equal(managed.info().auto,false);
});

// SPDX-License-Identifier: MPL-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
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

test("native selection purges only the current rollback database after a successful probe", async t => {
  const root = await mkdtemp(join(tmpdir(), "cue-select-"));
  t.after(() => rm(root, {recursive:true, force:true}));
  const home = join(root, "home"), kit = join(root, "kit"), old = join(home, "data-prior");
  const state = join(home, "selection.json");
  const file = dir => join(dir, "profiles/desktop.sqlite");
  await mkdir(join(old, "profiles"), {recursive:true, mode:0o700});
  await mkdir(join(kit, "community"), {recursive:true});
  const prior = {folder:"data-prior", version:"0.1.0", kit:join(root,"prior")};
  await writeFile(state, JSON.stringify({current:prior}));
  await writeFile(join(kit,"package.json"), JSON.stringify({name:"cuesky",version:"0.1.1"}));
  const db = new DatabaseSync(file(old));
  db.exec(`PRAGMA user_version=5;
    CREATE TABLE members(id TEXT PRIMARY KEY); INSERT INTO members VALUES ('removed');
    CREATE TABLE owner_desktop(member TEXT, revision INTEGER, content TEXT);
    INSERT INTO owner_desktop VALUES ('owner', 3, 'preserved');
    CREATE TABLE music_links(principal TEXT, folder TEXT);
    INSERT INTO music_links VALUES ('owner','library'), ('removed','private')`);
  db.close();
  const profiles = JSON.stringify(new URL("./profiles.mjs",import.meta.url).href);
  await writeFile(join(kit,"community/profiles.mjs"),`export * from ${profiles};`);
  await writeFile(join(kit,"community/server.mjs"),`
    import { createServer } from "node:http";
    import { openProfiles } from ${profiles};
    export function createCueServer({dataDir}) {
      openProfiles(dataDir).close();
      return createServer((req,res) => {
        if(req.url === "/healthz") res.statusCode = process.env.BAD ? 500 : 204;
        res.end(JSON.stringify({alpine:{width:3840}}));
      });
    }`);
  const select = BAD => spawnSync(process.execPath,[join(import.meta.dirname,"native.mjs"),"select",kit],
    {encoding:"utf8", env:{CUESKY_HOME:home,BAD}});
  const current = async () => JSON.parse(await readFile(state,"utf8")).current;
  const original = await readFile(file(old));
  assert.notEqual(select("1").status, 0);
  assert.deepEqual(await current(),prior);
  assert.deepEqual(await readFile(file(old)),original);
  assert.deepEqual((await readdir(home)).sort(),["data-prior","selection.json"]);
  const result = select("");
  assert.equal(result.status, 0, result.stderr);
  for(const [dir,version] of [[old,5],[join(home,(await current()).folder),6]]) {
    const check = new DatabaseSync(file(dir),{readOnly:true});
    try {
      assert.equal(check.prepare("PRAGMA user_version").get().user_version,version);
      assert.equal(check.prepare("SELECT content FROM owner_desktop").get().content,"preserved");
      assert.deepEqual(check.prepare("SELECT folder FROM music_links").all().map(r=>r.folder),["library"]);
      if(version===5) assert.equal(check.prepare("SELECT COUNT(*) AS n FROM members").get().n,0);
    } finally {check.close()}
  }
});

test("Docker switch checks the new image before cleaning this snapshot and rolls back on failure", async t => {
  // A shell function intercepts every Docker command. No daemon, images or live volumes.
  const mock = `
    docker() {
      case "$*" in
        "ps -aq"*|"ps -q --no-trunc"*) echo "$OLD" ;;
        "ps -q"*|"stop "*|"volume inspect cuesky_cuesky-data"|"volume inspect $SNAP") ;;
        "container inspect "*project.config_files*) if [ "$BAD" = yes ]; then echo "$base,$photos,$music"; else echo "$base"; fi ;;
        "container inspect "*config-hash*) echo "$OLD" ;;
        "container inspect "*Mounts*) echo cuesky_cuesky-data ;;
        "container inspect "*Health.Status*) echo healthy ;;
        "container inspect "*Config.Image*) echo ghcr.io/cliangl/cuesky:0.1.0 ;;
        "container inspect "*Image*) cat image ;;
        "image inspect "*image.version*) echo 0.1.1 ;;
        "image inspect "*"$OLD") echo "sha256:$OLD" ;;
        "image inspect "*) echo "sha256:$NEW" ;;
        "compose "*" config "*) case "$*" in
          *"-f $base -f $photos -f $music "*) [ "$BAD" = yes ] || return 1; echo "cuesky $OLD" ;;
          *) [ "$BAD" = no ] || return 1; echo "cuesky $OLD" ;;
        esac ;;
        "compose "*" up "*) echo "sha256:\${CUESKY_IMAGE#*:}" >image ;;
        "exec "*" node -e "*) ;;
        "exec "*" node -p "*) echo 0.1.1; echo version >>events ;;
        "volume create "*) echo "$SNAP" ;;
        "volume inspect --format "*"$SNAP") echo "$OLD" ;;
        "run "*"/original:ro "*) echo verified >>events ;;
        "run "*"/snapshot:ro "*) echo rollback >>events ;;
        "run "*"source=$SNAP,target=/snapshot,"*"node sha256:$NEW "*"purgeLegacyProfiles"*)
          echo clean >>events; [ "$BAD" = no ] ;;
        *) echo "unexpected mock command: $*" >&2; return 1 ;;
      esac
    }
    . "$SCRIPT"
  `;
  for(const BAD of ["yes","no"]) {
    const dir = await mkdtemp(join(tmpdir(),"cue-compose-"));
    t.after(()=>rm(dir,{recursive:true, force:true}));
    const OLD = "a".repeat(64), NEW = "b".repeat(64), SNAP = "c".repeat(64);
    await mkdir(join(dir,"community"));
    await writeFile(join(dir,"community/compose.release.yaml"),"");
    await writeFile(join(dir,"image"),"sha256:"+OLD);
    const result = spawnSync("/bin/sh",["-c",mock,"test","0.1.1"],{encoding:"utf8",env:{
      PATH:"/usr/bin:/bin",OLD,NEW,SNAP,BAD,CUESKY_OFFLINE_IMAGE_ID:"sha256:"+NEW,
      CUESKY_INSTALL_DIR:dir,SCRIPT:join(import.meta.dirname,"upgrade.sh"),
    }});
    assert.equal(result.status, BAD==="yes" ? 1 : 0, result.stderr);
    assert.equal((await readFile(join(dir,"image"),"utf8")).trim(),"sha256:"+(BAD==="yes" ? OLD : NEW));
    assert.equal(await readFile(join(dir,"events"),"utf8"),
      "verified\nversion\nclean\n"+(BAD==="yes" ? "rollback\n" : ""));
  }
});

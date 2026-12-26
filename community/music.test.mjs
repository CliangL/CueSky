// SPDX-License-Identifier: MPL-2.0
import {filterSongs} from "../web/musicLibrary.js";
import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, mkdir, rm, writeFile, symlink, realpath} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash, randomUUID} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {createCueServer} from "./server.mjs";
import {portable} from "../web/desktopBackup.js";

async function setup(t, legacy = false) {
  const dir=await realpath(await mkdtemp(join(tmpdir(),"cue-music-")));
  const root=join(dir,"library");
  await mkdir(join(root,"album"),{recursive:true});
  // Arbitrary bytes test HTTP range delivery without a recording.
  await writeFile(join(root,"album","A - B.mp3"), Buffer.from([1,2,3,4,5,6]));
  await writeFile(join(dir,"outside.mp3"),Buffer.from([9]));
  await symlink(join(dir,"outside.mp3"),join(root,"outside.mp3"));
  const id=createHash("sha256").update(root).digest("hex");
  if (legacy) {
    await mkdir(join(dir,"profiles"), {mode:0o700});
    const db=new DatabaseSync(join(dir,"profiles","desktop.sqlite"));
    db.exec("CREATE TABLE music_links (principal TEXT, folder TEXT, PRIMARY KEY(principal,folder)); PRAGMA user_version=4");
    db.prepare("INSERT INTO music_links VALUES ('old',?)").run(id);
    db.close();
  }
  const server=await createCueServer({dataDir:dir,accountsEnabled:true,weather:false,musicRoots:[root]});
  await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
  t.after(async()=>{await new Promise(ok=>server.close(ok));await rm(dir,{recursive:true,force:true});});
  const origin="http://127.0.0.1:"+server.address().port;
  const request=(path,cookie="",body,headers={})=>fetch(origin+"/api/"+path,{
    method:body?"POST":"GET",redirect:"manual",body:body?JSON.stringify(body):undefined,
    headers:{origin,cookie,"Content-Type":"application/json","X-CueSky-Action":path.startsWith("music")?"music":"account",...headers},
  });
  async function auth(path,data,session="") {
    const r=await request(path,session,data);
    assert.equal(r.status,200,path);
    return r.headers.getSetCookie().at(-1).split(";")[0];
  }
  const password=randomUUID();
  const owner=await auth("account/setup",{password});
  return {request,auth,owner,password,root,id};
}

test("the default desktop and music links survive a password change without reviving earlier sessions",async t=>{
  const {request,auth,owner,password,id}=await setup(t);
  const path="profile/desktop";
  const doc=portable({groups:["Desk"],items:[],engine:"Google",feeds:[],config:{city:"杭州",lat:30,lon:120},widgets:[]});
  const change={id:"owner",revision:0,doc};
  assert.equal((await request(path,owner,change,{origin:"https://example.invalid"})).status,403);
  assert.equal((await request(path,owner,change,{"X-CueSky-Action":"music"})).status,403);
  assert.equal((await request(path,owner,change)).status,200);
  const grant={id,enabled:true,target:"owner"};
  assert.equal((await request("music/link",owner,grant)).status,200);
  const next=randomUUID();
  const fresh=await auth("account/password",{currentPassword:password,password:next},owner);
  assert.equal((await request("account/login","",{password})).status,401);
  assert.equal((await request(path,owner)).status,401);
  assert.equal((await request(path,owner,{...change,revision:1})).status,401);
  assert.equal((await request("music",owner)).status,401);
  assert.equal((await request("music/link",owner,{...grant,enabled:false})).status,401);
  assert.deepEqual(await request(path,fresh).then(r=>r.json()),{user:null,owner:true,doc,revision:1});
  assert.equal((await request("music",fresh).then(r=>r.json())).songs.length,1);
});

test("music removes legacy grants and only streams linked directories to the default user",async t=>{
  const {request,owner,root,id}=await setup(t,true);
  const initial=await request("music",owner).then(r=>r.json());
  assert.equal(initial.owner,true);
  assert.equal("users" in initial,false);
  assert.deepEqual(initial.songs,[]);
  assert.deepEqual(initial.folders,[{id,name:"library",path:root,active:false}]);
  const grant={id,enabled:true};
  assert.equal((await request("music/link","",grant)).status,401);
  assert.equal((await request("music/link",owner,grant,{origin:"https://example.invalid"})).status,403);
  assert.equal((await request("music/link",owner,grant,{"X-CueSky-Action":"account"})).status,403);
  assert.equal((await request("music/link",owner,{...grant,target:"old"})).status,400);
  assert.equal((await request("music/link",owner,{...grant,id:randomUUID()})).status,400);
  assert.equal((await request("music/link",owner,grant)).status,200);
  const {songs,folders}=await request("music",owner).then(r=>r.json());
  assert.equal("assigned" in folders[0],false);
  assert.equal(folders[0].active,true);
  assert.equal(songs.length,1);
  assert.equal(songs[0].title,"B");
  const path=songs[0].stream.slice(5);
  assert.equal((await request(path)).status,401);
  const partial=await request(path,owner,null,{Range:"bytes=2-4"});
  assert.equal(partial.status,206);
  assert.equal(partial.headers.get("content-range"),"bytes 2-4/6");
  assert.deepEqual([...new Uint8Array(await partial.arrayBuffer())],[3,4,5]);
  assert.equal((await request(path,owner,null,{Range:"bytes=9-"})).status,416);
  assert.equal((await request("music/link",owner,{...grant,enabled:false})).status,200);
  assert.equal((await request(path,owner)).status,403);
  assert.deepEqual((await request("music",owner).then(r=>r.json())).songs,[]);
  assert.equal((await request("music/search?q=Test",owner)).status,404);
});

test("local music search combines artist, song, album and folder without altering the playlist", () => {
  const browser = {title:"Artist - My Song", album:"A 1"};
  const nas = {title:"My Song", artist:"Other", source:"音乐目录", nas:true};
  const entries = [browser, nas];
  assert.deepEqual(filterSongs(entries,"  SONG  other 音乐 "), [nas]);
  assert.deepEqual(filterSongs(entries,"Artist １"), [browser]);
  assert.deepEqual(filterSongs(entries,"not-present"), []);
  assert.deepEqual(filterSongs(entries,"  "), [browser, nas]);
});

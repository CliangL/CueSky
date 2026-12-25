// SPDX-License-Identifier: MPL-2.0
import {filterSongs} from "../web/musicLibrary.js";
import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, mkdir, rm, writeFile, symlink, realpath} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {createCueServer} from "./server.mjs";
import {portable} from "../web/desktopBackup.js";

async function setup(t) {
  const dir=await realpath(await mkdtemp(join(tmpdir(),"cue-music-")));
  const root=join(dir,"library");
  await mkdir(join(root,"album"),{recursive:true});
  // Arbitrary bytes test HTTP range delivery without a recording.
  await writeFile(join(root,"album","A - B.mp3"), Buffer.from([1,2,3,4,5,6]));
  await writeFile(join(dir,"outside.mp3"),Buffer.from([9]));
  await symlink(join(dir,"outside.mp3"),join(root,"outside.mp3"));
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
  const owner=await auth("account/setup",{password:randomUUID()});
  async function add(name,role) {
    const body={name,password:randomUUID(),role};
    const created=await request("profile/create",owner,body);
    assert.equal(created.status,200);
    const {id}=(await created.json()).members.find(m=>m.name===name);
    return {id, body,session:await auth("profile/login",body)};
  }
  return {request,auth,owner,add};
}

test("private desktop: roles, owner separation and password reset preserve only the target's data",async t=>{
  const {request,auth,owner,add}=await setup(t);
  const normal=await add("one","user"), manager=await add("two","admin");
  const member=normal.session, admin=manager.session;
  assert.equal((await request("profile",member).then(r=>r.json())).admin,false);
  assert.equal((await request("profile",admin).then(r=>r.json())).admin,true);
  assert.equal((await request("profile/create",member,{...normal.body,name:"three"})).status,403);
  assert.equal((await request("profile/create",admin,{...manager.body,name:"three"})).status,403);
  assert.equal((await request("profile/role",admin,{id:normal.id,role:"admin"})).status,403);
  const doc=portable({groups:["Desk"],items:[],engine:"Google",feeds:[],config:{city:"杭州",lat:30,lon:120},widgets:[]});
  const change={id:normal.id, revision:0, doc};
  const primary = { ...change, id: "owner" };
  assert.equal((await request("profile/desktop",owner,primary,{origin:"https://example.invalid"})).status,403);
  assert.equal((await request("profile/desktop",owner,primary)).status,200);
  for (const cookie of [member,admin,owner+"; "+admin]) {
    assert.equal((await request("profile/desktop",cookie,primary)).status,401);
    assert.equal((await request("profile/desktop",cookie).then(r=>r.json())).doc,null);
  }
  assert.equal((await request("profile/desktop",member,change)).status,200);
  assert.equal((await request("profile/desktop",admin,change)).status,401);
  assert.equal((await request("profile/desktop",admin).then(r=>r.json())).doc,null);
  const password="000123";
  assert.equal((await request("profile/reset",member,{id:manager.id,password})).status,403);
  assert.equal((await request("profile/reset",admin,{id:normal.id,password})).status,200);
  assert.equal((await request("profile/desktop",member)).status,401);
  assert.equal((await request("profile/login","",normal.body)).status,401);
  const fresh=await auth("profile/login",{name:"one",password});
  assert.deepEqual((await request("profile/desktop",fresh).then(r=>r.json())).doc,doc);
  assert.equal((await request("profile/role",owner,{id:normal.id,role:"admin"})).status,200);
  assert.equal((await request("profile",fresh)).status,401);
  const switched=await auth("profile/login",manager.body,owner);
  assert.equal((await request("profile",owner)).status,401);
  assert.equal((await request("profile",switched).then(r=>r.json())).primary,false);
});

test("music grants are per account; range reads and revocation",async t=>{
  const {request,owner,add}=await setup(t);
  const a=await add("a","user"), b=await add("b","admin");
  const [root]=(await request("music",owner).then(r=>r.json())).folders;
  const grant={id:root.id,target:a.id,enabled:true};
  assert.equal((await request("music/link",b.session,grant)).status,403);
  assert.equal((await request("music/link",owner,grant)).status,200);
  const {songs,folders}=await request("music",a.session).then(r=>r.json());
  assert.equal(folders[0].path,undefined);
  assert.equal(songs.length,1);
  assert.equal(songs[0].title,"B");
  const path=songs[0].stream.slice(5);
  assert.equal((await request(path,b.session)).status,403);
  assert.deepEqual((await request("music",b.session).then(r=>r.json())).folders,[]);
  const partial=await request(path,a.session,null,{Range:"bytes=2-4"});
  assert.equal(partial.status,206);
  assert.equal(partial.headers.get("content-range"),"bytes 2-4/6");
  assert.deepEqual([...new Uint8Array(await partial.arrayBuffer())],[3,4,5]);
  assert.equal((await request(path,a.session,null,{Range:"bytes=9-"})).status,416);
  assert.equal((await request("music/link",owner,{...grant,enabled:false})).status,200);
  assert.equal((await request(path,a.session)).status,403);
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

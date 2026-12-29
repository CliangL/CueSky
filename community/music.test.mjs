// SPDX-License-Identifier: MPL-2.0
import {filterSongs, mediaFolder} from "../web/musicLibrary.js";
import {test} from "node:test";
import assert from "node:assert/strict";
import {existsSync} from "node:fs";
import {mkdtemp, mkdir, rm, readFile, rename, writeFile, symlink, realpath} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash, randomUUID} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {createCueServer} from "./server.mjs";
import {accountProfile, portable} from "../web/desktopBackup.js";

async function setup(t, legacy = false, photos = false) {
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
  let server, origin;
  async function start(musicRoots) {
    if (server) await new Promise(ok=>server.close(ok));
    server=await createCueServer({dataDir:dir,accountsEnabled:true,weather:false,musicRoots,
      photoRoots:photos?[join(root,"album")]:[]});
    await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
    origin="http://127.0.0.1:"+server.address().port;
  }
  await start([root]);
  t.after(async()=>{await new Promise(ok=>server.close(ok));await rm(dir,{recursive:true,force:true});});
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
  return {request,auth,owner,password,root,id,start};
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
  assert.deepEqual(initial.folders,[{id,rootId:id,subdir:"",name:"library",path:root,active:false}]);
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

test("folder browsing is one level, read only and scoped to the requested media roots", async t => {
  const {request,owner,root,id}=await setup(t,false,true);
  await mkdir(join(root,"album","夏季 #1","tour"),{recursive:true});
  await mkdir(join(root,"album",".hidden"));
  await symlink(root,join(root,"album","alias"));
  const photos=await request("photos?folders=1",owner).then(r=>r.json());
  assert.equal(photos.runtime,existsSync("/.dockerenv")?"docker":"node");
  const path="music?folders=1&browse=1&root="+id;
  const check="photos?folders=1&root="+photos.folders[0].id;
  const list=async url=>(await request(url,owner)).json();
  assert.equal((await request(path)).status,401);
  assert.equal((await request(path,owner,null,{origin:"https://example.invalid"})).status,403);
  assert.deepEqual(await list(path),{directories:["album"],truncated:false});
  assert.deepEqual(await list(path+"&subdir=album"),{directories:["夏季 #1"],truncated:false});
  assert.deepEqual(await list(check+"&browse=1&subdir="+encodeURIComponent("夏季 #1")),
    {directories:["tour"],truncated:false});
  assert.deepEqual(await list(check),{ok:true});
  assert.equal((await request(path.replace("music","photos"),owner)).status,400);
  for (const subdir of ["../", "album/..", "album/.hidden", "/etc", "album//x"])
    assert.equal((await request(path+"&subdir="+encodeURIComponent(subdir),owner)).status,400);
  assert.equal((await request(path+"&subdir=album/alias",owner)).status,403);
  assert.deepEqual((await list("music")).songs,[]);
  assert.equal((await request("photos?card=album",owner)).status,403);
});

test("removing a music root allows unlinking without exposing or granting its old folders", async t => {
  const {request,auth,owner,password,root,id,start}=await setup(t);
  for (const subdir of ["","album"])
    assert.equal((await request("music/link",owner,{id,subdir,enabled:true})).status,200);
  const list=async cookie=>(await request("music",cookie)).json();
  const stream=(await list(owner)).songs[0].stream.slice(5);
  await start([]);
  const session=await auth("account/login",{password});
  const data=await list(session);
  assert.deepEqual(data.folders,[]);
  assert.deepEqual(data.songs,[]);
  assert.equal(data.revokedLinks.length,2);
  assert.equal((await request(stream,session)).status,403);
  assert(!JSON.stringify(data).includes("album") && !JSON.stringify(data).includes(root));
  for (const entry of data.revokedLinks) {
    assert.deepEqual(entry,{id:entry.id,name:"未授权"});
    assert.notEqual(entry.id,id);
    assert.equal((await request("music?folders=1&browse=1&root="+entry.id,session)).status,400);
    assert.equal((await request("music/link",session,{id:entry.id,enabled:true})).status,400);
  }
  const unlink=entry=>({id:entry.id,enabled:false});
  const [removed,kept]=data.revokedLinks;
  assert.equal((await request("music/link","",unlink(removed))).status,401);
  assert.equal((await request("music/link",session,unlink(removed))).status,200);
  assert.deepEqual((await list(session)).revokedLinks,[kept]);
  await start([root]);
  const fresh=await auth("account/login",{password});
  assert.equal((await request("music/link",fresh,unlink(kept))).status,400);
  const restored=await list(fresh);
  assert.equal(restored.revokedLinks,undefined);
  assert.equal(restored.folders.filter(f=>f.active).length,1);
  assert.equal(restored.songs.length,1);
});

test("subdirectories, overlapping roots, offline recovery and the five minute music refresh", async t => {
  const {request,owner,root,id}=await setup(t);
  const link=(values)=>request("music/link",owner,{id,enabled:true,...values});
  const list=async (query="")=>(await request("music"+query,owner)).json();
  for (const subdir of ["/", "/etc", "../", "album/..", "a\\b", ".", ".hidden", "album//x"])
    assert.equal((await link({subdir})).status,400);
  await symlink(join(root,"album"),join(root,"alias"));
  assert.equal((await link({subdir:"alias"})).status,403);
  const now=Date.now();
  let elapsed=0;
  t.mock.method(Date,"now",()=>now+elapsed);
  const child=await link({subdir:"album"}).then(r=>r.json());
  assert(child.ok && child.id!==id);
  assert.equal((await link({})).status,200);
  const initial=await list();
  assert.equal(initial.songs.length,1);
  assert.deepEqual(initial.songs[0].folderIds,[id,child.id]);
  const album=join(root,"album");
  await writeFile(join(album,"C.mp3"),Buffer.from([7]));
  elapsed=299999;
  assert.equal((await list()).songs.length,1);
  elapsed++;
  const two=await Promise.all([list(),list()]);
  assert.deepEqual(two[0].songs,two[1].songs);
  assert.equal(two[0].songs.length,2);
  assert.equal(two[0].songs[0].id,initial.songs[0].id);
  await rename(root,root+"-offline");
  const down=await list("?refresh=1");
  assert(down.folders.every(f=>f.failed && !f.revoked));
  assert.deepEqual(down.songs,two[0].songs);
  await rename(root+"-offline",root);
  await rm(join(album,"A - B.mp3"));
  const deep=join(album,"too-deep"), nested=join(deep,"x/".repeat(22));
  await mkdir(nested,{recursive:true});
  const limited=await list("?refresh=1");
  assert(limited.folders.every(f=>f.truncated));
  assert.deepEqual(limited.songs,two[0].songs);
  await rm(deep,{recursive:true});
  const back=await list("?refresh=1");
  assert.deepEqual(back.songs.map(s=>s.title),["C"]);
  assert.equal((await link({enabled:false})).status,200);
  const one=await list();
  assert.deepEqual(one.songs[0].folderIds,[child.id]);
  assert.equal((await request(back.songs[0].stream.slice(5),owner)).status,403);
  assert.equal((await link({id:child.id,enabled:false})).status,200);
  assert.deepEqual((await list()).songs,[]);
});

test("only a saved album grants photo reads, and replacing the same card revokes old URLs", async t => {
  const {request,owner,root,id}=await setup(t,false,true);
  const photoRoot=join(root,"album");
  await writeFile(join(photoRoot,"1.jpg"),Buffer.from([1,2]));
  await symlink(join(photoRoot,"1.jpg"),join(photoRoot,"skip.jpg"));
  await symlink(root,join(photoRoot,"escape"));
  const [folder]=(await request("photos?folders=1",owner).then(r=>r.json())).folders;
  assert.notEqual(folder.id,id);
  assert.equal((await request("photos?folders=1&root="+folder.id+"&subdir=escape",owner)).status,403);
  assert.equal((await request("photos?folders=1&root="+folder.id,owner)).status,200);
  assert.equal((await request("photos?card=album",owner)).status,403);
  const card={id:"album",kind:"照片",size:"m"};
  const document=widget=>accountProfile({groups:["Desk"],items:[],engine:"Google",feeds:[],config:{},widgets:[widget]});
  const save=(widget,revision=0,baseHash)=>request("profile/desktop",owner,{
    id:"owner",revision,baseHash,doc:document(widget),
  });
  assert.equal((await save({...card,photoFolders:[{id}]})).status,403);
  assert.equal((await save({...card,photoFolders:[{id:folder.id,subdir:"escape"}]})).status,403);
  assert.equal((await request("photos?card=album",owner)).status,403);
  const linked={...card,photoFolders:[{id:folder.id}]};
  assert.equal((await save(linked)).status,200);
  const list=async ()=>(await request("photos?card=album&refresh=1",owner)).json();
  const first=await list();
  assert.equal(first.photos.length,1);
  const url=first.photos[0].src.slice(5);
  assert.equal((await request(url)).status,401);
  assert.equal((await request(url.replace("card=album","card=other"),owner)).status,403);
  const image=await request(url,owner);
  assert.equal(image.headers.get("content-type"),"image/jpeg");
  assert.deepEqual([...new Uint8Array(await image.arrayBuffer())],[1,2]);
  await writeFile(join(photoRoot,"2.png"),Buffer.from([3]));
  const two=await list();
  assert.equal(two.photos.length,2);
  assert.equal(first.photos[0].id,two.photos[0].id);
  await rm(join(photoRoot,"1.jpg"));
  await symlink(join(root,"album","2.png"),join(photoRoot,"1.jpg"));
  assert.equal((await request(url,owner)).status,403);
  await rm(join(photoRoot,"1.jpg"));
  assert.deepEqual((await list()).photos,[two.photos[1]]);
  await rm(join(photoRoot,"2.png"));
  assert.deepEqual((await list()).photos,[]);
  await writeFile(join(photoRoot,"1.jpg"),Buffer.from([1,2]));
  assert.equal((await list()).photos.length,1);
  const old=await request("profile/desktop",owner);
  assert.equal((await save(card,1,old.headers.get("x-cuesky-base"))).status,200);
  assert.equal((await request(url,owner)).status,403);
  assert.deepEqual([...await readFile(join(photoRoot,"1.jpg"))],[1,2]);
});

test("media path inputs use only matching grants, including hidden site paths", async () => {
  const dir = "/vol1/media";
  const roots = [{ id: "base", path: dir }, { id: "nested", path: dir + "/music" }];
  assert.deepEqual(await mediaFolder(dir + "/music/现场/夏/", roots),
    { id: "nested", subdir: "现场/夏" });
  assert.deepEqual(await mediaFolder(dir, roots), { id: "base", subdir: "" });
  assert.equal(await mediaFolder(dir + "-other/album", roots), null);
  for (const bad of ["/", "相册", dir + "/../other", dir + "/.private", dir + "//music"])
    await assert.rejects(mediaFolder(bad, roots));
  const id = createHash("sha256").update(dir).digest("hex");
  assert.deepEqual(await mediaFolder(dir + "/album", [{ id, name: "media" }]),
    { id, subdir: "album" });
});

// SPDX-License-Identifier: MPL-2.0
import {activeLyric, filterSongs, lyricSheet, mediaFolder} from "../web/musicLibrary.js";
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
import fs from "node:fs/promises";
import {syncBuiltinESMExports} from "node:module";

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

test("lyrics require a linked readable song and a same-name, bounded, regular LRC sidecar",async t=>{
  const {request,owner,root,id}=await setup(t);
  await request("music/link",owner,{id,enabled:true});
  const {songs}=await request("music",owner).then(r=>r.json());
  const route=songs[0].stream.slice(5).replace("/file/","/lyrics/");
  const side=join(root,"album","A - B.LRC");
  const text="[00:01.20]测试行 01";
  assert.equal((await request(route)).status,401);
  assert.deepEqual(await request(route,owner).then(r=>r.json()),{lrc:""});
  await writeFile(side,Buffer.from("\ufeff"+text,"utf16le"));
  const result=await request(route,owner);
  assert.match(result.headers.get("cache-control"),/no-store/);
  assert.deepEqual(await result.json(),{lrc:text});
  assert.ok(!(await request("music",owner).then(r=>r.text())).includes(text));
  await fs.link(side,join(root,"copy.lrc"));
  assert.equal((await request(route,owner)).status,403);
  await rm(side);
  await symlink(join(root,"copy.lrc"),side);
  assert.equal((await request(route,owner)).status,403);
  await rm(side);
  await writeFile(side,Buffer.alloc(256*1024+1,65));
  assert.deepEqual(await request(route,owner).then(r=>r.json()),{lrc:""});
  await writeFile(side,text);
  await rm(join(root,"album","A - B.mp3"));
  assert.equal((await request(route,owner)).status,404);
  await request("music/link",owner,{id,enabled:false});
  assert.equal((await request(route,owner)).status,403);
});

test("lyric lines follow offsets, repeated stamps, translations and seeking without timing plain text",()=>{
  const lines=lyricSheet("[ar:test]\r\n[00:07:50]测试行 2\n[00:01.20][00:05.200]<00:01.2>测试行 1\n[00:05.20]另一行\n[offset:+200]");
  assert.deepEqual(lines,[
    {time:1,text:"测试行 1"},
    {time:5,text:"测试行 1 · 另一行"},
    {time:7.3,text:"测试行 2"},
  ]);
  assert.deepEqual([0,1,5.4,9,1.1].map(t=>activeLyric(lines,t)),[-1,0,1,2,0]);
  const plain=lyricSheet("[ti:test]\n文字 A\n文字 B");
  assert.equal(plain.length,2);
  assert.equal(activeLyric(plain,500),-1);
  assert.equal(lyricSheet("[offset:-200]\n[00:00]测试")[0].time,.2);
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

// Simulate per-entry NAS ACLs independently of the user running the tests.
function simulateACL(t) {
  const denied = new Map();
  const hooks = ["access","opendir","open"].map(name => {
    const original=fs[name];
    return t.mock.method(fs,name,async(path,...args)=>{
      if (denied.get(path)===name)
        throw Object.assign(new Error("denied"), {code:name==="opendir"?"EACCES":"EPERM"});
      return original(path,...args);
    });
  });
  syncBuiltinESMExports();
  t.after(()=>{ for(const hook of hooks) hook.mock.restore(); syncBuiltinESMExports(); });
  return denied;
}

test("private children do not revoke a readable music library or survive from a cached scan", async t=>{
  const {request,owner,root,id}=await setup(t);
  const denied=simulateACL(t);
  const hidden=join(root,"private.flac"), album=join(root,"album");
  await writeFile(join(root,"ok.mp3"),Buffer.from([4]));
  await writeFile(hidden,Buffer.from([5]));
  assert.equal((await request("music/link",owner,{id,enabled:true})).status,200);
  const list=async()=>(await request("music?refresh=1",owner)).json();
  const initial=await list();
  assert.equal(initial.songs.length,3);
  const old=initial.songs.find(s=>s.title==="B").stream.slice(5);
  denied.set(album,"opendir");
  denied.set(hidden,"open");
  const deep=join(root,"deep");
  await mkdir(join(deep,"x/".repeat(22)),{recursive:true});
  const limited=await list();
  assert(limited.folders[0].truncated);
  assert.deepEqual(limited.songs.map(s=>s.title),["ok"]);
  await rm(deep,{recursive:true});
  const visible=await list(), folder=visible.folders[0];
  assert(folder.active && !folder.revoked && !folder.failed && !folder.truncated);
  assert.equal(folder.skipped,2);
  assert.equal(folder.count,1);
  assert.match(folder.error,/2 项不可读/);
  assert.deepEqual(folder.coverage, {
    complete:false, directories:1, lyrics:0, deniedDirectories:1,
    deniedTracks:1, deniedLyrics:0, parents:[""],
  });
  assert.deepEqual(visible.songs,limited.songs);
  assert.equal((await request(old,owner)).status,404);
  const survivor=visible.songs[0].stream.slice(5);
  assert.equal((await request(survivor,owner)).status,200);
  denied.set(root,"opendir");
  const blocked=await list();
  assert.deepEqual(blocked.songs,[]);
  assert(blocked.folders[0].revoked);
  assert.equal(blocked.folders[0].error,"没有目录读取权限");
  assert.equal((await request(survivor,owner)).status,403);
  denied.clear();
  const restored=await list();
  assert.deepEqual(restored.songs,initial.songs);
  assert.equal(restored.folders[0].skipped,undefined);
  assert.equal(restored.folders[0].coverage.complete,true);
});

test("one root association checks every nested music file and lyric with real opens, including later additions",async t=>{
  const {request,owner,root,id}=await setup(t);
  const denied=simulateACL(t);
  const folder=join(root,"album","disc 1","archive");
  await mkdir(folder,{recursive:true});
  const track=join(folder,"track.flac"), lyrics=join(folder,"track.lrc");
  await writeFile(track,Buffer.from([9]));
  await writeFile(lyrics,"");
  // A preflight access probe may disagree with the operation itself.
  denied.set(root,"access");
  denied.set(folder,"access");
  denied.set(track,"access");
  assert.equal((await request("music/link",owner,{id,enabled:true})).status,200);
  const list=async()=>(await request("music?refresh=1",owner)).json();
  const first=await list();
  assert.equal(first.folders.length,1);
  assert.equal(first.songs.length,2);
  assert.deepEqual(first.folders[0].coverage,{
    complete:true,directories:4,lyrics:1,deniedDirectories:0,deniedTracks:0,deniedLyrics:0,
  });
  const song=first.songs.find(x=>x.title==="track");
  assert.deepEqual(song.folderIds,[id]);
  const url=song.stream.slice(5);
  assert.equal((await request(url,owner)).status,200);
  denied.set(lyrics,"open");
  const noLyrics=await list();
  assert.equal(noLyrics.songs.length,2);
  assert.equal(noLyrics.folders[0].coverage.deniedLyrics,1);
  assert.equal(noLyrics.folders[0].coverage.complete,false);
  assert.deepEqual(noLyrics.folders[0].coverage.parents,["album/disc 1/archive"]);
  assert.equal((await request(url.replace("/file/","/lyrics/"),owner)).status,403);
  denied.set(track,"open");
  const blocked=await list();
  assert.equal(blocked.folders[0].coverage.deniedTracks,1);
  assert.equal(blocked.songs.length,1);
  assert(!JSON.stringify(blocked).includes("track.flac"));
  assert.equal((await request(url,owner)).status,404);
  denied.clear();
  await writeFile(join(folder,"later.mp3"),Buffer.from([10]));
  const current=await list();
  assert.equal(current.songs.length,3);
  assert.equal(current.folders[0].coverage.complete,true);
  assert.equal(current.folders[0].coverage.lyrics,1);
  assert.equal((await request(url,owner)).status,200);
  await request("music/link",owner,{id,enabled:false});
  assert.equal((await request(url,owner)).status,403);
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
  const denied=simulateACL(t);
  denied.set(join(photoRoot,"1.jpg"),"access");
  const partial=await list();
  assert.equal(partial.folders[0].skipped,1);
  assert.deepEqual(partial.photos,[two.photos[1]]);
  assert.equal((await request(url,owner)).status,404);
  denied.clear();
  assert.deepEqual((await list()).photos,two.photos);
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

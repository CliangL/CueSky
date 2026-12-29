import { activateScene, installedScene, cachedMap, localAsset, registerSeason, victims } from '../web/wallpaperCache.js';
import { photoHash } from '../web/useLocalPhoto.js';

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createCueServer } from "./server.mjs";

async function fixture(t, files = new Map()) {
  const dir = await mkdtemp(join(tmpdir(), "cue-playback-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, "public");
  await mkdir(root);
  const server = await createCueServer({
    root, dataDir: join(dir, "data"), weather: false, accountsEnabled: true,
    builtinFile: null, loadLibrary: async () => ({ files, catalog: {}, async close() {} }),
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => new Promise(ok => server.close(ok)));
  const origin = "http://127.0.0.1:" + server.address().port;
  return { root, origin, get: (url, headers) => fetch(origin + url, { headers }) };
}

test("full images, seasonal slices and icons revalidate before reading, including after access changes", async t => {
  const body = Buffer.from("unaltered image");
  const hash = createHash("sha256").update(body).digest("hex");
  const version = "/lake.png?v=" + hash;
  let reads = 0;
  const entry = { bytes: body.length, sha256: hash, async read(a, b) {
    reads++;
    return body.subarray(a, b + 1);
  } };
  const manifest = "/runtime/season/" + hash + ".json";
  const paths = ["/lake.png", "/api/files/" + hash + ".png", "/runtime/map/" + hash + "-part6-0.bin",
    "/runtime/map/" + hash + ".png", "/runtime/still/" + hash + "/G2/day.webp"];
  const files = new Map([...paths, manifest].map(p => [p, entry]));
  const { get, origin } = await fixture(t, files);
  const check = { "If-None-Match": '"' + hash + '"' };
  for (const url of [version, ...paths.slice(1)]) {
    const full = await get(url);
    assert.equal(full.headers.get("cache-control"), "private, no-cache, must-revalidate");
    assert.equal(full.headers.get("etag"), check["If-None-Match"]);
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), body);
    const prev = reads;
    assert.equal((await get(url, check)).status, 304);
    assert.equal(reads, prev);
  }
  const partial = await get(version, { Range: "bytes=1-4" });
  assert.equal(partial.status, 206);
  assert.equal(await partial.text(), body.toString().slice(1,5));
  assert.match(partial.headers.get("cache-control"), /no-store/);
  for (const url of ["/lake.png", manifest, "/catalog.json", "/api/desktop-starter"])
    assert.match((await get(url)).headers.get("cache-control"), /no-store/);
  assert.equal((await get("/lake.png?v=wrong", check)).status, 404);
  assert.equal((await get(version, {"If-None-Match": '"older"'})).status, 200);
  const items = await (await get("/api/desktop-starter")).json();
  assert.equal(items.length, 9);
  const icon = items[0].icon;
  const iconTag = (await get(icon)).headers.get("etag");
  const seenIcon = { "If-None-Match": iconTag };
  assert.equal((await get(icon, seenIcon)).status, 304);
  const setup = await fetch(origin + "/api/account/setup", {
    method: "POST",
    headers: { origin, "Content-Type": "application/json", "X-CueSky-Action": "account" },
    body: JSON.stringify({ password: randomBytes(24).toString("hex") }),
  });
  assert.equal(setup.status, 200);
  assert.equal((await get(icon, seenIcon)).status, 401);
  assert.equal((await get(version, check)).status, 401);
  const cookie = setup.headers.get("set-cookie").split(";")[0];
  assert.equal((await get(version, { ...check, cookie })).status, 304);
  files.delete(paths[1]);
  assert.equal((await get(paths[1], { ...check, cookie })).status, 404);
});

test("compress public bundles on request, without altering ranges or identity bytes", async t => {
  const { get, root } = await fixture(t);
  const path = "/assets/script.js";
  const text = "const app = 1;".repeat(1024);
  await mkdir(join(root, "assets"));
  await writeFile(join(root, path), text);
  const plain = await get(path, { "Accept-Encoding": "gzip;q=0, identity" });
  assert.equal(plain.headers.get("content-encoding"), null);
  assert.equal(await plain.text(), text);
  const zip = await get(path, { "Accept-Encoding": "gzip, deflate" });
  assert.equal(zip.headers.get("content-encoding"), "gzip");
  assert.equal(zip.headers.get("vary"), "Accept-Encoding");
  assert.notEqual(zip.headers.get("etag"), plain.headers.get("etag"));
  assert.equal(await zip.text(), text);
  const part = await get(path, { Range: "bytes=0-4" });
  assert.equal(part.headers.get("content-encoding"), null);
  assert.equal(await part.text(), "const");
});

const hash = 'a'.repeat(64), revision = 'b'.repeat(64), seasonId = 'c'.repeat(64);
const path = '/api/files/' + hash + '.jpg';
const map = { hash, revision, seasonId, path, native: true, source: 'template',
  resources: { maps: { sky: { hash: 'd'.repeat(64), bytes: 100 } } } };
const catalog = [{ wall: path, wallSky: map }];

test('only installed native releases are eligible and the display file owns the photo cache key', () => {
  assert(installedScene(map, catalog, false));
  assert(installedScene({ ...map, path: undefined }, [], true));
  for (const patch of [{ source: 'vision' }, { draft: true }, { sceneIssue: 'season-expired' },
    { displayHash: hash }, { revision: hash }, { seasonId: revision }])
    assert(!installedScene({ ...map, ...patch }, catalog, false));
  assert(!installedScene(map, [], false));
  assert(!installedScene(map, [], true));
  assert.equal(photoHash(map, '/app/cuesky' + path), hash);
  const update = { ...map, displayHash: revision };
  assert.equal(photoHash(update, path), undefined);
  assert.equal(photoHash(update, '/api/files/' + revision + '.webp'), revision);
  assert.equal(photoHash(map, '/api/files/' + hash + '.png'), undefined);
});

test('a late seasonal response cannot reactivate a previous release', () => {
  const stop = activateScene(map);
  const seasonal = { id: seasonId, pack: { revision, source: hash, layers: [{ photo: { hash, bytes: 20 } }] } };
  assert(cachedMap('d'.repeat(64)));
  registerSeason({ ...seasonal, id: revision });
  assert(!cachedMap(hash));
  registerSeason(seasonal);
  assert(cachedMap(hash));
  const finish = activateScene({ ...map, revision: seasonId });
  stop();
  registerSeason(seasonal);
  assert(!cachedMap(hash));
  assert(cachedMap('d'.repeat(64)));
  finish();
  assert(!cachedMap('d'.repeat(64)));
});

test('eviction preserves most recently used bytes and accounts for replacements', () => {
  const rows = [{hash:'a', bytes:30, used:9}, {hash:'b', bytes:20, used:2}, {hash:'c', bytes:40, used:5}];
  assert.deepEqual(victims(rows,'d',10,100), []);
  assert.deepEqual(victims(rows,'d',45,100), ['b','c']);
  assert.deepEqual(victims(rows,'c',60,100), ['b']);
});

test('unavailable browser storage preserves validation and cancellation', async () => {
  const stop = activateScene(map);
  const request = new AbortController();
  const spec = { hash, bytes: 1 };
  let calls = 0;
  const read = async () => { calls++; return new Uint8Array([9]); };
  try {
    assert.equal(await localAsset(spec,request.signal,bytes => bytes[0],read),9);
    await assert.rejects(localAsset(spec,request.signal,() => {throw Error('digest');},read),/digest/);
    request.abort();
    await assert.rejects(localAsset(spec,request.signal,() => null,read),{name:'AbortError'});
    assert.equal(calls,2);
  } finally { stop(); }
});

test("numeric image decoding bounds concurrency, reuses workers and cancels queued jobs", async (t) => {
  const { decoderLimit, mapPixels } = await import("../web/landscape/mapPixels.js");
  assert.equal(decoderLimit({ hardwareConcurrency: 2 }), 1);
  assert.equal(decoderLimit({ hardwareConcurrency: 8 }), 2);
  assert.equal(decoderLimit({ hardwareConcurrency: 12, deviceMemory: 8 }), 4);
  assert.equal(decoderLimit({ hardwareConcurrency: 12, connection: { saveData:true } }), 1);
  const original = Object.getOwnPropertyDescriptor(globalThis,"Worker");
  const created = [];
  t.mock.timers.enable({apis:["setTimeout"]});
  t.after(() => {
    t.mock.timers.tick(9000);
    if (original) Object.defineProperty(globalThis,"Worker",original);
    else delete globalThis.Worker;
  });
  globalThis.Worker = class {
    constructor() { created.push(this); }
    postMessage() {}
    terminate() { this.dead = true; }
  };
  const start = controller => mapPixels([new Uint8Array(26),new Uint8Array(12)],
    {width:1,height:1},controller.signal,false);
  const cap = decoderLimit();
  const controllers = Array.from({length:cap+2},()=>new AbortController());
  const jobs = controllers.map(start);
  assert.equal(created.length,cap);
  controllers.at(-1).abort();
  await assert.rejects(jobs.at(-1),{name:"AbortError"});
  const finish = worker => worker.onmessage({data:new Uint8Array(4)});
  finish(created[0]);
  assert.equal(created.length,cap);
  controllers[cap].abort();
  await assert.rejects(jobs[cap],{name:"AbortError"});
  assert(created[0].dead);
  for (const worker of created.slice(1)) finish(worker);
  await Promise.all(jobs.slice(0,cap));
  t.mock.timers.tick(9000);
  assert(created.every(w=>w.dead));
});

test("in-flight bytes respect prefixes, individual aborts and independent verification", async t => {
  const spec = {hash, bytes: 1}, waits = [];
  const transfer = s => new Promise(resolve => waits.push({resolve, s}));
  const request = (c, delta) => localAsset(spec, c.signal, data => data[0] + delta, transfer);
  const turn = () => new Promise(resolve => setImmediate(resolve));
  const controllers = Array.from({length: 5}, () => new AbortController());
  const [a,b,c,d,e] = controllers;
  t.after(activateScene(map, "/first"));
  const first = request(a,0), second = request(b,1), third = request(c,2);
  await turn();
  assert.equal(waits.length,1);
  a.abort();
  await assert.rejects(first,{name:"AbortError"});
  assert.equal(waits[0].s.aborted,false);
  t.after(activateScene(map, "/other"));
  const fourth = request(d,3);
  await turn();
  assert.equal(waits.length,2);
  d.abort();
  await assert.rejects(fourth,{name:"AbortError"});
  assert(waits[1].s.aborted);
  waits[0].resolve(new Uint8Array([6]));
  assert.deepEqual(await Promise.all([second,third]),[7,8]);
  const fifth = request(e,4);
  await turn();
  waits[2].resolve(new Uint8Array([4]));
  assert.equal(await fifth,8);
});

test("a new seasonal attachment or registered display cannot keep the previous frame",async () => {
  const {samePacket} = await import("../web/landscape/loader.js");
  assert(samePacket(map, structuredClone(map)));
  for (const attr of ["seasonId","displayHash"])
    assert(!samePacket(map,{...map,[attr]: revision}));
});

test("optical coverage on parallel strips preserves diagonal edges and odd dimensions",async t => {
  const {coverageRows, facadePixels, floorPixels} = await import("../web/landscape/photo-surfaces/coverage.js");
  const {parallelCoverage,decoderLimit} = await import("../web/landscape/mapPixels.js");
  const original = Object.getOwnPropertyDescriptor(globalThis,"Worker");
  const nav = Object.getOwnPropertyDescriptor(globalThis,"navigator");
  t.after(()=>{
    if(original) Object.defineProperty(globalThis,"Worker",original);
    else delete globalThis.Worker;
    if(nav) Object.defineProperty(globalThis,"navigator",nav);
    else delete globalThis.navigator;
  });
  Object.defineProperty(globalThis,"navigator",{value:{hardwareConcurrency:8,deviceMemory:8}, configurable:true});
  assert.equal(decoderLimit(),4);
  t.mock.timers.enable({apis:["setTimeout"]});
  globalThis.Worker = class {
    postMessage(task, transfer) {
      const job = structuredClone(task,{transfer});
      queueMicrotask(async () => {
        const {kind,plane,width,floor,start,rows,zone}=job;
        const pixels=coverageRows(kind,plane,width,floor,start,rows);
        const offset=start*4*width;
        const mask=zone && floorPixels(kind.subarray(offset),plane.subarray(offset),
          zone,width,zone.length/(4*width));
        this.onmessage({data:job.packFacade ?
          {pixels, mask, plane:facadePixels(kind,plane)} : pixels});
      });
    }
    terminate() {}
  };
  const width = 1025, height = 1027, floor={coat:1};
  const kind = new Uint8Array(width*height*4), plane = new Uint8Array(kind.length);
  for (const [x,y] of [[63,255],[128,511],[1023,767],[511,1023]]) {
    kind[(y*width+x)*4] = 250;
    plane[((y+1)*width+x+1)*4+3] = 250;
  }
  kind[kind.length-1] = 55;
  const out = await parallelCoverage(kind,plane,width,height,floor,new AbortController().signal);
  assert.deepEqual(out,coverageRows(kind,plane,width,floor));
  assert(out[3*17] & 1);
  const zones=new Uint8Array(kind.length);
  for (const row of [0,255,256,511,512,767,768,1023,1024,height-1]) {
    const i=4*((row+1)*width-1);
    kind[i]=128; plane[i+3]=139; zones[i]=81;
  }
  const expected=facadePixels(kind,plane.slice());
  const packed={};
  const masks=await parallelCoverage(kind,plane,width,height,floor,new AbortController().signal,packed,zones);
  assert.deepEqual(masks,coverageRows(kind,plane,width,floor));
  assert.deepEqual(packed.facade,expected);
  assert.deepEqual(packed.floor,floorPixels(kind,plane,zones,width,height));
  assert.deepEqual([...packed.floor.slice(-4)],[139,116,81,255]);
  assert.equal(plane.at(-1),139);
  assert.equal(packed.facade.at(-1),70);
  t.mock.timers.tick(9000);
});

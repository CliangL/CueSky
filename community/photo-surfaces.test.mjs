import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const raw = registerHooks({
  load(url, ctx, next) {
    if (url.endsWith(".glsl?raw"))
      return {
        format: "module",
        shortCircuit: true,
        source:
          "export default " +
          JSON.stringify(readFileSync(new URL(url), "utf8")),
      };
    return next(url, ctx);
  },
});
const { riverAttachment } =
  await import("../web/landscape/photo-surfaces/attachment.js");
const { checkGeometry, createPhotoSurfaces } =
  await import("../web/landscape/photo-surfaces/index.js");
test.after(() => raw.deregister());

test("early program links are consumed once by matching source and context only", async () => {
  const { linkQueue } = await import("../web/landscape/gpu.js");
  const linked = [], released = [];
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2,
    isContextLost: () => false,
    createProgram: () => ({}),
    createShader: type => ({ type }),
    shaderSource(shader, code) { shader.code = code; },
    compileShader() {},
    attachShader(ptr, shader) { ptr[shader.type] = shader.code; },
    linkProgram(ptr) { linked.push(ptr); },
    deleteShader() {},
    deleteProgram(ptr) { released.push(ptr); },
  };
  const queue = linkQueue(gl);
  queue.add("day", "receiver");
  queue.add("day", "receiver");
  queue.add("dusk", "receiver");
  assert.equal(linked.length, 2);
  const source = linked[0][gl.FRAGMENT_SHADER];
  assert.match(source, /dayreceiver$/);
  assert.equal(queue.take({}, source), undefined);
  assert.equal(queue.take(gl, source + "changed"), undefined);
  assert.equal(queue.take(gl, source), linked[0]);
  assert.equal(queue.take(gl, source), undefined);
  queue.close();
  queue.add("late", "receiver");
  queue.close();
  assert.equal(linked.length, 2);
  assert.deepEqual(released, [linked[1]]);
});

const source = "0".repeat(64),
  revision = "1".repeat(64);
const map = {
  native: true,
  manifest: { version: 2, capabilities: { materials: true, river: true } },
  hash: source,
  revision,
  width: 8,
  height: 8,
  resources: {
    maps: { river: {}, zones: { hash: source }, response: { hash: revision } },
  },
};
const bytes = new Uint8Array(64);
const data = {
  source,
  revision,
  width: 8,
  height: 8,
  mode: "master-river-diagnostic",
  maps: { zones: source, response: revision },
  layout: { v: 1, y: 0, rows: 1, spans: 1 },
  atlas: {
    width: 8,
    height: 2,
    encoding: "RGBA8",
    order: "top-down",
    offset: 0,
    premultiplied: false,
    bytes: 64,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  },
};
test("optical data must be registered, verified and isolated", async () => {
  const graph = { channel: {} };
  const layer = await riverAttachment(map, data, bytes);
  const next = layer.attach(graph, map);
  assert.match(next.riverOptics, /#define PHOTO_REGISTERED_RIVER/);
  assert.equal(graph.channelAtlas, undefined);
  assert.throws(() => layer.attach(next, map));
  assert.throws(() => layer.attach(graph, { ...map, revision: source }));
  await assert.rejects(
    riverAttachment({ ...map, seasonId: "other" }, data, bytes),
  );
  await assert.rejects(
    riverAttachment({ ...map, hash: revision }, data, bytes),
  );
  await assert.rejects(
    riverAttachment(
      map,
      { ...data, layout: { ...data.layout, spans: 2 } },
      bytes,
    ),
  );
  await assert.rejects(riverAttachment(map, data, bytes.slice().fill(9)));
});
test("invalid projection or calibration cannot start the GPU", async () => {
  const rect = [0, 0, 1, 1],
    sheet = {
      normal: [0, 0, 1],
      roughness: 0.15,
      ior: 1.52,
      distance: 4,
      thickness: 0.008,
    };
  const geom = {
    window: rect,
    sky: rect,
    ceiling: rect,
    roomFloor: rect,
    facade: sheet,
    glazing: sheet,
    floor: { normal: [0, 1, 0], line: 0.82, roughness: 0.32, coat: 0.47 },
    weave: { sheen: 0.7, roughness: 0.6 },
  };
  checkGeometry(geom);
  assert.throws(() =>
    checkGeometry({ ...geom, glazing: { ...sheet, ior: 0 } }),
  );
  assert.throws(() =>
    checkGeometry({ ...geom, glazing: { ...sheet, normal: [0, 0, 0] } }),
  );
  await assert.rejects(
    createPhotoSurfaces({
      map,
      spec: {
        ...data,
        geometry: geom,
        version: 1,
        calibration: { kind: "daylight-proxy" },
      },
      load: () => bytes,
    }),
    /dimensions/,
  );
});

test("the pane follows the ray at every corner, including a tilted plane", async () => {
  const { projectPane } =
    await import("../web/landscape/photo-surfaces/index.js");
  const { PlaneGeometry, Vector3 } = await import("three");
  for (const normal of [
    new Vector3(0, 0, 1),
    new Vector3(0.6, 0, 0.8),
    new Vector3(0, -0.6, 0.8),
  ]) {
    const geometry = new PlaneGeometry(4, 2);
    const before = geometry.attributes.position.clone();
    const bounds = projectPane(geometry, 3, normal);
    const pos = geometry.attributes.position;
    assert.equal(bounds.min.z === bounds.max.z, normal.z === 1);
    for (let i = 0; i < pos.count; i++) {
      const point = new Vector3().fromBufferAttribute(pos, i);
      assert(Math.abs(point.dot(normal)) < 1e-6);
      assert(Math.abs((point.x * 3) / (3 - point.z) - before.getX(i)) < 1e-6);
      assert(Math.abs((point.y * 3) / (3 - point.z) - before.getY(i)) < 1e-6);
    }
    geometry.dispose();
  }
  const behind = new PlaneGeometry(4, 2);
  assert.throws(() => projectPane(behind, 3, new Vector3(0, 0, -1)));
  assert.throws(() =>
    projectPane(behind, 3, new Vector3(0.99, 0, 0.14).normalize()),
  );
  behind.dispose();
});

test("registered room and background sources fail closed before GPU allocation", async () => {
  const { readContext } =
    await import("../web/landscape/photo-surfaces/context.js");
  const payload = new Uint8Array(4 * 32 * 32),
    sha256 = createHash("sha256").update(payload).digest("hex");
  const config = {
    source,
    revision,
    width: 64,
    height: 32,
    files: { plane: source },
    context: {
      version: 1,
      source,
      revision,
      inputs: { plane: source },
      files: {
        behind: {
          width: 32,
          height: 32,
          blocks: [1],
          bytes: payload.length,
          sha256,
        },
      },
    },
  };
  const load = async () => payload;
  const skipped = await readContext(config, () => assert.fail("missing receiver requested"), null, ["glazing"]);
  assert.deepEqual(skipped, {});
  const assets = await readContext(config, load);
  assert.equal(assets.page.data[0], 0);
  assert.equal(assets.page.data[4], 1);
  await assert.rejects(
    readContext(config, async () => new Uint8Array(payload.length).fill(25)),
    /digest/,
  );
  config.context.files.behind.blocks = [2];
  await assert.rejects(readContext(config, load), /atlas/);
  config.context.inputs.plane = revision;
  await assert.rejects(readContext(config, load), /Unregistered/);
  assert.deepEqual(
    await readContext({}, () => assert.fail("legacy requested an extra file")),
    {},
  );
});

test("unobserved sun patches only reach the pane and curtain as diffuse room light", async () => {
  const { roomLighting, backingFragment } =
    await import("../web/landscape/photo-surfaces/context.js");
  const { nearEnvironment } =
    await import("../web/landscape/photo-surfaces/pane.js");
  const T = await import("three");
  assert.equal(roomLighting({}), null);
  const stage = new T.Scene();
  const geometry = new T.BoxGeometry();
  const materials = Array.from({ length: 6 }, () => new T.MeshBasicMaterial());
  const registered = new T.Mesh(geometry, materials.slice());
  stage.add(registered);
  const resources = [];
  const room = roomLighting({
    input: { width: 1, height: 1, data: new Uint8Array([255, 255, 0, 0]) },
    stage,
    materials,
    resources,
    g: { roomFloor: [.2,.8,.8,.95], window: [0, 0, 1, 1], glazing: { distance: 2 } },
    windowWidth: 3,
    windowHeight: 2,
  });
  const bounce = room.receiver.children[0];
  assert.equal(bounce.geometry, registered.geometry);
  assert.equal(bounce.material[5].color.getHex(), 0);
  for (let i = 0; i <= 4; i++) {
    const shader = () => ({
      uniforms: {},
      vertexShader: "#include <begin_vertex>",
      fragmentShader: "#include <opaque_fragment>",
    });
    const measured = shader(), inferred = shader();
    registered.material[i].onBeforeCompile(measured);
    bounce.material[i].onBeforeCompile(inferred);
    assert.equal(measured.uniforms.uDirect, undefined);
    assert.equal(inferred.uniforms.uWindowVis.value, resources[0]);
    assert.match(inferred.fragmentShader, /diffuseColor.rgb\*uDirect\*visibility/);
  }
  const light = { sunTint: [1, 1, 1], skyFill: [1, 1, 1], sceneLight: [0, 1, 1] };
  for (const [y, z, beam, active] of [
    [1, -1, 1, true],
    [-1, -1, 1, false],
    [1, 1, 1, false],
    [1, -1, 0, false],
    [1, -1, 1, true],
  ]) {
    light.sceneLight[1] = beam;
    assert.equal(room.update(new T.Vector3(0, y, z).normalize(), light), active);
  }
  const env = nearEnvironment();
  assert.match(env, /projectRoom\(reflectVec, -vViewPosition\), roughness/);
  assert.match(env, /textureCubeUV\(uRoomBounce,reflectVec,1\.\)/);
  assert.match(env, /textureCubeUV\(uRoomBounce,worldNormal,1\.\)/);
  assert.match(backingFragment, /textureCubeUV\(uRoomBounce,reflectedRay,1\.\)/);
  for (const item of [...materials, ...resources, geometry]) item.dispose();
});

test("an optional grade stays registered and follows the actual light", async () => {
  const { readGrade, displayGrade } =
    await import("../web/landscape/photo-surfaces/grade.js");
  const block = new Uint8Array(32);
  const sig = createHash("sha256").update(block).digest("hex");
  const d = {
    version: 1,
    space: "srgb",
    source,
    revision,
    width: 8,
    height: 8,
    x: 0,
    y: 1,
    w: 8,
    h: 4,
    size: 2,
    files: { mask: sig, day: sig, lowSun: sig },
  };
  const load = async () => block;
  assert.equal(
    await readGrade(map, undefined, () => assert.fail("unexpected attachment")),
    null,
  );
  for (let invalid of [
    { x: 1 },
    { revision: source },
    { size: 1 },
    { files: {} },
    { space: "linear" },
  ])
    await assert.rejects(readGrade(map, { ...d, ...invalid }, load));
  await assert.rejects(readGrade(map, d, async () => new Uint8Array(33)));
  const textures = [];
  const grade = displayGrade(await readGrade(map, d, load), textures);
  grade.update({ sceneLight: [0, 0, 0] });
  assert.equal(grade.stats().strength, 0);
  grade.update({ sceneLight: [0, 0.7, 0.4] });
  assert.equal(grade.stats().lowSun, 0.7);
  grade.update({ sceneLight: [1, 0.95, 1] });
  assert.equal(grade.stats().lowSun, 0);
  assert.equal(grade.stats().strength, 1);
  assert.equal(textures.length, 3);
  textures.forEach((t) => t.dispose());
});

test("a reflection-only response is locked to a real aperture and lens", async () => {
  const { readContext } = await import("../web/landscape/photo-surfaces/context.js");
  const lens = { bearing: 70, fov: 74 };
  const bytes = new Uint8Array(64).fill(96);
  const file = {
    width: 4, height: 4, bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  const packet = {
    ...file, floorY: .3, encoding: "window-pair-sqrt-v1", kind: "inferred",
    purpose: "reflection-only", lens,
  };
  const files = { plane: source };
  const spec = (response, room = { room: file }) => ({
    source, revision, width: 8, height: 8, files,
    context: { version: 1, source, revision, inputs: files, files: { ...room, return: response } },
  });
  const load = async () => bytes;
  assert.equal((await readContext(spec(packet), load, lens)).return.data, bytes);
  for (const invalid of [
    { floorY: 0 }, { floorY: NaN }, { kind: "observed" }, { purpose: "background" }, { encoding: "rgb" },
    { lens: { ...lens, bearing: 71 } }, { lens: { ...lens, fov: 75 } },
    { height: 5, bytes: 80 }, { sha256: source },
  ]) await assert.rejects(readContext(spec({ ...packet, ...invalid }), load, lens));
  await assert.rejects(readContext(spec(packet, {}), load, lens));
  await assert.rejects(readContext(spec(packet), load));
  bytes.fill(0);
  const blank = { ...packet, sha256: createHash("sha256").update(bytes).digest("hex") };
  await assert.rejects(readContext(spec(blank, {room: blank}), load, lens), /Empty room/);
});

test("a return is evaluated on the rear face, not on the sun or photo plane", async () => {
  const T = await import("three");
  const { roomLighting } = await import("../web/landscape/photo-surfaces/context.js");
  const stage = new T.Scene();
  const geometry = new T.BoxGeometry();
  const materials = Array.from({ length: 6 }, () => new T.MeshBasicMaterial());
  const mesh = new T.Mesh(geometry, materials.slice());
  stage.add(mesh);
  const resources = [], uniforms = { uPortalActive: { value: false } };
  const room = roomLighting({
    input: { width: 1, height: 1, data: new Uint8Array([255, 255, 0, 0]) },
    response: { width: 4, height: 4, data: bytes, floorY: .3, kind: "reference" },
    uniforms, stage, materials, resources,
    g: { roomFloor: [.2,.8,.8,.95], window: [0, 0, 1, 1], glazing: { distance: 2 } },
    windowWidth: 3, windowHeight: 2,
  });
  const wall = mesh.material[4], shader = {
    uniforms: {}, vertexShader: "#include <begin_vertex>", fragmentShader: "#include <opaque_fragment>",
  };
  wall.onBeforeCompile(shader);
  assert.equal(shader.uniforms.uRoomPair.value, resources[1]);
  assert.equal(shader.uniforms.uRoomPair.value.flipY, false);
  assert.notEqual(room.receiver.children[0].material[4], wall);
  assert.deepEqual(room.sourceStats(), {});
  uniforms.uPortalActive.value = true;
  assert.deepEqual(room.sourceStats(), {});
  wall.onBeforeRender();
  assert.deepEqual(room.sourceStats(), { roomReturn: true, sourceKind: "reference" });
  uniforms.uPortalActive.value = false;
  assert.deepEqual(room.sourceStats(), {});
  for (const item of [...materials, ...resources, geometry]) item.dispose();
});

test("receiver masks select independent passes, preserving subpixel facade edges", async () => {
  const { coveredMaterials, features } =
    await import("../web/landscape/photo-surfaces/coverage.js");
  const k = new Uint8Array(4 * 4 * 4), a = k.slice();
  const roles = (coat = 1) => coveredMaterials(k, a, 4, { coat });
  assert.deepEqual(roles(), []);
  k[4 * 3] = 128;
  a[4 * 4 + 3] = 255;
  assert.deepEqual(roles(), ["glazing"], "do not wrap between opposite edges");
  a[4 * 6 + 3] = 255;
  assert.deepEqual(roles(), ["facade", "glazing"], "diagonal bilinear support");
  k[1] = 1;
  k[2] = 1;
  k[k.length - 1] = 1;
  assert.deepEqual(roles(0), features.filter(k => k !== "reflection"));
  assert.deepEqual(roles(), features);
  a.fill(0);
  assert.deepEqual(roles(), ["fabric", "textile", "coat", "reflection"]);
});

test("mobile receiver tiles keep edge taps, mirrors and restore layers after rotation", async () => {
  const { coveredMaterials, materialTiles } =
    await import("../web/landscape/photo-surfaces/coverage.js");
  const w = 257, h = 193, floor = { coat: 1 };
  const kind = new Uint8Array(4 * w * h), plane = kind.slice();
  const at = (x, y) => 4 * (y * w + x);
  kind[at(63, 64)] = 128;
  plane[at(64, 63) + 3] = 255;
  kind[at(3, 90) + 1] = 1;
  kind[at(101, 95) + 2] = 1;
  kind[at(w - 1, h - 1) + 3] = 1;
  const visible = materialTiles(kind, plane, w, floor);
  const portrait = [80 / w, 0, 90 / w, 1];
  assert.deepEqual(visible(portrait), ["glazing", "coat", "reflection"]);
  assert.deepEqual(visible([0, 0, 1, 1]), coveredMaterials(kind, plane, w, floor));
  assert.deepEqual(visible([64 / w, 64 / h, 1 / w, 1 / h]),
    ["facade", "glazing", "fabric", "coat", "reflection"]);
  assert.deepEqual(visible([0, 135 / h, 1, 58 / h]), ["textile"]);
  assert.deepEqual(visible(portrait), ["glazing", "coat", "reflection"]);
});

const { crossingPlanes } = await import("../web/landscape/river-bank.js");
test("a dry overhang needs two feet and a split, without changing the water mask", () => {
  const w=180,h=1000,headers=new Uint8Array(w*8);
  function edge(x,j,y) {
    const k=(j*w+x)*4;
    headers[k]=y & 255;
    headers[k+1]=y >> 8;
  }
  for(let x=0;x<w;x++) edge(x,0,530);
  assert.equal(crossingPlanes(w,h,headers,1),undefined);
  for(let x=0;x<w;x++)edge(x,1,620);
  const support = (x,y) => {
    for(let i=-3;i<=3;i++)edge(x+i,1,y);
  };
  support(50,632);
  assert.equal(crossingPlanes(w,h,headers,2),undefined);
  support(100,636);
  const snapshot=headers.slice();
  const planes=crossingPlanes(w,h,headers,2);
  assert.deepEqual(headers,snapshot);
  assert.deepEqual([...planes.slice(150,152)],[620,634]);
  assert.equal(planes[0],0);
  assert.equal(planes.at(-1),0);
  assert.equal(crossingPlanes(w,h,headers.slice(4*w),1),undefined);
});

const { createSkyView } = await import("../web/landscape/sky-view.js");
test("a registered river reuses the sky MRT without daytime CPU or facade readback",()=>{
  let bound="plate",reads=0,draws=0;
  const buffers=[];
  const api={
    TEXTURE_BINDING_2D:1, VIEWPORT:2, FRAMEBUFFER_COMPLETE:3,
    getParameter(k){return k===1?bound:k===2?[0,0,200,100]:null;},
    checkFramebufferStatus(){return 3;},
    drawBuffers(a){buffers.push(a.length);},
    bindTexture(t,v){bound=v;},
    readPixels(...args){reads++;args.at(-1)[3]=255;},
  };
  const gl=new Proxy(api,{get:(obj,k)=>obj[k]??(()=>{})});
  const pass=createSkyView(gl,k=>k,()=>()=>draws++,"dusk",true,true);
  const u={climate:[0,0,0,0],features:[0,1],duskState:[0],
    skyLens:[.5,60],skyCamera:[.5/Math.tan(Math.PI/6),0,0,1740/384400],
    lensWarp:[0,0],camera:[1.6,.5]};
  let now=0;
  const draw=()=>pass.update(u,{now:now+=100},false);
  draw();draw();
  assert.deepEqual(pass.view.lens,[Math.PI/3,1.6,u.skyCamera[0],0]);
  assert.equal(draws,1);
  assert.equal(reads,0);
  const restore=pass.bind();
  assert.equal(bound,"Texture");
  restore();
  assert.equal(bound,"plate");
  u.duskState[0]=1;
  draw();
  assert.equal(reads,2);
  assert.ok(pass.view.facade);
  u.duskState[0]=0;
  draw();
  assert.equal(reads,2);
  assert.equal(pass.view.facade,null);
  assert.deepEqual(buffers,[2,3,2]);
  u.climate[3]=1;
  draw();
  assert.equal(pass.bind(),undefined);
  u.climate[3]=0;
  u.features[1]=0;
  draw();
  assert.equal(draws,3);
  u.features[1]=1;
  draw();
  assert.equal(draws,4);
  assert.equal(reads,2);
});

test("the room and camera reallocate the live texture only on a backing-size change", async () => {
  const { liveFrame } = await import("../web/landscape/photo-surfaces/coverage.js");
  const image = {};
  const events = [];
  const upload = liveFrame({
    image, dispose() { events.push("dispose"); },
    set needsUpdate(value) { if (value) events.push("upload"); },
  });
  for (const [width, height, resize] of [
    [3802,1860,true], [3576,1670,true], [1920,1686,true], [1920,1686,false],
    [1920,1600,true], [3202,1600,true], [3802,1860,true],
  ]) {
    Object.assign(image, {width, height});
    const first = events.length === 0;
    const start = events.length;
    assert.equal(upload(), resize);
    assert.deepEqual(events.slice(start), resize && !first ? ["dispose","upload"] : ["upload"]);
  }
});

test("bounded startup queues both dusk observations and preserves the full aperture", () => {
  let ready=false, reads=0, flushes=0;
  const modes=[], gl=new Proxy({
    VIEWPORT:1, FRAMEBUFFER_COMPLETE:2, TIMEOUT_EXPIRED:3, WAIT_FAILED:4,
    getParameter(k){return k===1 ? [0,0,1280,720] : null;},
    checkFramebufferStatus:()=>2, isContextLost:()=>false,
    flush(){flushes++;},
    readPixels(...a){assert.equal(typeof a.at(-1),"number");reads++;},
    fenceSync:()=>({}), clientWaitSync:()=>ready?5:3,
    getBufferSubData(target,offset,data){data[3]=data[data.length/2+3]=255;},
  },{get:(o,k)=>o[k]??(()=>{})});
  const sample=createSkyView(gl,k=>k,()=>u=>modes.push(u.directSky),true,true,true,[],true);
  const u={climate:[0,0,0,0],features:[0,1],skyLens:[.5,60],skyCamera:[1],camera:[1,.5],duskState:[1]};
  assert.equal(sample.update(u,{now:0},true),false);
  assert.equal(sample.view.pending(),true);
  assert.deepEqual([reads,flushes,sample.view.version],[2,1,0]);
  ready=true;
  assert.equal(sample.view.pending(),false);
  assert.equal(sample.view.pending,undefined);
  assert.equal(sample.view.version,1);
  sample.drawSky(u);
  assert.deepEqual(modes,[0,2,3,1]);
});

test("a busy transfer never stalls stable sky rendering or survives a relight", () => {
  let complete = false, sync = 0, queued = 0, collected = 0, retired = 0, drawn = 0;
  const dispose = [];
  const gl = new Proxy({
    VIEWPORT: 1, FRAMEBUFFER_COMPLETE: 2, TIMEOUT_EXPIRED: 3,
    getParameter(k) { return k === 1 ? [0, 0, 50, 50] : null; },
    checkFramebufferStatus() { return 2; },
    readPixels(...args) {
      if (args.at(-1) === 0) queued++;
      else { sync++; args.at(-1)[3] = 255; }
    },
    fenceSync: () => ({}),
    clientWaitSync: () => complete ? 4 : 3,
    getBufferSubData(target, offset, data) { collected++; data[3] = 255; },
    deleteSync() { retired++; },
  }, { get: (obj, key) => obj[key] ?? (() => {}) });
  const sample = createSkyView(gl, k => k, () => () => drawn++, true, false, true, dispose);
  const u = { climate: [0,0,0,0], features: [0,1], skyLens: [.5,60], skyCamera: [1], camera: [1,.5] };
  const update = (now, relight = false) => sample.update(u, { now }, relight);
  update(0); update(500); sample.collect(); update(1100);
  assert.deepEqual([drawn, sync, queued, collected, sample.view.version], [3,1,1,0,1]);
  complete = true; sample.collect();
  assert.deepEqual([collected, retired, sample.view.version], [1,1,2]);
  update(3200); update(3201, true); sample.collect();
  assert.deepEqual([retired, sync, collected], [2,2,1]);
  update(5400); dispose.forEach(fn => fn()); sample.collect();
  assert.equal(retired, 3);
  assert.equal(collected, 1);
});

test("steady twilight transfers sky and facade together and cancels on a day boundary", () => {
  const dispose = [], queued = [], collected = [];
  let attachment=0, retired=0;
  const gl = new Proxy({
    VIEWPORT:1, FRAMEBUFFER_COMPLETE:2, TIMEOUT_EXPIRED:3,
    COLOR_ATTACHMENT0:0, COLOR_ATTACHMENT2:2,
    getParameter(k){ return k===1 ? [0,0,50,50] : null; },
    checkFramebufferStatus(){return 2;},
    readBuffer(slot){attachment=slot;},
    readPixels(...args) {
      const dst=args.at(-1);
      if(typeof dst==="number") queued.push([attachment,dst]);
      else dst[3]=255;
    },
    fenceSync:()=>({}), clientWaitSync:()=>4,
    getBufferSubData(target, offset, bytes){
      collected.push([offset,bytes.length]);
      bytes[3]=255;
      bytes[bytes.length/2+3]=255;
      bytes[bytes.length/2]=89;
    },
    deleteSync(){retired++;},
  },{get:(obj,key)=>obj[key]??(()=>{})});
  const sample=createSkyView(gl,k=>k,()=>()=>{},true,true,true,dispose);
  const u={climate:[0,0,0,0],features:[0,1],skyLens:[.5,60],skyCamera:[1],camera:[1,.5],duskState:[.8]};
  sample.update(u,{now:0},true);
  sample.update(u,{now:520},false);
  const n=sample.view.data.byteLength;
  assert.deepEqual(queued,[[0,0],[2,n]]);
  assert.equal(attachment,0);
  assert.equal(sample.view.version,1);
  sample.collect();
  assert.deepEqual(collected,[[0,n*2]]);
  assert.equal(sample.view.version,2);
  assert.equal(sample.view.facade.data[0],89);
  sample.update(u,{now:3000},false);
  u.duskState[0]=0;
  sample.update(u,{now:3001},false);
  sample.collect();
  assert.equal(retired,2);
  assert.equal(sample.view.facade,null);
  assert.deepEqual(collected,[[0,n*2]]);
});

test("window readback follows the latest complete optical frame without accumulating fences", () => {
  let seq=0, completed=0, read=0;
  const retired=[];
  const gl = new Proxy({
    VIEWPORT: 1, FRAMEBUFFER_COMPLETE: 2, TIMEOUT_EXPIRED: 3, WAIT_FAILED: 4,
    getParameter(k) { return k===1 ? [0,0,50,50] : null; },
    checkFramebufferStatus() { return 2; },
    isContextLost:()=>false,
    readPixels(...args) { if(typeof args.at(-1)!=="number")args.at(-1)[3]=255; },
    fenceSync:()=>++seq, deleteSync:id=>retired.push(id),
    clientWaitSync(id,flags,time) {
      assert.equal(flags,0); assert.equal(time,0);
      return id<=completed?5:3;
    },
    getBufferSubData(target, offset, bytes){read++; bytes[3]=255;},
  }, {get:(obj,key)=>obj[key]??(()=>{})});
  const sample=createSkyView(gl,k=>k,()=>()=>{},true,false,true,[]);
  const u={climate:[0,0,0,0], features:[0,1], skyLens:[.5,60],skyCamera:[1], camera:[1,.5]};
  sample.update(u,{now:0},true);
  assert.equal(sample.approaching(150),false);
  assert.equal(sample.approaching(400),true);
  sample.update(u,{now:500},false);
  assert.equal(sample.approaching(550),false);
  sample.submitted();
  sample.submitted();
  assert.deepEqual(retired,[2]);
  completed=2;
  sample.collect();
  assert.equal(read,0);
  const start=performance.now()+80;
  assert.equal(sample.ready(start),false);
  sample.submitted();
  assert.equal(seq,4);
  completed=3;
  assert.equal(sample.ready(start+2),false);
  completed=4;
  assert.equal(sample.ready(start+3),true);
  sample.collect();
  sample.collect();
  assert.equal(read,1);
  assert.equal(sample.view.version,2);
  assert.deepEqual(retired.sort(),[1,2,3,4]);
});

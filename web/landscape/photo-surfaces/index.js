// Optional, host-owned pass, after the landscape and before foreground weather.
// Three.js r186 owns the BRDF, sheen, refraction, GGX environment filter and
// reflected camera. The adapter only registers the photo, surface attributes,
// environment sources and coverage against the existing view.
import {
  readContext,
  opticalInputs,
  skyProbe,
  roomLighting,
} from "./context.js";
import { surfaceRatios, frameOptics, packViewZones, fitWaterPlane } from "./segment.js";
import { patch, projected, transmissionPlate } from "./projection.js";
import aerialShader from "../photo-aerial.glsl?raw";
export { incidentBrdf } from "./incident.js";
import { incidentMaterial } from "./incident.js";
import { readGrade, displayGrade } from "./grade.js";
import { roomLight, patchWhite, seatRoughness } from "./interior.js";
import { linearDisplay, opticalTransfer } from "./display.js";
import { windowField } from "./portal.js";
import * as T from "three";
import { floorFinish } from "./floor.js";
import { features, materialTiles, liveFrame, receiverInset } from "./coverage.js";
import { parallelCoverage } from "../mapPixels.js";
import { checkBytes, samePhoto } from "./attachment.js";

import { roles, unit, checkGeometry, surfaceBinding } from "../../../sky/surface-contract.js";
export {checkGeometry};
// Keep screen registration even with a tilted pane. World positions used
// for projection and volume traversal are actual ray-plane intersections.
export function projectPane(geometry, distance, axis) {
  const plane = new T.Plane().setFromNormalAndCoplanarPoint(
    axis,
    new T.Vector3(0, 0, -distance),
  );
  const ray = new T.Ray(),
    point = new T.Vector3(),
    v = geometry.attributes.position;
  if (axis.z <= 0) throw Error("Window must face camera");
  for (let i = 0; i < v.count; i++) {
    ray.direction.fromBufferAttribute(v, i);
    ray.direction.z -= distance;
    ray.direction.normalize();
    if (
      !ray.intersectPlane(plane, point) ||
      !Number.isFinite(point.z) ||
      point.z >= 0
    )
      throw Error("Invalid window projection");
    v.setXYZ(i, point.x, point.y, point.z + distance);
  }
  v.needsUpdate = true;
  geometry.computeBoundingBox();
  return geometry.boundingBox.clone().translate(new T.Vector3(0, 0, -distance));
}
function numeric(bytes, w, h) {
  const t = new T.DataTexture(bytes, w, h);
  t.flipY = true;
  t.colorSpace = T.NoColorSpace;
  t.magFilter = t.minFilter = T.LinearFilter;
  t.needsUpdate = true;
  return t;
}
const slot = (value) => ({ value });
export async function createPhotoSurfaces({
  map,
  spec,
  load,
  attachment,
  world,
  grade,
  binding,
  budget,
  signal,
  components = features,
  shared = false,
}) {
  if (
    !Array.isArray(components) ||
    components.some((k) => !features.includes(k))
  )
    throw Error("Invalid optical components");
  samePhoto(map, spec);
  if (
    spec.version !== 1 ||
    spec.calibration?.kind !== "daylight-proxy" ||
    (map.seasonId && !surfaceBinding(binding, map, spec))
  )
    throw Error("Incompatible lighting reference");
  checkGeometry(spec.geometry);
  const { sky, skylineV1 } = spec.calibration;
  if (skylineV1 !== undefined &&
      (!sky || !spec.calibration.ratios || typeof skylineV1 !== "string" ||
       skylineV1 !== map.resources.maps?.albedo?.hash))
    throw Error("Unregistered skyline albedo");
  if (
    sky &&
    (!unit(sky.beam, 0, 2) ||
      ![sky.input, sky.target, sky.scale].every(
        (r) =>
          Array.isArray(r) && r.length === 3 && r.every((n) => unit(n, 0, 2)),
      ))
  )
    throw Error("Invalid sky statistics");

  const { width: w, height: h, geometry: g } = spec,
    lens = map.resources.camera;
  // Bound concurrent decodes without dropping or downscaling a signed
  // input. Keep the original role order, independent of completion order.
  const arrays = [];
  const batch = Math.max(1, Math.min(roles.length, budget?.parallel ?? roles.length));
  const packed = map.manifest.capabilities.sky && batch > 1 ? {} : null;
  let tiles, sources, grading, Reflector;
  // Optics and plane determine receivers. Where available, include zones
  // in the same worker job to compute the floor visibility in parallel.
  async function plates(from, end) {
    let cursor = from;
    await Promise.all(Array.from({ length: Math.min(batch, end - from) }, async () => {
      while (cursor < end) {
        signal?.throwIfAborted();
        const i = cursor++, role = roles[i];
        const data = await load("plates/" + role + ".bin");
        if (data.byteLength !== w * h * 4)
          throw Error("Invalid optical plane dimensions");
        await checkBytes(data, spec.files[role]);
        arrays[i] = data;
      }
    }));
  }
  async function loadReceivers() {
    const limit = packed && g.floor.coat > 0 && batch >= 3 ? 3 : 2;
    await plates(0, limit);
    signal?.throwIfAborted();
    const masks = components === features
      ? await parallelCoverage(arrays[0], arrays[1], w, h, g.floor, signal, packed, arrays[2]) : undefined;
    tiles = components === features ? materialTiles(arrays[0], arrays[1], w, g.floor, masks) : null;
    if (tiles) components = tiles([0, 0, 1, 1]);
    const context = async () => { sources = await readContext(spec, load, lens, components); };
    const reflector = async () => {
      if (components.includes("reflection"))
        Reflector = (await import("three/addons/objects/Reflector.js")).Reflector;
    };
    if (batch === 1) {
      await plates(limit, roles.length);
      await context();
      await reflector();
    } else await Promise.all([plates(limit, roles.length), context(), reflector()]);
  }
  const loadGrade = async () => { grading = await readGrade(map, grade, load); };
  if (batch === 1) {
    await loadReceivers();
    await loadGrade();
  } else await Promise.all([loadReceivers(), loadGrade()]);
  signal?.throwIfAborted();
  const renderer = new T.WebGLRenderer({
    ...(shared ? { canvas: world, context: world.getContext("webgl2") } : {}),
    alpha: false,
    antialias: false,
    powerPreference: "high-performance",
  });
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    throw Error(
      [
        gl.getProgramInfoLog(program),
        gl.getShaderInfoLog(vertex),
        gl.getShaderInfoLog(fragment),
      ].join("\n"),
    );
  };
  const canvas = renderer.domElement;
  canvas.dataset.pass = "physical-surfaces";
  canvas.style.pointerEvents = "none";
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.NoToneMapping;
  // Only the optical residual is filtered. The plate and output stay at native resolution.
  let compact = !!budget?.compact;
  renderer.transmissionResolutionScale = compact ? .33 : .5;
  if (Math.max(w, h) > renderer.capabilities.maxTextureSize)
    throw Error("Unsupported surface dimensions");
  const sunlight=components.includes("facade") && map.manifest.capabilities.sky
    ? incidentMaterial(arrays[1],arrays[0],arrays[2],w,h,g.facade.ior,packed?.facade)
    : null;
  if (packed) packed.facade = null;
  const numericMaps = arrays.map((buf) => numeric(buf, w, h));
  const ratios=surfaceRatios(spec.calibration.ratios, sky?.beam, skylineV1 !== undefined);
  const gl = renderer.getContext();
  const transfer = shared ? opticalTransfer(renderer, gl) : null;
  const live = shared ? transfer.texture : new T.CanvasTexture(world);
  live.colorSpace = T.SRGBColorSpace;
  live.minFilter = T.LinearMipmapLinearFilter;
  const upload = shared ? transfer.update : liveFrame(live);
  const [optics, plane, zones, gain] = numericMaps;
  const u = {
    uFogFrame: slot(new T.Vector4()),
    uAir: slot(new T.Vector4(0,0,0,0)),
    uIncidentPass: slot(false),
    uSolarResponse: slot(0),
    uOpticalLens: slot(new T.Vector4(lens.fov*Math.PI/180,w/h,lens.horizon,0)),
    uSize: slot(new T.Vector2(w, h)),
    uMatch: slot(0),
    uWaterPass: slot(attachment ? 1 : 0),
    skyMean: slot(new T.Vector3(...(sky?.input || []))),
    skyTarget: slot(new T.Vector3(...(sky?.target || []))),
    skyScale: slot(new T.Vector3(...(sky?.scale || [1, 1, 1]))),
    uScene: slot(live),
    uKind: slot(optics),
    uClothBounds: slot(new T.Vector4(...(tiles?.furnishing ?? [0,0,1,1]))),
    uAxis: slot(plane),
    uReceiver: slot(new T.Vector3(0, 1, 0)),
    uZone: slot(zones),
    uGain: slot(gain),
    uCrop: slot(new T.Vector4(0, 0, 1, 1)),
    uOpening: slot(new T.Vector4(...g.window)),
    uDay: slot(1),
    uPane: slot(new T.Vector3(...g.glazing.normal)),
    // Optical path followed by the two radiance lobes of the aperture.
    // Matrices upload column-major to GLSL. Missing probes stay dark.
    uWetGeometry: slot(new T.Matrix3().fromArray([
      g.glazing.distance, g.glazing.thickness, g.glazing.ior,
      0, 0, 0, 0, 0, 0,
    ])),
    uInterior: slot(null),
    uDielectric: slot(
      new T.Vector2(
        ((g.glazing.ior - 1) / (g.glazing.ior + 1)) ** 2,
        g.glazing.roughness,
      ),
    ),
    uFloor: slot(new T.Vector3(...g.floor.normal)),
  };
  if (sources.room) {
    u.uRoomBounce = slot(null);
    u.uBounceActive = slot(false);
  }
  const context = opticalInputs(
    sources,
    u,
    numericMaps,
    map.manifest.capabilities.sky,
    components.includes("facade"),
  );
  if (spec.calibration.guide && spec.calibration.guide !== "static-sqrt-y-v1")
    throw Error("Incompatible registered guide");
  const look = displayGrade(grading, numericMaps);
  let presentation;
  const fovX = (lens.fov * Math.PI) / 180,
    half = Math.tan(fovX / 2);
  const fovY = (2 * Math.atan((half * h) / w) * 180) / Math.PI;
  const camera = new T.PerspectiveCamera(
    fovY,
    w / h,
    0.02,
    Math.max(1000, g.facade.distance * 2),
  );
  const scene = new T.Scene(),
    geos = [],
    mats = [],
    probes = [];
  const exteriorNeeded = components.some(k => ["facade","fabric","textile","coat"].includes(k));
  const interiorNeeded = components.includes("glazing") || !!sources.behind;
  const pmrem = exteriorNeeded || interiorNeeded ? new T.PMREMGenerator(renderer) : null;
  let probeSize = compact ? 64 : 128;
  const day = new T.DirectionalLight(0xffffff, 1);
  scene.add(day);
  const distance = g.glazing.distance;
  const windowWidth = 2 * distance * half,
    windowHeight = (windowWidth * h) / w;
  const field=windowField(u,sources.room,g,windowWidth,windowHeight,arrays[0],w,h);
  const electric=roomLight(u,field,g,spec.calibration.guide);
  if (electric) {
    const { uRoomMeter, uLampOutput, uLampWhite, uReturnAlbedo } = electric.lamps;
    Object.assign(u, { uRoomMeter, uLampOutput, uLampWhite, uReturnAlbedo });
  }
  const display = linearDisplay(
    renderer,
    u,
    Boolean(spec.calibration.guide),
    look,
    electric?.lamps,
  );
  const [left, top, right, bottom] = g.window;
  u.roomMin = slot(
    new T.Vector3(
      (left - 0.5) * windowWidth,
      (0.5 - g.floor.line) * windowHeight,
      -distance,
    ),
  );
  u.roomMax = slot(
    new T.Vector3(
      (right - 0.5) * windowWidth,
      (0.5 - top) * windowHeight,
      distance,
    ),
  );
  function sheet(material, d, order) {
    const grid = tiles?.mesh(material.customProgramCacheKey());
    const geo = new T.PlaneGeometry(2 * half * d, (2 * half * d * h) / w, grid?.cols, grid?.rows);
    if (grid) geo.setIndex(grid.indices);
    geos.push(geo);
    mats.push(material);
    const m = new T.Mesh(geo, material);
    m.visible =
      material === base ||
      components.includes(material.customProgramCacheKey());
    m.position.z = -d;
    m.renderOrder = order;
    scene.add(m);
    return m;
  }
  const transparent = {
    depthWrite: false,
    depthTest: false,
    transparent: true,
  };
  const base = projected(
    new T.MeshBasicMaterial({ map: live, depthWrite: false }),
    "exposure",
    u,
    "1.",
  );
  const substrate = sheet(base, distance * 1.01, 0);
  // Probe walls are reconstructed only from registered portions of the live
  // frame. No panorama, baked highlight or unrelated HDR room is injected.
  function probe(boxes) {
    const stage = new T.Scene();
    const walls = boxes.map((box) => {
      const mat = new T.MeshBasicMaterial({ side: T.BackSide, map: live });
      mats.push(mat);
      return mat;
    });
    const geo = new T.BoxGeometry(2, 2, 2);
    geos.push(geo);
    const mesh = new T.Mesh(geo, walls);
    stage.add(mesh);
    return { stage, geo, boxes };
  }
  const exterior = exteriorNeeded && probe([g.sky, g.sky, g.sky, g.window, g.sky, g.sky]);
  const wantsSky = context.usesSky || context.duskOnly;
  const updateSkyProbe = wantsSky && skyProbe(exterior.stage, u);
  const facadeShell = sunlight && wantsSky
    ? probe([g.sky, g.sky, g.sky, g.window, g.sky, g.sky]) : null;
  const updateFacadeProbe = facadeShell && skyProbe(facadeShell.stage,u,true);
  // Use the actual side/ceiling/floor observations. The back wall is
  // unobserved: retain only indirect diffuse colour without projected detail.
  const interior = interiorNeeded && probe([
    right < 1 ? [1, top, right, bottom] : g.ceiling,
    left > 0 ? [left, top, 0, bottom] : g.ceiling,
    g.ceiling,
    g.roomFloor,
    g.ceiling,
    g.window,
  ]);

  if (interior) {
    const back = interior.stage.children[0].material[4];
    // Without a registered receiver, fall back to indirect room colour.
    // Keep the mip footprint inside that region rather than averaging the sky.
    const height = g.ceiling[3] - g.ceiling[1];
    back.onBeforeCompile = (shader) =>
      patch(
        shader,
        "#include <map_fragment>",
        "diffuseColor *= textureLod(map,vMapUv,log2(max(1.,float(textureSize(map,0).y)*" +
          height.toFixed(8) +
          "*.5)));",
      );
  }
  function bake({ stage, geo, boxes }, crop, old) {
    const attr = geo.attributes.uv;
    boxes.forEach(([l, t, r, b], i) => {
      const x = (v) => (v - crop[0]) / crop[2],
        y = (v) => 1 - (v - crop[1]) / crop[3];
      attr.setXY(i * 4, x(l), y(t));
      attr.setXY(i * 4 + 1, x(r), y(t));
      attr.setXY(i * 4 + 2, x(l), y(b));
      attr.setXY(i * 4 + 3, x(r), y(b));
    });
    attr.needsUpdate = true;
    const isReceiver = sources.return && stage === interior.stage;
    const far = isReceiver ? Math.max(10, u.roomMax.value.length() + u.roomMin.value.length()) : 10;
    const tex = pmrem.fromScene(stage, 0, 0.1, far, {
      size: probeSize,
      renderTarget: old,
    });
    if (old && old !== tex) old.dispose();
    return tex;
  }
  // Facade normals are in camera space, independent of the foreground pane.
  const facade = components.includes("facade") && projected(
    new T.MeshPhysicalMaterial({
      ...transparent,
      ior: g.facade.ior,
      transmission: 1,
      thickness: g.facade.thickness,

      roughness: 0.25,
    }),
    "facade",
    u,
    "kind.r*axis.a",
    "vec2 xy=2.*axis.rg-1.;normal=normalize(vec3(xy,sqrt(max(.0001,1.-dot(xy,xy)))));",
  );
  if (facade) sheet(facade, g.facade.distance, 1);
  const glass = components.includes("glazing") && projected(
    new T.MeshPhysicalMaterial({
      ...transparent,
      transmission: 1,
      thickness: g.glazing.thickness,
      ior: g.glazing.ior,
      roughness: g.glazing.roughness,
    }),
    "glazing",
    u,
    "axis.a",
    "normal=normalize(uPane);",
  );
  const paneMesh = glass && sheet(glass, distance, 2);
  const transmission = shared && (facade || glass)
    ? transmissionPlate(renderer, substrate, [facade, glass].filter(Boolean)) : null;
  const paneBounds = paneMesh && projectPane(paneMesh.geometry, distance, u.uPane.value);
  // The corrected probe must enclose the whole inclined surface,
  // including corners farther from the camera than its principal point.
  if (paneBounds) u.roomMin.value.z = Math.min(u.roomMin.value.z, paneBounds.min.z);
  const extent = new T.Vector3()
    .subVectors(u.roomMax.value, u.roomMin.value)
    .multiplyScalar(0.5);
  const centre = new T.Vector3()
    .addVectors(u.roomMax.value, u.roomMin.value)
    .multiplyScalar(0.5);
  if (interior) interior.geo.scale(...extent.toArray()).translate(...centre.toArray());
  const room = sources.room && roomLighting({
    input: sources.room,
    response: sources.return, uniforms: u,
    furnishing:arrays[0],width:w,height:h,
    stage: interior.stage,
    materials: mats,
    resources: numericMaps,
    g,
    windowWidth,
    windowHeight,
  });
  if(room) u.uWindowVis=slot(room.aperture);
  const bounce = room && { ...interior, stage: room.receiver };
  // Fabric transmits diffuse window light through a registered weave.
  // No geometric detail is claimed behind an opaque photographic occluder.
  const fabric = components.includes("fabric") && projected(
    new T.MeshPhysicalMaterial({
      ...transparent,
      roughness: g.weave.roughness,
      color: g.weave.tint ?? 0xffd3a2,
      sheen: g.weave.sheen,
      sheenRoughness: g.weave.roughness,
      sheenColor: g.weave.sheenColor ?? 0xfff3dc,
      metalness: 0,
      opacity: 1,
    }),
    "fabric",
    u,
    "kind.g",
  );
  if (fabric) sheet(fabric, distance * 0.98, 5);
  const soft = components.includes("textile") && projected(
    new T.MeshPhysicalMaterial({
      ...transparent,
      roughness: g.weave.roughness,
      color: 0x000000,
      sheen: g.weave.sheen,
      sheenColor: g.weave.textileColor ?? 0xffcaa1,
      sheenRoughness: seatRoughness,
      blending: T.AdditiveBlending,
      opacity: 0.025,
    }),
    "textile",
    u,
    "kind.a",
  );
  if (soft) sheet(soft, distance * 0.7, 6);
  const varnish = components.includes("coat") && projected(
    new T.MeshPhysicalMaterial({
      ...transparent,
      roughness: g.floor.roughness,
      color: 0x000000,
      clearcoat: g.floor.coat,
      clearcoatRoughness: g.floor.roughness,
      blending: T.AdditiveBlending,
      opacity: 0.038,
    }),
    "coat",
    u,
    "kind.b",
    "normal=normalize(uFloor);",
  );

  // The official Reflector reflected camera clips the plane at its support
  // and renders only the live photographic window. Its projected highlights
  // are restricted to the measured wood, including gaps behind furniture.
  const mirrorGeo = (varnish || Reflector) && new T.PlaneGeometry(5 * windowWidth, 4 * distance);
  if (mirrorGeo) geos.push(mirrorGeo);
  function placeFloor(mesh, order) {
    mesh.position.set(0, (0.5 - g.floor.line) * windowHeight, -distance);
    mesh.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), u.uFloor.value);
    mesh.renderOrder = order;
    scene.add(mesh);
  }
  if (varnish) {
    placeFloor(new T.Mesh(mirrorGeo, varnish), 4);
    mats.push(varnish);
  }
  const mirror = Reflector && new Reflector(mirrorGeo, {
    textureWidth: Math.ceil(w / (compact ? 3 : 2)),
    textureHeight: Math.ceil(h / (compact ? 3 : 2)),
    multisample: 0,
    color: 0xbcbcbc,
  });
  let reuseMirror = false, mirrorTime = -Infinity;
  if (mirror) {
    const mirrorTexture = mirror.getRenderTarget().texture;
    mirrorTexture.generateMipmaps = true;
    mirrorTexture.minFilter = T.LinearMipmapLinearFilter;
    const mirrorMaterial = mirror.material;
    // As for Three IBL, filter specular radiance, not photographed wood.
    mirrorMaterial.uniforms.uRoughness = slot(g.floor.roughness);
    mirrorMaterial.fragmentShader =
      "uniform float uRoughness;\n" +
      mirrorMaterial.fragmentShader.replace(
        "texture2DProj( tDiffuse, vUv )",
        "textureLod(tDiffuse, vUv.xy/vUv.w, uRoughness * log2(float(textureSize(tDiffuse,0).y)))",
      );
    Object.assign(mirrorMaterial, transparent);
    mirrorMaterial.uniforms.uKind = u.uKind;
    mirrorMaterial.uniforms.uSize = u.uSize;
    mirrorMaterial.uniforms.uCrop = u.uCrop;
    mirrorMaterial.uniforms.uWeight = slot(g.floor.coat);
    mirrorMaterial.fragmentShader =
      "uniform sampler2D uKind; uniform vec2 uSize; uniform float uWeight; uniform vec4 uCrop;\n" +
      mirrorMaterial.fragmentShader.replace(
        "#include <colorspace_fragment>",
        `#include <colorspace_fragment>
       vec2 st=gl_FragCoord.xy/uSize;
       vec2 samplePoint=vec2(uCrop.x,1.-uCrop.y-uCrop.w)+st*uCrop.zw;
       gl_FragColor.a=texture2D(uKind,samplePoint).b*uWeight;`,
      );
    mirror.visible = components.includes("reflection");
    placeFloor(mirror, 3);
    const orig = mirror.onBeforeRender;
    mirror.onBeforeRender = function (...args) {
      if (reuseMirror) return;
      const hidden = scene.children.filter(
        (m) => m.isMesh && m !== mirror && m.material !== base && m.visible,
      );
      hidden.forEach((m) => (m.visible = false));
      try {
        orig.apply(this, args);
      } finally {
        hidden.forEach((m) => (m.visible = true));
      }
    };
  }
  const finish = sources.room && varnish && g.floor.coat > 0
    ? floorFinish({
        varnish, mirror, u, arrays, w, h, packed: packed?.floor,
        wall: new T.Vector3(windowWidth, windowHeight, distance),
        resources: numericMaps,
      })
    : null;
  if (packed) packed.floor = null;
  if (budget?.bounded && shared && pmrem && renderer.extensions.has("KHR_parallel_shader_compile")) {
    // Submit the physical materials while landscape data is still staging.
    // Their program keys depend on the cube-UV height, not its texels.
    // The descriptor is never uploaded or sampled. The first bake supplies
    // the actual illumination before any of these receivers are drawn.
    const layout = new T.Texture({ height: 4 * probeSize }, T.CubeUVReflectionMapping);
    const lit = [facade, glass, fabric, varnish, soft].filter(Boolean);
    try {
      for (const material of lit) material.envMap = layout;
      display.precompile(scene, camera);
      // Three's public cubemap warm-up only links the input conversion.
      // Queue the actual convolution with the other KHR links on versions
      // exposing the GGX pass. Keep the normal lazy path on other releases.
      if (typeof pmrem._setSize === "function" && typeof pmrem._allocateTargets === "function" &&
          typeof pmrem._compileMaterial === "function" && "_ggxMaterial" in pmrem) {
        pmrem._setSize(probeSize);
        const scratch = pmrem._allocateTargets();
        try {
          const ggx = pmrem._ggxMaterial;
          if (compact && ggx?.defines?.GGX_SAMPLES) {
            // These 64px probes drive only broad secondary reflections.
            // Normalisation and the low-discrepancy sequence use this same count.
            ggx.defines.GGX_SAMPLES = Math.min(96, ggx.defines.GGX_SAMPLES);
            pmrem._compileMaterial(ggx);
          }
        } finally { scratch.dispose(); }
      }
    } finally {
      for (const material of lit) material.envMap = null;
      layout.dispose();
    }
  }
  const drawn = new Set(), receivers = new Map();
  let visible = components;
  for (const mesh of scene.children.filter((x) => x.isMesh)) {
    const name =
      mesh === mirror ? "reflection" : mesh.material.customProgramCacheKey();
    if (tiles && mesh.material !== base) receivers.set(name, mesh);
    const previous = mesh.onAfterRender;
    mesh.onAfterRender = function (...args) {
      previous?.apply(this, args);
      if (args[2] === camera) drawn.add(name);
    };
  }
  // Read the selected columns directly from the original CPU arrays. The
  // Three.js textures have immutable storage; retire it before resizing.
  let invalidateColumns = false;
  function invalidateUpload() {
    invalidateColumns = true;
  }
  canvas.addEventListener("webglcontextrestored", invalidateUpload);
  function setReceiverColumns(inset) {
    const width = w - inset * 2;
    const rebind = invalidateColumns && inset > 0;
    invalidateColumns = false;
    if (width === plane.image.width && !rebind) return;
    const { state } = renderer;
    const stride = state.getParameter(gl.UNPACK_ROW_LENGTH);
    const skip = state.getParameter(gl.UNPACK_SKIP_PIXELS);
    try {
      state.pixelStorei(gl.UNPACK_ROW_LENGTH, w);
      state.pixelStorei(gl.UNPACK_SKIP_PIXELS, inset);
      for (const texture of [plane, zones]) {
        texture.dispose();
        texture.image.width = width;
        texture.needsUpdate = true;
        renderer.initTexture(texture);
      }
      u.uReceiver.value.set(inset, w / width, inset / width);
    } finally {
      state.pixelStorei(gl.UNPACK_SKIP_PIXELS, skip);
      state.pixelStorei(gl.UNPACK_ROW_LENGTH, stride);
    }
  }
  let nextProbe = 0,
    last = -Infinity,
    views = 0,
    count = 0,
    stamp = "",
    lastTime;
  function draw(source, active, state) {
    if (!shared) return paintSurface(source, active, state);
    transfer.start();
    try {
      const frame = paintSurface(source, active, state);
      if (count === 1 && gl.getError() !== gl.NO_ERROR) throw Error("Shared optics unavailable");
      return frame;
    }
    finally { transfer.end(); }
  }
  function paintSurface(source, active, state) {
    samePhoto(active, spec);
    if (source !== world || gl.isContextLost())
      throw Error("Surface input unavailable");
    const { crop, light, rise, angle, cover, mist, time } = state;
    // Resizing only on a tier transition keeps the original plate and GL
    // context. Discard the old probe schedule so all receivers agree.
    if (compact !== !!state.compact) {
      compact = !!state.compact;
      probeSize = compact ? 64 : 128;
      renderer.transmissionResolutionScale = compact ? .33 : .5;
      const divisor = compact ? 3 : 2;
      mirror?.getRenderTarget().setSize(Math.ceil(w / divisor), Math.ceil(h / divisor));
      nextProbe = 0;
      stamp = "";
      last = mirrorTime = -Infinity;
    }
    if (canvas.width !== source.width || canvas.height !== source.height)
      renderer.setSize(source.width, source.height, false);
    u.uSize.value.set(canvas.width, canvas.height);
    camera.setViewOffset(
      w,
      h,
      w * crop[0],
      h * crop[1],
      w * crop[2],
      h * crop[3],
    );
    const cropChanged = crop.some((v, i) => v !== u.uCrop.value.getComponent(i));
    // Cull only direct receivers. The base, room probes and incoming light
    // still participate in visible shading even when their source is offscreen.
    if (tiles && (invalidateColumns || cropChanged)) {
      visible = tiles(crop);
      setReceiverColumns(receiverInset(w, crop, g.floor.normal, visible.includes("fabric")));
      for (const [name, mesh] of receivers) mesh.visible = visible.includes(name);
    }
    u.uCrop.value.fromArray(crop);
    u.uDay.value = light.sceneLight[0];
    u.uMatch.value = sky?.beam
      ? u.uDay.value * Math.min(1, light.sceneLight[1] / sky.beam)
      : 0;
    const sameExposure = state.cacheOptics && state.sameLight && !cropChanged &&
      stamp && time > lastTime && transfer?.reference;
    const resized = sameExposure ? transfer.update(true) : upload();
    if (resized || cropChanged) stamp = "";
    // A native linear plate can be paired with a snapshot of the same
    // exterior. Between lighting updates only water and traffic move.
    // Never carry the residual across camera changes, edits or seeks.
    const cache = !!(state.cacheOptics && stamp && time > lastTime);
    const pane = paneBounds ? state.pane : null;
    const weight = T.MathUtils.clamp(1 - mist, 0, 1);
    if (cache && state.sameLight && transfer?.reference) {
      presentation = display.render(scene, camera, weight, state.cityField, pane, transfer.reference);
      lastTime = time;
      count++;
      return;
    }
    transfer?.capture(cache);
    // During steady playback keep the full-resolution direct view. The rough
    // floor and diffuse probes can reuse their last capture between updates.
    const paced = state.adaptiveWindow && stamp && time > lastTime;
    reuseMirror = paced && time - mirrorTime < .1;
    if (!reuseMirror) mirrorTime = time;
    day.position.set(
      Math.sin(angle) * Math.cos(rise),
      Math.sin(rise),
      -Math.cos(angle) * Math.cos(rise),
    );
    // The room receives the beam only through the measured opening.
    // Cloud transmission is already in the light packet. Keep indirect
    // skylight and out-of-frame outdoor illumination independent of it.
    let indoor=light;
    if(u.uIncidentPass.value && room){
      const sceneLight=light.sceneLight.slice();
      sceneLight[1]*=sunlight.roomBeam;
      indoor={...light,sceneLight,sunTint:sunlight.sunColour};
    }
    day.color.fromArray(indoor.sunTint);
    day.intensity =
      rise > 0
        ? Math.PI * indoor.sceneLight[1] * (spec.context ? 1 : 1 - cover)
        : 0;
    const white=field && Number.isFinite(state.climate?.sun?.alt) &&
      Number.isFinite(light.sceneLight[3]) && !(light.localEmitter?.[3]>0)
      ? patchWhite(state.climate,light,state.skyView?.lightCurve) : undefined;
    const ambient=field?.update(state.skyView,indoor,day.position,cover,state.cityField,white,light.sceneLight[1]);
    if (state.pane) {
      const aperture = field?.meter();
      const packet = u.uWetGeometry.value.elements;
      for (let side = 0; side < 2; side++) {
        const flux = state.cityField?.flux?.[side];
        const offset = 3 + 3 * side;
        if (aperture) aperture[side].toArray(packet, offset);
        else packet.fill(0, offset, offset + 3);
        if (flux) for (let i = 0; i < 3; i++) packet[offset + i] += flux[i] / Math.PI;
      }
    }
    electric?.update(state,white);
    if (room) u.uBounceActive.value = room.update(day.position, indoor,ambient);
    // The finite solar radius controls the last fraction of direct
    // illumination; leave the original twilight receiver intact at night.
    u.uSolarResponse.value = u.uIncidentPass.value
      ? T.MathUtils.smoothstep(rise, 0, 0.004675)
      : 0;
    look?.update(light);
    context.update(state.skyView);
    if(state.skyView?.lens){
      const [fov,aspect,focal]=state.skyView.lens;
      u.uOpticalLens.value.set(fov,aspect,state.skyView.horizon,focal);
    }
    if (updateSkyProbe) updateSkyProbe(state.skyView);
    if (updateFacadeProbe) updateFacadeProbe(state.skyView);
    const hemisphere=updateFacadeProbe && state.skyView?.facade;
    // Motion time can stop while sky or lighting changes. Never retain a
    // stale receiver in reduced motion or during a manual time change.
    const skyVersion = context.duskOnly && !(state.skyView?.duskMix > 0)
      ? 0
      : state.skyView?.version ?? 0;
    // The live emissive layer follows the exact pulse. Its very small
    // indirect lobe can share the normal half-second probe cadence.
    const key = (state.cityField?.baseRevision ?? state.cityField?.revision ?? 0) + ":" + (spec.context
      ? [
          ...crop,
          skyVersion,
          ...indoor.sceneLight,
          ...indoor.sunTint,
          ...light.skyFill,
          angle,
          rise,
        ].join(",")
      : skyVersion ? [...crop, skyVersion].join(",") : crop.join(","));
    // Keep the same half-second period per indirect probe. Stagger the
    // four captures during continuous playback instead of blocking a
    // single traffic frame. Invalidation / seeking gets a complete set.
    const continuous = paced || (state.nativeWindow && stamp && time > lastTime);
    const cycle = cache && compact ? 1.2 : .5;
    const stagger = continuous && time - last < 1.5 * cycle && (!hemisphere || probes[3]) &&
      (!bounce || !u.uBounceActive.value || probes[2]);
    const elapsed = time - last;
    if (pmrem && (stagger ? elapsed >= (nextProbe + 1) * cycle / 4
        : elapsed >= .5 || time < last || key !== stamp)) {
      const capture = slot => !stagger || slot === nextProbe;
      if (exterior && capture(0)) probes[0] = bake(exterior, crop, probes[0]);
      if (interior && capture(1)) probes[1] = bake(interior, crop, probes[1]);
      if (bounce && u.uBounceActive.value && capture(2)) {
        probes[2] = bake(bounce, crop, probes[2]);
        u.uRoomBounce.value = probes[2].texture;
      }
      if(hemisphere && capture(3)) probes[3]=bake(facadeShell,crop,probes[3]);
      if (facade) facade.envMap = hemisphere ? probes[3].texture : probes[0].texture;
      for (const material of [fabric, varnish, soft])
        if (material) material.envMap = probes[0].texture;
      if (interior) u.uInterior.value = probes[1].texture;
      if (glass) glass.envMap = u.uInterior.value;
      if (!stagger || ++nextProbe === 4) {
        nextProbe = 0;
        last = stagger ? last + cycle : time;
        stamp = key;
        views++;
      }
    }
    if (facade) facade.envMapIntensity = 1 - mist;
    if (soft) soft.envMapIntensity = 0.85;
    if (varnish) varnish.opacity = 0.038 + light.sceneLight[1] * (1 - u.uDay.value) * 0.3;
    if (mirror) mirror.material.uniforms.uWeight.value =
      g.floor.coat *
      (1 - g.floor.roughness) *
      (0.18 + 0.34 * (1 - u.uDay.value));
    finish?.();
    transmission?.render(camera, canvas.width, canvas.height);
    drawn.clear();
    presentation = display.render(
      scene,
      camera,
      weight,
      state.cityField,
      pane,
    );
    if (!drawn.has("exposure") || visible.some((k) => !drawn.has(k)))
      throw Error("Missing physical surface draw");
    count++;
    lastTime = time;
  }
  return {
    canvas,
    draw,
    destination: transfer?.destination,
    ungraded: display.ungraded,
    get wetPane(){ return !!presentation?.wetPane; },
    wantsSky,
    attach(graph, active, depth, rangePatch, riverHeight) {
      const attached = attachment ? attachment.attach(graph, active) : graph;
      const traffic=attached.lightCatalog?.dayTraffic;
      if(traffic?.excludeStatic && spec.calibration.guide){
        traffic.excludeStatic(gain.image.data,w,h);
        gain.needsUpdate=true;
      }
      // No capability or packet change for unregistered views. Coverage
      // comes from the geometry, never the optional display grade.
      const enabled=!!(sunlight && attached.photoSky && attached.directionalDusk);
      u.uIncidentPass.value=enabled;
      let composed=enabled ? { ...attached, facadeLight: sunlight } : attached;
      u.uAir.value.set(0,0,0,0);
      if (ratios && attached.photoSky && depth?.length===w*h) {
        // This context reads sky and water coverage only. B is available
        // for receiver distance. Leave the original four-channel V2 map
        // untouched in the landscape context and in the host.
        invalidateUpload();
        zones.image.data=packViewZones(arrays[2],depth);
        zones.needsUpdate=true;
        const riverDepth=attached.channelAtlas && fitWaterPlane(arrays[2],depth,w,h);
        if (riverDepth?.[3] && attached.riverLibrary?.riverGeometry) {
          const riverGeometry = attached.riverLibrary.riverGeometry(
            arrays[2],depth,w,h,riverDepth,active.resources.camera.horizon,rangePatch,
            riverHeight,active.resources.camera.fov,
          );
          if (riverGeometry) composed = { ...composed, riverGeometry };
        }
        const aerial={
          update(weather,climate,uFogFrame) {
            u.uFogFrame.value.fromArray(uFogFrame);
            const airOptics=frameOptics(weather, climate);
            u.uAir.value.fromArray(airOptics);
            return {airOptics,...ratios,...(riverDepth && {riverDepth})};
          },
        };
        composed={...composed,aerial,sky: aerialSource(composed.sky)};
      }
      return context.duskOnly ? { ...composed, duskProbeOnly: true } : composed;
    },
    stats: () => ({
      version: T.REVISION,
      context: {
        ...context.stats(),
        ...(electric && {interiorLight:electric.stats()}),
        ...room?.sourceStats(),
        ...(u.uIncidentPass.value && {incident:true,solarAperture:sunlight.aperture}),
        aperture: room?.visible,
        ...(field?.stats() && {portal:field.stats()}),
        beam: day.intensity / Math.PI,
        sun: day.position.toArray(),
      },
      projectedPane: paneBounds && {
        normal: u.uPane.value.toArray(),
        near: -paneBounds.max.z,
        far: -paneBounds.min.z,
      },
      ...(u.uAir.value.z>0 && {airColumn:u.uAir.value.toArray(),exteriorDetail:"near-receiver"}),
      calibratedRiver: u.uWaterPass.value === 1,
      components,
      visible,
      reflector: !!mirror,
      probes: probes.filter(Boolean).length,
      drawn: [...drawn],
      directFrames: transfer?.directFrames ?? 0,
      transmissionScale: renderer.transmissionResolutionScale,
      count,
      views,
      lastTime,
      width: canvas.width,
      height: canvas.height,
      ...presentation,
      grade: look?.stats(),
      error: gl.getError(),
    }),
    dispose() {
      canvas.removeEventListener("webglcontextrestored", invalidateUpload);
      display.dispose();
      mirror?.dispose();
      for (const m of [
        ...geos,
        ...mats,
        ...probes,
        ...numericMaps,
        !shared ? live : null,
        pmrem,
      ])
        m?.dispose();
      transmission?.dispose();
      transfer?.dispose();
      renderer.dispose();
      if (shared) {
        delete canvas.dataset.pass;
        delete canvas.dataset.effects;
        delete canvas.effectStats;
      } else canvas.remove();
    },
  };
}

export function aerialSource(sky) {
  return "#define PHOTO_AERIAL_SEGMENT\n" + sky + "\n" + aerialShader;
}

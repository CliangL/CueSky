import { decoderStats } from "./mapPixels.js";
import { rainPlane } from "../rainContacts.js";
import { effectsFor } from "./scene-effects.js";
import { demandPlan, deviceBudget } from "./demand.js";
import { selectGraph } from "./render-features.js";
import { sourceDepth, wallHeights } from "./photo-surfaces/segment.js";
import { cloudCapabilities } from "../../sky/cloud-profile.js";
import { checkPacket } from "../../sky/manifest.js";
import { requiredMaps } from "../../sky/maps.js";
import { adapterProfile, largeSurface, mobileSceneRatio, outputSize, wallpaperRatio } from "./plan.js";
import {
  firstProbe,
  keepPendingMaps,
  resourceLoader,
  samePacket,
} from "./loader.js";
import { coverCrop, verticalLimit } from "../skyProjection.js";
import { focusTrack } from "./conditions.js";
import { createEnvironmentTrack } from "../environment.js";
import {
  canopy,
  focalWidth,
  decode,
  illumination,
  lunarTilt,
  surfaceAt,
} from "./regions.js";
import { emptyMask } from "./navigation.js";
import { createFoliage } from "./foliage.js";
import { skyTimeline } from "./cloud-state.js";
import { nativeOpening } from "./prelight.js";
import { createGpu, linkQueue } from "./gpu.js";
import { rainFlux } from "../rainPattern.js";
import { lighting, openRainVariant } from "./lighting.js";
import sceneLighting from "./lighting.glsl?raw";

// The upload and draw must use the same off-axis crop and blur overscan.
function sceneCrop(area, w, h, blur) {
  const { sx, sy, sw, sh } = coverCrop(1, 1 / area.aspect, w, h, blur, area);
  return [sx, sy * area.aspect, sw, sh * area.aspect];
}

// All effects consume one physical state. The scene depends only on the
// versioned model result and current view, never on a wallpaper URL.
export function landscape(canvas, image, wake, sharedUI, seasonPreview) {
  const ui = sharedUI ?? emptyMask();

  const leaves = createFoliage();
  const standaloneSky = skyTimeline();
  const loader = resourceLoader(wake);
  const yieldProbe = firstProbe();
  let gpu = null,
    bounded = false,
    modest = false,
    trial = false,
    sampleSky = false,
    stands = null,
    lost = false,
    unavailable = false,
    issue = null,
    viewportLimit = Infinity,
    area,
    cloudProfile,
    previous,
    url,
    places = [],
    viewport,
    crop;
  let prime, demand, fallbackMap, selected, registered, loading,
    failedMap,
    standaloneWeather,
    interaction = focusTrack(),
    waiting = null,
    wasTransitioning = false,
    impact = [0, 0, 2, 0],
    span = 0,
    renderTime = -1;
  let polling, retirement, lastFrame, held, releaseTimer;
  const early = nativeOpening(canvas);
  let queued;
  let separateOptics = false;
  function dropFrame() {
    clearTimeout(releaseTimer);
    releaseTimer = undefined;
    if (!held) return;
    held.image.remove();
    held.image.width = held.image.height = 0;
    held = null;
  }
  function holdFrame(state) {
    // WebGL discards its back buffer after compositing. Redraw once at the
    // same time before copying, never read pixels on the active frame loop.
    // Use the final optical pass when present, without any desktop content.
    const frame = draw({ ...state, dt: 0, rainStep: null, freeze: true });
    if (!frame?.rendered) return;
    const source = registered?.canvas ?? canvas;
    const image = document.createElement("canvas");
    image.width = source.width;
    image.height = source.height;
    const ctx = image.getContext("2d", { alpha: false });
    if (!ctx) return;
    ctx.drawImage(source, 0, 0);
    image.dataset.resumeFrame = "";
    Object.assign(image.style, { position: "absolute", inset: "0", width: "100%",
      height: "100%", objectFit: "cover", pointerEvents: "none" });
    dropFrame();
    canvas.before(image);
    held = { image, map: state.map };
  }
  function resume() {
    clearTimeout(retirement);
    retirement = undefined;
  }
  function pause() {
    cancelPoll();
    if (!demand || retirement != null) return;
    clearTimeout(releaseTimer);
    releaseTimer = undefined;
    const mobile = lastFrame?.mobileFrame;
    if (mobile && canvas.style.display === "block") {
      // Storage pressure must never prevent the normal suspend / resume.
      try { holdFrame(lastFrame); } catch { /* the loading image remains available */ }
    }
    if (!demand) return;
    // Optional maps still use their short idle budget. A hidden tab gets
    // a separate grace period before dropping the whole GPU pipeline.
    retirement = setTimeout(() => {
      retirement = undefined;
      // Short desktop hides reuse the live GPU resources without copying.
      // Preserve only the final wallpaper when the context is actually retired.
      if (!mobile && lastFrame && canvas.style.display === "block") {
        try { holdFrame(lastFrame); } catch { /* photo fallback */ }
      }
      clear();
    }, mobile ? 60000 : demand.budget.idleMs);
  }
  function measuredLake() {
    return !!(
      gpu?.advanced &&
      area?.basin &&
      previous?.native &&
      (previous.resources?.maps?.optics ||
        (previous.manifest?.version === 2 &&
          previous.manifest.capabilities.basin))
    );
  }
  function poll() {
    polling ??= requestAnimationFrame(() => {
      polling = undefined;
      wake();
    });
  }
  function cancelPoll() {
    if (polling != null) cancelAnimationFrame(polling);
    polling = undefined;
  }
  function resetSurfaces() {
    queued?.close();
    queued = null;
    loading?.abort();
    loading = null;
    registered?.dispose();
    registered = null;
  }
  function hide() {
    early.clear();
    if(registered)registered.canvas.style.display="none";
    canvas.style.display = "none";
    delete canvas.dataset.clouds;
    delete canvas.dataset.cloudDetail;
    delete canvas.dataset.pipeline;
    delete canvas.dataset.renderFeatures;
    delete canvas.dataset.resourcePlan;
    delete canvas.dataset.residency;
    waiting = null;
  }
  function fail() {
    lastFrame = null;
    resetSurfaces();
    cancelPoll();
    prime?.cancel();
    prime = null;
    loader.reset();
    lost = true;
    hide();
    gpu?.destroy();
    gpu = null;
    wake();
  }
  function restore() {
    // The canvas may signal loss after an in-flight draw has already
    // returned false. A fallback decision belongs to the retired context.
    // Reprobe once on the restored driver, keeping the bounded retry there.
    fallbackMap = null;
    lost = false;
    unavailable = false;
    viewportLimit = Infinity;
    failedMap = null;
    previous = undefined;
    wake();
  }
  canvas.addEventListener("webglcontextlost", webglLost);
  function webglLost(e) {
    e.preventDefault();
    fail();
  }
  canvas.addEventListener("webglcontextrestored", restore);
  function clear() {
    lastFrame = null;
    resume();
    resetSurfaces();
    cancelPoll();
    prime?.cancel();
    prime = null;
    loader.reset();
    if (gpu?.advanced) {
      gpu.destroy();
      gpu = null;
    }
    previous = null;
    selected = demand = null;
    cloudProfile = null;
    failedMap = null;
    issue = null;
    standaloneWeather = null;
    interaction = focusTrack();
    wasTransitioning = false;
    viewport = null;
    renderTime = -1;
    places = [];
    stands?.reset();
    stands = null;
    leaves.reset();
    hide();
  }
  function draw(state) {
    if(retirement!=null)resume();
    const {
      map,
      w,
      h,
      blur,
      quality,
      p,
      dt,
      t,
      options,
      quiet = false,
      s,
    } = state;
    const { live, config = {} } = options;
    if (held && (!map || config.landscape === false ||
        (held.map !== map && !samePacket(held.map, map)))) dropFrame();
    // Standalone renderers historically passed only `quiet` for reduced
    // motion. The desktop distinguishes this from a focused input field.
    const reduced = state.reduced ?? quiet;
    if (
      lost ||
      unavailable ||
      map === failedMap ||
      !map ||
      !live ||
      config.landscape === false
    ) {
      hide();
      return null;
    }
    // A smaller window can resume without a scene change or page reload.
    const wetLake = (p?.rain || p?.snow) && config.weatherFx !== false &&
      map.waterType === "lake" && map.manifest?.capabilities?.basin;
    const dpr = state.mobileFrame
      ? mobileSceneRatio(w, h, quality, state.detailed, wetLake)
      : wallpaperRatio(w, h, quality);
    // Reflections and weather may run on a budget. Keep the desktop scene at display density.
    const adaptiveWindow = !state.mobileFrame && quality < .9;
    const spaced = state.spaced && !state.mobileFrame && !reduced;
    const compact = adaptiveWindow && (quality < .7 || modest);
    // A 30 Hz weather tick is already scheduled. Rechecking it against
    // performance.now() after layout can reject the same frame twice.
    const pacedSurface = state.mobileFrame || state.nativeWindow || adaptiveWindow ||
      (state.landscapeTick && !quiet && !reduced) ||
      (!reduced && state.paired && !!demand?.lights?.trails);
    const screenSize = Math.round(Math.max(w, h) * dpr);
    if (map.native || map.resources?.version === 2) {
      if (screenSize > viewportLimit) {
        issue = "viewport-limit";
        hide();
        return null;
      }
      if (issue === "viewport-limit") {
        issue = null;
        renderTime = -1;
      }
    }
    if (map.native && yieldProbe(state.startupEdit, state.paintStart)) {
      waiting = "input";
      poll();
      return null;
    }
    const originalKey = image.dataset?.originalKey;
    const splitMaster = !!originalKey && originalKey === map.hash;
    const source = splitMaster ? originalKey : (image.src || image.currentSrc);
    const loadingImage = !image.complete ||
      (splitMaster && image.dataset.originalPending !== undefined);
    const imageReady = !loadingImage && image.naturalWidth > 0;
    // Give the first visible 4K photo priority over the map queue.
    const photoFirst = map.seasonId && !state.mobileFrame;
    if (!imageReady && (photoFirst || !loadingImage || map.resources?.version !== 2 || !source)) {
      if (!loadingImage && waiting === "image") clear();
      hide();
      if (loadingImage) waiting = "image";
      return null;
    }
    try {
      if (fallbackMap && !samePacket(fallbackMap, map)) fallbackMap=null;
      const sourceGroup = seasonPreview ?? effectsFor(map);
      const wantsLight = state.lightTrial === true && !(sourceGroup?.openSurfaces && fallbackMap);
      const wantsSky =
        state.lightTrial === true && !seasonPreview && !!state.photoPass?.wantsSky;
      if (
        trial !== wantsLight ||
        sampleSky !== wantsSky ||
        url !== source ||
        (previous !== map && (loader.issue || !samePacket(previous, map)))
      ) {
        clear();
        trial = wantsLight;
        sampleSky = wantsSky;
        checkPacket(map);
        // The geometry-only shader has neither a neutral plate nor a
        // protection matte. Do not apply its legacy seasonal wash to v2.
        if (
          map.manifest?.version === 2 &&
          requiredMaps.some((role) => !map.resources?.maps?.[role])
        ) {
          failedMap = map;
          issue = "missing-photo-materials";
          return null;
        }
        area = decode(map);
        if (area) area.rainPlane = rainPlane(map);
        if (area && (map.native || map.resources?.version === 2)) {
          gpu?.destroy();
          gpu = null;
          if (map.resources) {
            // Probe the real canvas before downloading the set. The first call
            // fixes its attributes, so match createGpu and reuse this context.
            const gl = canvas.getContext("webgl2", {
              alpha: false,
              antialias: false,
              depth: false,
              stencil: false,
              // Match the optical pass on large dual-GPU desktops. A browser
              // can still select its preferred adapter.
              powerPreference: map.windowWeather && !state.mobileFrame && !reduced &&
                largeSurface(w, h, dpr) ? "high-performance" : "low-power",
            });
            if (!gl) {
              unavailable = true;
              return null;
            }
            // Check device limits before requesting any of the material maps.
            // Upload and draw still validate decoded images and actual buffers.
            const textureLimit = gl.getParameter(gl.MAX_TEXTURE_SIZE);
            const profile = adapterProfile(gl);
            bounded = profile !== "standard";
            modest = profile === "modest";
            viewportLimit = Math.min(
              textureLimit,
              gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
            );
            if (gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) < 16)
              issue = "texture-units";
            else if (Math.max(map.width, map.height) > textureLimit)
              issue = "texture-size";
            else if (
              imageReady &&
              (image.naturalWidth !== map.width ||
                image.naturalHeight !== map.height)
            )
              issue = "source-size";
            if (issue) {
              failedMap = map;
              return null;
            }
            if (screenSize > viewportLimit) {
              issue = "viewport-limit";
              return null;
            }
            const visible = !!area.active.sky && (!area.interior || !!area.window);
            const catalogue=sourceGroup?.lights ? {descriptor:sourceGroup.lights,trails:sourceGroup.trails} :
              (!seasonPreview && trial ? state.photoPass?.lightTable : undefined);
            const plan = demandPlan(map,{visible,season:!!seasonPreview,lights:!!catalogue,
              surfaces:!!sourceGroup?.openSurfaces,room:!!sourceGroup?.hasReturn,
              lighting:trial,fallback:!!fallbackMap,budget:deviceBudget(globalThis.navigator)});
            if(plan.render.compatible) {
              demand={...plan,lights:catalogue && {...catalogue,map},climate:state.environment?.value,cityClock:state.environment?.cityClock,timeMs:state.environment?.timeMs,weather:live,wake,status:{}};
            }
            cloudProfile =
              (demand ? !demand.flags.cloudVolume : map.manifest?.capabilities?.clouds===false)
                ? null
                : cloudCapabilities(map.resources.clouds, area);
            if (demand?.flags.roomOptics && trial && !fallbackMap && sourceGroup?.openSurfaces &&
                !gl.getExtension("EXT_color_buffer_float")) {
              // Select the animated base path before allocating a second context.
              fallbackMap = map;
              clear();
              waiting = "maps";
              poll();
              return null;
            }
            if(demand?.flags.roomOptics && trial && !fallbackMap && sourceGroup?.openSurfaces) {
              const controller = loading = new AbortController();
              sourceGroup.openSurfaces(map,canvas,controller.signal,{...demand.budget, separateOptics, bounded, compact: compact || modest}).then(pass=>{
                if(controller.signal.aborted){ pass.dispose();return; }
                registered=pass;
              }).catch((error)=>{
                if(!controller.signal.aborted){
                  console.warn("本机材质加载失败",error);
                  fallbackMap=map;
                }
              }).finally(()=>{
                if(loading===controller){loading=null;wake();}
              });
            }
            if (splitMaster && !state.mobileFrame && state.environment &&
                demand?.flags.seasonLayers && !demand.budget.modest) {
              prime?.cancel();
              prime = seasonPreview?.prime?.(map, state.environment, state.manualPhoto);
            }
            if (bounded && trial && !state.mobileFrame && !reduced &&
                map.native && !map.draft && demand?.render.flags.directionalDusk &&
                gl.getExtension("KHR_parallel_shader_compile")) {
              const photo = map.manifest.version === 2;
              const splitLake = !photo && cloudProfile && area.panorama && map.resources.maps.optics;
              const season = photo && demand.flags.seasonLayers && seasonPreview?.skyPrefix &&
                seasonPreview.skyPrefix(map.manifest.capabilities.maxFalling === true);
              if (splitLake || (season && !map.resources.maps.optics && !map.manifest.capabilities.basin)) {
                const queue = queued = linkQueue(gl);
                const spec = {
                  prefix: sceneLighting + "\n#define BOUNDED_LIGHT\n",
                  season, clouds: !!cloudProfile, optics: !!loading,
                  distanceHaze: demand.render.flags.distanceHaze,
                  skyProbe: sampleSky || demand.render.flags.riverLight,
                };
                void import("./material.js").then(m => m.queueEnvironment(queue, spec))
                  .catch(() => queue.close());
              }
            }
            loader.select(
              {
                ...map.resources, demand,
                // Seasonal particles keep their own mip grid. A registered
                // material needs the original, full-resolution R channel.
                riverHeightSource: loading && map.resources.maps.river
                  ? pixels => wallHeights(pixels,map.width,map.height) : undefined,
                particleDepthSource: loading ? pixels => ({
                  range: sourceDepth(pixels,map.width,map.height),
                  particles: seasonPreview?.particleDepthSource?.(pixels),
                }) : seasonPreview?.particleDepthSource ??
                    (trial && !seasonPreview && state.photoPass
                      ? pixels => sourceDepth(pixels,map.width,map.height)
                      : undefined),
                registration:
                  map.manifest?.capabilities?.river ||
                  map.manifest?.capabilities?.smoke
                    ? map
                    : map.manifest
                      ? {
                          width: map.width,
                          height: map.height,
                          manifest: map.manifest,
                        }
                      : undefined,
                panorama: area.panorama,
                clouds: cloudProfile,
                visibleSky:
                  !!area.active.sky && (!area.interior || area.window),
              },
              gl,
            );
          }
        } else if (area && imageReady) {
          gpu ??= createGpu(canvas);
          if (!gpu) {
            unavailable = true;
            return null;
          }
          gpu.prepare(image, area, sceneCrop(area, w, h, blur));
        }
        url = source;
        impact = [0, 0, 2, 0];
      }
      previous = map;
      if (!area) {
        issue = "scene-geometry";
        return null;
      }
      // Wait for the original before consuming the verified packet. The
      // renderer still uploads the same complete, dimension-matched set.
      if (!imageReady) {
        hide();
        waiting = "image";
        return null;
      }
      if (splitMaster && (image.naturalWidth !== map.width || image.naturalHeight !== map.height)) {
        clear();
        failedMap = map;
        issue = "source-size";
        hide();
        return null;
      }
      if (loader.issue) queued?.close();
      if (bounded && !lastFrame && !held && !state.mobileFrame && !reduced &&
          map.native && !map.draft && (loader.pending || gpu) && !loader.issue) {
        early.paint(image, area, state, sceneCrop(area, w, h, blur), outputSize(w, h, dpr, viewportLimit));
      } else if (!lastFrame) early.clear();
      if(loading){
        waiting="surfaces";
        return null;
      }
      const packet = loader.consume();
      if (packet) {
        let staged = false;
        try {
          const choice = selectGraph(packet.graph,map,{
            visible: !!area.active.sky && (!area.interior || !!area.window),
            lighting:trial,
            surfaces: !!(registered || (trial && state.photoPass && !seasonPreview)),
            room: !!((registered && sourceGroup.hasReturn) || (trial && state.photoPass && !seasonPreview && area.window)),
            fallback: !!fallbackMap,
          });
          selected=choice.plan;
          let graph = seasonPreview && (!demand || demand.flags.seasonLayers)
            ? seasonPreview.attach(choice.graph, map, Object.hasOwn(packet.occlusion ?? {}, "particles") ? packet.occlusion.particles : packet.occlusion, prime)
            : trial && state.photoPass
              ? state.photoPass.attach(choice.graph, map, packet.occlusion)
              : choice.graph;
          if(registered) {
            if(!choice.graph.surfaceLight || (sourceGroup.hasReturn && !choice.graph.windowReturn))
              throw Error("Incompatible surface group");
            graph=registered.attach(graph,map,packet.occlusion?.range,packet.rangePatch,packet.riverHeight);
          }
          if (bounded) graph = { ...graph, bounded, sky: "#define BOUNDED_LIGHT\n" + graph.sky };
          gpu = createGpu(
            canvas,
            trial
              ? {
                  ...graph,
                  sharedPlate: !!registered?.destination,
                  sampleSky: sampleSky || !!registered?.wantsSky,
                  sky: sceneLighting + "\n" + graph.sky,
                  openRain: openRainVariant(map, area, graph),
                }
              : graph,
            queued,
          );
          queued?.close();
          queued = null;
          stands = graph.canopy ?? null;
          if (!gpu) {
            unavailable = true;
            return null;
          }
          if (
            image.naturalWidth !== map.width ||
            image.naturalHeight !== map.height
          )
            throw Error("Original image and scene dimensions differ");
          gpu.stage(image, area, packet, sceneCrop(area, w, h, blur),
            area.skyCamera?.fov ?? (area.limit ? area.fov : map.resources.camera?.fov ?? area.fov));
          waiting = "gpu";
          staged = true;
          poll();
          renderTime = -1;
        } finally {
          if (!staged) packet.close();
        }
        return null;
      }
      // Keep the actual original visible during decode and on any failure.
      if (!gpu) {
        waiting = "maps";
        return null;
      }
      if (!gpu.prepared() || gpu.skyView?.pending?.()) {
        waiting = "gpu";
        // Reduced motion can be entirely idle, so request the next poll even
        // when no continuous precipitation animation is driving the page.
        poll();
        return null;
      }
      cancelPoll();
      waiting = null;
      const tick = state.environment?.tick ?? performance.now();
      const calibration = area.limit
        ? area
        : gpu.advanced
          ? map.resources?.camera
          : null;
      const clouds = gpu.clouds ? cloudProfile : null;
      // Direct rendering tools can run without the desktop foreground.
      const climate =
        state.environment ??
        (standaloneWeather ??= createEnvironmentTrack())(
          options,
          p,
          map,
          Date.now(),
          tick,
          reduced,
        );
      const c = climate.value;
      // Under pressure the foreground already uses the landscape cadence.
      // Do not miss a second beat because the callback phase drifted.
      const paired = state.paired && !climate.transitioning && !reduced;
      // Season composition belongs to the landscape, not to each faster
      // precipitation tick. The blend still follows absolute environment time.
      const cadence =
        gpu.advanced && quality < 0.9 && !pacedSurface ? (quality < 0.7 ? 95 : 48) : 31;
      const appearance = gpu.advance(
        climate,
        state.manualPhoto,
        renderTime < 0 || tick - renderTime >= cadence || reduced || paired,
        state.deferMeter,
      );
      if (appearance) {
        // A visible blend already drives the regular animation loop.
        // Waking it a second time resets dt and stops wind between frames.
        if (appearance.pending && (!appearance.loaded || reduced)) poll();
        if (!appearance.loaded) {
          if (appearance.error) early.clear();
          issue = appearance.error;
          waiting = appearance.pending ? "season" : null;
          return null;
        }
        if (appearance.changed) renderTime = -1;
      }
      if (climate.changed) renderTime = -1;
      area.bearing = c.bearing;
      if (area.skyCamera) area.skyCamera.bearing = c.bearing;
      area.horizon = calibration?.horizon ?? area.shore;
      area.fov = calibration?.fov ?? (area.panorama ? 154 : 132);
      const focus = interaction(quiet, tick, reduced);
      const transitioning = climate.transitioning || focus !== +quiet;
      const key = [w, h, dpr, blur, quality, spaced, config.weatherFx].join();
      if (viewport !== key) {
        crop = sceneCrop(area, w, h, blur);
        if (area.limit) area.limit = verticalLimit(area, crop[1], crop[3]);
        places = map.manifest?.capabilities?.maxFalling
          ? []
          : canopy(area, crop, w, h);
        viewport = key;
        renderTime = -1;
      }
      const motion = state.motion ?? standaloneSky(climate, reduced || quiet ? 0 : dt,
        config.weatherFx !== false && !reduced && !quiet);
      const {layers, shapeSeed, flow, forward} = motion;
      const sky = area.skyCamera ?? area;
      const lights = illumination(c, sky, motion.time);
      const { wind, speed, sun, moon, light } = lights;
      impact[2] = Math.min(2, impact[2] + dt * 1.4);
      const water = area.active.water;
      const trees = area.active.trees;
      const pattern = state.rainPattern ?? [1, 0, 0, 0];
      const flux = rainFlux(c.surfaceRain, pattern[0]);
      const frame = {
        ...c,
        ...lights,
        rainPattern: pattern,
        surfaceRain: flux,
        measuredRiver: !!(
          gpu.advanced &&
          map.manifest?.capabilities?.river &&
          map.resources?.maps?.river
        ),
        // Only bound the ice front when the GPU uses this same basin.
        measuredLake: measuredLake(),
        area,
        crop,
        altitude: c.sun.alt,
        moonFill: c.moon.lit * Math.min(1, Math.max(0, c.moon.alt / 15)),
        lowDrift: layers.cloudDrift,
        wind,
        speed,
        sunX: sun[0],
        t,
        dt,
        w,
        h,
        s,
        quiet,
        transitioning,
        light: light * (0.87 + 0.13 * c.direct),
        trees: trees ? places : [],
        landing: (x, y) => {
          const u = crop[0] + (x / w) * crop[2],
            v = crop[1] + (y / h) * crop[3];
          if (!water || !surfaceAt(area, [u, v], 1)) return false;
          if (area.waterType !== "lake" || c.ice < 0.96)
            impact = [u, v, 0, 0.95];
          return true;
        },
      };
      const crownMotion = stands?.step(
        frame,
        appearance,
        climate.lightDir,
        reduced || config.weatherFx === false,
        () => gpu.rainDepth(),
        (u, v) => {
          impact = [u, v, 0, 0.95];
        },
      );
      // Simulate the scene at a lower cadence than fast rain streaks.
      const idle = quiet && !transitioning;
      const due =
        state.freeze || renderTime < 0 ||
        paired ||
        (!idle && pacedSurface) ||
        tick - renderTime >=
          (idle ? 160 : gpu.advanced ? cadence : quality < 0.73 ? 61 : 31) ||
        quiet !== span ||
        transitioning !== wasTransitioning ||
        (!idle && dt === 0);
      // Keep advancing weather, rain contacts and the foreground while a
      // full-resolution lake frame is in flight. Forced updates take priority.
      const paceLake =
        frame.measuredLake &&
        paired &&
        !transitioning &&
        !appearance?.pending &&
        !idle;
      const rendered =
        due &&
        (!paceLake ||
          renderTime < 0 ||
          dt === 0 ||
          wasTransitioning ||
          quiet !== span ||
          gpu.lake.ready());
      // Advance the airborne and water particles together before resolving
      // the reflection. The foreground can run faster than the lake.
      const impacts = (!demand || demand.flags.rainSnow) ? state.rainStep?.(frame, gpu.rainDepth(), rendered) : undefined;
      const lightState =
        trial &&
        gpu.advanced &&
        lighting(
          c,
          area.interior && map.manifest?.version === 2
            ? state.localEmitter
            : null,
        );
      if (rendered) {
        renderTime = tick;
        span = quiet;
        wasTransitioning = transitioning;
        const angle = ((c.sun.az - sky.bearing) * Math.PI) / 180;
        const rise = (c.sun.alt * Math.PI) / 180;
        const ratio =
          Math.min(
            window.devicePixelRatio || 1,
            1.7,
            Math.sqrt(
              (blur >= 14 ? 1100000 : blur >= 4 ? 1820000 : 3660000) / (w * h),
            ),
          ) * quality;
        const size = gpu.advanced
          ? outputSize(w, h, dpr, gpu.max)
          : [Math.ceil(w * ratio), Math.ceil(h * ratio)];
        const optics = trial && gpu.advanced
          ? registered ?? (!seasonPreview ? state.photoPass : null) : null;
        const destination = optics?.destination?.(...size, gpu.directPlate);
        const ok = gpu.draw(
          size[0],
          size[1],
          area.aspect,
          ui,
          {
            crop,
            ...lightState,
            plateLens: area.skyCamera ? [area.horizon, area.fov, 0, 0] : [0, 0, 0, 0],
            skyCamera: [focalWidth(sky.fov), angle, (c.moon.az - sky.bearing) * Math.PI / 180, 1740 / 384400],
            sun: [...sun, c.sun.alt, c.direct],
            moon: [...moon, c.moon.alt, c.moon.phase],
            cover: [c.cover, c.low, c.mid, c.high],
            veilDepth: c.veilDepth,
            season: [c.spring, c.summer, c.autumn, c.winter],
            air: [motion.time, flow, wind, speed],
            ...crownMotion,
            ...layers,
            shapeSeed,
            climate: [c.mist, c.rain, c.snowCover, c.ice],
            camera: [
              area.aspect,
              area.shore,
              Math.sin(angle) * Math.cos(rise),
              Math.sin(rise),
            ],
            habitat: [
              { deciduous: 1, mixed: 0.48 }[area.vegetation] ?? 0,
              +(area.waterType === "lake"),
              +area.interior,
              area.side,
            ],
            features: [+area.panorama, +!!area.active.sky, +!!water, +!!trees],
            focus: [focus, c.moon.lit, 1, c.snowing],
            impact,
            rainPattern: pattern,
            rainPlane: area.rainPlane,
            rainWindow: [w, h, impacts ? 1 : 0, -lights.alongView],
            ...(impacts && {
              rainEvents: impacts.events,
              rainRows: impacts.rows,
            }),
            rainfall: flux,
            moonRoll: lunarTilt(c.sun, c.moon),
          },
          gpu.advanced
            ? {
                quality,
                adaptiveWindow, spaced, compact,
                destination,
                blur,
                now: tick,
                timeMs: climate.timeMs, cityClock:climate.cityClock, localTime:climate.localTime, cityTime:climate.cityTime,
                quiet: idle,
                transitioning,
                paired: paired && !transitioning && !appearance?.pending,
                paceLake,
                weather: live,
                force: dt === 0 || !!appearance?.changed,
                appearance,
                clouds,
                skyLens: [sky.horizon, sky.fov, 0, c.skyObscurity ?? c.obscurity],
                lensWarp: area.limit
                  ? [area.limit, Math.PI / (180 * area.scale), forward, lights.surge]
                  : [0, 0, forward, lights.surge],
                relief: map.resources?.camera?.relief ?? 0.18,
                lightDir: climate.lightDir,
                climate: c,
                motion,
                animateSky: config.weatherFx !== false && !reduced && !quiet,
                reduced,
                state: c.ground,
              }
            : null,
        );
        if (ok === null && gpu.skyView?.pending) {
          renderTime = -1;
          waiting = "gpu";
          poll();
          return null;
        }
        if (!ok && gpu.advanced && !lost) {
          if (gpu.contextLost?.()) {fail();return null;}
          throw Error("Material render failed");
        }
        if (!ok) {
          hide();
          return null;
        }
        if (optics) {
          optics.draw(canvas, map, {
            compact,
            cacheOptics: destination?.linear && destination.cacheOptics &&
              !transitioning && dt > 0 && !appearance?.changed && !state.freeze && !reduced,
            sameLight: destination?.sameLight,
            adaptiveWindow: (adaptiveWindow || spaced) && !transitioning && dt > 0 && !appearance?.changed,
            nativeWindow: state.nativeWindow && !transitioning && dt > 0 && !appearance?.changed,
            pane:state.pane,cityField:demand?.cityField,climate:c,cityTime:climate.cityTime,
            crop, light: lightState, angle, rise, cover: c.cover,
            mist: c.mist, rain: c.rain, ice: c.ice, time: motion.time,
            skyView: (sampleSky || optics.wantsSky) ? gpu.skyView : undefined,
          });
          if(registered && registered.canvas !== canvas) registered.canvas.style.display="block";
        }
        // The sky transfer shares the queue with the full optical pass.
        gpu.submitted?.(state.nativeWindow && !transitioning && dt > 0);
        if (paceLake) gpu.lake.submitted();
        else if (frame.measuredLake) gpu.lake.clear();
        issue =
          appearance?.error ??
          (fallbackMap ? "optics-limited" : null) ??
          (!clouds && cloudProfile ? "cloud-volume" : null);
        if (clouds && canvas.dataset.clouds !== "takram")
          canvas.dataset.clouds = "takram";
        if (!clouds && canvas.dataset.clouds) delete canvas.dataset.clouds;
        if (gpu.cloudDetail && clouds) {
          if (canvas.dataset.cloudDetail !== gpu.cloudDetail)
            canvas.dataset.cloudDetail = gpu.cloudDetail;
        } else if (canvas.dataset.cloudDetail)
          delete canvas.dataset.cloudDetail;
        if(demand) {
          const routes=demand.active.join(" "), residence=JSON.stringify(demand.status);
          if(canvas.dataset.resourcePlan!==routes) canvas.dataset.resourcePlan=routes;
          if(canvas.dataset.residency!==residence) canvas.dataset.residency=residence;
        }
        const features=selected?.fallback ? "compatible" : selected?.active.join(" ");
        if(features && canvas.dataset.renderFeatures!==features)
          canvas.dataset.renderFeatures=features;
        const pipeline = gpu.advanced ? "material-v2" : "basic";
        early.arrive();
        if (canvas.dataset.pipeline !== pipeline)
          canvas.dataset.pipeline = pipeline;
        const arriving = canvas.style.display !== "block";
        if (arriving) canvas.style.display = "block";
        if (!state.freeze) {
          canvas.cueFrame?.(decoderStats);
          lastFrame = gpu.advanced ? state : null;
          if (held && releaseTimer == null) {
            // Keep the frame behind the existing CSS arrival fade.
            if (arriving) releaseTimer = setTimeout(dropFrame, 1250);
            else dropFrame();
          }
        }
      }
      return {
        frame,
        trialDaylight: lightState ? lightState.sceneLight[0] : undefined,
        rendered,
        appearance,
        rainMeter: gpu.rainMeter,
        wetPane: registered?.wetPane ?? (trial ? state.photoPass?.wetPane : undefined),
        captureGlass: gpu.captureGlass,
        stormCells:
          gpu.stormCells && ((zones) => gpu.stormCells(zones, crop, w, h)),
        mask(kind) {
          const img = gpu.mask(kind);
          if (!img) return;
          return [
            img,
            crop[0] * img.width,
            crop[1] * img.height,
            crop[2] * img.width,
            crop[3] * img.height,
            0,
            0,
            w,
            h,
          ];
        },
        foliage: stands ? stands.active : !!(frame.trees?.length &&
          area.vegetation !== "none" && !map.manifest?.capabilities?.maxFalling &&
          !(gpu?.advanced && area.vegetation === "evergreen")),
        drawLeaves(g) {
          if (stands) stands.draw(g);
          else if (
            !map.manifest?.capabilities?.maxFalling &&
            trees &&
            !(gpu?.advanced && area.vegetation === "evergreen")
          )
            leaves.paint(g, frame);
        },
      };
    } catch (err) {
      // Never strand the desktop on an empty WebGL canvas.
      if (import.meta.env?.DEV) console.warn("Landscape unavailable", err);
      cancelPoll();
      prime?.cancel();
      prime = null;
      loader.reset();
      issue = err?.sceneIssue ?? "landscape-render";
      stands?.reset();
      stands = null;
      gpu?.destroy();
      gpu = null;
      // A driver may reject copying its default framebuffer. Retry the
      // complete optical pipeline on an independent canvas before fallback.
      if (!lost && registered?.canvas === canvas && !separateOptics) {
        separateOptics = true;
        clear();
        waiting = "maps";
        poll();
        return null;
      }
      // A driver may accept the base shader but reject the optional one.
      // Retry the same approved packet once, never bypass its validation.
      if(!fallbackMap && !lost && (registered || selected?.active.length) && !state.photoPass){
        fallbackMap=map;
        clear();
        waiting="maps";
        poll();
        return null;
      }
      resetSurfaces();
      failedMap = map;
      previous = null;
      hide();
      return null;
    }
  }
  return {
    draw,
    windowDelay: (now, elapsed) => !gpu || lost || gpu.contextLost()
      ? 0 : gpu.windowDelay(now, elapsed),
    clear() { dropFrame(); clear(); },
    imageLoaded() {
      if (!keepPendingMaps(waiting, loader.pending, url, previous, image, !!gpu && !lost))
        clear();
    },
    get measuredLake() {
      return measuredLake();
    },
    pause, resume,
    retryAppearance: () => gpu?.retryAppearance?.() ?? false,
    ui,
    get issue() {
      if (lost) return "context-lost";
      if (unavailable) return "webgl2";
      return issue || loader.issue;
    },
    get uploading() {
      return waiting === "gpu";
    },
    get bounded() { return bounded; },
    get modest() { return modest; },
    get pending() {
      return waiting === "maps" ? loader.pending : waiting !== null;
    },
    destroy() {
      dropFrame();
      canvas.removeEventListener("webglcontextlost", webglLost);
      canvas.removeEventListener("webglcontextrestored", restore);
      gpu?.destroy();
      gpu = null;
      clear();
    },
  };
}

import { cloudCapabilities } from "../../sky/cloud-profile.js";
import { checkPacket } from "../../sky/manifest.js";
import { requiredMaps } from "../../sky/maps.js";
import { outputSize } from "./plan.js";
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
  decode,
  illumination,
  lunarTilt,
  surfaceAt,
} from "./regions.js";
import { emptyMask } from "./navigation.js";
import { createFoliage } from "./foliage.js";
import { cloudMotion, cloudSeed } from "./cloud-state.js";
import { createGpu } from "./gpu.js";
import { rainFlux } from "../rainPattern.js";
import { lighting, openRainVariant } from "./lighting.js";
import sceneLighting from "./lighting.glsl?raw";

// All effects consume one physical state. The scene depends only on the
// versioned model result and current view, never on a wallpaper URL.
export function landscape(canvas, image, wake, sharedUI, seasonPreview) {
  const ui = sharedUI ?? emptyMask();

  const leaves = createFoliage();
  const drift = cloudMotion(Math.random);
  const shapeSeed = cloudSeed();
  const loader = resourceLoader(wake);
  const yieldProbe = firstProbe();
  let gpu = null,
    trial = false,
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
  let failedMap,
    standaloneWeather,
    interaction = focusTrack(),
    waiting = null,
    wasTransitioning = false,
    flow = 0,
    forward = 0,
    impact = [0, 0, 2, 0],
    span = 0,
    renderTime = -1;
  let polling;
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
  function hide() {
    canvas.style.display = "none";
    delete canvas.dataset.clouds;
    delete canvas.dataset.cloudDetail;
    delete canvas.dataset.pipeline;
    waiting = null;
  }
  function fail() {
    cancelPoll();
    loader.reset();
    lost = true;
    hide();
    gpu?.destroy();
    gpu = null;
    wake();
  }
  function restore() {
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
    cancelPoll();
    loader.reset();
    if (gpu?.advanced) {
      gpu.destroy();
      gpu = null;
    }
    previous = null;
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
    const dpr = globalThis.devicePixelRatio || 1;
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
    // An authenticated native scene can start downloads before its original.
    // Basic scenes still initialize from a decoded image as before.
    if (!imageReady && (!loadingImage || map.resources?.version !== 2 || !source)) {
      if (!loadingImage && waiting === "image") clear();
      hide();
      if (loadingImage) waiting = "image";
      return null;
    }
    try {
      if (
        trial !== (state.lightTrial === true) ||
        url !== source ||
        (previous !== map && (loader.issue || !samePacket(previous, map)))
      ) {
        clear();
        trial = state.lightTrial === true;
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
              powerPreference: "low-power",
            });
            if (!gl) {
              unavailable = true;
              return null;
            }
            // Check device limits before requesting any of the material maps.
            // Upload and draw still validate decoded images and actual buffers.
            const textureLimit = gl.getParameter(gl.MAX_TEXTURE_SIZE);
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
            cloudProfile =
              map.manifest?.capabilities?.clouds === false
                ? null
                : cloudCapabilities(map.resources.clouds, area);
            loader.select(
              {
                ...map.resources,
                particleDepthSource: seasonPreview?.particleDepthSource,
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
          gpu.prepare(image, area);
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
      const packet = loader.consume();
      if (packet) {
        let staged = false;
        try {
          const graph = seasonPreview
            ? seasonPreview.attach(packet.graph, map, packet.occlusion)
            : packet.graph;
          gpu = createGpu(
            canvas,
            trial
              ? {
                  ...graph,
                  sky: sceneLighting + "\n" + graph.sky,
                  openRain: openRainVariant(map, area, graph),
                }
              : graph,
          );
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
          gpu.stage(image, area, packet);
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
      if (!gpu.prepared()) {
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
        gpu.advanced && quality < 0.9 ? (quality < 0.7 ? 95 : 48) : 31;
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
          issue = appearance.error;
          waiting = appearance.pending ? "season" : null;
          return null;
        }
        if (appearance.changed) renderTime = -1;
      }
      if (climate.changed) renderTime = -1;
      area.bearing = c.bearing;
      area.horizon = calibration?.horizon ?? area.shore;
      area.fov = calibration?.fov ?? (area.panorama ? 154 : 132);
      const focus = interaction(quiet, tick, reduced);
      const transitioning = climate.transitioning || focus !== +quiet;
      const key = [w, h, blur, quality, config.weatherFx].join();
      if (viewport !== key) {
        const { sx, sy, sw, sh } = coverCrop(
          1,
          1 / area.aspect,
          w,
          h,
          blur,
          area,
        );
        crop = [sx, sy * area.aspect, sw, sh * area.aspect];
        if (area.limit) area.limit = verticalLimit(area, crop[1], crop[3]);
        places = map.manifest?.capabilities?.maxFalling
          ? []
          : canopy(area, crop, w, h);
        viewport = key;
        renderTime = -1;
      }
      const lights = illumination(c, area, t);
      const { wind, speed, sun, moon, light } = lights;
      flow += dt * wind * 0.00019;
      // Keep both integrated wind components in the photograph's frame.
      forward += dt * lights.alongView * 0.00019;
      const layers = drift(c, reduced ? 0 : dt);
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
        renderTime < 0 ||
        paired ||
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
      const impacts = state.rainStep?.(frame, gpu.rainDepth(), rendered);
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
        const angle = ((c.sun.az - area.bearing) * Math.PI) / 180;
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
          ? outputSize(w, h, window.devicePixelRatio, gpu.max)
          : [Math.ceil(w * ratio), Math.ceil(h * ratio)];
        const ok = gpu.draw(
          size[0],
          size[1],
          area.aspect,
          ui,
          {
            crop,
            ...lightState,
            sun: [...sun, c.sun.alt, c.direct],
            moon: [...moon, c.moon.alt, c.moon.phase],
            cover: [c.cover, c.low, c.mid, c.high],
            veilDepth: c.veilDepth,
            season: [c.spring, c.summer, c.autumn, c.winter],
            air: [t, flow, wind, speed],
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
                blur,
                now: tick,
                timeMs: climate.timeMs,
                quiet: idle,
                paired: paired && !transitioning && !appearance?.pending,
                paceLake,
                weather: live,
                force: dt === 0 || !!appearance?.changed,
                appearance,
                clouds,
                skyLens: [area.horizon, area.fov, 0, c.obscurity],
                lensWarp: area.limit
                  ? [area.limit, Math.PI / (180 * area.scale), forward, lights.surge]
                  : [0, 0, forward, lights.surge],
                relief: map.resources?.camera?.relief ?? 0.18,
                lightDir: climate.lightDir,
                climate: c,
                animateSky: config.weatherFx !== false && !reduced,
                reduced,
                state: c.ground,
              }
            : null,
        );
        if (!ok && gpu.advanced && !lost) throw Error("Material render failed");
        if (!ok) {
          hide();
          return null;
        }
        if (paceLake) gpu.lake.submitted();
        else if (frame.measuredLake) gpu.lake.clear();
        issue =
          appearance?.error ??
          (!clouds && cloudProfile ? "cloud-volume" : null);
        if (clouds && canvas.dataset.clouds !== "takram")
          canvas.dataset.clouds = "takram";
        if (!clouds && canvas.dataset.clouds) delete canvas.dataset.clouds;
        if (gpu.cloudDetail && clouds) {
          if (canvas.dataset.cloudDetail !== gpu.cloudDetail)
            canvas.dataset.cloudDetail = gpu.cloudDetail;
        } else if (canvas.dataset.cloudDetail)
          delete canvas.dataset.cloudDetail;
        const pipeline = gpu.advanced ? "material-v2" : "basic";
        if (canvas.dataset.pipeline !== pipeline)
          canvas.dataset.pipeline = pipeline;
        if (canvas.style.display !== "block") canvas.style.display = "block";
      }
      return {
        frame,
        trialDaylight: lightState ? lightState.sceneLight[0] : undefined,
        rendered,
        appearance,
        rainMeter: gpu.rainMeter,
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
      loader.reset();
      issue = err?.sceneIssue ?? "landscape-render";
      stands?.reset();
      stands = null;
      gpu?.destroy();
      gpu = null;
      failedMap = map;
      previous = null;
      hide();
      return null;
    }
  }
  return {
    draw,
    clear,
    imageLoaded() {
      if (!keepPendingMaps(waiting, loader.pending, url, previous, image))
        clear();
    },
    get measuredLake() {
      return measuredLake();
    },
    pause: cancelPoll,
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
    get pending() {
      return waiting === "maps" ? loader.pending : waiting !== null;
    },
    destroy() {
      canvas.removeEventListener("webglcontextlost", webglLost);
      canvas.removeEventListener("webglcontextrestored", restore);
      gpu?.destroy();
      gpu = null;
      clear();
    },
  };
}

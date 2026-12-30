import { createOpening } from "./landscape/opening.js";
import { weatherTransition } from "./weatherTransition.js";
import { weatherOptics } from "./optics.js";
import { presentation, updatePresentation } from "./landscape/lighting.js";
import { emptyMask } from "./landscape/navigation.js";
import {
  inputWindow,
  landscapeInterval,
  lakePaintDue,
  lakePaintTask,
  windowPaintTask,
  weatherPacing,
} from "./weatherTiming.js";
import { createEnvironmentTrack } from "./environment.js";
import { motionRandom, skyTimeline } from "./landscape/cloud-state.js";
import { expand, gustEnvelope, lunarTilt, project } from "./landscape/regions.js";
import { canvasLight, particleProfile } from "./landscape/conditions.js";
import { windowRain, windowProfile } from "./windowWeather.js";
import { createGlass } from "./glass.js";
import { glassRefresh, sampleGlass } from "./glassLens.js";
import { coverCrop, projectSky, landscapeLens } from "./skyProjection.js";
import { largeSurface, mobileViewport, particleRatio, wallpaperRatio } from "./landscape/plan.js";
import { weatherBudget } from "./weatherProfile.js";
import {
  texture, sky, skyTile, celestial, clouds, snowfall, discharge, lightning,
} from "./weatherSprites.js";
import { rainContacts } from "./rainContacts.js";
import { advanceRain, paintRain, rainLight } from "./rainField.js";
import { rainPattern, rainFlux } from "./rainPattern.js";

const tau = Math.PI * 2;

// Sample only the currently displayed crop, once per load or resize. Do not
// read pixels or fetch the original again while rendering a drop.
function reflectedWallpaper(
  image,
  w,
  h,
  blur,
  optics,
  composited = false,
  native = false,
  camera = null,
) {
  const iw = image.naturalWidth ?? image.width,
    ih = image.naturalHeight ?? image.height;
  if (image.complete === false || !iw || !ih) return null;
  const { sx, sy, sw, sh } = coverCrop(
    iw,
    ih,
    w,
    h,
    composited ? 0 : blur,
    camera,
  );
  const sample = document.createElement("canvas");
  // Use a softened, downsampled reflection when the wallpaper is blurred.
  const scale = native
    ? composited
      ? iw / w
      : wallpaperRatio(w, h)
    : Math.min(640 / Math.max(w, h), 1 / Math.max(1, blur));
  sample.width = Math.ceil(w * scale);
  sample.height = Math.ceil(h * scale);
  const lens = sample.getContext("2d", { willReadFrequently: true });
  if (blur) lens.filter = "blur(" + blur * scale + "px)";
  lens.drawImage(image, sx, sy, sw, sh, 0, 0, sample.width, sample.height);
  lens.filter = "none";
  lens.globalAlpha = optics.shade;
  lens.fillStyle = optics.tint;
  lens.fillRect(0, 0, sample.width, sample.height);
  return sampleGlass(sample);
}

export function createWeather(canvas, image, world, host = {}) {
  const g = canvas.getContext("2d");
  if (!g) {
    host.onStatus?.({ status: "failed", reason: "canvas-2d" });
    const noop = () => {};
    return {
      update: noop,
      destroy: noop,
      pause: noop,
      resume: noop,
      refresh: noop,
      setQuiet: noop,
    };
  }
  const ui = host.mask ?? emptyMask();
  const sampleEnvironment = createEnvironmentTrack();
  const sampleSky = skyTimeline(host.skyHost);
  const overlay = weatherTransition();
  let destination = null,
    changing = false,
    skyChanging = false;
  let optics = weatherOptics(1, 0);
  let presentedDay, presentedShade;
  function syncOptics(alpha, blurRadius, config) {
    const nextOptics = weatherOptics(
      alpha,
      blurRadius,
      presentedDay == null
        ? config
        : {
            ...config,
            shade: 100 * presentation(presentedDay, config?.shade).shade,
          },
    );
    if (nextOptics.shade !== optics.shade || nextOptics.tint !== optics.tint)
      reflection = null;
    optics = nextOptics;
    canvas.style.filter = optics.filter;
  }
  let foregroundDirty = true;
  let largeWindow = false;
  const pacing = weatherPacing(() => largeWindow || mobileViewport(), mobileViewport);
  let modest = false;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let options = {},
    land = null,
    disposed = false,
    paused = false,
    loading = false,
    quiet = false;
  const reflections = glassRefresh();
  let capture,
    asyncGlass = true;
  function cancelGlass() {
    if (!capture) return;
    capture.close();
    capture = null;
    reflections.invalidate();
  }
  let status, reason;
  function report(next, issue) {
    if (next === status && reason === issue) return;
    status = next;
    reason = issue;
    host.onStatus?.({ status, reason });
  }

  // An exception in an animation or browser event lives outside React's
  // error boundaries. Stop this renderer without tearing down the desktop.
  function guard(action) {
    return (...args) => {
      if (disposed) return;
      try {
        action(...args);
      } catch (error) {
        if (import.meta.env?.DEV)
          console.warn("Weather renderer stopped", error);
        canvas.style.display = "none";
        if (world) world.style.display = "none";
        report("failed", "render");
        destroy();
      }
    };
  }
  const refresh = guard(schedule);
  const opening = host.seasonPreview ? undefined : createOpening(
    world,
    host.seasonPreview,
    refresh,
    () => land?.uploading,
    image,
  );
  const resize = guard(resizeCanvas);
  const tick = guard(drawFrame);
  const lakeTask = lakePaintTask(
    guard((now, interval) => {
      if (!p || paused || document.hidden || reduced.matches) return;
      commitFrame(now, interval);
    }),
  );

  const windowTask = windowPaintTask(
    guard((now, interval) => {
      if (!p || paused || document.hidden || reduced.matches || quiet ||
          !largeWindow || now - searchActivity(false) < inputWindow) return;
      commitFrame(now, interval);
    }),
    (now, age) => land?.windowDelay(now, age) ?? 0,
    () => performance.now(),
    (retry, ms) => setTimeout(guard(retry), ms),
  );

  function searchActivity(lake) {
    const input = host.searchInputAt?.() ?? -Infinity;
    return lake ? Math.max(input, host.searchIntentAt?.() ?? -Infinity) : input;
  }

  const startupEdit = () => searchActivity(true);

  function wakeLandscape() {
    // The pending animation frame also polls uploads and the first seasonal
    // photo. Rescheduling it on every poll would keep its time step at zero.
    if (
      frame != null &&
      !paused &&
      !quiet &&
      !reduced.matches &&
      !document.hidden &&
      land?.pending &&
      (world.dataset.prelight || (opening && world.closest(".atmos")?.dataset.opening))
    )
      return;
    refresh();
  }

  function loadLandscape() {
    if (
      !world ||
      !p ||
      !opacity ||
      !skyMap ||
      land ||
      loading ||
      options.config?.landscape === false
    )
      return;
    loading = true;
    import("./landscape/index.js")
      .then(({ landscape }) => {
        if (disposed) return;
        land = landscape(world, image, wakeLandscape, ui, host.seasonPreview);
        loading = false;
        refresh();
      })
      .catch(() => {
        loading = false;
        refresh();
      });
  }
  let skyMap = null,
    lens = null,
    contacts,
    view = null,
    clip = null,
    tile = null;
  let p = null,
    opacity = 0,
    blur = 0,
    reflection = null;
  let w,
    h,
    s,
    density,
    quality = pacing.reset(),
    frame,
    last = 0,
    lastPaint = 0;
  let t = 0,
    flash = null;
  const particles = [],
    glass = createGlass();
  const patterns = {};
  let metering;

  // Only the 2D fallback grades the underlay. A rendered WebGL scene already
  // includes its own exposure and the foreground canvas stays transparent.
  function fallbackSky(motion, environment) {
    const { value, transitioning } = environment;
    skyChanging = transitioning;
    const { cirrusDrift } = motion.layers;
    const light = canvasLight(value);
    host.onTint?.(light.tint.toFixed(3));
    return {
      ...light,
      highCloud: { depth: value.veilDepth, offset: cirrusDrift[0] },
      sun: value.sun,
      moon: value.moon,
      ice: value.ice,
      light: light.day,
      surfaceRain: value.surfaceRain,
    };
  }

  // The sky mask hides the disc below the ridge. Never relocate it.
  function fallbackOrb({ sun, moon, lunar }) {
    const body = lunar ? moon : sun;
    const [u, v] = project(body, view.camera);
    const x = ((u * view.cols - view.sx) / view.sw) * w;
    const y = ((v * view.rows - view.sy) / view.sh) * h;
    const radius = view.camera.unitSky
      ? (lunar ? 1740 / 384400 : 0.004675) * w * view.cols / (Math.PI * view.sw)
      : ((lunar ? 0.009 : 0.006) * h * view.rows) / view.sh;
    view.orb =
      body.alt >= 0 && x >= 0 && x <= w && y >= 0 && y <= h
        ? {
            x,
            y,
            radius,
            phase: body.phase,
            lit: body.lit,
            roll: lunarTilt(sun, moon),
          }
        : null;
  }

  function fit() {
    if (!p) return;
    const nextWidth = Math.max(1, canvas.clientWidth),
      nextHeight = Math.max(1, canvas.clientHeight);
    const needsWindowBudget = !!skyMap?.windowWeather && !mobileViewport() &&
      largeSurface(nextWidth, nextHeight, window.devicePixelRatio || 1);
    if (largeWindow !== needsWindowBudget || (largeWindow && (w !== nextWidth || h !== nextHeight)))
      quality = pacing.reset(modest);
    largeWindow = needsWindowBudget;
    if (w !== nextWidth || h !== nextHeight) {
      reflection = null;
      w = nextWidth;
      h = nextHeight;
      view = null;
      clip = null;
      contacts = undefined;
      metering = null;
      if (skyMap && opacity > 0) {
        const { width, height, cols, rows, regions } = skyMap;
        const interior = skyMap.type === "interior";
        const runs = interior ? regions?.window : regions?.protected;
        if (
          cols > 0 &&
          cols <= 1024 &&
          rows > 0 &&
          rows <= 1024 &&
          width > 0 &&
          height > 0
        ) {
          const mask = expand(runs, cols * rows);
          if (mask) {
            const crop = coverCrop(
              width,
              height,
              w,
              h,
              blur,
              landscapeLens(skyMap),
            );
            clip = {
              img: skyTile({ mask, cols, rows }),
              interior,
              sx: (crop.sx * cols) / width,
              sy: (crop.sy * rows) / height,
              sw: (crop.sw * cols) / width,
              sh: (crop.sh * rows) / height,
            };
          }
        }
        const avoid = host.avoidRects?.() ?? [];
        view = projectSky(skyMap, w, h, blur, avoid);
      }
      tile = view ? skyTile(view) : null;
      flash = null;
    }
    const budget = weatherBudget(w, h, window.devicePixelRatio, quality);
    s = budget.scale;
    density = budget.density;
    const native = skyMap?.native || skyMap?.resources?.version === 2;
    const scale = native ? particleRatio(w, h, wallpaperRatio(w, h, quality), quality,
      quality < .9 && largeWindow && (p.rain || p.snow)) : budget.resolution;
    const round = native ? Math.round : Math.ceil;
    const width = Math.max(1, round(w * scale)),
      height = Math.max(1, round(h * scale));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    g.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
    populate();
  }

  function populate() {
    const count = Math.round(
      density *
        (p.snow
          ? 100 + 470 * p.intensity
          : p.rain
            ? 130 +
              745 * p.intensity +
              1180 * (p.surfaceRain ?? p.intensity) ** 2
            : p.mode === "夜晚" || (lens && p.mode === "晴天")
              ? 137
              : 0),
    );
    // Spawn by particle index, not by the number of unrelated texture or
    // UI allocations. Existing particles keep their local physics on resize.
    const grid = Math.round((options.lat ?? 0) * 100) * 36001 +
      Math.round((options.lon ?? 0) * 100);
    while (particles.length < count) {
      const random = motionRandom(grid ^ Math.imul(particles.length + 1, 2654435761));
      particles.push({
        x: random(),
        y: random(),
        depth: random(),
        seed: random() * tau,
      });
    }
    particles.length = count;
  }

  function applyProfile(now) {
    const { profile, alpha, active } = overlay.sample(now, reduced.matches);
    const restart = p?.mode !== profile?.mode || p?.night !== profile?.night;
    if (restart) {
      particles.length = 0;
      if (!windowProfile(skyMap) || p?.snow || profile?.snow) glass.reset();
      metering = null;
      contacts?.clear();
      flash = null;
      reflection = null;
    }
    const resample =
      restart ||
      p?.intensity !== profile?.intensity ||
      p?.surfaceRain !== profile?.surfaceRain;
    p = profile;
    changing = active;
    const value = String(optics.opacity * alpha);
    if (canvas.style.opacity !== value) canvas.style.opacity = value;
    if (p && w && resample) populate();
  }

  function paint(dt, skyDt = dt, landscapeTick = false) {
    const now = performance.now();
    if (changing) applyProfile(now);
    const environment = sampleEnvironment(
      options,
      destination,
      skyMap,
      Date.now(),
      now,
      reduced.matches,
    );
    if (quiet && !changing && !skyChanging) dt = 0;
    t += dt;
    const config = options.config || {};
    const frozen = quiet || reduced.matches;
    const motion = sampleSky(environment, frozen ? 0 : skyDt,
      !frozen && config.weatherFx !== false);
    const gust = gustEnvelope(motion.time);
    const indoor = skyMap?.type === "interior";
    const native = skyMap?.native || skyMap?.resources?.version === 2;
    const particlesOn = config.weatherFx !== false && (!indoor || !!clip);
    const rainOn = particlesOn && p.rain;
    const pattern = rainOn ? rainPattern(motion.time, motion.shower) : null;
    const impact = particlesOn && config.landscape !== false && (p.rain || p.snow || glass.wet)
      ? windowRain(environment.value, p, motion.time, pattern?.[0]) : null;
    const pane = impact && !p.snow && !reduced.matches && config.glassFx !== false
      ? glass.advance(p,w,h,s,dt,density,impact) : null;
    if (pane) {
      pane.quality=quality;
      pane.time=t;
      pane.raining=rainOn;
    }
    let advanced = false;
    const rainStep = (frame, depth, rendered) => {
      advanced = true;
      const wind =
        impact?.cross ?? frame?.wind ?? p.wind * (1 + (gust * p.gust) / Math.max(1, p.speed));
      // The fallback has no GPU climate frame. Use the same rate curve.
      if (!frame?.rainPattern)
        frame = {
          ...frame,
          wind,
          rainPattern: pattern,
          surfaceRain: rainFlux(p.surfaceRain ?? p.intensity, pattern[0]),
        };
      let water = null;
      if (opacity > 0 && config.landscape !== false && !reduced.matches) {
        if (contacts === undefined) contacts = rainContacts(skyMap, w, h, blur);
        water = contacts;
        water?.begin(p, frame, options, t, s, environment.value.ice);
      } else contacts?.clear();
      const airborne = impact ? {...frame,alongView:impact.along,wind} : frame;
      advanceRain(particles, p, airborne, depth, water, w, h, s, wind, dt);
      const events = rendered && water?.impulses();
      return events ? { events, rows: water.rows } : null;
    };
    ui.refresh?.(w, h);
    const typing = now - searchActivity(land?.measuredLake) < inputWindow;
    const deferMeter =
      typing &&
      !!metering &&
      !changing &&
      !skyChanging &&
      !environment.transitioning;
    const manualPhoto =
      environment.observation.source === "preview" ? options.manualPhoto : null;
    const missingBase = host.seasonPreview && options.sceneIssue === "wallpaper-image";
    const enhanced =
      opacity > 0 &&
      config.landscape !== false &&
      !missingBase &&
      land?.draw({
        startupEdit: opening && !reduced.matches ? startupEdit : undefined,
        paintStart: now,
        lightTrial: host.lightTrial === true,
        photoPass: host.lightTrial === true ? host.photoPass : undefined,
        localEmitter: host.lightTrial === true ? host.localEmitter : undefined,
        environment,
        motion,
        manualPhoto,
        map: skyMap,
        w,
        h,
        s,
        blur,
        quality,
        spaced: pacing.spaced,
        p: destination,
        rainStep: rainOn ? rainStep : null,
        pane,
        mobileFrame: mobileViewport(),
        landscapeTick,
        nativeWindow: largeWindow && !quiet && !reduced.matches,
        detailed: pacing.detailed,
        paired:
          (quality === 1 || mobileViewport()) &&
          (typing || pacing.paired) &&
          particlesOn &&
          (p.rain || p.snow) &&
          !changing &&
          !skyChanging &&
          !quiet,
        deferMeter,
        rainPattern: pattern,
        t,
        dt,
        options,
        quiet: quiet || reduced.matches,
        reduced: reduced.matches,
      });
    if (host.lightTrial === true && host.presentationLayer) {
      const day = enhanced?.trialDaylight;
      if (day !== presentedDay || presentedShade !== config.shade) {
        presentedDay = day;
        presentedShade = config.shade;
        updatePresentation(host.presentationLayer, day, config.shade);
        syncOptics(opacity, blur, config);
      }
    }
    if (capture) {
      const appearance = enhanced?.appearance;
      if (
        !reflection ||
        !appearance ||
        capture.owner !== enhanced.captureGlass ||
        capture.width !== world.width ||
        capture.height !== world.height ||
        appearance.pending ||
        appearance.changed ||
        !particlesOn ||
        !(p.rain || p.snow) ||
        reduced.matches ||
        config.glassFx === false
      ) {
        cancelGlass();
      } else if (capture.failed) {
        // A failed transfer falls back to the original native capture.
        asyncGlass = false;
        cancelGlass();
      } else if (capture.image) {
        reflection = capture.image;
        capture = null;
      } else if (enhanced.rendered) capture.submitted();
    }
    if (enhanced?.appearance) host.onAppearance?.(enhanced.appearance);
    skyChanging = !!(
      enhanced?.frame?.transitioning || enhanced?.appearance?.pending
    );
    const expectsLandscape =
      skyMap && config.landscape !== false && opacity > 0;
    const waiting =
      expectsLandscape &&
      !missingBase &&
      (loading || (!enhanced && land?.pending));
    opening?.paint(
      // Use the landscape clock for both water passes, even on slow frames.
      expectsLandscape && !reduced.matches && !options.sceneIssue
        ? { map: skyMap, environment, manualPhoto, w, h, blur, t: motion.time }
        : null,
      waiting,
      !!enhanced,
    );
    const fallback = !enhanced && particlesOn && !indoor && !waiting;
    const light = fallback && lens ? fallbackSky(motion, environment) : null;
    const css = fallback ? sky(p, light) : "";
    if (canvas.dataset.sky !== css) {
      canvas.dataset.sky = css;
      canvas.style.background = css;
    }
    const wind = enhanced
      ? enhanced.frame.wind
      : p.wind * (1 + (gust * p.gust) / Math.max(1, p.speed));
    const travel = motion.travel * s;
    // A clear weather layer has no alpha to clip. Keep advancing the full
    // 3D scene, but avoid touching three transparent 4K surfaces every tick.
    const blank = enhanced && !enhanced.foliage &&
      !(particlesOn && (p.rain || p.snow || pane || (p.flash && view && !waiting)));
    if (blank) {
      if (foregroundDirty) g.clearRect(0, 0, w, h);
      foregroundDirty = false;
    } else {
      foregroundDirty = true;
      g.clearRect(0, 0, w, h);
      if (!enhanced && !waiting && particlesOn && p.fog) {
        clouds(g, patterns, p, w, h, travel, t, light?.day);
      } else if (
        particlesOn &&
        !indoor &&
        !enhanced &&
        !waiting &&
        (!view || config.landscape === false) &&
        (p.cloud || p.storm)
      ) {
        // No semantic sky on an unprocessed custom wallpaper. Ambient motion
        // stays soft and never invents a visible sun or a lightning origin.
        g.save();
        clouds(
          g,
          patterns,
          { ...p, cover: p.cover * 0.35 },
          w,
          h * 0.55,
          travel,
          t,
        );
        g.restore();
      } else if (
        particlesOn &&
        view &&
        !waiting &&
        config.landscape !== false &&
        (!enhanced || p.flash)
      ) {
        const { top, bottom, sx, sy, sw, sh, bolts } = view;
        if (p.mode === "晴天" || p.mode === "夜晚") {
          if (light && view.camera) {
            if (light.stars && !particles.length) populate();
            fallbackOrb(light);
          }
          celestial(g, p, w, s, t, particles, view, light);
        }
        if (p.cloud || p.fog || p.rain || p.snow) {
          if (!enhanced) {
            // Follow the visible opening, including skies framed by an arch
            // or canopy that begin well below the top of the viewport.
            g.save();
            g.translate(0, top);
            const extent = Math.max(
              h * 0.42,
              Math.min(h * 1.4, (bottom - top) * 2.6),
            );
            clouds(
              g,
              patterns,
              p,
              w,
              extent,
              travel,
              t,
              light?.day,
              light?.highCloud,
            );
            g.restore();
          }
          if (p.flash && !reduced.matches && !quiet && bolts.length) {
            if (motion.strike && flash?.event !== motion.strike) {
              const origins = enhanced?.stormCells?.(bolts) ?? bolts;
              flash = origins.length ? discharge(origins, motion.strike) : null;
            }
            if (flash && motion.strike) {
              flash.age = motion.time - motion.strike.at;
              lightning(g, s, flash);
            } else flash = null;
          }
        }
        // Mask the entire sky pass in one operation. Rain, snow and drops
        // are in front of the scenery and must not be clipped.
        g.globalCompositeOperation = "destination-in";
        const skyClip = enhanced?.mask?.("sky");
        if (skyClip) g.drawImage(...skyClip);
        else g.drawImage(tile, sx, sy, sw, sh, 0, 0, w, h);
        g.globalCompositeOperation = "source-over";
      }

      if (enhanced) enhanced.drawLeaves(g);
      if (particlesOn && (p.rain || p.snow || pane)) {
        let illumination;
        if (rainOn) {
          const frame = enhanced?.frame ?? light;
          if (!advanced) rainStep(frame, null, false);
          if (enhanced?.rendered && !deferMeter)
            metering = enhanced.rainMeter(t, frame.transitioning || !metering);
          if (!enhanced) metering = null;
          illumination = rainLight(p, frame, metering);
          paintRain(g, particles, w, h, illumination, metering);
          contacts?.paint(g, illumination);
        } else {
          contacts?.clear();
          if (p.snow) snowfall(g, p, w, h, s, t, particles, dt, impact?.cross ?? wind);
        }
        // Sample the actual lit frame at most once per interval, never per drop.
        if (!reduced.matches && t >= 0.1 && config.glassFx !== false) {
          const refracted = !!(pane && enhanced?.wetPane);
          if (enhanced?.appearance?.changed) reflections.invalidate();
          if (
            !refracted && enhanced?.rendered &&
            !capture &&
            (!enhanced.appearance?.pending || reflection === null) &&
            reflections.due(t, {
              missing: reflection === null,
              preview: options.previewNow != null,
              river: enhanced.frame.measuredRiver,
              moving: environment.transitioning,
              typing,
              defer: quiet || enhanced.appearance?.pending,
            })
          ) {
            const lightX = Math.max(
              -0.55,
              Math.min(
                0.55,
                (enhanced.frame.light < 0.4
                  ? enhanced.frame.moon[0]
                  : enhanced.frame.sunX) - 0.5,
              ),
            );
            // Only the lit sample has lightX. Keep initial sampling and
            // lens blur/crop on the original path, including legacy scenes.
            if (
              enhanced.appearance &&
              asyncGlass &&
              enhanced.captureGlass &&
              reflection?.lightX != null &&
              native &&
              !blur &&
              world.width * h === world.height * w
            ) {
              capture = enhanced.captureGlass(optics, lightX);
              capture.owner = enhanced.captureGlass;
            } else {
              reflection =
                reflectedWallpaper(world, w, h, blur, optics, true, native) ||
                false;
              if (reflection) reflection.lightX = lightX;
            }
          }
          if (
            !enhanced &&
            reflection === null &&
            opacity > 0 &&
            image.complete && image.naturalWidth
          )
            reflection =
              reflectedWallpaper(
                image,
                w,
                h,
                blur,
                optics,
                false,
                native,
                landscapeLens(skyMap),
              ) || false;
          glass.paint(
            g,
            p,
            w,
            h,
            s,
            dt,
            wind,
            reflection,
            opacity,
            density * (pattern ? Math.sqrt(pattern[0]) : 1),
            illumination,
            pane,
            refracted,
          );
        }
      }
      if (clip) {
        g.save();
        const { img, sx, sy, sw, sh, interior } = clip;
        g.globalCompositeOperation = interior
          ? "destination-in"
          : "destination-out";
        const matte = enhanced?.mask?.(interior ? "window" : "protected");
        if (matte) g.drawImage(...matte);
        else g.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
        g.restore();
      }
      g.save();
      g.globalCompositeOperation = "destination-out";
      g.drawImage(ui.canvas, 0, 0, w, h);
      g.restore();
    }

    if (world && enhanced) {
      const tier = quality < .7 ? "smooth" : quality < .9 ? "balanced"
        : pacing.spaced ? "paced" : "full";
      if (world.dataset.renderTier !== tier) world.dataset.renderTier = tier;
      const compiler = land.bounded ? "safe" : "standard";
      if (world.dataset.compilerPath !== compiler) world.dataset.compilerPath = compiler;
    }
    if (waiting) report("loading");
    else {
      const issue =
        options.sceneIssue ||
        (expectsLandscape &&
          (land?.issue || (!enhanced && "landscape-unavailable"))) ||
        (quality < 1 && "frame-budget");
      if (issue) report("degraded", issue);
      else report(enhanced || particlesOn ? "ready" : "static");
    }
    // Ignore one-time decoding and shader linking in the steady budget.
    if (waiting) return null;
    // A skipped lake submission costs little CPU but still missed a frame.
    return enhanced?.frame?.measuredLake && !enhanced.rendered && !changing && !skyChanging;
  }

  function drawFrame(now) {
    windowTask.cancel();
    frame = undefined;
    if (!p || paused || document.hidden || reduced.matches) return;
    frame = requestAnimationFrame(tick);
    const busy = options.config?.weatherFx !== false && (p.rain || p.snow);
    const start = performance.now();
    const lake =
      busy &&
      (quality === 1 || mobileViewport()) &&
      !quiet &&
      !changing &&
      !skyChanging &&
      land?.measuredLake;
    const activity = searchActivity(lake);
    const lakeEditing = lake && start - activity < inputWindow;
    const interval = pacing.interval(
      quiet && !changing && !skyChanging,
      busy && quality > 0.6,
      last,
      activity,
      start,
      lakeEditing,
    );
    // A queued 4K window callback can carry an old vsync timestamp.
    // Pace both traffic and weather from the actual start of the draw.
    if (largeWindow) now = start;
    const nativeWindow = largeWindow && !quiet && start - activity >= inputWindow;
    if (!pacing.due(now, last, interval, nativeWindow)) return;
    if (
      last &&
      lake &&
      (lakeEditing || (!mobileViewport() && pacing.paired)) &&
      !lakePaintDue(start, lastPaint, activity)
    )
      return;
    if (lakeEditing) {
      lakeTask.enqueue(now, interval);
      return;
    }
    lakeTask.cancel();
    if (nativeWindow && last && !changing && !skyChanging && land) {
      windowTask.submit(now, last, interval);
      return;
    }
    commitFrame(now, interval);
  }

  function commitFrame(now, interval) {
    // Advance from the animation clock, but account only for work done
    // here. Queuing behind an edit is not time spent drawing the scene.
    const start = performance.now();
    const elapsed = now - last;
    // Bound particle physics separately. A 10 Hz landscape must travel
    // as far as a 60 Hz landscape in one second of active animation.
    const seconds = last ? elapsed / 1000 : 0;
    const missed = paint(Math.min(0.066, seconds), seconds, interval === landscapeInterval);
    lastPaint = start;
    if (!changing && !skyChanging && !ongoing()) {
      cancelAnimationFrame(frame);
      frame = undefined;
      return;
    }
    // A WebGL adapter is available only after the first landscape draw.
    // Do not infer low performance from a hidden renderer string.
    const adapterChanged = modest !== !!land?.modest;
    modest = !!land?.modest;
    const nextQuality = adapterChanged ? pacing.reset(modest) : pacing.observe(
      interval,
      last ? elapsed : 0,
      performance.now() - start,
      quality,
      missed,
    );
    last = now;
    if (nextQuality !== quality) {
      quality = nextQuality;
      const width = canvas.width, height = canvas.height;
      fit();
      // No extra 4K submission on the same animation tick. Only a resize
      // clears the canvas and needs an immediate repaint.
      if (!largeWindow || width !== canvas.width || height !== canvas.height) paint(0);
    }
  }

  function ongoing() {
    const fx =
      options.config?.weatherFx !== false &&
      (skyMap?.type !== "interior" || !!clip);
    const scene = opacity > 0 && options.config?.landscape !== false && skyMap;
    if (status === "degraded" && host.seasonPreview && world?.style.display !== "block")
      return fx && (p.rain || p.snow);
    const motion =
      (scene && (view || skyMap.regions?.water || skyMap.regions?.trees)) ||
      (fx && p.cloud);

    return motion || (fx && (p.snow || p.rain || p.fog || glass.wet));
  }

  function schedule() {
    lakeTask.cancel();
    windowTask.cancel();
    cancelAnimationFrame(frame);
    frame = undefined;
    last = 0;
    if (paused || document.hidden) {
      land?.pause();
      cancelGlass();
      report("paused");
      return;
    }
    land?.resume();
    if (!p) {
      if (options.sceneIssue) report("degraded", options.sceneIssue);
      else report("static");
      return;
    }
    if (reduced.matches || (!changing && !skyChanging && !ongoing())) {
      paint(0);
      // A synchronous restoration draw can turn a still into a moving scene.
      if (!reduced.matches && ongoing() && frame == null)
        frame = requestAnimationFrame(tick);
    } else frame = requestAnimationFrame(tick);
  }

  function resizeCanvas() {
    fit();
    refresh();
  }

  const loaded = guard(() => {
    reflection = null;
    land?.imageLoaded();
    refresh();
  });

  function update(next, alpha = 1, blurRadius = 0, mask = null, context = {}) {
    // A preview update may reuse the next rAF without calling schedule.
    lakeTask.cancel();
    windowTask.cancel();
    const now = performance.now();
    const prev = options;
    const firstObservation = mask === skyMap && opening?.initialWeather(mask, prev, context);
    options = { ...context, transitionAtMs: now, firstObservation };
    const preview = context.previewNow != null;
    const wasPreview = prev.previewNow != null;
    if (
      preview &&
      (prev.previewNow !== context.previewNow ||
        prev.live !== context.live ||
        prev.config?.glassFx !== context.config?.glassFx)
    )
      reflections.invalidate();
    lens = context.config?.landscape !== false && landscapeLens(mask);
    if (lens) next = particleProfile(next);
    syncOptics(alpha, blurRadius, context.config);
    if (
      prev.bg !== options.bg ||
      (prev.live !== options.live && !(preview && wasPreview)) ||
      prev.config?.landscape !== options.config?.landscape
    )
      reflection = null;
    if (
      !mask ||
      !next ||
      !alpha ||
      context.config?.landscape === false
    )
      land?.clear();
    // Weather refreshes and changes in frame budget reuse the projection.
    const nextBlur = Math.max(0, Number(blurRadius) || 0);
    const opacityChanged = Boolean(opacity > 0) !== Boolean(alpha > 0);
    if (skyMap !== mask) glass.reset();
    if (skyMap !== mask || opacityChanged || !!blur !== !!nextBlur)
      w = undefined;
    skyMap = mask;
    const reset =
      preview !== wasPreview ||
      prev.bg !== context.bg ||
      prev.config?.weatherFx !== context.config?.weatherFx;
    if (
      reset ||
      !next ||
      prev.manualPhoto !== context.manualPhoto ||
      prev.previewNow !== context.previewNow ||
      prev.config?.glassFx !== context.config?.glassFx
    )
      cancelGlass();
    if (reset || (preview && prev.previewNow !== context.previewNow))
      metering = null;
    if (reset) {
      particles.length = 0;
      contacts?.clear();
      flash = null;
    }
    if (reset || prev.config?.glassFx !== context.config?.glassFx)
      glass.reset();
    if (
      reset ||
      !destination ||
      !next ||
      prev.live !== context.live ||
      next.mode !== destination.mode ||
      next.flash !== destination.flash ||
      next.intensity !== destination.intensity
    ) {
      overlay.move(next, now, reduced.matches || preview || wasPreview || firstObservation);
    }
    destination = next;
    applyProfile(now);
    opacity = alpha;
    if (blur !== nextBlur || (!p?.rain && !p?.snow)) reflection = null;
    blur = nextBlur;
    if (!p) {
      opening?.close();
      canvas.style.background = "";
      canvas.dataset.sky = "";
    }
    loadLandscape();
    if (!p) canvas.width = canvas.height = 1;
    if (!p?.flash) flash = null;
    // Slider and playback updates can arrive faster than paint. Keep the
    // scheduled frame and its dt so droplets and clouds keep moving.
    if (preview && wasPreview && frame != null && p && !reduced.matches) fit();
    else resize();
  }
  // Mobile layout can settle after a background has mounted without a
  // window resize. Use the final CSS box for both physical canvases.
  const box =
    typeof ResizeObserver !== "undefined" &&
    new ResizeObserver(() => {
      if (
        !disposed &&
        p &&
        (canvas.clientWidth !== w || canvas.clientHeight !== h)
      )
        resize();
    });
  if (box) box.observe(canvas);
  window.addEventListener("resize", resize);
  image.addEventListener("load", loaded);
  reduced.addEventListener("change", refresh);
  if (!host.managesVisibility)
    document.addEventListener("visibilitychange", refresh);

  function destroy() {
    if (disposed) return;
    disposed = true;
    if (host.presentationLayer) updatePresentation(host.presentationLayer);
    lakeTask.cancel();
    windowTask.cancel();
    box?.disconnect();
    cancelAnimationFrame(frame);
    if (world) {
      delete world.dataset.renderTier;
      delete world.dataset.compilerPath;
    }
    window.removeEventListener("resize", resize);
    image.removeEventListener("load", loaded);
    reduced.removeEventListener("change", refresh);
    document.removeEventListener("visibilitychange", refresh);
    cancelGlass();
    opening?.close();
    land?.destroy();
  }

  return {
    update: guard(update),
    refresh,
    // The active loop already refreshes the UI mask before rendering.
    // A fade is not a new scene or a manual time change.
    wakeMask() {
      if (frame == null || reduced.matches) refresh();
    },
    pause() {
      paused = true;
      land?.pause();
      refresh();
    },
    resume() {
      if (paused) land?.retryAppearance();
      paused = false;
      refresh();
    },
    retryAppearance() {
      if (disposed || !land?.retryAppearance()) return false;
      refresh();
      return true;
    },
    setQuiet(next) {
      if (quiet === next) return;
      quiet = next;
      refresh();
    },
    destroy,
  };
}

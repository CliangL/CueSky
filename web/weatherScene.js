import { createOpening } from "./landscape/opening.js";
import { weatherTransition } from "./weatherTransition.js";
import { weatherOptics } from "./optics.js";
import { presentation, updatePresentation } from "./landscape/lighting.js";
import { emptyMask } from "./landscape/navigation.js";
import {
  inputWindow,
  lakePaintDue,
  lakePaintTask,
  weatherPacing,
} from "./weatherTiming.js";
import { createEnvironmentTrack } from "./environment.js";
import { motionRandom, skyTimeline } from "./landscape/cloud-state.js";
import { expand, gustEnvelope, lunarTilt, project } from "./landscape/regions.js";
import { canvasLight, particleProfile } from "./landscape/conditions.js";
import { createGlass } from "./glass.js";
import { glassRefresh, sampleGlass } from "./glassLens.js";
import { coverCrop, projectSky, landscapeLens } from "./skyProjection.js";
import { weatherBudget } from "./weatherProfile.js";
import { texture } from "./weatherSprites.js";
import { rainContacts } from "./rainContacts.js";
import { advanceRain, paintRain, rainLight } from "./rainField.js";
import { rainPattern, rainFlux } from "./rainPattern.js";

const { PI, cos, sin } = Math;
const tau = PI * 2;
const wrap = (x, period) => x - Math.floor(x / period) * period;
const saturate = (x) => Math.max(0, Math.min(1, x));

function sky(p, light) {
  if (light) {
    // Quantizing opacity avoids invalidating the whole canvas background on
    // every frame. Only a visible colour change reaches the compositor.
    const alpha = (n) =>
      Math.round(n * 255)
        .toString(16)
        .padStart(2, "0");
    const dark = 1 - light.day;
    const cloud = p.snow ? "#90b3dd" : p.fog ? "#b7c3cf" : "#1b304e";
    const veil = light.day * Math.max(p.cover, p.mist);
    return [
      `linear-gradient(#071942${alpha(0.65 * dark)},#153260${alpha(0.32 * dark)} 30%,#173557${alpha(0.13 * dark)})`,
      `linear-gradient(#ff854a${alpha(0.16 * light.warm)},#ffc17e${alpha(0.37 * light.warm)} 41%,#f0a660${alpha(0.07 * light.warm)})`,
      `linear-gradient(${cloud}${alpha(0.64 * veil)},transparent 56%)`,
    ].join(",");
  }
  if (p.night) return "linear-gradient(#071942a6,#15326052 30%,#17355722)";
  if (p.storm) return "linear-gradient(#0b183acc,#1d254732 52%,#09244344)";
  if (p.mode === "晴天")
    return "linear-gradient(#ffb26155,#ffbd7605 55%,#f0ab4f0b)";
  if (p.fog) return "linear-gradient(#8ca7c650,#bccdda17 65%,transparent)";
  if (p.snow) return "linear-gradient(#90b3ddaa,#aed3ff21 52%,#b1dbff13)";
  if (p.rain || p.mode === "阴天")
    return "linear-gradient(#1b304eac,#10375725 62%,#0d22383a)";
  return "linear-gradient(#5d97c677,transparent 42%)";
}

function stamp(g, img, x, y, r) {
  g.drawImage(img, x - r, y - r, r * 2, r * 2);
}

// The alpha tile stays at segmentation resolution. Bilinear sampling
// smooths the silhouette, with a slight inward fade beside foreground.
function skyTile({ mask, cols, rows }) {
  const tile = document.createElement("canvas");
  tile.width = cols;
  tile.height = rows;
  const ctx = tile.getContext("2d");
  const pixels = ctx.createImageData(cols, rows);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % cols;
    const edge =
      (x && !mask[i - 1]) ||
      (x < cols - 1 && !mask[i + 1]) ||
      (i >= cols && !mask[i - cols]) ||
      (i < mask.length - cols && !mask[i + cols]);
    pixels.data[4 * i + 3] = edge ? 105 : 255;
  }
  ctx.putImageData(pixels, 0, 0);
  return tile;
}

function celestial(g, p, w, s, t, particles, view, light) {
  const { top, bottom, orb } = view;
  const lunar = light?.lunar ?? p.night;
  const disc = light?.disc ?? 1;
  const x = orb?.x,
    y = orb?.y;
  const r = Math.min(orb?.radius || 0, s * (lunar ? 16 : 22));
  g.save();
  if (lunar) {
    const star = texture("sparkle");
    for (let i = 0; i < particles.length; i++) {
      const a = particles[i];
      g.globalAlpha =
        (light?.stars ?? 1) *
        (0.64 + 0.33 * sin(a.seed + t * (1 + a.depth))) *
        (1 - a.y * 0.84);
      const px = a.x * w,
        py = top + a.y * (bottom - top);
      if (i % 8 === 0) stamp(g, star, px, py, s * (2 + 5 * a.depth));
      else {
        g.fillStyle = "#eff6ff";
        g.beginPath();
        g.arc(px, py, s * (0.38 + a.depth), 0, tau);
        g.fill();
      }
    }
    if (!orb) {
      g.restore();
      return;
    }
    g.globalAlpha = disc * (orb.lit ?? 1);
    stamp(g, texture("moon"), x, y, r * 8);
    g.globalAlpha = disc;
    g.translate(x, y);
    g.rotate(orb.roll ?? -0.5);
    g.beginPath();
    if (orb.phase != null) {
      const edge = cos(tau * orb.phase);
      g.arc(0, 0, r, -PI / 2, PI / 2);
      g.ellipse(0, 0, r * Math.abs(edge), r, 0, PI / 2, -PI / 2, edge > 0);
    } else {
      // Generic wallpaper without a calibrated camera.
      g.arc(0, 0, r, 1.23, tau - 1.23);
      g.arc(2 * r * cos(1.23), 0, r, PI + 1.23, PI - 1.23, true);
    }
    g.fillStyle = "#f3f8ff";
    g.fill();
  } else if (orb) {
    const radius = Math.min(w * 0.92, (bottom - top) * 3.8);
    const rays = texture("rays");
    g.translate(x, y);
    g.rotate(0.065 * sin(t * 0.31));
    g.globalAlpha = disc * (0.81 + 0.15 * cos(t * 0.8));
    g.drawImage(
      rays,
      -radius,
      0,
      2 * radius,
      ((2 * radius) / rays.width) * rays.height,
    );
    g.globalAlpha = disc;
    const halo = texture("sun");
    stamp(g, halo, 0, 0, r * (13 + sin(t * 0.83)));
    stamp(g, halo, 0, 0, r * 3.4);
    g.fillStyle = "#fffbe1";
    g.beginPath();
    g.arc(0, 0, r, 0, tau);
    g.fill();
  }
  g.restore();
}

// Two seamless cloud banks travel at different altitudes. Mist drifts lower
// and rolls in ribbons, leaving the sky and the navigation readable.
function clouds(g, patterns, p, w, h, travel, t, day = 1, ice) {
  if (!p.fog && p.cover === 0) return;
  function layer(type, span, y, height, offset, alpha) {
    const atlas = texture(type);
    const x = wrap(offset, span);
    const scale = span / atlas.width;
    g.save();
    g.globalAlpha = saturate(alpha) * (0.32 + 0.68 * day);
    g.translate(x, y * h);
    g.scale(scale, (height * h) / atlas.height);
    g.fillStyle = patterns[type] ??= g.createPattern(atlas, "repeat-x");
    g.fillRect(-x / scale, 0, w / scale, atlas.height);
    g.restore();
  }
  const span = Math.max(0.98 * w, 1.33 * h);
  const cover = p.cover;
  const dark = p.mode === "阴天" || p.storm || p.night || p.rain;
  if (!p.fog) {
    // For a masked sky without WebGL, crossfade the dark banks into
    // a translucent high sheet. Leave precipitation and raw photos alone.
    const sheet =
      ice && !p.rain && !p.storm && !p.snow ? 1 - Math.exp(-ice.depth) : 0;
    if (sheet) {
      g.save();
      g.globalAlpha = sheet * (0.14 + 0.72 * day);
      g.fillStyle = "#b7c8d9";
      g.fillRect(0, 0, w, h);
      g.restore();
      layer("cloud", span * 1.3, -0.06, 0.65, ice.offset * span, 0.62 * sheet);
    }
    layer(
      dark ? "storm" : "cloud",
      span,
      -0.08,
      0.29 + cover * 0.25,
      travel * 0.61,
      ((dark ? 0.18 : 0.29) + cover * 0.68) * (1 - sheet),
    );
    layer(
      dark ? "storm" : "cloud",
      span * 0.78,
      -0.14,
      0.28 + 0.17 * cover,
      travel * 1.31 + 0.35 * span,
      (0.13 + cover * 0.46) * (1 - sheet),
    );
    if (p.storm || p.rain || p.snow)
      layer(
        "mist",
        span,
        0.06,
        0.51,
        travel * 0.42,
        (p.snow ? 0.28 : 0.19) * p.intensity,
      );
  } else {
    const mist = p.mist;
    layer("mist", span, -0.31, 0.93, travel * 0.52, 0.16 + 0.46 * mist);
    layer(
      "mist",
      span * 1.12,
      0.02 + 0.055 * sin(t * 0.23),
      0.61,
      travel + span * 0.4,
      0.16 + 0.62 * mist,
    );
    layer(
      "mist",
      span * 0.84,
      0.31 + 0.03 * cos(t * 0.42),
      0.37,
      travel * 1.42,
      0.19 + 0.64 * mist,
    );
    layer(
      "mist",
      span * 1.37,
      0.48,
      0.6,
      travel * 1.96 + 0.31 * span,
      0.14 + 0.36 * mist,
    );
  }
  g.globalAlpha = 1;
}

function snowfall(g, p, w, h, s, t, particles, dt, wind) {
  for (let i = 0; i < 3; i++) {
    const depth = (i + 1) / 3;
    const velocity = 26 + depth * (64 + 49 * p.intensity);
    const drift = 3.2 * wind * depth;
    g.save();
    g.globalAlpha = 0.34 + 0.61 * depth;
    for (let j = i; j < particles.length; j += 3) {
      const a = particles[j];
      const vx =
        (drift + (12 + depth * 20) * sin(t * (0.56 + a.depth) + a.seed)) * s;
      const vy = velocity * (0.82 + a.depth * 0.32) * s;
      a.x = wrap(a.x + (dt * vx) / (w + 64), 1);
      a.y = wrap(a.y + (dt * vy) / (h + 90), 1);
      const x = a.x * (w + 64) - 32,
        y = a.y * (h + 90) - 38;
      if (i === 2 && a.depth > 0.82) {
        g.save();
        g.translate(x, y);
        // A light clump tumbles around its own axis, occasionally
        // presenting a thinner edge to the viewer.
        const roll = a.seed + t * (0.61 + a.depth * 0.38) * cos(a.seed);
        g.rotate(roll + 0.22 * sin(1.57 * t + a.seed));
        g.scale(1, 0.83 + 0.17 * cos(2.31 * roll));
        stamp(g, texture("flake", a.seed), 0, 0, (4.8 + a.depth * 3.5) * s);
        g.restore();
      } else
        stamp(
          g,
          texture("snow", a.seed),
          x,
          y,
          (0.64 + depth * 1.9 + a.depth * 1.74) * s,
        );
    }
    g.restore();
  }
  g.globalAlpha = 1;
}

// A single soft, localized discharge, never a full-screen strobe.
function discharge(zones, event) {
  const random = motionRandom(event.seed);
  const bolt = new Path2D();
  const {
    x: origin,
    y: start,
    length,
  } = zones[Math.floor(random() * zones.length)];
  const h = length * 2.8;
  function fork(x, y, n, skew) {
    bolt.moveTo(x, y);
    for (let i = 0; i < n; i++) {
      x += h * (skew + (random() - 0.5) * 0.032);
      y += h * (0.005 + random() * 0.014);
      bolt.lineTo(x, y);
      if (n > 13 && i % 9 === 6) {
        fork(x, y, 8, random() < 0.5 ? -0.01 : 0.01);
        bolt.moveTo(x, y);
      }
    }
  }
  fork(origin, start, 28, (random() - 0.5) * 0.013);
  return { origin, start, length, bolt, event, age: 0 };
}

function lightning(g, s, flash) {
  const k = flash.age / 0.88;
  g.save();
  g.globalAlpha = saturate(k * 9) * (1 - k) ** 2;
  stamp(
    g,
    texture("flash"),
    flash.origin,
    flash.start + 0.18 * flash.length,
    1.75 * flash.length,
  );
  g.strokeStyle = "#b9cdff66";
  g.lineWidth = 5 * s;
  g.stroke(flash.bolt);
  g.strokeStyle = "#f1f6ff";
  g.lineWidth = 1.6 * s;
  g.stroke(flash.bolt);
  g.restore();
}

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
      : window.devicePixelRatio || 1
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
  const pacing = weatherPacing();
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
  const opening = createOpening(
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
      opening &&
      land?.pending &&
      world.closest(".atmos")?.dataset.opening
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
    starting = !!host.seasonPreview?.stills?.length,
    lastPlate,
    stillTimer,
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
    quality = 1,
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
    const radius = ((lunar ? 0.009 : 0.006) * h * view.rows) / view.sh;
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
    const scale = native ? window.devicePixelRatio || 1 : budget.resolution;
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
      glass.reset();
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

  function paint(dt, skyDt = dt) {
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
    let advanced = false;
    const rainStep = (frame, depth, rendered) => {
      advanced = true;
      const wind =
        frame?.wind ?? p.wind * (1 + (gust * p.gust) / Math.max(1, p.speed));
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
      advanceRain(particles, p, frame, depth, water, w, h, s, wind, dt);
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
    const missingBase = host.backup && options.sceneIssue === "wallpaper-image";
    const enhanced =
      opacity > 0 &&
      config.landscape !== false &&
      !missingBase &&
      land?.draw({
        startupEdit: opening && !reduced.matches ? startupEdit : undefined,
        paintStart: now,
        lightTrial: host.lightTrial === true,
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
        p: destination,
        rainStep: rainOn ? rainStep : null,
        paired:
          quality === 1 &&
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
    // Only the initial desktop load and actual landscape failures need
    // plates. Later swaps, previews and budget warnings stay on the GPU.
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
    if (host.backup) {
      if (enhanced) {
        starting = false;
        if (host.backup.active) host.backup.recover(world);
      } else if (
        !expectsLandscape ||
        (starting && waiting && options.previewNow != null)
      ) {
        if (host.backup.active) host.backup.clear();
      } else if (!waiting || (starting && environment.localTime)) {
        // Without the city's time zone the selector only knows the default
        // photo. Don't fetch it just to replace it when weather arrives.
        if (!waiting) starting = false;
        host.backup.show(environment, host.seasonPreview.choose, manualPhoto);
      }
    }
    const plate = enhanced ? undefined : host.backup?.current;
    // Static scenery needs only a clock update. Restore events and new
    // observations wake it immediately, precipitation keeps its own motion.
    if (plate && !waiting && options.previewNow == null) {
      stillTimer ??= setTimeout(refresh, 60000);
    } else if (stillTimer != null) {
      clearTimeout(stillTimer);
      stillTimer = undefined;
    }
    if (lastPlate !== plate) {
      lastPlate = plate;
      reflection = null;
    }
    const fallback = !enhanced && particlesOn && !indoor && !waiting;
    const paintSky = fallback && !plate;
    const light = fallback && lens ? fallbackSky(motion, environment) : null;
    const css = paintSky ? sky(p, light) : "";
    if (canvas.dataset.sky !== css) {
      canvas.dataset.sky = css;
      canvas.style.background = css;
    }
    const wind = enhanced
      ? enhanced.frame.wind
      : p.wind * (1 + (gust * p.gust) / Math.max(1, p.speed));
    const travel = motion.travel * s;
    g.clearRect(0, 0, w, h);
    if (!plate && !enhanced && !waiting && particlesOn && p.fog) {
      clouds(g, patterns, p, w, h, travel, t, light?.day);
    } else if (
      particlesOn &&
      !indoor &&
      !plate &&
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
      !plate &&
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
    if (particlesOn && (p.rain || p.snow)) {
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
        snowfall(g, p, w, h, s, t, particles, dt, wind);
      }
      // Sample the actual lit frame at most once per interval, never per drop.
      if (!reduced.matches && t >= 0.1 && config.glassFx !== false) {
        if (enhanced?.appearance?.changed) reflections.invalidate();
        if (
          enhanced?.rendered &&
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
          (plate || (image.complete && image.naturalWidth))
        )
          reflection =
            reflectedWallpaper(
              plate || image,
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
  }

  function drawFrame(now) {
    frame = undefined;
    if (!p || paused || document.hidden || reduced.matches) return;
    frame = requestAnimationFrame(tick);
    const busy = options.config?.weatherFx !== false && (p.rain || p.snow);
    const start = performance.now();
    const lake =
      busy &&
      quality === 1 &&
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
    const elapsed = now - last;
    if (elapsed < interval - 1) return;
    if (
      last &&
      lake &&
      (lakeEditing || pacing.paired) &&
      !lakePaintDue(start, lastPaint, activity)
    )
      return;
    if (lakeEditing) {
      lakeTask.enqueue(now, interval);
      return;
    }
    lakeTask.cancel();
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
    paint(Math.min(0.066, seconds), seconds);
    lastPaint = start;
    if (!changing && !skyChanging && !ongoing()) {
      cancelAnimationFrame(frame);
      frame = undefined;
      return;
    }
    const nextQuality = pacing.observe(
      interval,
      last ? elapsed : 0,
      performance.now() - start,
      quality,
    );
    last = now;
    if (nextQuality !== quality) {
      quality = nextQuality;
      fit();
      paint(0);
    }
  }

  function ongoing() {
    const fx =
      options.config?.weatherFx !== false &&
      (skyMap?.type !== "interior" || !!clip);
    const scene = opacity > 0 && options.config?.landscape !== false && skyMap;
    if (lastPlate && status === "degraded") return fx && (p.rain || p.snow);
    const motion =
      (scene && (view || skyMap.regions?.water || skyMap.regions?.trees)) ||
      (fx && p.cloud);

    return motion || (fx && (p.snow || p.rain || p.fog));
  }

  function schedule() {
    lakeTask.cancel();
    clearTimeout(stillTimer);
    stillTimer = undefined;
    cancelAnimationFrame(frame);
    frame = undefined;
    last = 0;
    if (paused || document.hidden) {
      cancelGlass();
      report("paused");
      return;
    }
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
      if (host.backup?.active) host.backup.clear();
      lastPlate = undefined;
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
    box?.disconnect();
    clearTimeout(stillTimer);
    cancelAnimationFrame(frame);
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

import { wallpaper } from "./wallpaper";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
const lake=undefined;
import { homeBackground } from "./homeBackground.js";
import { releasedLighting } from "./landscape/released-lighting.js";
import { deliveryWidth } from "./optics.js";
import { landscapePosition } from "./skyProjection.js";

function viewport() {
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    ratio: window.devicePixelRatio || 1,
    saveData: navigator.connection?.saveData,
  };
}

// Match the weather canvas's CSS box, including changes to the mobile
// browser bars. Don't wait for the debounced image delivery decision.
function useLandscapePosition(ref, map) {
  const [position, setPosition] = useState(() =>
    landscapePosition(map, window.innerWidth, window.innerHeight),
  );
  useLayoutEffect(() => {
    const box = ref.current;
    const fit = () =>
      setPosition(landscapePosition(map, box.clientWidth, box.clientHeight));
    fit();
    if (!landscapePosition(map)) return;
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [map, ref]);
  return position;
}

// Keep the HTML poster above the loading still, but behind every control.
// The renderer publishes its status at the end of paint. A decoded texture
// alone does not mean the seasonal scene has reached the screen.
function useFirstFrame(layer, world, backdrop, animated, transparent, seasonId) {
  useLayoutEffect(() => {
    const root = document.getElementById("root");
    if (root?.dataset.sunrise !== "") return;
    const scene = layer.current, image = backdrop.current;
    let frame, timeout, settle, deadline = false, leaving = false;
    function check() {
      if (leaving) return;
      const { engineStatus: status, stillStatus } = scene.dataset;
      const painted = world.current?.style.display === "block";
      const still = ["ready", "retained"].includes(stillStatus);
      const loaded = image.complete && image.naturalWidth > 0 &&
        getComputedStyle(image).visibility !== "hidden";
      const opening = scene.dataset.opening && scene.querySelector("canvas[data-startup]");
      const ready = opening || (painted && ["ready", "degraded"].includes(status));
      // The engine can briefly report a static scene while initializing.
      // Only expose a fallback if that state actually persists.
      clearTimeout(settle);
      if (!transparent && !ready) {
        if (!still && !loaded) return;
        if (animated && !deadline && status !== "failed") {
          if (["static", "degraded"].includes(status))
            settle = setTimeout(() => { deadline = true; check(); }, 1400);
          return;
        }
      }
      leaving = true;
      observer.disconnect();
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          if (opening && !opening.isConnected && world.current?.style.display !== "block") {
            leaving = false;
            observe();
            check();
            return;
          }
          clearTimeout(timeout);
          // An opening has already drawn the selected scene. End the cover
          // when its own transition finishes, not a child control's animation.
          let fallback;
          function remove(event) {
            if (event && (event.target !== root || event.pseudoElement !== "::after" ||
                event.propertyName !== "opacity")) return;
            root.removeEventListener("transitionend", remove);
            clearTimeout(fallback);
            delete root.dataset.sunrise;
            delete root.dataset.opening;
          }
          if (opening) {
            root.dataset.opening = "";
            root.addEventListener("transitionend", remove);
          }
          root.dataset.sunrise = "leaving";
          fallback = setTimeout(remove, 950);
        });
      });
    }
    const observer = new MutationObserver(check);
    function observe() {
      observer.observe(scene, { attributes: true, attributeFilter: [
        "data-opening", "data-engine-status", "data-still-status", "data-season-photo",
      ] });
      observer.observe(world.current, { attributes: true, attributeFilter: ["style"] });
    }
    observe();
    image.addEventListener("load", check);
    function releasePoster() {
      deadline = true;
      check();
    }
    timeout = setTimeout(() => {
      // Keep the inexpensive poster when a full scene is still loading.
      // A long stall can still fall back to the available static picture.
      if (animated && scene.dataset.engineStatus === "loading")
        timeout = setTimeout(releasePoster, 25000);
      else releasePoster();
    }, 20000);
    check();
    return () => {
      clearTimeout(timeout);
      clearTimeout(settle);
      cancelAnimationFrame(frame);
      observer.disconnect();
      image.removeEventListener("load", check);
    };
  }, [animated, transparent, seasonId, layer, world, backdrop]);
}

export function Ambient() {
  const ref = useRef(null);
  const backgroundPosition = useLandscapePosition(ref, lake);
  return <div className="ambient" ref={ref} style={{ backgroundPosition }} />;
}

function useStaticMaster(master) {
  const [result, setResult] = useState(null);
  const { hash, bytes } = master ?? {};
  useEffect(() => {
    setResult(null);
    if (!hash) return;
    const request = new AbortController();
    let url;
    import("./alpine-source.js")
      .then(({ alpineSource }) => alpineSource({ hash, bytes }, request.signal))
      .then((image) => {
        if (request.signal.aborted) return;
        url = URL.createObjectURL(image);
        setResult({ hash, url });
      })
      .catch(() => {
        if (!request.signal.aborted) setResult({ hash, url: null });
      });
    return () => {
      request.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [hash, bytes]);
  return hash && result?.hash === hash ? result : null;
}

export default function Atmosphere({
  config: c,
  live,
  mobile,
  preview,
  lightTrial: overrideLighting,
}) {
  const layer = useRef(null),
    canvas = useRef(null),
    world = useRef(null),
    backdrop = useRef(null),
    renderer = useRef(null);
  const [screen, measure] = useState(viewport);
  const [error, fail] = useState(null);
  const opacity = (c.opacity ?? 100) / 100;
  const { aspect } = wallpaper(c, mobile);
  const target = deliveryWidth({
    ...screen,
    aspect,
    builtIn: !c.wall && !(mobile && c.mobileWall),
    blur: c.blur,
    opacity: c.opacity,
  });
  const {
    src,
    original,
    texture,
    staticMaster,
    sky: sceneMap,
    sceneIssue,
  } = wallpaper(c, mobile, target);
  const position = useLandscapePosition(canvas, sceneMap);
  // The registered 4K export has the master's exact dimensions and crop.
  // Custom and out-of-version scenes still use the original image.
  const native = sceneMap?.native || sceneMap?.resources?.version === 2;
  const assembled = useStaticMaster(staticMaster);
  const preferred = assembled?.url ?? (native ? (texture ?? original) : src);
  const fallback = error === preferred;
  const seasonId = native ? sceneMap?.seasonId : undefined;
  // A failed base image can still use the signed season and camera data.
  const sky = native && fallback && !seasonId ? null : sceneMap;
  // Signed native scenes use the same material and lighting eligibility
  // in both orientations. Generic photos continue to use the fallback.
  const lightTrial = overrideLighting ?? releasedLighting(sky);
  const bg = staticMaster && !assembled ? undefined : fallback
    ? native && src !== preferred
      ? src
      : original
    : preferred;
  const [loaded, setLoaded] = useState(null);
  useFirstFrame(layer, world, backdrop, !!sky && c.landscape !== false, opacity === 0, seasonId);
  const builtIn = !c.wall && !(mobile && c.mobileWall);
  useEffect(() => {
    let id;
    function resize() {
      clearTimeout(id);
      id = setTimeout(() => measure(viewport()), 160);
    }
    window.addEventListener("resize", resize);
    const scene = homeBackground(
      layer.current,
      canvas.current,
      backdrop.current,
      world.current,
      seasonId,
      lightTrial,
    );
    renderer.current = scene;
    return () => {
      clearTimeout(id);
      window.removeEventListener("resize", resize);
      scene.destroy();
    };
  }, [seasonId, lightTrial]);
  useEffect(() => {
    function sync() {
      renderer.current.update({
        config: c,
        live,
        preview,
        map: sky,
        bg,
        now: Date.now(),
        opacity,
        blur: c.blur,
        sceneIssue: fallback ? "wallpaper-image" : sceneIssue,
      });
    }
    sync();
    // WebGL tracks the sun independently. Refresh the lightweight renderer
    // at twilight too, even if there has been no new weather observation.
    if (!preview && !live && sky && c.landscape !== false && opacity > 0) {
      const timer = setInterval(() => {
        if (!document.hidden) sync();
      }, 60000);
      return () => clearInterval(timer);
    }
  }, [
    live,
    bg,
    sky,
    c,
    opacity,
    preview,
    fallback,
    sceneIssue,
    seasonId,
    lightTrial,
  ]);
  const filter = c.blur ? "blur(" + c.blur + "px)" : "";
  return (
    <div className="atmos" ref={layer} aria-hidden="true">
      {/* Keep the original mounted for GPU upload, independently of the
          seasonal still that covers it until the first frame has faded in. */}
      <div
        className="scenery"
        data-season={
          (seasonId && !preview && c.landscape !== false && opacity > 0) ||
          undefined
        }
        style={{ opacity, filter }}
      >
        <div
          className="sceneStill"
          data-preview={builtIn || undefined}
          style={{
            backgroundPosition: position,
            objectPosition: position,
            transformOrigin: position,
            transform: c.blur ? "scale(1.08)" : "",
          }}
        >
          <img
            onLoad={() => {
              setLoaded(bg);
              if (!fallback) fail(null);
            }}
            ref={backdrop}
            alt=""
            src={bg}
            data-original-key={staticMaster?.hash}
            data-original-pending={staticMaster && !assembled ? "" : undefined}
            decoding="async"
            fetchPriority="high"
            onError={() => fail(preferred)}
            style={{ objectPosition: position, opacity: loaded === bg ? 1 : 0 }}
          />
        </div>
        <canvas
          key={seasonId}
          data-landscape=""
          ref={world}
          style={{ display: "none" }}
        />
      </div>
      <div
        style={{
          background: c.mask || "#041328",
          opacity: `var(--sky-shade, ${(c.shade ?? 22) / 100})`,
        }}
      />
      <canvas key={seasonId} ref={canvas} />
    </div>
  );
}

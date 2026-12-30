import { createLakeGusts, gustBounds, lakeForcing } from "./lake-gusts.js";
import { motionRows, roadBackdrop } from "./road-backdrop.js";
import { prepareLights, citySlot } from "./light-demand.js";
import { prepareVolume, volumeSlot } from "./cloud-demand.js";
import { waveField } from "./waves.js";
import { deckLight } from "./cloud-state.js";
import optics from "./cloud-optics.glsl?raw";
import directional from "./dusk.glsl?raw";
import { prepareSky, celestial } from "./celestial-demand.js";
import { frameOptics } from "./photo-surfaces/segment.js";
import atmosphere from "./atmosphere.glsl?raw";
import rainfall from "./rainfall.glsl?raw";
import water from "./hydrology.glsl?raw";
import { lakePasses } from "./lake-passes.js";
import margin from "./lake-front.glsl?raw";
import trace from "./visibility.glsl?raw";
import contact from "./contact.glsl?raw";
import { winterLight } from "./winter.js";
import { winterAtlas } from "./winter-demand.js";
import { twilightLight, meterView } from "./twilight.js";
import snowLight from "./snow-light.glsl?raw";
import incidence from "./incidence.glsl?raw";
import terrain from "./material.glsl?raw";
import canopy from "./canopy.glsl?raw";
import environment from "./environment.glsl?raw";
import resolve from "./resolve.glsl?raw";
import segment from "./photo-segment.glsl?raw";
import photoLight from "./photo-light.glsl?raw";
import { environmentPasses } from "./environment-passes.js";
import photoSky from "./photo-sky.glsl?raw";
import { environmentBand, environmentSize, mobileBackdrop, mobileTargets, mobileViewport, passes } from "./plan.js";
import { loadMaps as loadSurfaceMaps } from "./assets.js";
import { cloudModel } from "./cloud-model.js";
import { cloudIrradiance } from "./cloud-irradiance.js";
import { heights } from "./sky-light.js";
import { createSkyView, skyViewSource } from "./sky-view.js";

// Meter the low sun at the atmosphere model's ground reference. Cloud
// boundaries are weather-dependent and must never move this receiver.
// The cloud LUT reports scalar sky irradiance (2 pi). The cosine-weighted
// irradiance on a horizontal diffuse surface integrates over pi.
let groundReference;
export function groundLight(alt) {
  if (!groundReference) {
    const reference = cloudIrradiance(heights[3], 90);
    const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    groundReference = luma(reference.beam) + 0.5 * luma(reference.fill);
  }
  const { beam, fill, visible } = cloudIrradiance(heights[3], alt);
  return {
    solarGround: [...beam, visible],
    diffuseGround: [...fill, groundReference],
  };
}

const shading = snowLight + terrain;
const darkSectors = new Float32Array(8 * 4);
const flatWater = [0, 0, 0, 0];

// A local, reusable sky survey. Its failure must never disable the landscape.
// Start decoding alongside the surface maps, outside the animation loop.
let portableDeck;
async function skySurvey(url) {
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    return image;
  } catch {
    return null;
  }
}
function materialSky(photo, clouds, photoBasin, portable) {
  return (clouds ? "#define VOLUME_CLOUDS\n" : "") +
    (photoBasin ? "#define PHOTO_BASIN\n" : "") +
    (portable ? "#define PORTABLE_CLOUDS\n" : "") +
    segment + "\n" + (photo ? canopy + "\n" + photoLight + "\n" : "") +
    graph.sky;
}

function skySource(sky, useDusk, useDepth, calibrated) {
  return [
    calibrated ? "#define CALIBRATED_DOME" : "",
    useDusk ? "#define DIRECTIONAL_DUSK\n" + directional : oldSky,
    useDepth ? "#define DEPTH_ONLY_AIR" : "",
    sky,
  ].join("\n") + "\n";
}

const separate = "#define SEPARATE_SKY\n";
function surfaceSource(separateSky, brdf) {
  return (separateSky ? separate : "") +
    (brdf ? brdf + snowLight + incidence + terrain : shading) + environment;
}

// Only the camera-independent shaders can start before the texture pack.
// The same source selectors are used after validation. A changed feature
// set, missing registration or different probe cannot adopt stale code.
export async function queueEnvironment(queue, spec) {
  const { prefix, season, clouds, optics, distanceHaze, skyProbe } = spec;
  const photo = !!season;
  const base = (season || "") + materialSky(photo, clouds, false, photo && clouds);
  const facade = optics && await import("./photo-surfaces/index.js");
  const sky = skySource(prefix + (facade ? facade.aerialSource(base) : base),
    true, distanceHaze && photo && !facade, !!facade);
  const land = surfaceSource(!photo, facade && facade.incidentBrdf());
  queue.add(sky, facade ? "#define AIR_RECEIVER\n" + land : land);
  queue.add(sky, !photo ? separate + photoSky :
    (facade || skyProbe) ? skyViewSource(true, !!facade) : photoSky);
}

export async function loadMaps(...args) {
  const { registration, demand } = args[0];
  const riverSelected = registration?.manifest?.version === 2 &&
    registration.manifest.capabilities.river && demand?.flags?.riverChannel !== false;
  const points = (!demand || demand.flags.smokePlumes) && registration?.manifest?.capabilities?.smoke
    ? registration.smoke.points.filter((p) => p.strength > 0)
    : null;
  const [packet, stars, clouds, deck, chimney, riverLibrary, lights] = await Promise.all([
    loadSurfaceMaps(...args),
    prepareSky(demand,args[0]?.visibleSky !== false),
    prepareVolume(args[0]?.clouds,demand?.climate),
    // The full atlas already supplies this plate. Six-map V2 scenes can
    // use the same cloud material without inheriting a registered atlas.
    !args[0]?.clouds || args[0]?.maps?.optics
      ? null
      : (portableDeck ??= import("./storm-deck.webp?inline")
          .then(({ default: url }) => skySurvey(url))
          .catch(() => null)),
    points?.length ? import("./smoke.js") : null,
    riverSelected ? import("./river-material.js").catch(() => null) : null,
    prepareLights(demand,args[1]?.signal),
  ]);
  if (deck) packet.maps.cloudDeck = deck;
  // Both generations have resources.version 2. Select the lighting
  // contract only after the scene manifest and all maps were validated.
  const manifest = args[0]?.registration?.manifest;
  const photo = manifest?.version === 2 && manifest.capabilities.materials;
  const portable = photo && clouds && !packet.maps.optics;
  const photoBasin = !!(
    photo &&
    manifest.capabilities.basin &&
    args[0].panorama &&
    !packet.maps.optics
  );
  const channel =
    photo && manifest.capabilities.river ? args[0].registration : null;
  if (channel && !riverLibrary) {
    packet.close();
    throw Error("Registered river renderer unavailable");
  }
  packet.graph = {
    ...graph,
    demand,
    winterSource: packet.winterSource,
    photoBasin,
    ...(channel && {
      channel, riverLibrary,
      samplers: graph.samplers.map((name) =>
        name === "waveSlopes"
          ? "riverData"
          : name === "gustMap"
            ? "riverBank"
            : name,
      ),
    }),
    initialSky:stars, lightCatalog:lights,
    ...(chimney && { chimney, points }),
    clouds,
    cloudDetail: portable ? (deck ? "plate" : "volume-only") : undefined,
    photoSky: photo && args[0].visibleSky !== false,
    // A calibrated panoramic lake never needs the neutral plate during
    // volume resolve. Other scenes must keep unit 9 for their own plate.
    splitLake: !!(
      !photo &&
      clouds &&
      args[0].panorama &&
      packet.maps.optics &&
      /Windows/.test(globalThis.navigator?.userAgent ?? "")
    ),
    sky: materialSky(photo, clouds, photoBasin, portable),
  };
  return packet;
}

// These switches belong to the selected renderer, never to the scene packet.
// Legacy shaders do not allocate or even compile the two scattering blocks.
// Keep the shared deck sampler neutral when the old path owns cloud colour.
const oldSky = "const vec4 duskState=vec4(0.); float duskMix(){return 0.;}";

// Use only the registered V2 depths. The season composer already updates
// the depth texture in place. A calibrated material pass, when present,
// owns both exposure ratios and extinction. Do not install a second veil.
const depthAir = {
  update(weather, climate) {
    return { airOptics: frameOptics(weather, climate) };
  },
};

export const graph = {
  directionalDusk: false,
  distanceHaze: false,
  waterLight: false,
  riverLight: false,
  sky: optics + atmosphere,
  configure() {
    const useDusk = this.directionalDusk === true;
    const useDepth = this.distanceHaze === true && this.photoSky === true && !this.aerial;
    return {
      ...this,
      directionalDusk: useDusk,
      distanceHaze: useDepth,
      aerial: useDepth ? depthAir : this.aerial,
      sky: skySource(this.sky, useDusk, useDepth, this.aerial && this.aerial !== depthAir),
    };
  },
  samplers: [
    "surfaceData",
    "responseData",
    "irradiance",
    "neutralColor",
    "depthData",
    "opticsData",
    "waveSlopes",
    "waveInput",
    "waveSeed",
    "gustMap",
  ],
  create({ gl, own, max, tx, upload, program, mark, clouds, scope, dispose }) {
    // A fresh extension query can synchronously drain outstanding links.
    // Decide the same optional formats before compiling the first pass.
    // Use the same bounded program on all backends, including embedded
    // Chromium with a nonstandard user agent. Never link the combined FXC path.
    const splitAir = this.facadeLight && this.aerial && this.aerial !== depthAir;
    if (splitAir && !gl.getExtension("EXT_color_buffer_float"))
      throw Object.assign(Error("Missing float attachment"), { sceneIssue: "optics-limited" });
    const floatTarget =
      (this.splitLake || this.openRain) && gl.getExtension("EXT_color_buffer_float");
    const { directionalDusk, winterSource, demand } = this;
    const bounded = this.bounded;
    const volume = clouds && volumeSlot({gl,own,scope,dispose,demand,clouds,bounded});
    const incident = this.facadeLight, aerial = this.aerial;
    const visibility = program(
      incident ? "#define STRUCTURE_VISIBILITY\n" + trace + "\n" + contact : trace,
    );
    const separateSky = bounded && !this.photoSky && this.splitLake;
    const surface = surfaceSource(separateSky, incident?.brdf);
    const reflect = splitAir
      ? environmentPasses(gl, own, program, surface)
      : program(surface);
    const panes=incident && own("Texture");
    let environmentTexture,bankProfile,masterTexture;
    // Keep the two expensive paths out of the same Metal program. Both
    // contribute disjoint coverage to the same native-sized target.
    const calibrated = !!aerial && aerial !== depthAir;
    const { channel, photoBasin, riverLibrary } = this;
    const riverRange = channel && this.riverRange;
    let previousTarget, previousCrop;
    const channelAtlas = this.channelAtlas && aerial && channel?.resources.camera.horizon > 0
      ? riverLibrary.prepareRiverAtlas(this.channelAtlas, channel.height)
      : this.channelAtlas;
    const skyOnWater = directionalDusk && this.waterLight && this.riverLight &&
      channel && this.photoSky;
    // A registered channel owns its neutral plate and may borrow slot 0.
    // Keep the seasonal and unsurveyed paths on their original schedule.
    const riverDome = !!(skyOnWater && channelAtlas && this.riverOptics);
    const readSky = this.sampleSky && (!this.duskProbeOnly || directionalDusk);
    const sample = readSky || skyOnWater
      ? createSkyView(gl, own, program, readSky ? (this.duskProbeOnly ? "dusk" : true) : false,
          !!incident, riverDome, readSky ? dispose : undefined, bounded && this.photoSky)
      : null;
    const addSky = this.photoSky ? (sample?.drawSky ?? program(photoSky)) :
      separateSky ? program(separate + photoSky) : null;
    const bankGeometry = this.riverGeometry;
    const riverControl = channel && riverLibrary.riverSettings(channel);
    const stream = channel
      ? "#define RIVER\n" +
        (skyOnWater ? "#define RIVER_SKY_LIGHT\n" : "") +
        riverLibrary.waves +
        "\n" +
        riverLibrary.rain +
        "\n" +
        (this.riverOptics ?? "") +
        riverLibrary.surface +
        "\n"
      : "";
    const city = this.lightCatalog?.sample ? "#define CITY_WINDOWS\n" : "";
    const composite = (bounded && this.splitLake && floatTarget ? "#define BOUNDED_LAKE\n" : "") +
      (bounded && channel ? "#define BOUNDED_WATER\n" : "") +
      shading + rainfall + margin + water + stream + city + resolve;
    const lake =
      this.splitLake && floatTarget
        ? lakePasses(gl, own, program, shading, composite, resolve)
        : null;
    // Only the final photographic pass with no later display-space
    // overlays can write a linear value into the shared sRGB attachment.
    const directPlate = !!(this.photoSky && this.sharedPlate && !lake &&
      !this.chimney && !this.openRain && (!this.lightCatalog || this.lightCatalog.sample));
    const compose = lake ? null : program(directPlate
      ? "#define DIRECT_PLATE\n" + composite : composite);
    // Same math and full-size draw. Specialise away unreachable frost and
    // interior code so tracking hundreds of rain hits does not spill state.
    const openRain =
      this.openRain &&
      floatTarget &&
      lakePasses(gl, own, program, shading, composite, resolve, true);
    // This renderer owns the context. Each smoke pass follows the same
    // compose program, with no VAO and blending disabled.
    const smoke = this.chimney?.smokePass(gl, own, program, this.points, {
      afterCompose: true,
    });
    const scheduler = passes();
    let previousBand = null;
    // Unit 15 carries the galaxy in the environment pass, then wind
    // in the water pass. Unit 13 is shared by the FFT and cloud cache.
    const galaxyTexture = own("Texture");
    let windTexture;
    // The wave seed and the winter atlas belong to disjoint passes. Keep
    // both at native resolution on devices with 16 fragment texture units.
    const winterTexture = own("Texture");
    let hasWinter = false, winter,
      seedTexture;
    function bindSeedSlot(texture) {
      gl.activeTexture(gl.TEXTURE0 + 14);
      gl.bindTexture(tx, texture);
    }
    function bindGalaxy() {
      gl.activeTexture(gl.TEXTURE0 + 15);
      gl.bindTexture(tx, galaxyTexture);
    }
    function target(slot) {
      const frame = own("Framebuffer");
      let width = 0,
        height = 0;
      return (w, h) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
        if (width !== w || height !== h) {
          upload(slot, null, w, h);
          gl.framebufferTexture2D(
            gl.FRAMEBUFFER,
            gl.COLOR_ATTACHMENT0,
            tx,
            gl.getParameter(gl.TEXTURE_BINDING_2D),
            0,
          );
          if (
            gl.checkFramebufferStatus(gl.FRAMEBUFFER) !==
            gl.FRAMEBUFFER_COMPLETE
          )
            throw Error("Scene buffer unavailable");
          width = w;
          height = h;
        }
        gl.viewport(0, 0, w, h);
        return frame;
      };
    }
    // City lights, depth and traffic must rasterise at the original pixel
    // centres. Shade the backdrop first, then expand it before those passes.
    let backdrop, store, backdropWidth, backdropHeight;
    function cityBackdrop(w, h) {
      if (w !== backdropWidth || h !== backdropHeight) {
        backdrop ??= own("Framebuffer");
        store ??= own("Renderbuffer");
        gl.bindFramebuffer(gl.FRAMEBUFFER, backdrop);
        gl.bindRenderbuffer(gl.RENDERBUFFER, store);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, store);
        gl.bindRenderbuffer(gl.RENDERBUFFER, null);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
          throw Error("Backdrop buffer unavailable");
        backdropWidth = w;
        backdropHeight = h;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, backdrop);
      gl.viewport(0, 0, w, h);
    }
    let lightWidth, lightHeight, plateWidth, plateHeight, photoGrid;
    const bindLight = target(8),
      bindSky = target(3);
    const dimensions = {};
    let hasOptics = false,
      opticalAtlas,
      basin,
      waves,
      gusts,
      full,
      first = true;
    const texture = (slot, bitmap) => {
      upload(slot, bitmap);
      gl.generateMipmap(tx);
      gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    };
    const lamps = citySlot(gl,scope,dispose,demand,this.lightCatalog);
    const roadLayer = lamps && roadBackdrop(gl,own);
    const lights = celestial({gl,own,scope,dispose,demand,initial:this.initialSky,
      directional:directionalDusk,replace(image){
        bindGalaxy();
        try {
          if(image) texture(15,image);
          else {
            gl.texParameteri(tx,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
            upload(15,new Uint8Array(4),1,1);
          }
        } finally {gl.bindTexture(tx,windTexture);}
      }});
    this.initialSky=null;
    return {
      stormCells: volume?.stormCells,
      directPlate,
      skyView: readSky ? sample.view : undefined,
      collectSky: sample?.collect,
      submitted: sample?.submitted,
      skyReady: sample?.ready,
      skyApproaching: sample?.approaching,
      dimensions(kind) {
        return dimensions[kind];
      },
      *prepare(maps, image, area) {
        // Unit zero retains the photographic master through crops and
        // seasonal blends. Never query a live driver for it every frame.
        if (sample) {
          gl.activeTexture(gl.TEXTURE0);
          masterTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
        }
        full = environmentSize(image.naturalWidth, image.naturalHeight, max);
        for (const [kind, img] of Object.entries({
          sky: maps.zones,
          protected: maps.details,
          window: maps.depth,
        })) {
          if (img) dimensions[kind] = [img.width, img.height];
        }
        if (Object.values(maps).some((m) => Math.max(m.width, m.height) > max))
          throw Error("Unsupported material size");
        if (incident) {
          if (incident.w!==full[0] || incident.h!==full[1])
            throw Error("Unregistered facade resolution");
          // Reuse unit 3 during the environment pass. Its original target
          // stays attached to the framebuffer and is restored for resolve.
          gl.activeTexture(gl.TEXTURE0+3);
          environmentTexture=gl.getParameter(gl.TEXTURE_BINDING_2D);
          gl.bindTexture(tx,panes);
          upload(3,incident.texture(),...full);
          gl.texParameteri(tx,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
          gl.texParameteri(tx,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
          gl.bindTexture(tx,environmentTexture);
          yield;
        }
        texture(6, maps.surface);
        yield;
        hasOptics = Boolean(maps.optics);
        const atlas = hasOptics && area.opticalAtlas;
        opticalAtlas = atlas
          ? [atlas.cirrusExtent, atlas.deckExtent, 0, 0]
          : [0, 0, 0, 0];
        // Only a registered open lake uses the spectral wave pass. Keep a
        // valid, neutral sampler for the shared program on other scenes.
        if (channel) {
          if (!maps.river) throw Error("Missing river field");
          upload(12, maps.river);
          yield;
        } else if (area.panorama && (hasOptics || photoBasin)) {
          if (photoBasin && !area.basin) throw Error("Missing lake basin");
          basin = area.basin;
          waves = waveField(gl, own, program);
          waves.prepare(true);
        } else upload(12, new Uint8Array(4), 1, 1);
        gl.activeTexture(gl.TEXTURE0 + 14);
        seedTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
        bindSeedSlot(winterTexture);
        gl.texParameteri(tx, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(tx, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        hasWinter = Boolean(maps.winter || winterSource);
        if (channelAtlas && (hasWinter || !channel)) throw Error("Atlas collision");
        if (channelAtlas) upload(14, channelAtlas);
        else if (winterSource) {
          upload(14, new Uint8Array(4), 1, 1);
          winter = winterAtlas({
            gl, neutral: winterTexture, bind: bindSeedSlot, upload: texture,
            initial: maps.winter, load: winterSource, wake: demand.wake,
            idleMs: demand.budget?.idleMs,
          });
          dispose.push(winter.close);
        } else if (hasWinter) texture(14, maps.winter);
        else upload(14, new Uint8Array(4), 1, 1);
        yield;
        gl.activeTexture(gl.TEXTURE0 + 15);
        windTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
        bindGalaxy();
        gl.texParameteri(tx, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        upload(15, new Uint8Array(4), 1, 1);
        gl.bindTexture(tx, windTexture);
        if (channel) {
          bankProfile=riverLibrary.uploadRiverBank(
            gl,
            {
              width: channel.width,
              height: channel.height,
              horizon: channel.resources.camera.horizon,
              channelAtlas,
              geometry: bankGeometry,
            },
            channel.water.flow,
          );
        } else if (waves) {
          gusts = createLakeGusts();
          gl.activeTexture(gl.TEXTURE0 + 15);
          gl.texImage2D(
            tx,
            0,
            gl.RG8,
            gusts.width,
            gusts.height,
            0,
            gl.RG,
            gl.UNSIGNED_BYTE,
            null,
          );
        } else upload(15, new Uint8Array(4), 1, 1);
        yield;
        volume?.prepare();
        yield;
        if (hasOptics) texture(11, maps.optics);
        else if (maps.cloudDeck) texture(11, maps.cloudDeck);
        else upload(11, new Uint8Array([0, 0, 0, 0]), 1, 1);
        yield;
        if (maps.depth) texture(10, maps.depth);
        else upload(10, new Uint8Array([0, 255, 0, 255]), 1, 1);
        yield;
        if (maps.response) texture(7, maps.response);
        else upload(7, new Uint8Array([190, 145, 128, 128]), 1, 1);
        yield;
        if (maps.albedo) texture(9, maps.albedo);
        else {
          gl.activeTexture(gl.TEXTURE0);
          const t = gl.getParameter(gl.TEXTURE_BINDING_2D);
          gl.activeTexture(gl.TEXTURE0 + 9);
          gl.bindTexture(tx, t);
        }
      },
      draw(w, h, aspect, values, budget) {
        const mobile = mobileViewport();
        const registered = incident || lamps;
        // Driver-safe programs stay linked. Sampling resolution can return
        // to native independently, without reloading the scene.
        const economy = !mobile && !!budget.compact;
        const spaced = budget.spaced && !budget.transitioning && !budget.quiet;
        const adaptive = mobile || budget.adaptiveWindow || economy;
        const { scene, light } = mobileTargets(
          full, registered || budget.adaptiveWindow || economy, adaptive, budget.quality,
        );
        const plate = mobile ? mobileBackdrop(full, light, w, h, values.crop) : full;
        const dims = mobile && !registered ? plate : scene;
        const resized = light[0] !== lightWidth || light[1] !== lightHeight ||
          plate[0] !== plateWidth || plate[1] !== plateHeight;
        const band = environmentBand(dims[0], values.crop, budget.skyLens[1]);
        const bandChanged = band?.[0] !== previousBand?.[0] || band?.[1] !== previousBand?.[1];
        const { relight, environment } = scheduler({
          ...budget, spaced, economy: economy && !budget.transitioning,
          constrained: bounded && (values.climate[1] > 0 || values.cover[0] > .7 || budget.quality < .9),
          size: dims, force: budget.force || bandChanged || resized,
        });
        const {stars,changed,amount,uniforms:skyFields}=lights(budget.climate,values.features[1]>0);
        // Static plates may omit the motion and camera uniforms.
        const uFogFrame = [
          values.air?.[1] ?? 0, budget.lensWarp?.[2] ?? 0,
          budget.skyLens[1] > 0 ? budget.skyLens[0] : (values.camera?.[1] ?? .5),
          values.camera?.[0] ?? aspect,
        ];
        if (resized || !photoGrid) {
          const [mw, mh] = dimensions.sky ?? full;
          const mip = Math.log2(Math.max(1, mw / plate[0], mh / plate[1]));
          const resample = mip > 0 || plate[0] !== dims[0] || plate[1] !== dims[1];
          photoGrid = [plate[0], plate[1], mip, Number(resample)];
        }
        const uniforms = {
          ...values, uFogFrame, photoGrid, reducedAir: Number(economy),
          ...(incident && incident.illumination(values.sun,budget.skyLens,budget.lensWarp,values.skyCamera)),
          ...(aerial ?? depthAir).update(budget.weather, budget.climate, uFogFrame),
          ...(channel && { riverSettings: riverControl }),
          ...(budget.appearance && { seasonRect: budget.appearance.rect }),
          skyLens: [
            budget.skyLens[0],
            budget.skyLens[1],
            +hasOptics,
            budget.skyLens[3],
          ],
          ...skyFields,
          nocturne:[0,0,0,0], meteor:[0,0,0,0],
          lightDir: budget.lightDir,
          winterLight: winterLight(winter ? winter.update(budget) : hasWinter, budget.climate),
          lightCurve: twilightLight(budget.climate),
          ...deckLight(budget.climate),
          ...cloudModel(budget.clouds, budget.climate, budget.motion, amount),
          ...(aerial && aerial !== depthAir && amount > 0 && groundLight(budget.climate.sun.alt)),
          lensWarp: budget.lensWarp ?? [0, 0, 0, 0],
          opticalAtlas,
          state: budget.state,
          calibration: [
            budget.relief,
            budget.climate.iceSweep ?? 0,
            Number(!!basin),
            Number(hasWinter), // recorded bank geometry, independent of GPU residency
          ],
        };
        if(demand && winter)demand.status.winter=winter.state;
        stars?.sample(uniforms, budget);
        if (waves) {
          const forcing = lakeForcing(budget.climate, budget.climate.bearing);
          const time = values.air[0];
          if (gusts.update(time, forcing, budget.reduced)) {
            gl.activeTexture(gl.TEXTURE0 + 15);
            gl.texSubImage2D(
              tx,
              0,
              0,
              0,
              gusts.width,
              gusts.height,
              gl.RG,
              gl.UNSIGNED_BYTE,
              gusts.pixels,
            );
          }
          uniforms.gustBounds = gustBounds;
          // The map includes the tail of the swell after the wind dies.
          // Rain on otherwise still water also needs the fine wave band.
          // Supply an explicit zero when idle so the last FFT cannot leak.
          uniforms.waveBand = flatWater;
          if (gusts.active || values.climate[1] > 0) {
            bindSeedSlot(seedTexture);
            uniforms.waveBand = waves.update(time, forcing.direction);
            bindSeedSlot(winter?.texture ?? winterTexture);
          }
        }
        // Visibility reads the light direction and surface geometry only.
        // Colour still changes on every blend step in reflect and compose.
        if (
          relight ||
          resized ||
          (budget.appearance?.geometryChanged ?? budget.appearance?.changed)
        ) {
          bindLight(...light);
          [lightWidth, lightHeight] = light;
          [plateWidth, plateHeight] = plate;
          visibility(uniforms);
        }
        const volumeChanged=volume?.update(budget.climate,uniforms);
        if(lamps&&bankProfile)demand.status.hasRegisteredBank=true;
        const lampsChanged=lamps?.update(budget,calibrated);
        // Share angular lighting with the atmosphere without an extra texture.
        // On eviction clear all sectors, including their vertical moments.
        if(aerial && lamps){
          const field=demand?.cityField;
          uniforms["citySectors[0]"]=(field?.glow && field.sectors)||darkSectors;
        }
        if (calibrated) {
          uniforms.lightCurve = meterView(uniforms.lightCurve,
            uniforms["citySectors[0]"] ?? darkSectors,
            uniforms.deckMoon[3], budget.climate.moon.alt, budget.climate.cover);
          if (sample) sample.view.lightCurve = uniforms.lightCurve;
        }
        if(lampsChanged && bankProfile && demand.lights?.descriptor?.version===2){
          const data=demand.cityField?.bank??bankProfile;
          if(data!==bankProfile)data.set(bankProfile);
          gl.activeTexture(gl.TEXTURE0+15);
          gl.bindTexture(tx,windTexture);
          // Preserve the static facades after the bank and two traffic rows.
          if(bankGeometry){
            // Retiring the vehicle pass must clear both dynamic rows.
            const header=data===bankProfile ? bankGeometry.subarray(0,12*full[0]) : data;
            gl.texSubImage2D(tx,0,0,0,full[0],3,gl.RGBA,gl.FLOAT,header);
          }
          else gl.texImage2D(tx,0,gl.RGBA32F,full[0],data.length/(4*full[0]),0,gl.RGBA,gl.FLOAT,data);
        }
        const refresh = first || environment || changed || volumeChanged || lampsChanged;
        const target = budget.destination?.linear;
        const sameView = target && previousTarget === target &&
          previousCrop?.every((n, i) => n === values.crop[i]) && !budget.controlsChanged;
        previousTarget = target;
        previousCrop = values.crop;
        if (budget.destination?.linear) {
          budget.destination.cacheOptics = economy || spaced;
          budget.destination.sameLight = !!sameView && !refresh;
        }
        if (refresh) {
          volume?.draw(uniforms);
          bindGalaxy();
          if (sample?.update(uniforms, budget, relight) === false) return null;
          const expand = dims[0] !== plate[0] || dims[1] !== plate[1];
          if (expand) cityBackdrop(...plate);
          else bindSky(...dims);
          // Seed the entire texture once. Later frames only shade the visible
          // strip and its reflection margin. Leave sky metering, city energy
          // and all following passes independent of this scissor.
          const clip = !first && !resized && !bandChanged && band;
          let region = null;
          if (clip) {
            gl.enable(gl.SCISSOR_TEST);
            if (expand) {
              // Keep the extra linear-filter taps at both sides of the blit.
              const scale = plate[0] / dims[0];
              const x = Math.max(0, Math.floor(clip[0] * scale) - 1);
              const end = Math.ceil((clip[0] + clip[1]) * scale) + 1;
              region = [x, 0, end - x, plate[1]];
            } else region = [clip[0], 0, clip[1], dims[1]];
            gl.scissor(...region);
          }
          try {
            if (incident) {
              gl.activeTexture(gl.TEXTURE0+3);
              gl.bindTexture(tx,panes);
            }
            if (splitAir) reflect(uniforms, ...plate, region, economy);
            else reflect(uniforms);
            if (incident) {
              gl.activeTexture(gl.TEXTURE0+3);
              gl.bindTexture(tx,environmentTexture);
            }
            if (addSky) {
              gl.enable(gl.BLEND);
              gl.blendFunc(gl.ONE, gl.ONE);
              addSky(uniforms);
              gl.disable(gl.BLEND);
            }
            if (expand) {
              bindSky(...dims);
              gl.bindFramebuffer(gl.READ_FRAMEBUFFER, backdrop);
              if (clip) gl.scissor(clip[0], 0, clip[1], dims[1]);
              gl.blitFramebuffer(0, 0, ...plate, 0, 0, ...dims, gl.COLOR_BUFFER_BIT, gl.LINEAR);
            }
            lamps?.draw(budget,dims,null,calibrated ? uniforms.airOptics : undefined,uFogFrame);
            stars?.render(uniforms, budget, dims);
            previousBand = band;
          } finally {
            if (clip) gl.disable(gl.SCISSOR_TEST);
          }
        }
        // Only the small surveyed band is restored on intervening frames.
        // Both direct vehicle lights and their water samples use this tick.
        if (lamps && (lamps.dayBounds || lamps.roadBounds)) {
          const target = bindSky(...dims);
          if (roadLayer(target,dims,lamps,refresh) || refresh) {
            lamps.traffic(budget,calibrated ? uniforms.airOptics : undefined,uFogFrame);
          }
        }
        if (refresh || lamps?.roadBounds) {
          gl.activeTexture(gl.TEXTURE0 + 15);
          gl.bindTexture(tx, windTexture);
          const rows=demand?.cityField?.roadRows;
          if(bankProfile && rows)
            gl.texSubImage2D(tx,0,0,1,full[0],2,gl.RGBA,gl.FLOAT,rows);
        }
        if (directPlate) uniforms.plateTarget = [Number(!!budget.destination?.linear),0,0,0];
        gl.bindFramebuffer(gl.FRAMEBUFFER, budget.destination?.frame ?? null);
        gl.viewport(0, 0, w, h);
        // A default framebuffer is disposable. Only reuse the persistent
        // native plate, never a new attachment, camera or lighting state.
        const strip = directPlate && sameView && !refresh &&
          motionRows(h, values.crop, dims, riverRange, lamps);
        if (strip) {
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(0, strip[0], w, strip[1]);
        }
        try {
          // The channel stays registered to the master. One upload per
          // program, no additional textures or work in an ordinary frame.
          if (first && basin) uniforms.basin = basin;
          if (lake) lake.draw(uniforms, w, h);
          else if (
            openRain &&
            !first &&
            hasOptics &&
            uniforms.climate[1] > 0 &&
            uniforms.climate[3] === 0
          )
            openRain.draw(uniforms, w, h);
          else if (skyOnWater && (amount > 0 || (riverDome && !uniforms.climate[3]))) {
            // Restore the original master for the next visibility/land pass.
            const active = refresh || lamps?.roadBounds ? gl.TEXTURE0 + 15 : undefined;
            const restore = sample.bind(active, masterTexture);
            uniforms.duskState[1] = Number(!!restore);
            try {
              compose(uniforms);
            } finally {
              restore?.();
            }
          } else compose(uniforms);
        } finally {
          if (strip) gl.disable(gl.SCISSOR_TEST);
        }
        lamps?.draw(budget,[w,h],uniforms.crop);
        smoke?.render(uniforms, budget, w, h);
        if (budget.destination) gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        if (first) {
          first = false;
          mark();
        }
        return !gl.isContextLost();
      },
    };
  },
};

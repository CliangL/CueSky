import { createLakeGusts, gustBounds, lakeForcing } from "./lake-gusts.js";
import { cloudVolume, loadCloudVolume } from "./cloud-volume.js";
import { waveField } from "./waves.js";
import { deckLight } from "./cloud-state.js";
import cloudOptics from "./cloud-optics.glsl?raw";
import atmosphere from "./atmosphere.glsl?raw";
import rainfall from "./rainfall.glsl?raw";
import water from "./hydrology.glsl?raw";
import { lakePasses } from "./lake-passes.js";
import { uploadRiverBank, riverSettings } from "./river-bank.js";
import river from "./river.glsl?raw";
import riverWaves from "./river-wave.glsl?raw";
import riverRain from "./river-rain.glsl?raw";
import margin from "./lake-front.glsl?raw";
import trace from "./visibility.glsl?raw";
import { winterLight } from "./winter.js";
import { twilightLight } from "./twilight.js";
import snowLight from "./snow-light.glsl?raw";
import terrain from "./material.glsl?raw";
import canopy from "./canopy.glsl?raw";
import environment from "./environment.glsl?raw";
import resolve from "./resolve.glsl?raw";
import photoLight from "./photo-light.glsl?raw";
import photoSky from "./photo-sky.glsl?raw";
import { environmentSize, passes } from "./plan.js";
import { loadMaps as loadSurfaceMaps } from "./assets.js";
import { cloudModel } from "./cloud-model.js";

const shading = snowLight + terrain;
const flatWater = [0, 0, 0, 0];

// A local, reusable sky survey. Its failure must never disable the landscape.
// Start decoding alongside the surface maps, outside the animation loop.
let survey, portableDeck;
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
export async function loadMaps(...args) {
  const registration = args[0]?.registration;
  const points = registration?.manifest?.capabilities?.smoke
    ? registration.smoke.points.filter((p) => p.strength > 0)
    : null;
  const [packet, stars, clouds, deck, chimney] = await Promise.all([
    loadSurfaceMaps(...args),
    // The catalogue, vertex program and survey belong to the visible sky.
    // An occluded sky may still illuminate land through the cloud model.
    args[0]?.visibleSky === false
      ? null
      : (survey ??= import("./stars.js")
          .then(async ({ nightSky, galaxyUrl }) => ({
            nightSky,
            galaxy: await skySurvey(galaxyUrl),
          }))
          .catch(() => {
            survey = undefined;
            return null;
          })),
    args[0]?.clouds ? loadCloudVolume() : null,
    // The full atlas already supplies this plate. Six-map V2 scenes can
    // use the same cloud material without inheriting a registered atlas.
    args[0]?.maps?.optics
      ? null
      : (portableDeck ??= import("./storm-deck.webp?inline")
          .then(({ default: url }) => skySurvey(url))
          .catch(() => null)),
    points?.length ? import("./smoke.js") : null,
  ]);
  if (stars?.galaxy) packet.maps.galaxy = stars.galaxy;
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
  packet.graph = {
    ...graph,
    photoBasin,
    ...(channel && {
      channel,
      samplers: graph.samplers.map((name) =>
        name === "waveSlopes"
          ? "riverData"
          : name === "gustMap"
            ? "riverBank"
            : name,
      ),
    }),
    nightSky: stars?.nightSky,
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
    sky:
      (clouds ? "#define VOLUME_CLOUDS\n" : "") +
      (photoBasin ? "#define PHOTO_BASIN\n" : "") +
      (portable ? "#define PORTABLE_CLOUDS\n" : "") +
      (!photo && clouds && args[0].panorama && packet.maps.optics
        ? "#define ALPINE_CIRRUS_R9\n"
        : "") +
      (photo ? canopy + "\n" + photoLight + "\n" : "") +
      graph.sky,
  };
  return packet;
}

export const graph = {
  sky: cloudOptics + atmosphere,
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
  create({ gl, own, max, tx, upload, program, mark, clouds, nightSky }) {
    // A fresh extension query can synchronously drain outstanding links.
    // Decide the same optional formats before compiling the first pass.
    const floatTarget =
      (this.splitLake || this.openRain) && gl.getExtension("EXT_color_buffer_float");
    const volume = clouds && cloudVolume(gl, own, program, clouds);
    const stars = nightSky?.(gl, own, program);
    const visibility = program(trace);
    const reflect = program(shading + environment);
    // Keep the two expensive paths out of the same Metal program. Both
    // contribute disjoint coverage to the same native-sized target.
    const addSky = this.photoSky ? program(photoSky) : null;
    const { channel, photoBasin } = this;
    const riverControl = channel && riverSettings(channel);
    const stream = channel
      ? "#define RIVER\n" +
        riverWaves +
        "\n" +
        riverRain +
        "\n" +
        (this.riverOptics ?? "") +
        river +
        "\n"
      : "";
    const composite = shading + rainfall + margin + water + stream + resolve;
    const lake =
      this.splitLake && floatTarget
        ? lakePasses(gl, own, program, shading, composite, resolve)
        : null;
    const compose = lake ? null : program(composite);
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
    // Unit 15 carries the galaxy in the environment pass, then wind
    // in the water pass. Unit 13 is shared by the FFT and cloud cache.
    const galaxyTexture = own("Texture");
    let windTexture;
    // The wave seed and the winter atlas belong to disjoint passes. Keep
    // both at native resolution on devices with 16 fragment texture units.
    const winterTexture = own("Texture");
    let hasWinter = false,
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
      };
    }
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
    return {
      stormCells: volume?.stormCells,
      dimensions(kind) {
        return dimensions[kind];
      },
      *prepare(maps, image, area) {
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
        hasWinter = Boolean(maps.winter);
        if (hasWinter) texture(14, maps.winter);
        else upload(14, new Uint8Array(4), 1, 1);
        yield;
        gl.activeTexture(gl.TEXTURE0 + 15);
        windTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
        bindGalaxy();
        gl.texParameteri(tx, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        if (maps.galaxy) texture(15, maps.galaxy);
        else upload(15, new Uint8Array(4), 1, 1);
        gl.bindTexture(tx, windTexture);
        if (channel) {
          uploadRiverBank(
            gl,
            {
              width: channel.width,
              height: channel.height,
              horizon: channel.resources.camera.horizon,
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
        const dims = full;
        const { relight, environment } = scheduler({ ...budget, size: dims });
        const uniforms = {
          ...values,
          ...(channel && { riverSettings: riverControl }),
          ...(budget.appearance && { seasonRect: budget.appearance.rect }),
          skyLens: [
            budget.skyLens[0],
            budget.skyLens[1],
            +hasOptics,
            budget.skyLens[3],
          ],
          lightDir: budget.lightDir,
          winterLight: winterLight(hasWinter, budget.climate),
          lightCurve: twilightLight(budget.climate),
          ...deckLight(budget.climate),
          ...cloudModel(budget.clouds, budget.climate, budget.motion),
          lensWarp: budget.lensWarp ?? [0, 0, 0, 0],
          opticalAtlas,
          state: budget.state,
          calibration: [
            budget.relief,
            budget.climate.iceSweep ?? 0,
            Number(!!basin),
            0,
          ],
        };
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
            bindSeedSlot(winterTexture);
          }
        }
        // Visibility reads the light direction and surface geometry only.
        // Colour still changes on every blend step in reflect and compose.
        if (
          relight ||
          (budget.appearance?.geometryChanged ?? budget.appearance?.changed)
        ) {
          bindLight(...dims);
          visibility(uniforms);
        }
        volume?.bind();
        if (environment) {
          volume?.draw(uniforms);
          bindGalaxy();
          bindSky(...dims);
          reflect(uniforms);
          if (addSky) {
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE);
            addSky(uniforms);
            gl.disable(gl.BLEND);
          }
          stars?.render(uniforms, budget, dims);
          gl.activeTexture(gl.TEXTURE0 + 15);
          gl.bindTexture(tx, windTexture);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, w, h);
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
        else compose(uniforms);
        smoke?.render(uniforms, budget, w, h);
        if (first) {
          first = false;
          mark();
        }
        return !gl.isContextLost();
      },
    };
  },
};

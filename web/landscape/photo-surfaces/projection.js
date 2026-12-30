// Project the photographic plate onto the physical receivers. Material
// programs keep the same lens, phase, linear exposure and sample kernels.
import * as T from "three";
import { backingShader, lookup, backingFragment } from "./context.js";
import opticalPath from "../photo-segment.glsl?raw";
import { floorExposure } from "./interior.js";
import { portalPars } from "./portal.js";
import { nearEnvironment, blendPane, plateTransmission } from "./pane.js";
import { receiverCoords } from "./coverage.js";

export function patch(program, token, chunk) {
  if (!program.fragmentShader.includes(token))
    throw Error("Unsupported physical shader chunk " + token);
  program.fragmentShader = program.fragmentShader.replace(token, chunk);
}
// Evaluate the same r186 transmission twice at the same texel footprint.
// A photographic plate already contains the registered, high-frequency view.
// Keep the optical change relative to zero thickness, plus the native BRDF.
const transmission = T.ShaderChunk.transmission_fragment.match(
  /vec4 transmitted = getIBLVolumeRefraction[\s\S]*?\);/,
)?.[0];
if (!transmission?.includes("material.thickness"))
  throw Error("Unsupported transmission chunk");
const registered = transmission
  .replace("transmitted", "registered")
  .replace("material.thickness", "0.0");
export function projected(material, role, uniforms, coverage, inject = "") {
  const pane = role === "glazing" || role === "facade";
  if (pane)
    Object.assign(material, {
      blending: T.CustomBlending,
      blendEquation: T.AddEquation,
      blendSrc: T.OneFactor,
      blendDst: T.OneMinusSrcAlphaFactor,
      opacity: 1,
    });
  if (role === "facade")
    material.defines = { ...material.defines, PHOTO_FACADE: 1 };
  if (uniforms.uRoomBounce && (role === "glazing" || role === "fabric"))
    material.defines = { ...material.defines, PHOTO_ROOM: 1 };
  material.customProgramCacheKey = () => role;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader =
      opticalPath + receiverCoords + "\nuniform vec4 uAir;\n" +
      "uniform bool uIncidentPass; uniform vec2 uSize; uniform sampler2D uKind,uAxis,uGain,uZone,uScene; uniform vec4 uCrop,uOpening; uniform float uDay,uMatch,uWaterPass; uniform vec3 skyMean,skyTarget,skyScale; uniform vec3 uPane,uFloor;\n" +
      shader.fragmentShader;
    patch(
      shader,
      "#include <common>",
      `
      #include <common>
      vec3 registeredLight(vec4 texel,vec3 gain,float sky){
        vec3 display=sRGBTransferOETF(texel).rgb;
        vec3 target=(display-skyMean)*skyScale+skyTarget;
        // In full sun the photographed sky can have almost no blue
        // variation. Trust the angular sky contrast as that channel
        // approaches a constant, retaining the metered colour in haze.
        float range=min(skyScale.r,min(skyScale.g,skyScale.b));
        float matchSky=uMatch*(1.-.86*uMatch*(1.-smoothstep(.1,.8,range)));
        vec3 c=mix(display*gain,mix(display,target,matchSky),sky);
        return sRGBTransferEOTF(vec4(max(c,vec3(0.)),1.)).rgb;
      }
    `,
    );
    patch(
      shader,
      "#include <clipping_planes_fragment>",
      `
      #include <clipping_planes_fragment>
      // The camera already crops flat sheets. Tilted receivers use
      // screen coordinates. Illumination cannot change either projection.
      vec2 origin=vec2(uCrop.x,1.-uCrop.y-uCrop.w);
      ${role === "coat" || role === "glazing" ? `
        vec2 local=gl_FragCoord.xy/uSize;
        vec2 photo=origin+local*uCrop.zw;
      ` : `
        vec2 photo=vUv;
        vec2 local=(photo-origin)/uCrop.zw;
      `}
      vec4 kind=texture2D(uKind,photo);
      vec2 surfacePoint=receiverUV(photo);
      vec4 axis=texture2D(uAxis,surfacePoint);
      float coverage=${coverage};
      if(coverage<0.001) discard;
      vec2 areas=texture2D(uZone,surfacePoint).rg;
      float skyCoverage=areas.r;
      // Aerial land and registered water already carry their own light.
      // Only the unresolved share needs legacy gain. Thresholding water
      // coverage re-tints the entire fogged pixel at a mixed shoreline.
      float legacyArea=1.-areas.g*uWaterPass;
      if(uAir.z>0. && axis.a>=.5)legacyArea=areas.g*(1.-uWaterPass);
      float matchDay=mix(1.,uDay,axis.a)*legacyArea;
      vec3 gain=mix(vec3(1.),texture2D(uGain,photo).rgb*255./128.,matchDay);
    `,
    );
    patch(
      shader,
      "#include <opaque_fragment>",
      `
      #include <opaque_fragment>
      gl_FragColor.a*=coverage;
      ${pane ? blendPane : ""}
    `,
    );
    if (role === "exposure") {
      const meterFloor = !!uniforms.uRoomMeter;
      if (uniforms.uPortalActive) patch(shader, "void main() {",
        portalPars + (meterFloor ? floorExposure : "") + "\nvoid main() {");
      // Ratios are measured in the reference display space, not in irradiance.
      patch(
        shader,
        "#include <map_fragment>",
        `
        ${T.ShaderChunk.map_fragment.replace("vMapUv", "local")}
        ${meterFloor ? "vec3 substrate=diffuseColor.rgb;" : ""}
        diffuseColor.rgb=registeredLight(diffuseColor,gain,skyCoverage);
        ${uniforms.uPortalActive ? `
          if((uPortalActive || uDiffuseActive) && axis.a<1.){
            vec3 lit=throughOpening(photo,kind,diffuseColor.rgb,gain);
            diffuseColor.rgb=mix(lit,diffuseColor.rgb,axis.a);
          }` : ""}
        ${meterFloor ? "diffuseColor.rgb=floorBase(diffuseColor.rgb,substrate,photo,kind);" : ""}
      `,
      );
    }
    if (role === "glazing")
      patch(
        shader,
        "#include <envmap_physical_pars_fragment>",
        nearEnvironment(),
      );
    if (pane) {
      // A parallel plate is already registered. Sample only the change in
      // transmitted *irradiance* at the same bandwidth as the live probes.
      // Grazing rays through a thin near pane need a local, matched
      // footprint. Keep Three's IOR-dependent bicubic LOD and half-size
      // buffer; a distant facade still uses the broad irradiance lobe.
      const filtered = uniforms.uPortalActive && role==="glazing"
        ? T.ShaderChunk.transmission_pars_fragment.replace(
            "transmissionSamplerMap, fragCoord.xy, lod",
            "transmissionSamplerMap, fragCoord.xy, uPortalActive ? lod : max(lod,log2(transmissionSamplerSize.x/128.))",
          )
        : T.ShaderChunk.transmission_pars_fragment.replace(
        "transmissionSamplerMap, fragCoord.xy, lod",
        "transmissionSamplerMap, fragCoord.xy, max(lod, log2(transmissionSamplerSize.x / 128.))",
      );
      patch(shader, "#include <transmission_pars_fragment>", filtered);
      patch(
        shader,
        "#include <transmission_fragment>",
        role === "glazing" ? plateTransmission : `
        #include <transmission_fragment>
        #ifdef USE_TRANSMISSION
          ${registered}

        #endif
      `,
      );
    }
    if (role === "fabric") {
      if (uniforms.uBehind) {
        shader.fragmentShader = backingShader + shader.fragmentShader;
        patch(shader, "void main() {", lookup + "\nvoid main() {");
        patch(shader, "#include <opaque_fragment>", backingFragment);
      } else {
        // The hidden outdoor field is unknown. Use only low frequencies from
        // the adjacent opening, weighted by the registered fold transmission.
        patch(
          shader,
          "#include <opaque_fragment>",
          `
        vec2 edge=clamp(photo,vec2(uOpening.x,1.-uOpening.w),vec2(uOpening.z,1.-uOpening.y));
        vec2 proxy=2.*edge-photo;
        vec2 st=(proxy-vec2(uCrop.x,1.-uCrop.y-uCrop.w))/uCrop.zw;
        vec3 fiber=registeredLight(textureLod(uScene,local,0.),gain,0.);
        vec3 through=textureLod(uScene,st,5.).rgb;
        // KHR_materials_diffuse_transmission: a Lambert back lobe plus
        // the existing front lobe. kind.g is the measured per-fold mix
        // applied once by coverage. Do not paint hidden scene geometry.
        vec3 rear=getIBLIrradiance(-normal)*RECIPROCAL_PI;
        #if NUM_DIR_LIGHTS > 0
        rear+=directionalLights[0].color*max(dot(-normal,directionalLights[0].direction),0.)*RECIPROCAL_PI;
        #endif
        // Ratio relighting. The photographed fibre already includes its
        // daylight tint. Normalize diffuse transmission by that illuminant,
        // retaining the measured fold weights and the live backlight.
        vec3 source=(rear+through)*diffuseColor.rgb;
        vec3 daylight=sRGBTransferEOTF(vec4(skyMean,1.)).rgb;
        vec3 calibration=2.*daylight*diffuseColor.rgb;
        source/=mix(vec3(1.),max(vec3(1./255.),calibration),uMatch);
        outgoingLight=source*fiber+sheenSpecularIndirect*kind.g;
        #include <opaque_fragment>
      `,
        );
      }
    }
    if (role === "facade") {
      // Match the angular sky projection rather than using the planar
      // carrier mesh's perspective view vector for the reflected direction.
      shader.fragmentShader="uniform vec4 uOpticalLens;\n"+shader.fragmentShader;
      const begin=T.ShaderChunk.lights_fragment_begin;
      const ray="vec3 geometryViewDir = ( isOrthographic ) ? vec3( 0, 0, 1 ) : normalize( vViewPosition );";
      if(!begin.includes(ray))throw Error("Unsupported Three.js view basis");
      patch(shader, "#include <lights_fragment_begin>", begin.replace(ray,ray+`
        if(uIncidentPass){
          float az=(photo.x-.5)*uOpticalLens.x;
          float z=uOpticalLens.z+photo.y-1.;
          float alt=z*uOpticalLens.x/uOpticalLens.y;
          geometryViewDir=uOpticalLens.w>0.
            ? normalize(vec3(.5-photo.x,-z/uOpticalLens.y,uOpticalLens.w))
            : vec3(-sin(az)*cos(alt),-sin(alt),cos(az)*cos(alt));
        }
      `));
      patch(
        shader,
        "#include <roughnessmap_fragment>",
        "#include <roughnessmap_fragment>\n roughnessFactor=axis.b;",
      );
    }
    if (inject)
      patch(
        shader,
        "#include <normal_fragment_maps>",
        "#include <normal_fragment_maps>\n" + inject,
      );
  };
  material.defines = { ...material.defines, USE_UV: "" };
  return material;
}

// Only one opaque, full-viewport, unlit plane feeds transmission here.
// Its two triangles are coplanar, with matching attributes on the shared
// edge. All covered samples have the same fragment value. A separate
// colour attachment avoids Three's scene-wide multisample resolve, while
// retaining the same linear half-float grid, mip chain and bicubic rays.
export function transmissionPlate(renderer, substrate, receivers) {
  const buffer = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType, colorSpace: T.LinearSRGBColorSpace,
    minFilter: T.LinearMipmapLinearFilter, generateMipmaps: true,
    depthBuffer: false, stencilBuffer: false,
  });
  const size = new T.Vector2();
  const pass = new T.Scene();
  const quad = new T.Mesh(substrate.geometry, substrate.material);
  quad.position.copy(substrate.position);
  pass.add(quad);
  for (const material of receivers) {
    const compile = material.onBeforeCompile;
    // Preserve the physical shader, route its source explicitly. Keep
    // these transparent receivers ordered before the floor and fabric.
    const amount = material.transmission;
    material.transmission = 0;
    material.defines = { ...material.defines, USE_TRANSMISSION: 1 };
    material.onBeforeCompile = (shader, engine) => {
      compile.call(material, shader, engine);
      Object.assign(shader.uniforms, {
        transmission: { value: amount },
        transmissionSamplerMap: { value: buffer.texture },
        transmissionSamplerSize: { value: size },
        thickness: { value: material.thickness },
        attenuationDistance: { value: material.attenuationDistance },
        attenuationColor: { value: material.attenuationColor },
      });
    };
  }
  return {
    render(camera, w, h) {
      const scale = renderer.transmissionResolutionScale;
      size.set(Math.max(1, Math.floor(w * scale)), Math.max(1, Math.floor(h * scale)));
      buffer.setSize(size.x, size.y);
      renderer.setRenderTarget(buffer);
      try { renderer.render(pass, camera); }
      finally { renderer.setRenderTarget(null); }
    },
    dispose() { buffer.dispose(); },
  };
}

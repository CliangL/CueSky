import { floorPixels } from "./coverage.js";
// The reflected photograph resolves objects at the window plane. Through
// the opening the reflected ray continues to the distant sky. Integrate
// both distances using the same layered dielectric as MeshPhysicalMaterial.
import * as T from "three";

function visibility(optics, plane, zones, width, height, packed) {
  const w = Math.ceil(width / 2), h = Math.ceil(height / 2);
  const data = packed ?? floorPixels(optics, plane, zones, width, height);
  const t = new T.DataTexture(data, w, h, T.RGBAFormat);
  t.flipY = true;
  t.generateMipmaps = true;
  t.minFilter = T.LinearMipmapLinearFilter;
  t.magFilter = T.LinearFilter;
  t.needsUpdate = true;
  return t;
}

const floorShader = `
#ifdef USE_CLEARCOAT
  if(uIncidentPass){
    vec3 eye=normalize(vViewPosition);
    vec3 ray=reflect(-eye,normal);
    float nv=saturate(dot(normal,eye));
    float r=material.clearcoatRoughness;
    float alpha=r*r;
    // Three's clearcoat sits above a dielectric substrate. Keep the
    // substrate reflection, attenuating it by the coat exactly once.
    float coated=material.clearcoat*EnvironmentBRDF(normal,eye,material.clearcoatF0,material.clearcoatF90,r).r;
    float wood=EnvironmentBRDF(normal,eye,material.specularColorBlended,material.specularF90,material.roughness).r;
    float F=coated+(1.-coated)*wood;
    // GGX slope width projected over the remaining distance to the pane.
    float gap=max(0.,uWall.z-vViewPosition.z);
    float travel=gap/max(.001,-ray.z);
    vec2 hit=vec2(.5)+(travel*ray.xy-vViewPosition.xy)/uWall.xy;
    vec2 dim=vec2(textureSize(uVisibility,0));
    float radius=alpha*travel;
    float lod=log2(max(1.,radius*dim.y/uWall.y));
    float portal=textureLod(uVisibility,hit,lod).r;
    // The attachment already trims subpixel contacts. Estimate only wider
    // occlusion, on the receiving side of the measured furniture contour.
    float localLod=log2(max(1.,alpha*nv*dim.y));
    float blocked=textureLod(uVisibility,photo,localLod).g;
    float visible=computeSpecularOcclusion(nv,1.-blocked,r);
    vec3 light=vec3(0.);
    float opacity=0.;
    if(uPlanar){
      vec2 st=floorProjection.xy/floorProjection.w;
      float width=radius*float(textureSize(uReflection,0).y)/(uWall.y*uCrop.w);
      // At grazing angles the transverse spread of the reflected ray is
      // compressed by n.v. Integrate the long axis separately so a rough
      // floor softens a vertical reflection without erasing its silhouette.
      float level=log2(max(1.,width*nv));
      vec2 axis=normal.xy-ray.xy*(normal.z/min(-.001,ray.z));
      axis/=max(.001,length(axis));
      vec2 stepUV=.5*radius*sqrt(max(0.,1.-nv*nv))*axis/(uWall.xy*uCrop.zw);
      vec3 nearField=.5*textureLod(uReflection,st,level).rgb
                    +.25*textureLod(uReflection,st+stepUV,level).rgb
                    +.25*textureLod(uReflection,st-stepUV,level).rgb;
      vec3 sky=getIBLRadiance(eye,normal,r);
      // Trace the angular ray through the aperture. A tower at infinity
      // is registered by bearing and altitude, not by the window-plane
      // hit. Match the forward projection in the sky probe.
      vec4 lens=uOpticalLens;
      vec2 plane=lens.w>0. ? lens.w*ray.xy/max(1.e-5,-ray.z)
        : vec2(atan(ray.x,-ray.z),asin(clamp(ray.y,-1.,1.)))/lens.x;
      vec2 farUV=vec2(.5+plane.x,1.-lens.z+plane.y*lens.y);
      float cone=max(1.,alpha*dim.x/uOpticalLens.x);
      float seenSky=textureLod(uVisibility,farUV,log2(cone)).b;
      if(lens.w>0. && ray.z>=0.)seenSky=0.;
      light=F*mix(nearField,sky,portal*seenSky);
      // The registered wood is already photographed through the finish.
      // Add the changing sky lobe to that exposed substrate. A near
      // object replaces its reflected share, so dark silhouettes survive.
      opacity=F*(1.-portal);
    }
    #if NUM_DIR_LIGHTS > 0
      // The directional light is already attenuated by the measured
      // solar aperture and weather. Only the near sill still intervenes.
      // Trace the local clearance to the registered base of the glazing
      // and soften its cutoff over the slope distribution of the finish.
      vec3 solar=(1.-coated)*reflectedLight.directSpecular+material.clearcoat*clearcoatSpecularDirect;
      float sill=max(0.,uRoomFloor-uOpening.w)*uWall.y;
      float rise=gap*max(0.,uRaySun.y)/max(.001,-uRaySun.z);
      float width=max(.001,gap*alpha);
      float clearance=sill>0.?smoothstep(sill-width,sill+width,rise):1.;
      light+=clearance*solar/(1.+max3(solar)/max(material.clearcoat,material.clearcoatF0.r));
    #endif
    gl_FragColor=coverage*visible*vec4(light,opacity);
  }
#endif
`;

export function floorFinish({
  varnish,
  packed,
  mirror,
  u,
  arrays,
  w,
  h,
  wall,
  resources,
}) {
  const mask = visibility(arrays[0], arrays[1], arrays[2], w, h, packed);
  resources.push(mask);
  const shader = varnish.onBeforeCompile;
  varnish.onBeforeCompile = (s) => {
    shader(s);
    Object.assign(s.uniforms, {
      uWall: { value: wall },
      uVisibility: { value: mask },
      uProjection: mirror?.material.uniforms.textureMatrix ?? { value: new T.Matrix4() },
      uReflection: { value: mirror?.getRenderTarget().texture ?? null },
      uPlanar: { value: !!mirror?.visible },
    });
    s.vertexShader =
      "uniform mat4 uProjection; varying vec4 floorProjection;\n" +
      s.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
      floorProjection=uProjection*vec4(position,1.);`,
      );
    s.fragmentShader =
      `uniform vec3 uWall,uRaySun;
      uniform float uRoomFloor;
      uniform sampler2D uVisibility,uReflection;
      uniform vec4 uOpticalLens;
      uniform bool uPlanar;
      varying vec4 floorProjection;\n` +
      s.fragmentShader.replace(
        "#include <tonemapping_fragment>",
        floorShader + "\n#include <tonemapping_fragment>",
      );
  };
  varnish.blendSrc = T.OneFactor;
  varnish.blendDst = T.OneMinusSrcAlphaFactor;
  return () => {
    const active = u.uIncidentPass.value;
    varnish.blending = active ? T.CustomBlending : T.AdditiveBlending;
    // Reflector still renders its clipped camera. Composite its radiance
    // only once, inside the clearcoat BRDF, when that layer is enabled.
    if (active && mirror) mirror.material.uniforms.uWeight.value = 0;
  };
}

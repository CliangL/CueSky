// GLSL port of Three.js r186's getParallaxCorrectNormal (MIT), adapted
// for a camera-centred probe in an asymmetric interior. The photographed
// window is the front of the box, not the origin of every reflected ray.
import { ShaderChunk } from "three";
export const projectRoom = `
uniform vec3 roomMin,roomMax;
#ifdef PHOTO_ROOM
  uniform sampler2D uRoomBounce;
  uniform bool uBounceActive;
#endif
vec3 projectRoom(vec3 direction, vec3 position){
  vec3 d=normalize(direction);
  vec3 farSide=mix(roomMin,roomMax,greaterThan(d,vec3(0.)));
  vec3 distanceToWall=(farSide-position)/mix(d,vec3(-1e-7),lessThan(abs(d),vec3(1e-7)));
  float hit=min(distanceToWall.x,min(distanceToWall.y,distanceToWall.z));
  return position+d*max(hit,0.);
}
`;
// Reproject the visible soft furnishing only along a reflected ray.
// A clipped silhouette has no known continuation. Fade to the original
// box probe there. Use only the low-frequency measured colour and retain
// visibility and projected roughness, never a mirrored frame rectangle.
const furnishing = `
#ifdef PHOTO_ROOM
  uniform float uNear,uSkyAverage;
  uniform vec4 uClothBounds;
  uniform vec3 uLeftField,uRightField;
  uniform vec3 uRoomSize;
  uniform bool uPortalActive;
  vec3 roomRay(vec3 radiance,vec3 dir,vec3 surface,float r){
    if(!uPortalActive) return radiance;
    vec3 hit=projectRoom(dir,surface);
    // Restore the same registered indoor response as the visible room.
    // Sample a local gain from the surface seen by the reflected ray,
    // not the exterior colour below the current glass pixel.
    vec2 wall=vec2(.5)+hit.xy/uRoomSize.xy;
    vec2 openingMin=vec2(uOpening.x,1.-uOpening.w);
    vec2 openingMax=vec2(uOpening.z,1.-uOpening.y);
    float back=smoothstep(roomMax.z*.65,roomMax.z,hit.z);
    vec2 edge=wall;
    if(abs(hit.x-roomMin.x)<1e-4)edge.x=.5*openingMin.x;
    if(abs(hit.x-roomMax.x)<1e-4)edge.x=.5+.5*openingMax.x;
    if(abs(hit.y-roomMin.y)<1e-4)edge.y=.5*openingMin.y;
    if(abs(hit.y-roomMax.y)<1e-4)edge.y=.5+.5*openingMax.y;
    vec3 gain=textureLod(uGain,edge,0.).rgb*255./128.;
    radiance*=mix(gain*gain,vec3(1.),back);
    // The live interior probe is captured before the fabric pass. A side
    // fabric also transmits skylight. Return that missing diffuse lobe
    // once, through its measured yarn coverage, in scene linear light.
    // Side fabric is observed only next to the real aperture. The
    // far part of an inferred wall cannot transmit the entire sky.
    // Taper on the room depth instead of printing the cube face boundary.
    float depth=smoothstep(roomMin.z,roomMax.z,hit.z);
    float oblique=1.-smoothstep(.015,.13,abs(wall.x-clamp(wall.x,openingMin.x,openingMax.x)));
    float transmit=textureLod(uKind,edge,0.).g*(1.-back);
    transmit*=(1.-depth)*(.36+.64*oblique);
    vec3 light=mix(uLeftField,uRightField,smoothstep(openingMin.x,openingMax.x,wall.x));
    vec3 sky=max(vec3(0.),light*(uSkyAverage+.015)-.015);
    radiance=mix(radiance,sky,transmit);
    if(uNear<=0. || dir.z<=.001 || surface.z>=-uNear) return radiance;
    float t=(-uNear-surface.z)/dir.z;
    if(t>distance(hit,surface)) return radiance;
    vec2 uv=vec2(.5)+(surface+t*dir).xy*uRoomSize.z/(uRoomSize.xy*uNear);
    vec2 st=(uv-vec2(uCrop.x,1.-uCrop.y-uCrop.w))/uCrop.zw;
    float d=min(min(st.x,st.y),min(1.-st.x,1.-st.y));
    if(d<=0.) return radiance;
    vec2 spread=max(1./uSize,vec2(r*r+t*r/uNear)*uNear/uRoomSize.xy);
    // UV at the center is already inside the frame. Clamp-to-edge
    // cannot introduce furnishing outside its one-texel guard band.
    if(any(lessThan(uv+.5*spread,uClothBounds.xy)) ||
       any(greaterThan(uv-.5*spread,uClothBounds.zw)))return radiance;
    float lod=log2(max(1.,.5*spread.y*uSize.y));
    vec3 sum=vec3(0.);
    float mass=0.;
    for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
      vec2 at=uv+vec2(float(i),float(j))*spread*.5;
      float w=textureLod(uKind,at,0.).a;
      if(w==0.) continue;
      vec3 localGain=textureLod(uGain,at,0.).rgb*255./128.;
      sum+=textureLod(uScene,st+(at-uv)/uCrop.zw,lod).rgb*localGain*localGain*w;
      mass+=w;
    }
    return mix(radiance,sum/max(.001,mass),smoothstep(0.,2.*spread.y,d)*mass/9.);
  }
#endif
`;
export function nearEnvironment() {
  const chunk = ShaderChunk.envmap_physical_pars_fragment;
  const irradiance =
    "textureCubeUV( envMap, envMapRotation * worldNormal, 1.0 );";
  const radiance =
    "textureCubeUV( envMap, envMapRotation * reflectVec, roughness );";
  const sample = "vec4 envMapColor = " + radiance;
  if (!chunk.includes(irradiance) || !chunk.includes(sample))
    throw Error("Unsupported Three.js physical environment");
  // Three.js r186 getIBLIrradiance samples irradiance / PI at roughness 1.
  // The inferred bounce is an angular field, with no known hit distance.
  // Apply box parallax only to the registered room. Include the same bounce
  // in the exposure reference below, before the existing thin-pane BRDF.
  const bounce = (direction) => `
    #ifdef PHOTO_ROOM
      if(uBounceActive) envMapColor.rgb+=textureCubeUV(uRoomBounce,${direction},1.).rgb;
    #endif
  `;
  // A box fitted to one view does not resolve sharp wall junctions.
  // Widen only the virtual probe's sampling cone in all light. Keep
  // glass transmission, Fresnel and the direct scene at native resolution.
  const roomLookup = radiance.replace(
    "reflectVec",
    "projectRoom(reflectVec, -vViewPosition)",
  );
  const probeLookup = `
    #ifdef PHOTO_ROOM
      float indirectRoughness=max(roughness,.30+.10*smoothstep(.0,.65,uAir.y));
      vec4 envMapColor=${roomLookup.replace("roughness", "indirectRoughness")}
    #else
      vec4 envMapColor=${roomLookup}
    #endif
  `;
  return (
    projectRoom +
    furnishing +
    chunk.replace(irradiance, irradiance + bounce("worldNormal")).replace(
      sample,
      probeLookup +
        bounce("reflectVec") +
        `
          #ifdef PHOTO_ROOM
            envMapColor.rgb=roomRay(envMapColor.rgb,reflectVec,-vViewPosition,roughness);
          #endif`,
    )
  );
}

// A parallel front plate has one clear, unscaled dielectric and no
// attenuation or dispersion. Both samples use the same view and DFG.
// Reuse Three's registered bicubic filter, including both original LODs.
// The far facade has a separate view direction and keeps the general path.
export const plateTransmission = `
  #ifdef USE_TRANSMISSION
    vec3 v=normalize(cameraPosition-vWorldPosition);
    vec3 n=transformNormalByInverseViewMatrix(normal,viewMatrix);
    vec3 ray=getVolumeTransmissionRay(n,v,thickness,material.ior,modelMatrix);
    mat4 lens=projectionMatrix*viewMatrix;
    vec4 hit=lens*vec4(vWorldPosition+ray,1.);
    vec4 plateOrigin=lens*vec4(vWorldPosition,1.);
    vec2 exitUV=.5*(hit.xy/hit.w+1.);
    vec2 originUV=.5*(plateOrigin.xy/plateOrigin.w+1.);
    vec3 paneBRDF=material.specularColorBlended*material.dfg.x+material.specularF90*material.dfg.y;
    vec3 transmitted=(1.-paneBRDF)*(material.diffuseContribution*
      getTransmissionSample(exitUV,material.roughness,material.ior).rgb);
    vec3 registered=(1.-paneBRDF)*(material.diffuseContribution*
      getTransmissionSample(originUV,material.roughness,material.ior).rgb);
    material.transmissionAlpha=1.;
  #endif
`;

// PBRT 4e §9.5.1. A lossless pane has two dielectric interfaces.
// Sum the internal reflections R + T²R/(1−R²) = 2R/(1+R).
// Three evaluates the single-interface GGX response and transmission.
// Porter-Duff over in linear light preserves the layers behind this one.
export const blendPane = `
  #ifdef USE_TRANSMISSION
    #ifdef PHOTO_FACADE
      float R=clamp(EnvironmentBRDF(n,v,material.specularColorBlended,material.specularF90,material.roughness).r,0.,1.);
    #else
      float R=clamp(paneBRDF.r,0.,1.);
    #endif
    float paneF=2.*R/(1.+R);
    // Transmission of the registered plate is already present at its
    // measured location; refraction only changes incident low frequencies.
    vec3 offset=(transmitted.rgb-registered.rgb)/(1.+R);
    vec3 reflected=totalSpecular*(2./(1.+R));
    #ifdef PHOTO_FACADE
      // The photographed facade already carries daylight reflection.
      // Subtract the reference diffuse-sky contribution once (differential
      // rendering). Keep angular highlights and the actual sunlight.
      // The host can resolve the direct GGX term with its full-resolution
      // shadow texture. Keep the PMREM term and avoid counting the sun twice.
      if(uIncidentPass) reflected=reflectedLight.indirectSpecular*(2./(1.+R));
      float baseline=material.specularColor.r;
      float normalF=2.*baseline/(1.+baseline);
      vec3 referenceLight=sRGBTransferEOTF(vec4(skyMean,1.)).rgb;
      reflected-=uMatch*min(reflected,normalF*referenceLight);
      paneF-=uMatch*min(normalF,paneF);
      // Add the change in the BRDF only on the transmitted path. Never
      // subtract glass opacity from the in-scattered foreground light.
      if(uAir.z>0.){
        float T=surfaceT(texture2D(uZone,surfacePoint).b,uAir,fogUV(photo));
        reflected*=T;
        offset*=T;
        paneF*=T;
      }
    #else
      // No independently observed rear opening. The room-side coating
      // sees the registered interior, not the outdoor directional source.
      reflected=reflectedLight.indirectSpecular*(2./(1.+R));
      // The photograph already passed through the pane on capture. Its
      // on-axis transmission is part of the exposure reference.
      float f0=material.specularColor.r;
      float normalF=2.*f0/(1.+f0);
      vec3 roomAmbient=getIBLIrradiance(vec3(0.,0.,1.))*RECIPROCAL_PI;
      // In the daytime reference, part of the veiling reflection is
      // already present. Adapt to the local transmitted radiance, not
      // clock time. The Fresnel reflectance itself stays unchanged.
      float matchRoom=uMatch;
      #ifdef PHOTO_ROOM
        if(uPortalActive){
          vec3 outside=textureLod(uScene,local,log2(max(1.,uSize.y/32.))).rgb;
          vec3 y=vec3(.2126,.7152,.0722);
          // Match the reflected lobe against the captured diffuse
          // reference locally. In shadow, preserve the complete return.
          float bg=dot(outside,y);
          float contrast=bg/max(.003,dot(roomAmbient,y));
          float exposure=bg/(bg+.18);
          matchRoom=exposure*smoothstep(.5,3.,contrast);
          reflected*=1.-matchRoom*min(1.,normalF/max(1.e-5,paneF));
        }
      #endif
      #ifdef PHOTO_ROOM
        if(!uPortalActive)
      #endif
      reflected-=matchRoom*min(reflected,normalF*roomAmbient);
      paneF=max(0.,paneF-normalF);
    #endif
    gl_FragColor=vec4(coverage*(reflected+offset),coverage*paneF);
  #endif
`;

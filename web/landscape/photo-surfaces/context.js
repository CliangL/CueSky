// Optional registered sources. Only the private replay host can request them.
import { projectRoom } from "./pane.js";
import * as T from "three";
import { checkBytes } from "./identity.js";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";

const slot = (value) => ({ value });
function dataTexture(data, w, h, linear = false) {
  const t = new T.DataTexture(data, w, h);
  t.flipY = false;
  if (linear) t.magFilter = t.minFilter = T.LinearFilter;
  t.needsUpdate = true;
  return t;
}
export async function readContext(spec, load, camera, components) {
  const c = spec.context;
  if (c === undefined) return {};
  const { width: w, height: h } = spec;
  if (
    c?.version !== 1 ||
    c.source !== spec.source ||
    c.revision !== spec.revision ||
    !c.files ||
    typeof c.files !== "object" ||
    !Object.keys(c.files).length ||
    !Object.entries(spec.files).every(([k, v]) => c.inputs?.[k] === v)
  )
    throw Error("Unregistered optical sources");
  const inputs = {};
  for (const [role, file] of Object.entries(c.files)) {
    if (
      !["behind", "room", "return"].includes(role) ||
      !Number.isSafeInteger(file.width) ||
      !Number.isSafeInteger(file.height) ||
      Math.min(file.width, file.height) < 1 ||
      file.width > w ||
      file.height > h ||
      file.bytes !== file.width * file.height * 4
    )
      throw Error("Invalid optical source dimensions");
    if (role === "return" && (
      !Object.hasOwn(c.files, "room") ||
      file.width < 2 || file.height < 4 || file.height % 2 ||
      file.encoding !== "window-pair-sqrt-v1" ||
      file.purpose !== "reflection-only" ||
      !Number.isFinite(file.floorY) || file.floorY <= 0 || file.floorY > 1 ||
      !["reference", "inferred"].includes(file.kind) ||
      !Number.isFinite(file.lens?.bearing) || !Number.isFinite(file.lens?.fov) ||
      file.lens.bearing !== camera?.bearing || file.lens.fov !== camera?.fov
    )) throw Error("Invalid room response or camera");
    // Check registration before skipping a texture with no receiver.
    if (components && !components.includes(role === "behind" ? "fabric" : "glazing"))
      continue;
    const bytes = await load("plates/" + role + ".bin");
    if (bytes.length !== file.bytes) throw Error("Truncated optical source");
    await checkBytes(bytes, file.sha256);
    if (role === "return") {
      const half = bytes.length / 2;
      let supported = false;
      for (let i = 0; i < half; i += 4) {
        if (bytes[i + 3] !== bytes[half + i + 3])
          throw Error("Inconsistent receiver support");
        supported ||= !!(bytes[i + 3] && (bytes[i] || bytes[i+1] || bytes[i+2] ||
          bytes[i+half] || bytes[i+half+1] || bytes[i+half+2]));
      }
      if (!supported) throw Error("Empty room response");
    }
    inputs[role] = { ...file, data: bytes };
  }
  if (inputs.behind) {
    const { width, height, blocks } = inputs.behind;
    const nx = Math.ceil(w / 32),
      ny = Math.ceil(h / 32);
    if (blocks === null) {
      if (width !== w || height !== h) throw Error("Unregistered fabric");
    } else {
      if (
        !Array.isArray(blocks) ||
        !blocks.length ||
        width % 32 ||
        height % 32 ||
        blocks.length > (width / 32) * (height / 32) ||
        !blocks.every(
          (k, i) =>
            Number.isSafeInteger(k) &&
            k >= 0 &&
            k < nx * ny &&
            (!i || k > blocks[i - 1]),
        )
      )
        throw Error("Invalid background atlas");
      const data = new Uint8Array(nx * ny * 4);
      const buf = new DataView(data.buffer);
      blocks.forEach((k, i) => buf.setUint32(k * 4, i + 1, true));
      inputs.page = { data, width: nx, height: ny };
    }
  }
  return inputs;
}
export function opticalInputs(inputs, u, resources, usesSky, facade = false) {
  function texture(src, linear) {
    const t = dataTexture(src.data, src.width, src.height, linear);
    resources.push(t);
    return t;
  }
  const duskOnly = !!(usesSky && facade && !inputs.behind);
  if (inputs.behind) {
    u.uBehind = slot(texture(inputs.behind));
    u.uIndex = slot(inputs.page ? texture(inputs.page) : u.uBehind.value);
    u.uTiled = slot(!!inputs.page);
  }
  if (inputs.behind || duskOnly) {
    u.uFullSky = slot(u.uScene.value);
    u.uHorizon = slot(0);
  }
  if (facade && usesSky) u.uFacadeSky = slot(null);
  let version = 0, pixels, facadeVersion = 0;
  return {
    usesSky: !!inputs.behind && usesSky,
    duskOnly,
    update(view) {
      if (!view?.facade || !(view.duskMix > 0)) facadeVersion = 0;
      if (!this.usesSky && !(duskOnly && view?.duskMix > 0)) return;
      if (
        !view?.version ||
        view.data.length !== view.width * view.height * 4 ||
        !Number.isFinite(view.horizon)
      )
        throw Error("Incomplete pre-occlusion sky");
      if (version === view.version && pixels === view.data) return;
      if (!version) {
        u.uFullSky.value = texture(view, true);
        u.uFullSky.value.colorSpace = T.SRGBColorSpace;
      }
      u.uFullSky.value.image.data = view.data;
      pixels = view.data;
      u.uFullSky.value.needsUpdate = true;
      u.uHorizon.value = view.horizon;
      const field = view.facade;
      if (u.uFacadeSky && field && view.duskMix > 0) {
        if (
          field.width !== view.width || field.height !== view.height ||
          field.data?.length !== view.data.length
        ) throw Error("Incomplete facade hemisphere");
        if (!u.uFacadeSky.value) {
          const t = texture(field, true);
          // Display RGB, just like uFullSky. The texture unit decodes once.
          t.colorSpace = T.SRGBColorSpace;
          t.wrapS = T.RepeatWrapping;
          u.uFacadeSky.value = t;
        }
        u.uFacadeSky.value.image.data = field.data;
        u.uFacadeSky.value.needsUpdate = true;
        facadeVersion = view.version;
      }
      version = view.version;
    },
    stats: () => ({
      skyVersion: version,
      ...(facadeVersion && { facadeVersion }),
      backing: !!inputs.behind,
      roomReceiver: !!inputs.room,
    }),
  };
}

// Below the horizon there is no observed panorama. Use low frequencies
// of the current visible ground, retaining its left/right variation. Keep
// the mip footprint inside the cropped opening and below the horizon.
const groundProxy = `
  vec2 dim=vec2(textureSize(map,0));
  vec2 lo=max(vec2(uOpening.x,max(uOpening.y,uHorizon)),uCrop.xy);
  vec2 hi=min(uOpening.zw,uCrop.xy+uCrop.zw);
  vec2 size=(hi-lo)*dim/uCrop.zw;
  vec3 ground;
  if(min(size.x,size.y)>=2.){
    // Keep horizontal and vertical angular variation in the proxy.
    // PMREM integrates roughness later. Avoid blurring a second time.
    float extent=min(size.x,size.y);
    float forward=smoothstep(-1.,0.,-d.z);
    float lod=mix(floor(log2(.5*extent)),
                  max(0.,log2(extent*mix(.10,.035,forward))),uSolarResponse);
    vec2 margin=min(vec2(.5),exp2(ceil(lod))/size);
    float elevation=max(.001,(hi.y-uHorizon)*l.x/l.y);
    float latitude=mix(-d.y,-a/elevation,uSolarResponse);
    vec2 at=clamp(vec2(.5+.5*d.x,latitude),margin,1.-margin);
    vec2 local=(mix(lo,hi,at)-uCrop.xy)/uCrop.zw;
    ground=textureLod(map,vec2(local.x,1.-local.y),lod).rgb;
  }else{
    ground=textureLod(map,vec2(.5),log2(max(dim.x,dim.y))).rgb;
  }
`;

// The regular probe covers the surveyed lens only. The dedicated facade
// probe also needs sideways and backward rays. Its unobserved sky carries
// atmospheric radiance, never a repeated image of the front-facing disk.
export function skyProbe(stage, u, facade = false) {
  if (!u.uFullSky || (facade && !u.uFacadeSky)) return;
  const lens = slot(new T.Vector4()), amount = slot(0);
  let installed = false;
  return (view) => {
    amount.value = view?.lens && view.horizon > 0 ? view.duskMix : 0;
    if (facade && (!view?.facade || !u.uFacadeSky.value)) amount.value = 0;
    if (!amount.value) return;
    lens.value.fromArray(view.lens);
    if (installed) return;
    installed = true;
    // +X, -X, +Y and -Z are the only possible sky faces in a front view.
    for (const i of (facade ? [0, 1, 2, 3, 4, 5] : [0, 1, 2, 5])) {
      const mat = stage.children[0].material[i];
      mat.customProgramCacheKey = () => facade ? "facade-hemisphere" : "registered-sky-probe";
      mat.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, {
          uFullSky: u.uFullSky, uHorizon: u.uHorizon,
          uProbeLens: lens, uProbeMix: amount,
          ...(facade && { uFacadeSky: u.uFacadeSky, uOpening: u.uOpening,
            uCrop: u.uCrop, uSolarResponse: u.uSolarResponse }),
        });
        s.vertexShader = "varying vec3 skyRay;\n" + s.vertexShader.replace(
          "#include <begin_vertex>", "#include <begin_vertex>\nskyRay=position;",
        );
        s.fragmentShader = `
          varying vec3 skyRay;
          uniform sampler2D uFullSky;
          uniform float uHorizon,uProbeMix;
          uniform vec4 uProbeLens;
          ${facade ? "uniform sampler2D uFacadeSky; uniform vec4 uOpening,uCrop; uniform float uSolarResponse;" : ""}
        ` + s.fragmentShader.replace("#include <map_fragment>", `
          #include <map_fragment>
          if(uProbeMix>0.){
            // Inverse of skyRay, in uncropped UV.
            vec3 d=normalize(skyRay);
            float a=asin(clamp(d.y,-1.,1.));
            vec4 l=uProbeLens;
            vec2 plane=l.z>0. ? l.z*d.xy/max(1.e-5,-d.z)
              : vec2(atan(d.x,-d.z),a)/l.x;
            vec2 uvSky=vec2(.5+plane.x,1.-plane.y*l.y/uHorizon);
            vec2 edge=min(uvSky,1.-uvSky);
            float border=min(edge.x,edge.y);
            float coverage=smoothstep(0.,max(1.e-6,fwidth(border)),border);
            if(l.z>0. && d.z>=0.)coverage=0.;
            vec3 incoming=textureLod(uFullSky,uvSky,0.).rgb;
            ${facade ? `
            vec2 angular=vec2(.5+atan(d.x,-d.z)/(2.*PI),1.-2.*a/PI);
            vec3 upper=mix(textureLod(uFacadeSky,angular,0.).rgb,incoming,coverage);
            float footprint=max(1.e-6,.5*fwidth(a));
            ${groundProxy}
            incoming=mix(ground,upper,smoothstep(-footprint,footprint,a));
            coverage=1.;
            ` : ""}
            diffuseColor.rgb=mix(diffuseColor.rgb,incoming,uProbeMix*coverage);
          }
        `);
      };
      mat.needsUpdate = true;
    }
  };
}

// Top-down sparse numeric pages, addressed in original photo pixels.
// The material's display-space UV has its origin in the lower left.
export const backingShader = `
uniform sampler2D uBehind,uIndex,uFullSky,uInterior;
uniform vec2 uDielectric;
${projectRoom}
uniform bool uTiled;
uniform float uHorizon;
vec4 readSource(ivec2 p){
  if(!uTiled)return texelFetch(uBehind,p,0);
  ivec4 page=ivec4(round(texelFetch(uIndex,p/32,0)*255.));
  int id=page.x+page.y*256+page.z*65536-1;
  if(id<0)return vec4(0.);
  int cols=textureSize(uBehind,0).x/32;
  return texelFetch(uBehind,ivec2(id%cols,id/cols)*32+p%32,0);
}
`;
// Take only the disk and interleaved rotation helpers from the installed
// Three.js PCF chunk. Distinct names keep shadow-enabled materials valid.
const disk = T.ShaderChunk.shadowmap_pars_fragment?.match(
  /float interleavedGradientNoise\([^}]+}[^#]*?vec2 vogelDiskSample\([^}]+}/,
)?.[0]
  .replace("interleavedGradientNoise", "fabricNoise")
  .replace("vogelDiskSample", "fabricDisk");
export const lookup = `
${disk ? "#define FABRIC_DISK\n" + disk : ""}

vec4 backdrop(ivec2 here,ivec2 dim,float spread){
      vec4 info=readSource(here);
    if(info.a==0.)return vec4(0.);
    ivec3 rgb=ivec3(round(info.rgb*255.));
    ivec2 donor=here+ivec2(rgb.x+(rgb.y%16)*256,rgb.z*16+rgb.y/16)-2048;
    if(any(lessThan(donor,ivec2(0)))||any(greaterThanEqual(donor,dim)))return vec4(0.);
    vec2 at=(vec2(donor)+.5)/vec2(dim);
    vec2 dt=vec2(at.x,1.-at.y);
    if(texelFetch(uAxis,ivec2(donor.x,dim.y-1-donor.y),0).a<1.)return vec4(0.);
    vec2 topUV=(vec2(here)+.5)/vec2(dim);
    vec2 st=(at-uCrop.xy)/uCrop.zw;
    st.y=1.-st.y;
    bool above=topUV.y<uHorizon && textureLod(uZone,dt,0.).r>.5;
    vec3 field;
    if(above){
      vec3 beam=textureLod(uFullSky,vec2(topUV.x,topUV.y/uHorizon),0.).rgb;
      field=registeredLight(vec4(beam,1.),vec3(1.),1.);
    }else{
      if(any(lessThan(st,vec2(0.)))||any(greaterThan(st,vec2(1.))))return vec4(0.);

      // Limit detail by positional uncertainty. Keep the donor's own
      // pixel wherever the filtering support touches a protected surface.
      float lod=log2(1.+(1.-info.a)*sqrt(length(vec2(donor-here)))*spread);
      vec2 footprint=exp2(ceil(lod))/uSize;
      vec2 f=footprint*uCrop.zw;
      if(any(lessThan(st,footprint))||any(greaterThan(st,1.-footprint))||
         textureLod(uAxis,dt+f,0.).a<1.||textureLod(uAxis,dt-f,0.).a<1.||
         textureLod(uAxis,dt+vec2(f.x,-f.y),0.).a<1.||textureLod(uAxis,dt+vec2(-f.x,f.y),0.).a<1.)lod=0.;
      field=textureLod(uScene,st,lod).rgb;
    }
    return vec4(field,info.a);
}
`;
// KHR_materials_diffuse_transmission for the fibre, with a distinct path
// through the open fraction of the weave. The blend weight is applied once
// in the registered fabric layer. Unresolved samples cannot cut a new hole.
export const backingFragment = `
    ivec2 dim=textureSize(uKind,0);
    ivec2 here=clamp(ivec2(vec2(photo.x,1.-photo.y)*vec2(dim)),ivec2(0),dim-1);
    vec4 center=backdrop(here,dim,roughness);
    if(center.a<=0.)discard;
    // The measured opening never goes through the cloth filter. For
    // estimated correspondences a sparse three-row kernel aliases a whole
    // silhouette onto the weave. Integrate its disk in photo coordinates.
    float radius=roughness*min(uSize.x,uSize.y)*.005;
    float alpha=center.a;
    vec4 low=vec4(0.);
    float sharpFraction=center.a;
    #ifdef FABRIC_DISK
    if(center.a>=1.){
    #endif
      // Keep the measured correspondence and its original fibre response.
      for(int y=-1;y<=1;++y)for(int x=-1;x<=1;++x){
        ivec2 tap=here+ivec2(round(vec2(x,y)*radius));
        if(any(lessThan(tap,ivec2(0)))||any(greaterThanEqual(tap,dim)))continue;
        vec4 v=(x==0&&y==0)?center:backdrop(tap,dim,roughness);
        low+=vec4(v.rgb,1.)*v.a*float((2-abs(x))*(2-abs(y)));
      }
    #ifdef FABRIC_DISK
    }else{
      // A fixed per-texel rotation avoids both horizontal rows and flicker.
      float phi=PI2*fabricNoise(vec2(here));
      float mass=0.;
      const int count=16;
      for(int i=0;i<count;i++){
        vec2 disk=fabricDisk(i,count,phi);
        ivec2 tap=here+ivec2(round(2.*radius*disk));
        if(any(lessThan(tap,ivec2(0)))||any(greaterThanEqual(tap,dim)))continue;
        vec4 v=backdrop(tap,dim,roughness);
        float kernel=exp(-2.*dot(disk,disk));
        if(v.a<=0.)continue;
        low+=vec4(v.rgb,1.)*v.a*kernel;
        mass+=kernel;
      }
      if(mass>0.)alpha=low.a/mass;
      else low=vec4(center.rgb,1.);
      sharpFraction=alpha*(1.-roughness*roughness);
    }
    #endif
    vec3 field=low.rgb/max(1.e-6,low.a);
    // The aperture mask deliberately excludes the covered window. Insert
    // the room reflection here, behind the fabric, never on the textile.
    #ifdef ENVMAP_TYPE_CUBE_UV
      vec3 toEye=normalize(vViewPosition);
      vec3 reflectedRay=reflect(-toEye,uPane);
      vec3 r=projectRoom(reflectedRay,-vViewPosition);
      vec3 roomLight=textureCubeUV(uInterior,r,uDielectric.y).rgb;
      #ifdef PHOTO_ROOM
        if(uBounceActive) roomLight+=textureCubeUV(uRoomBounce,reflectedRay,1.).rgb;
      #endif
      float R=clamp(EnvironmentBRDF(uPane,toEye,vec3(uDielectric.x),1.,uDielectric.y).r,0.,1.);
      float weight=2.*R/(1.+R);
      field=mix(field,roomLight,weight);
      center.rgb=mix(center.rgb,roomLight,weight);
    #endif
    vec3 fibre=registeredLight(textureLod(uScene,local,0.),gain,0.);
    vec3 rear=getIBLIrradiance(-normal)*RECIPROCAL_PI;
    #if NUM_DIR_LIGHTS > 0
      rear+=directionalLights[0].color*max(dot(-normal,directionalLights[0].direction),0.)*RECIPROCAL_PI;
    #endif
    vec3 daylight=sRGBTransferEOTF(vec4(skyMean,1.)).rgb;
    vec3 scattered=(rear+field)*diffuseColor.rgb;
    vec3 reference=2.*daylight*diffuseColor.rgb;
    scattered*=fibre/mix(vec3(1.),max(vec3(1./255.),reference),uMatch);
    // Air gaps carry a sharper image than the diffusely transmitting yarn.
    // The calibrated throughput is already the outer blend weight. Split
    // it between forward and diffuse lobes using the alpha roughness.
    float direct=alpha*(1.-roughness*roughness);
    outgoingLight=mix(scattered,mix(field,center.rgb,sharpFraction),direct)+sheenSpecularIndirect*kind.g;
    #include <opaque_fragment>
`;

// A photographic room has no observed back plate. Relight a matte proxy
// with Three's LTC area light. A directional ray only reaches it through
// the same aperture as the photographed window. The other walls keep the
// photographed contribution, without a second copy of the photographed sky.
export function roomLighting({
  input,
  response, uniforms,
  furnishing,width:sourceWidth,height:sourceHeight,
  stage,
  materials,
  resources,
  g,
  windowWidth,
  windowHeight,
}) {
  if (!input) return null;
  RectAreaLightUniformsLib.init();
  const { data, width, height } = input;
  // The room input has three measured channels. Reuse its scratch alpha
  // for the support of the furnishing, without changing registered bytes.
  const work=new Uint8Array(data);
  if(furnishing && sourceWidth>0 && sourceHeight>0) for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    const row=Math.floor((y+.5)*sourceHeight/height);
    const col=Math.floor((x+.5)*sourceWidth/width);
    work[(y*width+x)*4+3]=furnishing[(row*sourceWidth+col)*4+3];
  }
  const aperture = dataTexture(work, width, height, true);
  aperture.generateMipmaps=true;
  aperture.minFilter=T.LinearMipmapLinearFilter;
  resources.push(aperture);
  const [l, t, r, b] = g.window,
    distance = g.glazing.distance;
  let area = 0,
    total = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (
        (x + 0.5) / width < l ||
        (x + 0.5) / width > r ||
        (y + 0.5) / height < t ||
        (y + 0.5) / height > b
      )
        continue;
      const i = 4 * (y * width + x);
      area += data[i + 1] + data[i + 2];
      total += 255;
    }
  const visible = area / Math.max(1, total);
  const portal = new T.RectAreaLight(
    0xffffff,
    0,
    (r - l) * windowWidth,
    (b - t) * windowHeight,
  );
  portal.position.set(
    ((l + r) / 2 - 0.5) * windowWidth,
    (0.5 - (t + b) / 2) * windowHeight,
    -distance,
  );
  portal.rotation.y = Math.PI;
  stage.add(portal);
  const sun = slot(new T.Vector3()),
    beam = slot(new T.Color());
  const box = stage.children[0];
  // The neutral diffuse receiver remains the fallback for an unobserved wall.
  const wall = new T.MeshStandardMaterial({
    side: T.BackSide,
    roughness: 1,
    metalness: 0,
    color: new T.Color(0.5, 0.5, 0.5),
  });
  let sampled = false;
  if (response) {
    const atlas = dataTexture(response.data, response.width, response.height, true);
    resources.push(atlas);
    // Only the rear face of the interior probe samples this map. The pane,
    // moving viewpoint, PMREM and thin dielectric keep their existing roles.
    // Use local metric coordinates, independent of the photographic crop.
    wall.customProgramCacheKey = () => "room-pair-v1";
    wall.onBeforeCompile = (shader) => {
      const { roomMin, roomMax, uLeftField, uRightField, uSkyAverage, uPortalActive } = uniforms;
      const [l, t, r, b] = g.roomFloor;
      Object.assign(shader.uniforms, {
        uMeterArea: slot(new T.Vector4(l, 1-b, r, 1-t)),
        uFloorY: slot(response.floorY), uScene: uniforms.uScene,
        uGain: uniforms.uGain, uCrop: uniforms.uCrop,
        roomMin, roomMax, uLeftField, uRightField, uSkyAverage, uPortalActive,
        uRoomPair: slot(atlas), uOpenFraction: slot(visible),
      });
      shader.vertexShader = `uniform vec3 roomMin,roomMax;
        varying vec2 vRear;
      ` + shader.vertexShader.replace("#include <begin_vertex>", `
        #include <begin_vertex>
        vRear=(position.xy-roomMin.xy)/(roomMax.xy-roomMin.xy);
        vRear.y=1.-vRear.y;
      `);
      shader.fragmentShader = `uniform sampler2D uRoomPair,uScene,uGain;
        uniform vec4 uMeterArea,uCrop;
        uniform float uFloorY;
        // Measure the registered diffuse floor before the coat pass. A
        // screen crop can exclude it entirely. Never clamp to a border
        // pixel or sample outside the surveyed interior patch.
        float roomMeter(float skyY){
          vec2 origin=vec2(uCrop.x,1.-uCrop.y-uCrop.w);
          vec2 lo=max(origin,uMeterArea.xy);
          vec2 hi=min(origin+uCrop.zw,uMeterArea.zw);
          vec2 spacing=(hi-lo)/vec2(4.,1.);
          vec2 size=vec2(textureSize(uScene,0))/uCrop.zw;
          float span=min(spacing.x*size.x,spacing.y*size.y);
          if(span<4. || skyY<=0.) return 1.;
          float lod=floor(log2(span*.25));
          vec3 sum=vec3(0.);
          for(int k=0;k<4;k++){
            vec2 p=lo+vec2(float(k)+.5,.5)*spacing;
            vec3 gain=textureLod(uGain,p,0.).rgb*(255./128.);
            sum+=textureLod(uScene,(p-origin)/uCrop.zw,lod).rgb*gain*gain;
          }
          float indoor=dot(.25*sum,vec3(.2126,.7152,.0722))/max(uFloorY,1.e-4);
          // Relative photographs have no absolute EV. Fit one common
          // exposure midway in stops between the room and the sky.
          // Retain hemispheric ratios, hue, and zero-light behaviour.
          return sqrt(clamp(indoor,0.,1.)/max(1.e-5,skyY));
        }
        uniform vec3 uLeftField,uRightField;
        uniform float uSkyAverage,uOpenFraction;
        uniform bool uPortalActive;
        varying vec2 vRear;
      ` + shader.fragmentShader.replace("#include <opaque_fragment>", `
        if(uPortalActive){
          // The two half-openings have one exposure. Sample at texel
          // centres to avoid bleeding from the neighbouring half.
          vec2 size=vec2(textureSize(uRoomPair,0));
          vec2 edge=vec2(.5,1.)/size;
          vec2 uv=clamp(vRear,edge,1.-edge)*vec2(1.,.5);
          vec4 a=texture2D(uRoomPair,uv), b=texture2D(uRoomPair,uv+vec2(0.,.5));
          vec3 l=max(vec3(0.),uLeftField*(uSkyAverage+.015)-.015);
          vec3 r=max(vec3(0.),uRightField*(uSkyAverage+.015)-.015);
          vec3 response=roomMeter(uSkyAverage)*uOpenFraction*(a.rgb*a.rgb*l+b.rgb*b.rgb*r);
          outgoingLight=mix(outgoingLight,response,min(a.a,b.a));
        }
        #include <opaque_fragment>
      `);
      if (!shader.vertexShader.includes("vRear=") ||
          !shader.fragmentShader.includes("texture2D(uRoomPair,uv)"))
        throw Error("Unsupported room shader");
    };
    wall.onBeforeRender = () => { sampled = uniforms.uPortalActive.value; };
  }
  box.material[4] = wall;
  materials.push(wall);
  // A directional footprint on proxy geometry is not an observation of
  // the room. Capture just that bounce in a separate PMREM, so the pane
  // can use Three's diffuse level without degrading measured reflections.
  // Share the surveyed geometry and maps. The opening returns no bounce.
  const receiver = new T.Scene();
  const faces = box.material.slice(0, 4).map((m) => m.clone());
  faces.push(
    new T.MeshBasicMaterial({ side: T.BackSide, color: wall.color }),
    new T.MeshBasicMaterial({ side: T.BackSide, color: 0 }),
  );
  materials.push(...faces);
  receiver.add(new T.Mesh(box.geometry, faces));
  const size = new T.Vector3(windowWidth, windowHeight, distance);
  for (let i of [0, 1, 2, 3, 4]) {
    const m = faces[i];
    const base = m.onBeforeCompile;
    m.customProgramCacheKey = () => "photo-room-" + i;
    m.onBeforeCompile = function (s, renderer) {
      base.call(this, s, renderer);
      Object.assign(s.uniforms, {
        uWindowVis: slot(aperture),
        uDirect: beam,
        uIncident: sun,
        uWindowSize: slot(size),
      });
      s.vertexShader =
        "varying vec3 receiver;\n" +
        s.vertexShader.replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nreceiver=position;",
        );
      s.fragmentShader =
        "varying vec3 receiver; uniform vec3 uDirect,uIncident,uWindowSize;uniform sampler2D uWindowVis;\n" +
        s.fragmentShader.replace(
          "#include <opaque_fragment>",
          `
        outgoingLight=vec3(0.);
        if(uIncident.z<-.0001){
          float travel=(-uWindowSize.z-receiver.z)/uIncident.z;
          vec2 hit=(receiver.xy+travel*uIncident.xy)/uWindowSize.xy;
          vec2 st=vec2(.5+hit.x,.5-hit.y);
          if(travel>0.&&all(greaterThanEqual(st,vec2(0.)))&&all(lessThanEqual(st,vec2(1.)))){
            vec3 n=vec3(${["-1.,0.,0.", "1.,0.,0.", "0.,-1.,0.", "0.,1.,0.", "0.,0.,-1."][i]});
            float visibility=textureLod(uWindowVis,st,0.).r;
            outgoingLight=diffuseColor.rgb*uDirect*visibility*max(0.,dot(n,uIncident));
          }
        }
        #include <opaque_fragment>`,
        );
    };
  }
  return {
    receiver,
    sourceStats: () => sampled && uniforms.uPortalActive.value
      ? { roomReturn: true, sourceKind: response.kind }
      : {},
    aperture,
    update(direction, light, ambient) {
      sun.value.copy(direction);
      beam.value
        .fromArray(light.sunTint)
        .multiplyScalar(direction.y > 0 ? light.sceneLight[1] : 0);
      portal.color.fromArray(light.skyFill);
      portal.intensity = visible * light.sceneLight[2];
      // Once the disc sets the weather model reports zero solar flux.
      // The observed sky still lights the room. Keep the same diffuse
      // energy budget, never add the two estimates of sky irradiance.
      if(ambient) {
        const flux=portal.color.multiplyScalar(portal.intensity);
        const observed=new T.Color().setRGB(...ambient.toArray()).multiplyScalar(visible);
        const norm=c=>c.r*.2126+c.g*.7152+c.b*.0722;
        const target=Math.max(norm(flux),norm(observed));
        flux.lerp(observed,.72);
        portal.intensity=target/Math.max(.00001,norm(flux));
      }
      return direction.y > 0 && direction.z < -0.0001 && light.sceneLight[1] > 0;
    },
    visible,
  };
}

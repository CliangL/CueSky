// The aperture and camera already come from the registered surface packet.
// Sample only the observed part of the dome. The area-light integral below
// uses the same Three.js LTC edge functions as the room probe (Heitz et al.).
import {
  ShaderChunk,
  MathUtils,
  Vector3,
  ColorManagement,
  SRGBColorSpace,
  Color,
} from "three";
const linear = Array.from(
  { length: 256 },
  (_, k) =>
    ColorManagement.colorSpaceToWorking(
      new Color(k / 255, 0, 0),
      SRGBColorSpace,
    ).r,
);
const Y = new Vector3(0.2126, 0.7152, 0.0722);
const slot = (value) => ({ value });

// Low-angle sunlight can still reach the glazing after the exterior
// daylight grade has faded out. The observed beam already accounts for
// transmission, while the cloud cover controls directionality.
function grazingReturn(ray, beam, scatter) {
  const { smoothstep } = MathUtils;
  return beam * smoothstep(-ray.z, .04, .45) *
    smoothstep(ray.y, 0, .007) * (1 - smoothstep(ray.y, .10, .34)) *
    (1 - smoothstep(scatter, .20, .86));
}

// Camera-space solid angle of a pixel on the planar opening, times td.
// Both outdoor occlusion and the transmittance of fabric are measured.
export function measureSky(view, aperture, size, opening, lobes) {
  // Additional moments of the same clipped aperture, no new readback.
  // Vertical receivers see the low sky. An upward normal gives weight
  // to higher elevations. The unmodified mean still meters the lamps.
  const low = [new Vector3(), new Vector3()];
  const lowMass = [0, 0];
  const fields = [new Vector3(), new Vector3()];
  const mass = [0, 0];
  const [l, t, r, b] = opening;
  const { width: w, height: h, data } = view;
  const { width: aw, height: ah, data: mask } = aperture;
  for (let j = 0; j < h; j++) {
    const y = ((j + 0.5) * view.horizon) / h;
    if (y < t || y > b || y >= 1) continue;
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5) / w;
      if (x < l || x > r) continue;
      const p = 4 * (Math.floor(y * ah) * aw + Math.floor(x * aw));
      const visible = Math.min(255, mask[p] + mask[p + 2]) / 255;
      if (!visible) continue;
      const a = 4 * (j * w + i);
      const area =
        visible /
        (1 +
          (((x - 0.5) * size.x) / size.z) ** 2 +
          (((y - 0.5) * size.y) / size.z) ** 2) **
          2;
      const k = +(x > (l + r) * 0.5);
      const c = fields[k];
      c.x += linear[data[a]] * area;
      c.y += linear[data[a + 1]] * area;
      c.z += linear[data[a + 2]] * area;
      mass[k] += area;
      if (lobes) {
        const height = Math.min(
          1,
          Math.max(0, (view.horizon - y) / Math.max(1e-6, view.horizon - t)),
        );
        const weight = area * (1 - height) ** 3;
        low[k].x += linear[data[a]] * weight;
        low[k].y += linear[data[a + 1]] * weight;
        low[k].z += linear[data[a + 2]] * weight;
        lowMass[k] += weight;
      }
    }
  }
  if (!mass[0] && !mass[1]) return null;
  if (lobes) {
    const sides = [mass[0] ? 0 : 1, mass[1] ? 1 : 0];
    const normalize = (v, weight, i) =>
      weight > 1e-8
        ? v.divideScalar(weight)
        : fields[i].clone().divideScalar(mass[i]);
    lobes.lower = sides.map((i) => normalize(low[i].clone(), lowMass[i], i));
    lobes.upper = sides.map((i) =>
      normalize(fields[i].clone().sub(low[i]), mass[i] - lowMass[i], i),
    );
  }
  fields.forEach((f, k) => f.divideScalar(mass[k] || 1));
  if (!mass[0]) fields[0].copy(fields[1]);
  if (!mass[1]) fields[1].copy(fields[0]);
  return fields;
}

// A single view bounds the location of soft furnishings by their lower
// silhouette, not the depth of their unseen backs. Use a diffuse proxy
// only if there is a measured footprint below the floor line.
export function contactDistance(kind, w, h, line, distance) {
  const feet = [];
  for (let x = 0; x < w; x++)
    for (let y = h - 1; y >= line * h; --y) {
      if (kind[(y * w + x) * 4 + 3] > 127) {
        feet.push((y + 1) / h);
        break;
      }
    }
  if (!feet.length) return 0;
  feet.sort((a, b) => a - b);
  return (distance * (line - 0.5)) / (feet[feet.length >> 1] - 0.5);
}

export function windowField(u, input, g, width, height, kind, w, h) {
  if (!input) return;
  const size = new Vector3(width, height, g.glazing.distance);
  const near = contactDistance(kind, w, h, g.floor.line, size.z);
  Object.assign(u, {
    uRoomSize: slot(size),
    uRoomFloor: slot(g.floor.line),
    uNear: slot(near),
    uSkyScatter: slot(0),
    uDiffuseActive: slot(false),
    uDiffuseWhite: slot(new Vector3(1, 1, 1)),
    uLowL: slot(new Vector3()),
    uLowR: slot(new Vector3()),
    uHighL: slot(new Vector3()),
    uHighR: slot(new Vector3()),
    uSkyAverage: slot(0),
    uDayReturn: slot(new Vector3(1, 1, 1)),
    uPortalActive: slot(false),
    uLeftField: slot(new Vector3()),
    uRightField: slot(new Vector3()),
    uRaySun: slot(new Vector3()),
    uExteriorBeam: slot(0),
    uGrazingReturn: slot(0),
    uRayTint: slot(new Vector3()),
  });
  // Meter a unit white against the same registered sky as the cloth.
  const reference = u.skyMean?.value;
  const skyWhite = reference && new Vector3().fromArray(
    new Color().setRGB(reference.x, reference.y, reference.z, SRGBColorSpace).toArray(),
  );
  const referenceY = skyWhite?.dot(Y);
  if (referenceY > 0.05) skyWhite.divideScalar(referenceY);
  const angles = {};
  let cache, version, data, measured;
  const mean = new Vector3();
  return {
    update(view, light, direction, cover, cityField, white, exteriorBeam = 0) {
      u.uDiffuseActive.value = false;
      u.uPortalActive.value = false;
      u.uGrazingReturn.value = 0;
      measured = null;
      const daylight = u.uDayReturn.value.setScalar(1);
      if (!view?.data || !view.version) return;
      if (version !== view.version || data !== view.data) {
        cache = measureSky(view, input, size, g.window, angles);
        data = view.data;
        version = view.version;
      }
      // Indoor fixtures use the opening meter even if there are no
      // registered exterior facades. They never affect the incident pass.
      measured = cache;
      const diffuse = !!(white && direction && light && cache);
      if (!cache || (!u.uIncidentPass.value && !diffuse)) return;
      if (diffuse) {
        u.uDiffuseWhite.value.fromArray(white);
        u.uDiffuseActive.value = true;
      }
      mean.addVectors(...cache).multiplyScalar(0.5);
      const y = mean.dot(Y);
      u.uSkyAverage.value = y;
      // The interior plate retains its photographed daylight. The angular
      // lobes below are normalised, so return the missing common intensity
      // only to diffuse receivers. Use the window for local light and the
      // horizontal irradiance ratio for the wider, off-camera return.
      const energy = light?.skyFill?.[3];
      const day = light?.sceneLight?.[0];
      if (diffuse && referenceY > 0.05 && Number.isFinite(energy) && day > 0) {
        const local = Math.min(1, y / referenceY);
        const broad = Math.max(0, Math.min(1, energy));
        const available = Math.min(1, (0.6 * local + 0.4 * broad) / 0.96);
        const shade = day * (1 - available);
        // As the neutral bounce falls away the room takes on more of the
        // calibrated skylight. Normalise the tint so it cannot add energy.
        daylight.lerp(skyWhite, 0.85 * shade).multiplyScalar(1 - 0.88 * shade);
      }
      // The exterior plate has already been exposed by the landscape. Use the
      // relative sky colour and local light level, never apply EV twice.
      // Approach neutral at the noise floor. No constant night radiance.
      for (const [i, v] of [u.uLeftField, u.uRightField].entries()) {
        v.value
          .copy(cache[i])
          .addScalar(0.015)
          .divideScalar(y + 0.015);
      }
      if (cityField) {
        // Left and right solid-angle lobes are already integrated by the
        // portal. Only the linear, pre-lens source enters the bounce.
        for (const [i, v] of [u.uLeftField, u.uRightField].entries()) {
          const radiance = new Vector3().fromArray(cityField.flux[i]);
          mean.addScaledVector(radiance, 0.5);
          v.value.addScaledVector(radiance, 1 / (y + 0.015));
        }
      }
      if (diffuse) {
        for (const [i, lo, hi] of [
          [0, u.uLowL, u.uHighL],
          [1, u.uLowR, u.uHighR],
        ]) {
          for (const [target, field] of [
            [lo, angles.lower],
            [hi, angles.upper],
          ]) {
            target.value.copy(field[i]).addScalar(0.015);
            if (cityField)
              target.value.add(new Vector3().fromArray(cityField.flux[i]));
            target.value.divideScalar(y + 0.015);
          }
        }
      }
      u.uRaySun.value.copy(direction);
      u.uExteriorBeam.value = Math.min(1, Math.max(0, exteriorBeam));
      u.uRayTint.value
        .fromArray(light.sunTint)
        .multiplyScalar(
          direction.y > 0 && direction.z < 0 ? light.sceneLight[1] : 0,
        );
      u.uSkyScatter.value = Math.min(1, Math.max(0, cover ?? 0));
      if (diffuse)
        u.uGrazingReturn.value = grazingReturn(direction, u.uExteriorBeam.value, u.uSkyScatter.value);
      if (!u.uIncidentPass.value) return;
      u.uPortalActive.value = true;
      return mean;
    },
    meter: () => measured,
    stats: () =>
      u.uPortalActive.value
        ? {
            sky: cache.map((v) => v.toArray()),
            ...(u.uDiffuseActive.value && {
              daylight: u.uDayReturn.value.toArray(),
              low: angles.lower.map((v) => v.toArray()),
              high: angles.upper.map((v) => v.toArray()),
            }),
            furnishingDepth: near,
            beam: u.uRayTint.value.toArray(),
          }
        : undefined,
  };
}

const source = ShaderChunk.lights_physical_pars_fragment;
export const ltc = source.match(
  /float LTC_ClippedSphereFormFactor\([\s\S]*?vec3 LTC_EdgeVectorFormFactor\([\s\S]*?\n}/,
)?.[0];
if (!ltc) throw Error("Unsupported Three.js area-light integral");

export const portalPars = `
uniform vec3 uRoomSize,uLeftField,uRightField,uRaySun,uRayTint;
uniform float uRoomFloor,uNear,uSkyScatter,uExteriorBeam,uGrazingReturn;
uniform bool uPortalActive,uDiffuseActive;
uniform vec3 uDayReturn,uDiffuseWhite,uLowL,uLowR,uHighL,uHighR;
uniform float uSkyAverage;
uniform sampler2D uWindowVis;
${ltc}
float areaLight(vec3 point,vec3 n,vec2 lo,vec2 hi){
  vec3 a=normalize(vec3(lo,-uRoomSize.z)-point);
  vec3 b=normalize(vec3(lo.x,hi.y,-uRoomSize.z)-point);
  vec3 c=normalize(vec3(hi,-uRoomSize.z)-point);
  vec3 d=normalize(vec3(hi.x,lo.y,-uRoomSize.z)-point);
  vec3 f=LTC_EdgeVectorFormFactor(a,b)+LTC_EdgeVectorFormFactor(b,c)
        +LTC_EdgeVectorFormFactor(c,d)+LTC_EdgeVectorFormFactor(d,a);
  float z=dot(f,n);
  return LTC_ClippedSphereFormFactor(vec3(sqrt(max(0.,dot(f,f)-z*z)),0.,z));
}
// The lower aperture contains both the jambs and the silhouettes of
// foreground objects. Filter the latter with a widening penumbra. Do not
// extend a blocked texel beyond the bounds of the measured opening.
float sillBlocker(float x,float height,float penumbra){
  vec2 st=vec2(x,mix(uOpening.w,uOpening.y,height));
  float lod=max(0.,log2(float(textureSize(uWindowVis,0).x)*penumbra));
  vec2 access=textureLod(uWindowVis,clamp(st,0.,1.),lod).gb;
  float inset=min(x-uOpening.x,uOpening.z-x);
  return smoothstep(0.,penumbra*2.,inset)*smoothstep(.15,.92,1.-access.x-access.y);
}
vec3 throughOpening(vec2 photo,vec4 kind,vec3 colour,vec3 gain){
  vec2 q=photo-.5;
  vec2 lo=(vec2(uOpening.x,1.-uOpening.w)-.5)*uRoomSize.xy;
  vec2 hi=(vec2(uOpening.z,1.-uOpening.y)-.5)*uRoomSize.xy;
  float side=sign(.5*(lo.x+hi.x)-q.x*uRoomSize.x);
  float ceiling=smoothstep(hi.y-.01*uRoomSize.y,hi.y+.01*uRoomSize.y,q.y*uRoomSize.y);
  float floorPart=max(kind.b,smoothstep(uRoomFloor-.01,uRoomFloor+.01,1.-photo.y));
  float depth=min(1.,(uRoomFloor-.5)/max(.001,-q.y));
  depth=mix(.93,depth,floorPart);
  depth=mix(depth,min(1.,hi.y/max(.001,q.y*uRoomSize.y)),ceiling);
  if(uNear>0.)depth=mix(depth,uNear/uRoomSize.z,kind.a);
  vec3 p=vec3(q*uRoomSize.xy,-uRoomSize.z)*clamp(depth,.01,.98);
  vec3 n=mix(vec3(side,0.,0.),uFloor,floorPart);
  n=mix(n,-uFloor,ceiling);
  // Front upholstery is shaded. Its window-facing rim receives sky.
  // The aperture already includes a soft furnishing silhouette.
  // Use a blurred boundary normal only where that silhouette is known.
  // Flat or missing interiors retain a broad, front-facing lobe.
  if(kind.a>0.){
    vec2 xy=vec2(photo.x,1.-photo.y);
    // Sum central differences at three scales to avoid outlining the
    // silhouette with a fixed-width band. Work in source-space units.
    vec2 dim=vec2(textureSize(uWindowVis,0));
    vec2 rim=vec2(0.);
    for(int k=0;k<3;k++){
      float radius=max(1.,exp2(float(k))*dim.y/72.);
      vec2 d=radius/dim;
      vec2 dx=vec2(d.x,0.),dy=vec2(0.,d.y);
      float lod=log2(radius);
      rim+=vec2(textureLod(uWindowVis,xy-dx,lod).a-textureLod(uWindowVis,xy+dx,lod).a,
                textureLod(uWindowVis,xy+dy,lod).a-textureLod(uWindowVis,xy-dy,lod).a)/3.;
    }
    vec3 weave=normalize(vec3(rim+vec2(side*.28,.28),.55-length(rim)));
    n=mix(n,weave,kind.a);
  }
  n=normalize(n+vec3(0.,0.,.00001));
  float mid=.5*(lo.x+hi.x);
  float left=areaLight(p,n,lo,vec2(mid,hi.y));
  float right=areaLight(p,n,vec2(mid,lo.y),hi);
  float projected=left+right;
  vec3 irradiance=left*uLeftField+right*uRightField;
  // Diffuse interreflection is non-directional. Its white reference and
  // the two lobes sum to unity for a uniformly lit calibration exposure.
  vec3 bounce=(uLeftField+uRightField)*.5;
  vec3 ratio=(irradiance+.19*mix(vec3(1.),bounce,.45))/(projected+.19);
  // Split the daylight proxy into directional window flux and diffuse
  // return. A cloud deck broadens the lobe, raising the relative share
  // of interreflected light in cavities. Keep the mean exposure fixed.
  float access=smoothstep(0.,.54,projected);
  float nearWindow=smoothstep(.5,1.,depth);
  float openSky=mix(.42,1.52,access)*mix(.65,1.22,nearWindow);
  float diffuse=mix(.88,1.10,access);
  float reach=mix(openSky,diffuse,uSkyScatter);
  ratio=mix(vec3(1.),ratio,.76)*reach;
  vec3 direct=vec3(0.);
  if(uRaySun.z<-.0001 && uRaySun.y>0.){
    vec2 st=(p.xy+uRaySun.xy*((-uRoomSize.z-p.z)/uRaySun.z))/uRoomSize.xy;
    st=vec2(.5+st.x,.5-st.y);
    if(all(greaterThanEqual(st,vec2(0.))) && all(lessThanEqual(st,vec2(1.)))){
      vec3 vis=textureLod(uWindowVis,st,0.).rgb;
      direct=uRayTint*min(1.,vis.g+vis.b)*max(0.,dot(n,uRaySun));
    }
  }
  if(!uDiffuseActive)return colour*mix(ratio+direct,vec3(1.),uMatch);
  // Reconstruct the plate white after landscape exposure AND the
  // registered daylight gains. Replace its chromaticity once, before
  // fabric transmission, floor BRDF, glazing and electric illumination.
  const vec3 Y=vec3(.2126,.7152,.0722);
  vec3 white=pow(max(.02*vec3(1.),gain*uDiffuseWhite),vec3(2.2));
  vec3 calibration=dot(white,Y)/white;
  float broad=clamp(.10+.34*floorPart+.20*ceiling+.16*kind.a,0.,1.);
  vec3 aField=mix(uLowL,uHighL,broad);
  vec3 bField=mix(uLowR,uHighR,broad);
  float sideField=smoothstep(lo.x,hi.x,p.x);
  vec3 localSky=mix(aField,bField,sideField);
  vec3 incident=(left*aField+right*bField+.19*localSky)/(projected+.19);
  // High transmittance increases the local share at a hanging fold.
  // The floor and wood receive both halves as a broad return.
  incident=mix(incident,localSky,.26+.44*smoothstep(.0,.09,kind.g));
  float level=dot(incident,Y);
  vec3 chroma=incident/max(.01,level);
  vec3 dayReference=sRGBTransferEOTF(vec4(skyMean,1.)).rgb;
  float reference=max(.05,dot(Y,dayReference));
  float adapt=smoothstep(.0,reference,uSkyAverage);
  float weight=smoothstep(.055,.16,uSkyAverage);
  float transmission=mix(.69,.26,uDay);
  vec3 skyColor=mix(vec3(1.),chroma,transmission);
  float flux=clamp(.52+.48*level,.54,1.54);
  float meter=mix(.82,1.,adapt);
  float distribution=mix(1.,reach,mix(.58,.22,uDay));
  vec3 daylight=skyColor*(flux*meter*distribution);
  // Beam power already includes cloud transmission. A bright but
  // off-axis sun must not suppress the window's diffuse response.
  vec3 beam=direct*(1.-.76*uMatch);
  vec3 receiver=colour*mix(vec3(1.),calibration,weight);
  vec3 result=mix(colour*ratio,receiver*daylight,weight);
  // Redistribute the measured angular irradiance on the receiver.
  // Uniform light has zero residual. Normalise on the same aperture as
  // the diffuse term so a sunset cannot create a second light source.
  vec3 low=mix(uLowL,uLowR,sideField);
  vec3 high=mix(uHighL,uHighR,sideField);
  vec3 horizonRay=normalize(vec3(clamp(p.x,lo.x,hi.x),clamp(0.,lo.y,hi.y),-uRoomSize.z)-p);
  vec3 upperRay=normalize(vec3(clamp(p.x,lo.x,hi.x),hi.y,-uRoomSize.z)-p);
  float lowCos=max(0.,dot(n,horizonRay));
  float highCos=max(0.,dot(n,upperRay));
  float grazingGain=lowCos/max(.001,lowCos+highCos);
  float response=clamp(kind.b+kind.g,0.,1.)*clamp(projected,0.,1.);
  vec3 redistribution=(low-high)*(grazingGain-(1.-broad));
  result=max(vec3(0.),result+colour*redistribution*(response*weight*transmission));
  // A sunlit opening also lights surfaces outside the direct beam.
  // Resolve the broad return in room space. Only the real projected
  // aperture above may produce hard-edged shadows or direct irradiance.
  float key=uExteriorBeam*weight*uDay*(1.-uSkyScatter);
  float nearPane=smoothstep(.68,1.,depth);
  float lateral=.5+(sideField-.5)*uRaySun.x;
  float floorLight=kind.b*(1.56*nearPane-.61+.58*(lateral-.5));
  float textile=kind.a*(.26+1.25*max(0.,dot(n,horizonRay)));
  if(kind.b>.0 && key>.0){
    // Floor to aperture at a grazing angle. Integrate the two sides of
    // the bright sky through the same visibility mip chain as the beam.
    // This models the soft penumbra cast by the window jambs and drapes.
    float path=max(0.,uRoomSize.z+p.z);
    vec2 st=vec2(.5)+vec2(p.x,-p.y-path*.32)/uRoomSize.xy;
    float spread=path/uRoomSize.x;
    float lod=max(0.,log2(float(textureSize(uWindowVis,0).x)*max(.002,.08*spread)));
    vec2 offset=vec2(1.58*spread,0.);
    vec3 l=textureLod(uWindowVis,clamp(st-offset,0.,1.),lod).rgb;
    vec3 r=textureLod(uWindowVis,clamp(st+offset,0.,1.),lod).rgb;
    float through=mix(min(1.,l.g+l.b),min(1.,r.g+r.b),.5+.45*uRaySun.x);
    floorLight+=kind.b*(through-.72)*.87;
  }
  result*=1.+key*(vec3(.54,.415,.105)*floorLight+vec3(1.55,1.16,-.055)*textile);
  // Keep the wood response under the broad sky. The clearcoat pass
  // supplies the cool specular reflection independently.
  float wood=kind.b*(1.-kind.a);
  result*=mix(vec3(1.),mix(vec3(1.,.74,.48),vec3(.68,.53,.43),nearPane),key*wood);
  float grazing=uGrazingReturn*weight*wood;
  if(grazing>0.){
    // Approximate grazing bounce from the sunward jamb. Project onto
    // the measured silhouette in room space, never in viewport pixels.
    float depthRatio=max(0.,uRoomSize.z+p.z)/uRoomSize.x;
    float aspect=clamp((hi.x-lo.x)/max(.01,hi.y-lo.y),.6,3.);
    float slope=aspect*(1.05+.75*abs(uRaySun.x));
    float offset=depthRatio*slope*sign(uRaySun.x);
    float x=.5+p.x/uRoomSize.x;
    float penumbra=.004+.046*depthRatio;
    float shadow=sillBlocker(x+offset,.014,penumbra);
    shadow+=.86*sillBlocker(x+1.68*offset,.018,1.22*penumbra);
    if(uNear>0.){
      float behind=(p.z+uNear)/uRoomSize.x;
      float foot=.5+(p.x/uRoomSize.x+behind*slope*sign(uRaySun.x))*uRoomSize.z/uNear;
      shadow+=1.3*smoothstep(-.005,.012,behind)*sillBlocker(foot,.014,.005+.07*max(0.,behind));
    }
    float sideWeight=smoothstep(0.,.044,abs(uRaySun.x));
    float sunward=mix(.5,uRaySun.x<0.?1.-sideField:sideField,sideWeight);
    float pool=pow(sunward,4.)*(.40+.77*nearPane);
    vec3 lift=mix(vec3(.31,.18,.16),vec3(.40,.26,.22),nearPane);
    lift+=vec3(1.95,1.41,.59)*pool;
    lift*=1.+.29*(1.-smoothstep(.006,.085,uRaySun.y));
    lift*=1.-.57*min(1.,shadow)*sideWeight;
    result*=mix(vec3(1.),lift,grazing);
  }
  return result*uDayReturn+receiver*beam*weight;
}
`;

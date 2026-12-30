#if defined(AIR_RECEIVER) || defined(AIR_RAYS)
uniform float reducedAir;
#endif
#ifdef AIR_RECEIVER
uniform highp sampler2D airRays;
vec4 airRay(){
  if(reducedAir>.5)return textureLod(airRays,uv,0.);
  ivec2 at=ivec2(gl_FragCoord.xy);
  at.y%=textureSize(airRays,0).y;
  return texelFetch(airRays,at,0);
}
#endif
#ifdef INCIDENT_MATERIAL
uniform sampler2D surfaceData, responseData, irradiance;
#elif defined(LAKE_SPLIT) || defined(LAKE_MIST)
uniform sampler2D surfaceData, responseData, irradiance;
// The resolve stages temporarily borrow the albedo unit for float data.
uniform highp sampler2D neutralColor;
#else
uniform sampler2D surfaceData, responseData, irradiance, neutralColor;
#endif
#ifdef FIELD_WIND
// Move only registered stems. Geometry, unlike the sampled blade colour,
// stays fixed at a boundary. The offline margin limits travel near a dike.
vec2 fieldSource(vec2 p,vec4 zone,float shelter,inout float roll){
  if(fieldStage.x<=0. || canopyWave.z<=.0001 || any(greaterThan(zone.rgb,vec3(0.))))return p;
  vec2 size=vec2(textureSize(responseData,0));
  vec2 at=p*size;
  vec2 local=at-fieldRect.xy;
  if(any(lessThan(local,vec2(0.))) || any(greaterThanEqual(local,fieldRect.zw)))return p;
  float flex=texelFetch(responseData,ivec2(at),0).a;
  if(flex<=0.)return p;
  // A gust travels much farther than a rooted plant can lean. Sample its
  // upstream history by looking downwind in the moving pressure field.
  // Heavier heads relax more slowly. Keep this local to the crop, leaving
  // the surface wind seen by the river and trees unchanged.
  vec2 wind=canopyBend.xy;
  vec2 travel=wind*vec2(358.,-131.);
  float variety=field(at*vec2(.00086,.00115));
  float lag=.16+.17*(1.-fieldStage.y)+.10*(variety-.5);
  vec2 front=fieldFront(at);
  vec2 tail=fieldFront(at+travel*lag);
  float load=mix(front.x,tail.x,.38);
  float change=front.x-tail.x;
  float press=smoothstep(.11,.97,load);
  // Short, asynchronous tip motion grows as a clump springs back.
  // A steady breeze must not set every ear swinging at the same rate.
  float phase=5.1*variety+.8*tail.y;
  float ripple=sin(at.x*.046+phase-air.x*4.4)
              +.56*sin(at.y*.052-.031*at.x-1.8*phase-air.x*6.7);
  float flutter=fieldStage.y*ripple*(.19+.58*abs(change)+.18*load);
  float weight=fieldStage.x*flex*(1.-.8*shelter);
  float power=weight*canopyWave.z;
  // Windward lean, shortening under load, then a smaller returning lift.
  // Keep the near bases still and let the moving highlights travel on.
  float reach=smoothstep(0.,.33,1.-local.y/fieldRect.w);
  vec2 bend=mix(wind,canopyBend.zw,.5*fieldStage.y);
  float lean=.16+.74*load+.26*change;
  vec2 offset=weight*vec2(6.2*bend.x,-4.3*bend.y)*lean;
  offset+=power*vec2(.95*flutter+.85*tail.y,8.6*press+2.2*change+.94*flutter);
  offset*=reach;
  // Anchor the cropped ends gradually instead of snapping them to the
  // original position as the inverse footprint runs out of the image.
  vec2 clearance=min(local,fieldRect.zw-local);
  float scale=size.x/3840.;
  vec2 src=at-offset*scale*smoothstep(vec2(0.),scale*vec2(44.,32.),clearance);
  if(any(lessThan(src,fieldRect.xy+.5)) || any(greaterThan(src,fieldRect.xy+fieldRect.zw-.5)))return p;
  if(texelFetch(responseData,ivec2(src),0).a<=0.)return p;
  // Bent ears expose different sides to skylight even in diffuse weather.
  // This scales the lit material before the fog pass. No emissive streaks.
  // A narrow catching edge leads a darker trough. Its contrast follows
  // the incident direction, with much less variation at a fixed base.
  float face=dot(bend,lightDir.xy);
  float relief=(.28-.11*face)*(press-.46)+(.41+.14*face)*change;
  roll=power*mix(.18,1.,reach)*clamp(relief+.036*flutter,-.34,.39);
  return src/size;
}
#endif
#if defined(SEASON_PHOTO) && !defined(CANOPY_MOTION)
uniform highp sampler2D seasonPivots;
uniform vec4 seasonRect;
#endif
#ifndef PHOTO_LIGHTING
uniform sampler2D depthData;
#endif

// Five-tap Catmull-Rom reconstruction, merging the two positive lobes per
// axis. Drop the four tiny corner terms, preserve DC and bound overshoot.
vec4 crownSample(sampler2D src,vec2 center,vec4 sides,vec4 weights){
  vec4 c=textureLod(src,center,0.);
  vec4 l=textureLod(src,vec2(sides.x,center.y),0.);
  vec4 t=textureLod(src,vec2(center.x,sides.y),0.);
  vec4 r=textureLod(src,vec2(sides.z,center.y),0.);
  vec4 b=textureLod(src,vec2(center.x,sides.w),0.);
  vec4 diff=weights.x*(l-c)+weights.y*(t-c)+weights.z*(r-c)+weights.w*(b-c);
  return clamp(c+clamp(diff,-.055,.055),0.,1.);
}

// The clear master already contains scattered blue light, with additional
// white vapour pooled in the valley. Estimate that second contribution at
// the scale of a stand of trees, not individual needles. Invert only part
// of the airlight, so successive ridges keep their natural separation.
vec3 clearSlope(vec3 base,vec2 q,float distance0,float amount){
  float y=lum(base);
  vec3 stand=textureLod(neutralColor,q,4.).rgb;
  float level=lum(stand);
  float relief=y-level;
  float hollow=(1.-smoothstep(.81,.91,distance0))*smoothstep(.32,.57,level);
  // A dark treetop silhouetted against a bright fog bank is in front
  // of it. Do not let the wider sample paint a dark rim on the crown.
  hollow*=smoothstep(.04,.11,stand.b-stand.g)*smoothstep(-.21,-.02,relief);
  float strength=amount*smoothstep(.09,.28,y)*(1.-smoothstep(.54,.77,y));
  vec3 airlight=vec3(.43,.63,.92);
  vec3 recovered=.17*(base-airlight)+.32*hollow*(base-vec3(.74,.83,.94));
  // Limit contrast expansion on strong edges, particularly at the
  // snowline. The detail comes exclusively from this patch of the master.
  recovered+=.29*relief/(1.+sq(relief/.072));
  return max(vec3(0.),base+strength*recovered);
}

// Extinction through the valley between the foreground and the next
// ridge. Work in the registered source so land and reflection sample
// the same parcel. A nearby crown cuts the ray short before the mist.
float valleyDepth(vec2 p,float path){
#ifdef PHOTO_LIGHTING
  float h=(plateLens.y>0.?plateLens.x:skyHorizon())-p.y;
#else
  float h=camera.y-p.y;
#endif
  float reach=smoothstep(.53,.78,path)*smoothstep(.012,.057,h)
             *(1.-smoothstep(.145,.223,h));
  if(max(valley.x,valley.y)*reach<.001)return 0.;

  // Both components of drift are integrated, never time * current wind.
  // Mild shear between layers rolls thin streamers around larger banks.
  vec2 drift=vec2(air.y,.14*lensWarp.z);
  vec2 origin=vec2(p.x,-h);
  vec2 lowDrift=cloudDrift.xy*vec2(1.10,.31);
#ifdef VOLUME_CLOUDS
  // Intersect the ray with the centre of a shallow, elevated mist bank.
  // Off-centre foreground wisps spread apart under headwind. Along the
  // centre ray the same parcel grows in apparent height as it approaches.
  float range=.084*inversesqrt(.0075+h*h);
  vec2 footprint=vec2(.98,.44);
  origin=vec2(.5,-.36)+valleyRay(p.x)*range*footprint;
  drift=vec2(air.y,lensWarp.z)*footprint;
  lowDrift=cloudDrift.xy*footprint;
#endif
  origin+=valley.w*vec2(.87,.34);
  // Follow the broad shoulder, never the silhouette of individual leaves.
  // A local updraft is born at a hollow and dissolves higher up. Vary
  // the condensation phase by position, even with no horizontal flow.
  vec2 span=vec2(.021,0.);
  float west=textureLod(depthData,p-span,5.).r;
  float east=textureLod(depthData,p+span,5.).r;
  float slope=clamp(4.*(west-east),-1.,1.);
  float shelter=smoothstep(.53,.87,.5*(east+west));
  float t=air.x*.001;
  vec2 seed=origin*vec2(2.65,4.7)-drift*vec2(2.1,1.1);
  float thermal=field(seed+vec2(-2.3,4.7)*t)-.5;
  float plume=field(seed*1.84+vec2(2.1,8.2)*t+.23*thermal)-.5;
  float lift=.042*thermal+.021*plume+.019*(shelter-.5);
  origin+=vec2(.016*slope*(.55+thermal),lift);
  float roll=field((origin-.91*drift)*vec2(1.28,2.96)+vec2(.55*t,1.3*t))-.5;
  float cloud=field((origin-1.35*drift)*vec2(1.86,5.8)+.23*roll+vec2(0.,2.6*t));
  float curl=field((origin-1.74*drift)*vec2(4.2,13.6)+.12*cloud+vec2(-t,1.4*t));
  float filament=field((origin-1.58*drift)*vec2(7.8,19.4)+
      vec2(.12*cloud,.22*curl+.19*roll)+vec2(-2.8*t,6.86*t))-.5;
  // The authored valley is a source of moisture, not a static alpha
  // silhouette. Mist can rise through its boundaries and dissipate.
  float hollow=textureLod(details,p,4.).g;
  float height=.073+lift+.026*valley.z+.064*roll+.028*(curl-.5)+.009*filament;
  float band=1.-smoothstep(.009,.056,abs(h-height));
  float eddies=.68*cloud+.32*curl+.26*roll+.135*filament;
  float pool=valley.x*band*smoothstep(.36,.69,eddies+.056*hollow);
  // A hanging bank is coupled to the low wind above and slowed by the
  // sheltered valley below. The dawn pool stays in the surface wind.
  float bank=0.;
  if(valley.y>.001){
    vec2 shear=mix(drift,lowDrift,.52);
    vec2 lifted=(origin-shear)*vec2(2.23,4.96)+vec2(.04*plume,3.4*t);
    // Veil behind the first shoulder and rising wisps on the near face
    // have distinct trajectories. Sample each at a bounded path depth.
    float lee=field((origin-.72*shear)*vec2(4.1,7.2)+vec2(.26*roll,6.7*t))-.5;
    float shoulder=field(lifted+vec2(.075*curl,.23*roll))-.5;
    float wisps=field(lifted*vec2(2.8,4.1)+vec2(0.,.41*shoulder)+.18*curl)-.5;
    float crest=.109+lift+.079*shoulder+.032*roll-.28*lowerAir.x;
    float band0=1.-smoothstep(.015,.087,abs(h-crest-.015*wisps));
    float gaps=.42+.69*shoulder+.24*wisps+.19*(cloud-.5)+.17*filament;
    float veil=band0*smoothstep(.24,.66,gaps+.09*hollow+.23*thermal);
    float rim=1.-smoothstep(.008,.05,abs(h-crest-.034-.051*lee));
    float nearWisp=rim*smoothstep(.04,.44,lee+.38*plume+.12*wisps);
    bank=valley.y*(.89*veil+(.58-.24*veil)*nearWisp*reach);
  }
  float tendrils=1.+(.31+.28*lowerAir.w)*filament;
  float depth=2.61*pool+2.12*bank*(1.-.62*pool);
#ifdef VOLUME_CLOUDS
  tendrils*=mix(.31,1.79,suspended(p,path));
#endif
  return reach*depth*tendrils;
}

// Work in linear light. The optional neutral colour plate has already had
// directional lighting removed by the author. The photo remains the fallback.
// A sunlit slope receives a little extra reflected light from nearby
// faces. Centre the fill on regional cloud cover and retain neutral hue.
float ridgeBounce(float path,float exposure,float cloud){
  float receiver=smoothstep(.18,.48,path)*mix(.38,1.,exposure);
  return brokenLight()*receiver*clamp(.72*cover.x-cloud,-.55,.44);
}
#ifdef PHOTO_AERIAL_SEGMENT
#ifdef DIRECTIONAL_DUSK
uniform vec4 solarGround,diffuseGround;
#endif
// Diffuse return from the lower hemisphere. The footprint widens towards
// nearby receivers. Use the unlit plate, never the previous frame. Reject
// sky, water, room and detached depth layers before accepting colour.
vec3 lowerHemisphere(vec2 p,vec2 side,float path,vec3 average){
  vec2 size=vec2(textureSize(depthData,0));
  float radius=mix(.065,.020,path)*size.y;
  vec2 at=p+vec2(side.x,1.)*radius/size;
  if(any(lessThan(at,vec2(0.))) || any(greaterThanEqual(at,vec2(1.))))return average;
  float lod=max(0.,log2(radius));
  vec4 other=textureLod(depthData,at,lod);
  vec2 mask=textureLod(zones,at,lod).rg;
  float outside=min(other.a,1.-textureLod(details,at,lod).b);
  float solid=sat(outside-mask.r-mask.g);
  float weight=solid*(1.-smoothstep(.04,.34,abs(other.r-path)));
  vec3 rho=pow(textureLod(neutralColor,at,lod).rgb,vec3(2.2));
  // Soft limit around an 18% reference reflector. An unknown neighbour
  // falls back to the measured scene bounce, never a new light source.
  return average*mix(vec3(1.),2.*rho/(rho+.18),weight*other.g);
}

// Hay-Davies tilted-plane diffuse irradiance. Divide the existing sky
// budget into a broad dome and a circumsolar part using DNI / extraterrestrial
// irradiance. The angular ratio is ill-conditioned at grazing incidence,
// where the measured Prague radiance field takes over instead.
vec3 structureDiffuse(vec2 p,vec2 side,vec4 geom,vec4 space,float localBeam){
  float up=sat(geom.a);
  float dome=.5+.5*up;
  float access=mix(.24,1.,space.g)*mix(.33,1.,geom.b);
  vec3 sky=mix(photoAmbient(),skyFill.rgb,sceneLight.x);
  vec3 ground=mix(.36*photoAmbient(),skyBounce.rgb,sceneLight.x);
#ifdef DIRECTIONAL_DUSK
  if(duskState.w>0.){
    // A tilted surface sees both the high sky and its own horizon.
    // Average two oblique azimuths to avoid sampling a solar spike.
    float az=(up<.999?atan(side.x,-side.y):0.)-skyCamera.y;
    vec3 front=.5*(groundRadiance(.08*PI,az-.25*PI)+groundRadiance(.08*PI,az+.25*PI));
    vec3 crossSky=groundRadiance(.08*PI,.5*PI);
    vec3 overhead=groundRadiance(.25*PI,.5*PI);
    vec3 radiance=mix(front,overhead,up);
    vec3 reference=mix(crossSky,overhead,up);
    // The meter already carries a blue tint. Replace its spectrum once
    // at fixed reference luminance. A shaded wall sees the opposite
    // side of the street illuminated by the low, sunward sky.
    float clear=(1.-climate.x)*(1.-max(cover.x,climate.y))*duskState.w;
    vec3 ratio=clamp(radiance/max(.02,lum(reference)),vec3(.45),vec3(2.));
    sky=mix(sky,lum(sky)*ratio,clear);
    vec3 opposite=groundRadiance(.04*PI,az+PI)/max(.02,lum(crossSky));
    ground=mix(ground,lum(ground)*clamp(opposite,vec3(.35),vec3(3.)),clear*geom.b);
  }
#endif
  if(up<.999)ground=lowerHemisphere(p,side,space.r,ground);
  // Cosine integral of the CIE overcast dome (1 + 2 sin altitude).
  // Normalising by its horizontal integral leaves a level roof unchanged.
  float tilt=acos(up);
  float projected=sin(tilt)+(PI-tilt)*up;
  float overcast=(3.*dome+4.*projected/PI)/7.;
  float diffuseView=mix(dome,overcast,cover.x*(1.-sat(localBeam)));
  float anisotropy=sceneLight.x*sat(localBeam*(800./1361.))*(1.-duskState.w);
  float projection=min(2.,geom.r/max(.087,lightDir.z));
  vec3 circumsolar=projection*geom.g*lum(sky)*sunTint.rgb/max(.01,lum(sunTint.rgb));
  // A closed horizon removes sky and leaves reflected light from the
  // surrounding walls. Preserve the authored cavity occlusion on both.
  vec3 incident=mix(sky*diffuseView*access,circumsolar*space.g,anisotropy);
  return incident+ground*(1.-dome)*mix(.24,1.,space.g);
}
#endif
vec3 materialAt(vec2 p,vec4 zone,vec4 detail,float cloud,vec2 pixel){
  vec2 dx=vec2(pixel.x,0.),dy=vec2(0.,pixel.y);
#ifdef PHOTO_LIGHTING
  vec3 receiverRain=vec3(0.);
#ifdef PHOTO_AERIAL_SEGMENT
  // The camera segment and the low deck share one ray through the rain.
  // Evaluate it before the divergent material branches. Inlining this
  // scatter calculation in both branches can overflow the FXC stack.
  if(airOptics.w>0. || (cover.x>0. && habitat.z>0.))
    receiverRain=rainLightLinear(p);
#endif
#endif
  vec4 response=textureGrad(responseData,p,dx,dy);
  vec4 space=textureGrad(depthData,p,dx,dy);
#ifdef PHOTO_LIGHTING
  // An optical atlas does not opt a new scene into alpine snow or tint.
  const bool registered=false;
#else
  bool registered=skyLens.z>.5;
#endif
  float canopy=zone.b*features.w;
#ifdef CANOPY_MOTION
  vec4 rear;
  float reveal,roll;
  vec2 q=crownSource(p,vec2(textureSize(neutralColor,0)),space,rear,reveal,roll);
#ifdef FIELD_WIND
  if(all(equal(q,p)))q=fieldSource(p,zone,space.b,roll);
#endif
  if(any(notEqual(p,q))){
    response=textureGrad(responseData,q,dx,dy);
    space=textureGrad(depthData,q,dx,dy);
    space.r=mix(space.r,rear.w,reveal);
  }
#else
  float sway=response.a*canopy*sat(air.w/43.)*(1.-space.b);
#ifdef SEASON_PHOTO
  vec2 plateSize=vec2(textureSize(responseData,0));
  vec2 localPoint=p*plateSize-seasonRect.xy;
  bool inCrop=all(greaterThanEqual(localPoint,vec2(0.))) && all(lessThan(localPoint,seasonRect.zw));
  // A mip or a bilinear footprint may include a moving neighbour. Only
  // the exact registered pixel can authorize motion in a seasonal crop.
  if(inCrop) sway=texelFetch(responseData,ivec2(p*plateSize),0).a*canopy*sat(air.w/43.)*(1.-space.b);
#endif
  vec2 q=p;
  if(sway>.001){
    // Integrated crosswind carries gusts across stands. The flexibility
    // map anchors every trunk, and shields the lower, denser branches.
    vec2 flow=p*vec2(2.63,1.29)-vec2(air.y*5.8,.007*air.x);
    float drift=field(flow)-.5;
    float eddy=field(flow*vec2(2.17,1.43)-vec2(air.y*2.1,.003*air.x))-.5;
    float gust=clamp(air.z/24.,-1.,1.)*(.5+1.36*drift+.5*eddy);
    vec2 probe=p+vec2(.0012*gust,.00014*abs(gust))*sway;
#ifdef SEASON_PHOTO
    if(inCrop){
      ivec4 bytes=ivec4(texelFetch(seasonPivots,ivec2(localPoint),0)*255.+.5);
      vec2 pivot=vec2(bytes.xy+256*ivec2(bytes.z>>4,bytes.z&15));
      vec2 limit=vec2(bytes.w>>4,bytes.w&15);
      float reach=smoothstep(0.,76.,length(localPoint-pivot));
      vec2 bow=vec2(gust,abs(gust)*.36+drift*.25);
      if(bytes.w>0 || any(notEqual(bytes.xyz,ivec3(255))))
        probe=p+limit*clamp(bow*reach*sway,-1.,1.)/plateSize;
    }
#endif
    q=mix(p,probe,smoothstep(.65,.98,textureLod(zones,probe,0.).b));
    if(registered)response=textureGrad(responseData,q,dx,dy);
  }
#endif
  // At enlargement, reconstruct the substrate, shoots and deposition
  // in the same footprint. Keep bilinear coverage on the outer contour.
  vec3 base=textureGrad(neutralColor,q,dx,dy).rgb;
#ifdef CANOPY_MOTION
  base=mix(base,rear.rgb,reveal);
#endif
  float imprint=registered?textureGrad(opticsData,q,dx,dy).a:0.;
  float footprint=pixel.y*float(textureSize(neutralColor,0).y);
  float zoom=(1.-smoothstep(.56,1.,footprint))*smoothstep(.7,.99,canopy);
  if(registered && zoom>.001){
    vec2 size=vec2(textureSize(neutralColor,0));
    vec2 grid=q*size-.5;
    vec2 f=fract(grid);
    vec2 lo=-.5*f*(1.-f)*(1.-f);
    vec2 hi=-.5*f*f*(1.-f);
    vec2 mid=1.-lo-hi;
    vec2 pos=floor(grid)+.5;
    vec2 center=(pos+(.5+f*(2.-1.5*f))*f/mid)/size;
    vec4 sides=vec4((pos-1.)/size,(pos+2.)/size);
    vec4 weights=vec4(lo,hi)*mid.yxyx;
    base=mix(base,crownSample(neutralColor,center,sides,weights).rgb,zoom);
    response.gb=mix(response.gb,crownSample(responseData,center,sides,weights).gb,zoom);
    imprint=mix(imprint,crownSample(opticsData,center,sides,weights).a,zoom);
  }
  vec4 geom=textureGrad(irradiance,q,dx,dy);
#if defined(PHOTO_AERIAL_SEGMENT) && defined(DIRECTIONAL_DUSK)
  // At a sky/land discontinuity the relief stencil can straddle sky and
  // invent a grazing shadow. Extend visibility one-sided from continuous
  // terrain only. Do not alter the environment's exact sky coverage.
  if(duskMix()>0. && zone.g+zone.b==0. && detail.b==0. && space.a>=.999){
    vec2 stepY=vec2(0.,1./float(textureSize(zones,0).y));
    vec4 above=textureLod(zones,q-stepY,0.);
    bool rim=zone.a>0. && (zone.r>0. || above.r>0. ||
             textureLod(zones,q-2.*stepY,0.).r>0.);
    // An unclassified single pixel can sit between a fractional terrain
    // sample and its fully opaque neighbour. Do not join independent
    // structures or cover a registered aperture.
    bool gap=zone==vec4(0.) && above.r>0. && above.a>0.;
#ifdef INCIDENT_MATERIAL
    if(gap && textureLod(scene,q,0.).a>0.)gap=false;
#endif
    if(rim || gap){
      vec2 below=q+2.*stepY;
      vec4 support=textureLod(depthData,below,0.);
      if(textureLod(zones,q+stepY,0.).a>=.999 && textureLod(zones,below,0.).a>=.999 &&
         support.a>=.999 && (gap || zone.r>0. || abs(support.r-space.r)<=3./255.)){
        vec4 inner=textureLod(irradiance,below,0.);
        if(gap){
          zone.a=duskMix();
          space=mix(space,support,duskMix());
          geom=mix(geom,inner,duskMix());
          base=mix(base,textureLod(neutralColor,below,0.).rgb,duskMix());
        }else{
          geom.rg=mix(geom.rg,inner.rg,duskMix());
        }
      }
    }
  }
#endif
#ifdef PHOTO_LIGHTING
  float rough=response.r;
  float wet=space.a*state.x*space.g;
#else
  // Snow mass, roughness, and slope are independent of the seasonal tint.
  // A daily thaw sees static sky exposure and slope, never the current
  // cloud shadow or the change of light direction at moonrise.
  float exposure=geom.b*geom.a;
  float retention=response.g*smoothstep(.1,.98,geom.a);
  retention*=1.-.48*state.z*exposure;
  retention*=1.-.55*canopy*response.a;
  float mass=space.a*climate.z*(.72+.14*state.y+.14*state.w);
  float dust=1.-exp(-2.35*mass*retention);
  // The crown intercepts snow in clusters on exposed boughs. Preserve
  // dark gaps between branches even when the ground is fully covered.
  if(!registered && canopy>.001 && dust>.0001){
    vec2 a=weatherUV(q);
    float bough=field(a*vec2(7.4,4.3))*.61+field(a*vec2(24.,18.))*.39;
    float catchment=bough+.27*(geom.a-.5)+.4*(geom.b-.75);
    float patches=smoothstep(.665-.32*dust,.855-.32*dust,catchment);
    dust=mix(dust,dust*(.085+1.18*patches),canopy);
  }
  // The snow mask follows the authored treetop or rock edge. Pixels
  // without a material assignment and protected areas cannot collect snow.
  float chill=sat(.72*state.y+.45*climate.w)*(1.-.75*state.z)*(1.-.71*state.x);
  // Distant timberline and stony beach share the opaque rock channel.
  // Blue in the depth map encodes tree cover on the far slopes.
  float bank=zone.a*smoothstep(.004,.016,.020-(camera.y-p.y));
  float farTree=max(0.,zone.a-bank)*space.b*features.w;
  float wood=sat(canopy+farTree);
  float blanket=smoothstep(.14,.57,climate.z)*(1.-.72*state.z);
  if(registered) {
    // Frost follows individual exposed needles and the bank. It cannot
    // accumulate as snow mass in a prolonged dry freeze.
    float rime=chill*response.b;
    float fall=(1.-exp(-climate.z*(2.6+1.72*state.w)))*(1.-.63*state.z);
    float load=response.g*fall*(1.-.22*state.z*exposure);
    float crystal=1.-(1.-.47*rime)*(1.-sat(load*(1.18+.19*state.w)));
    float thick=smoothstep(.22,.89,crystal);
    float mantle=mix(sq(sat(crystal))*.72,mix(.70*thick,.78*crystal,.42),blanket);
    float rock=dust*(.17+.91*smoothstep(.44,.91,response.g));
    // Keep the blue aerial perspective. On the shore wind redistributes
    // snow between stones, with a little white rime even on dry cold days.
    float distant=(.23+.18*smoothstep(.26,.87,response.g))*fall+.08*rime;
    float ledge=smoothstep(.15,.76,response.g);
    float beach=fall*(.27+.66*ledge)+chill*(.12+.36*ledge)*(1.-.83*fall);
    dust=mix(rock,mantle,canopy);
    dust=mix(dust,distant,farTree);
    dust=mix(dust,beach,bank);
  }
  float support=sat(zone.a+canopy);
  float snow=support*sat(max(dust,detail.r*space.a*.48));
  float rough=mix(response.r,.87,snow);
  float wet=space.a*state.x*(1.-snow)*space.g;
  float sheen=wet*(1.-rough)*(.035+.1*(1.-geom.a));
  if(registered){
    // High cirrus can shade a slope without adding mist to the valley.
    // Rain, falling snow, reduced visibility and low ceilings obscure it.
    float damp=max(max(climate.x,skyLens.w),max(.85*cover.y,max(climate.y,.76*focus.w)));
    float clearAir=1.-smoothstep(.04,.95,damp);
    float ridge=clearAir*max(.0,zone.a-bank)*(1.-detail.r);
    if(ridge>.001)base=clearSlope(base,q,space.r,ridge);
    // Relight the same daylight exposure in every season. The master
    // already resolves highlights on individual needles and stones.
    // Attenuate skylight and direct light separately, keeping local
    // colour ratios and contact shadows even under a closed sky.
    float angle=warmth();
    float directSky=localSun(cloud);
    float sunFace=geom.g*geom.r;
    float leaf=wood*(1.-snow);
    float patchLight=field(weatherUV(q)*vec2(1.78,2.9)+.16*lightDir.xy);
    float bounce=.88+.12*space.g;
    // Meter the sky and diffuse ground together. Do not extinguish the
    // ambient fill when the stars fade or when direct light changes side.
    vec3 tint=mix(vec3(.465,.829,1.30),vec3(.754,.829,.91),lightCurve.y);
    tint+=angle*vec3(.041,.002,-.034);
    vec3 skylight=tint*lightCurve.x*bounce*(1.-.16*cover.x-.12*climate.y);
#ifdef SCENE_LIGHTING
    // This registered plate is display-encoded, unlike linear albedo.
    skylight=mix(skylight,.92*sqrt(sceneDiffuse(geom.a))*bounce,sceneLight.x);
#endif
    // Cool conifer shadows, warm rock faces. Bank, forest and slopes
    // have one moving cloud shadow, with no independently shifted RGB.
    vec3 sunColor=mix(vec3(.258,.181,.093),vec3(.58,.212,.036),angle);
#ifdef SCENE_LIGHTING
    sunColor=mix(sunColor,vec3(.258,.204,.134)*sunTint.rgb,sceneLight.x);
#endif
    float slope=mix(.30+1.05*sunFace,.22+.45*patchLight+.85*sunFace,wood);
#ifdef SCENE_LIGHTING
    slope=mix(slope,sunFace*(1.22+.25*wood*(patchLight-.5)),sceneLight.x);
#endif
    // A diffuse blue fill remains on the shadow side of an exposed ridge.
#ifdef SCENE_LIGHTING
    skylight*=1.-.13*directSky*(1.-sunFace)*(.32+.68*geom.g)*(1.-sceneLight.x);
#else
    skylight*=1.-.13*directSky*(1.-sunFace)*(.32+.68*geom.g);
#endif
    skylight*=1.+.145*ridgeBounce(space.r,space.g,cloud);
    vec3 lit=skylight+sunColor*slope*directSky;
    float silver=localMoon(cloud);
    lit+=vec3(.055,.074,.11)*silver*(.16+.84*sunFace);
    vec3 daylight=base*lit*(1.-(.17-.04*night())*wet);
    daylight+=vec3(.012,.016,.021)*cover.x*day();
    daylight+=vec3(.005,.010,.018)*(1.-lightCurve.y);
    float sap=smoothstep(.008,.07,base.g-base.b)*smoothstep(-.014,.055,base.g-base.r);
    daylight*=mix(vec3(1.),vec3(.946,1.035,1.08),leaf*sap*season.y);
    daylight+=vec3(.002,.027,.012)*leaf*imprint*season.y*directSky;
    // Small clusters of new growth catch spring light. The evergreen
    // canopy keeps its shaded green in autumn. Exclude stones, pale
    // deadwood and blue distant haze, even at the snow line.
    float tips=canopy*sap*imprint*(1.-snow)*day();
    daylight*=1.+tips*(season.x*vec3(.115,.155,.046)
                      +season.z*vec3(.145,.012,-.075));
    // Neutralize chlorophyll in a prolonged freeze. Exposure and dry
    // deadwood still come from the same branch, not an alternate view.
    vec3 dormant=lum(daylight)*vec3(.786,.985,1.19);
    // Wet needles lose surface rime immediately. Their underlying colour
    // recovers over the multi-day freeze/thaw, not in a single shower.
    float dormancy=sat(.66*state.y+.57*climate.w);
    float winter=max(max(.89*chill,.94*blanket),.80*dormancy);
    daylight=mix(daylight,dormant,sat(wood+bank)*winter);
    daylight*=1.-.15*blanket*canopy*(1.-imprint);
    daylight+=sheen*vec3(.045,.085,.113)*(.20+.8*day());
    float settled=sat(dust*support*(1.-.84*detail.r));
    vec3 iceSky=mix(lit,vec3(.86,.94,1.02),day()*(.58+.21*cover.x));
    vec3 powder=vec3(.93,.979,1.)*iceSky*(.79+.21*lum(base));
    vec3 rgb=mix(daylight,powder,settled);
    rgb+=vec3(.05,.067,.096)*chill*imprint*canopy*day();
    if(detail.r>.002){
      vec2 xy=textureGrad(surfaceData,q,dx,dy).rg*2.-1.;
      float facing=smoothstep(-.02,.53,dot(xy,lightDir.xy))*(.52+.48*geom.g);
      // At -1 degree lightDir transfers between sun and moon. Fade the
      // last solar colour before that change of direction.
      float snowbeam=angle*smoothstep(-1.,.8,sun.z)*detail.r*facing*(1.-.94*cloud);
      vec3 summit=vec3(1.39,.74,.47)*base+vec3(.055,.012,.036);
      rgb=mix(rgb,min(summit,vec3(1.)),sat(snowbeam*1.32));
      rgb+=vec3(.09,.13,.18)*silver*facing*detail.r*base.g;
    }
    // The exposed rock on a near bank shares the forest's depth,
    // even where the tree mask stops at the last row of trunks.
    float margin=smoothstep(.0,.027,camera.y-p.y);
    float bankDepth=.105+.56*(1.-abs(2.*p.x-1.));
    float path=mix(min(space.r,bankDepth),space.r,margin);
    if(winterLight.x>0. && max(chill,climate.z)>.0){
      vec4 deposit=textureGrad(winterData,q,dx,dy);
      rgb=mix(rgb,snowRelief(rgb,base,deposit,geom,cloud,canopy,bank,farTree,
                     detail.r,chill,path,detail.g),winterLight.x);
    }
    return alpineAir(rgb,p,path,valleyDepth(p,path),cloud);
  }
#endif
#ifdef PHOTO_AERIAL_SEGMENT
#ifdef DIRECTIONAL_DUSK
  // Compare the fine and broad slope samples in the same photographic
  // space, before surface gain and the bright-blue shoulder.
  vec3 plateTone=base;
#endif
  vec3 surfaceGain=gain_structure.rgb;
#ifdef INCIDENT_MATERIAL
  float glazing=textureLod(scene,p,0.).a;
  surfaceGain=mix(surfaceGain,gain_glazing.rgb,glazing);
#endif
  surfaceGain=mix(surfaceGain,gain_canopy.rgb,zone.b);
  // A daylight proxy matches the photograph, including its original haze.
  // Do not multiply that colour back into calibrated open slopes.
  vec3 rockGain=gain_rock.rgb;
#ifdef DIRECTIONAL_DUSK
  float calibrated=habitat.z*(1.-max(detail.r,detail.g));
  rockGain=mix(rockGain,min(rockGain,vec3(1.)),calibrated);
#endif
  surfaceGain=mix(surfaceGain,rockGain,zone.a);
  base*=mix(vec3(1.),surfaceGain,sceneLight.x);
#endif
#ifdef PHOTO_LIGHTING
  // Compress only the bright, blue end of baked atmospheric scatter
  // before linearisation. Keep neutral snow, sky and land silhouettes.
  float blueRidge=zone.a*smoothstep(.73,.94,space.r)*smoothstep(.13,.32,base.b-base.r);
  float surplus=max(0.,base.b-.74);
  base*=1.-blueRidge*.93*surplus*surplus/(.032+surplus);
#endif
  vec3 albedo=pow(max(base,vec3(0.)),vec3(2.2));
#ifndef PHOTO_LIGHTING
  if(canopy>.001 && habitat.x>.0){
    // Phase varies with shelter and exposure. The species gate prevents
    // an evergreen skyline from turning into a uniform orange strip.
    float leafPhase=field(weatherUV(q)*vec2(1.8,.91));
    float turn=smoothstep(.14,.86,season.z+.39*(leafPhase-.5)+.17*(geom.a-.5));
    vec3 autumn=mix(vec3(1.53,.66,.32),vec3(2.3,.93,.4),leafPhase);
    vec3 leaf=mix(vec3(1.),autumn,turn);
    leaf*=mix(vec3(1.),vec3(.9,1.13,.89),season.x);
    albedo*=mix(vec3(1.),leaf,habitat.x*canopy);
  }
#endif
#ifndef PHOTO_AERIAL_SEGMENT
  albedo*=1.-.26*wet;
#endif
#ifndef PHOTO_LIGHTING
  // Preserve substrate contrast under a thin snow layer. Never treat
  // overcast snow as a flat replacement colour.
  float scatter=(.64+.36*geom.b)*(.61+.39*lum(base));
  albedo=mix(albedo,vec3(.78,.84,.92)*scatter,snow);
#endif
  float sunlit=localSun(cloud);
  float moonlit=.035*localMoon(cloud);
  float beam=mix(sunlit,moonlit,lightDir.w)*geom.r*geom.g;
  // Author-supplied linear-albedo materials use the same sky meter.
#ifdef PHOTO_LIGHTING
#ifdef SCENE_LIGHTING
  vec3 ambient=mix(photoAmbient()*(.68+.32*geom.a),sceneDiffuse(geom.a),sceneLight.x);
  ambient*=mix(.24,1.,space.g)*mix(.33,1.,geom.b);
#else
  vec3 ambient=photoAmbient()*mix(.24,1.,space.g)*mix(.33,1.,geom.b)*(.68+.32*geom.a);
#endif
  // Distant colour in a daylight photograph already includes airlight.
  // Do not relight it as exposed rock. Feather optical distance across
  // estimated ridges without filtering colour, silhouettes or normals.
  float path=space.r;
#ifdef PHOTO_AERIAL_SEGMENT
  float structure=sat(1.-dot(zone,vec4(1.)));
#ifdef DIRECTIONAL_DUSK
  // Environment composition already weights the visible portion. At a
  // fractional silhouette use the fraction of dry land, not the pixel.
  float terrainShare=sat(zone.a/max(1.e-6,1.-zone.r-zone.g));
  float ridgeHaze=1.,ridgeFold=0.;
  // Signed, low-frequency facade relief for unresolved vertical surfaces.
  // It can modulate radiance but cannot invent occlusions or metric range.
  float facet=0.,flatWall=0.,skyCast=0.;
  float clearSky=(1.-climate.x)*(1.-max(cover.x,climate.y))*duskState.w;
  float terrainLight=terrainShare*mix(duskMix()*(1.-max(climate.x,climate.y)),clearSky,habitat.z);
#endif
  if(structure>.0){
    vec2 normalXY=textureGrad(surfaceData,q,dx,dy).rg*2.-1.;
    ambient=mix(ambient,structureDiffuse(q,normalXY,geom,space,sunlit),structure);
  }
  if(canopy>.0){
    // Segment only the optical depth. Preserve the identity and shading
    // of the original surface on either side of every obstacle.
    vec2 texel=1./vec2(textureSize(depthData,0));
    vec2 across=crownRange(q,vec2(texel.x,0.),path);
    vec2 along=crownRange(q,vec2(0.,texel.y),path);
    vec2 w=vec2(across.y,along.y);
    w*=w;
    float normalizer=w.x+w.y;
    if(normalizer>0.){
      float stable=dot(w,vec2(across.x,along.x))/normalizer;
      path=mix(path,stable,canopy*smoothstep(1./255.,6./255.,max(across.y,along.y)));
    }
  }
  // Remove the reference photograph's finite clear column from every
  // outdoor material before wetting or relighting. Estimate its airlight
  // from a broad sky footprint in the same azimuth. Unknown sky samples
  // reduce confidence rather than introducing a fixed colour.
  if(path>0. && features.y>.5){
    vec2 at=vec2(q.x,.5*skyHorizon());
    float lod=max(0.,log2(float(textureSize(neutralColor,0).y)/8.));
    float confidence=textureLod(zones,at,lod).r;
    vec3 airlight=pow(textureLod(neutralColor,at,lod).rgb,vec3(2.2));
    float reference=referenceT(path);
    vec3 scatter=(1.-reference)*airlight;
    // Positive regularisation of (I - scatter) / T. Approaches the
    // inverse at high signal without clipping weak channels to black.
    vec3 intrinsic=albedo*albedo/max(vec3(1.e-7),albedo+scatter)/reference;
    albedo=mix(albedo,intrinsic,confidence);
#ifdef DIRECTIONAL_DUSK
    // The source airlight is baked in at capture, even under a cloud
    // deck. Separate only blue excess aligned with the measured sky.
    float daylight=habitat.z*(1.-night())*confidence;
    float exposed=terrainShare*(1.-max(detail.r,detail.g))*daylight;
    vec3 skyChroma=airlight-lum(airlight);
    vec3 chroma=albedo-lum(albedo);
    if(habitat.z==0.){
      float sharedHue=sat(dot(chroma,skyChroma)/max(1.e-7,dot(skyChroma,skyChroma)));
      float range=photoPath(path)/photoPath(1.);
      float weight=terrainLight*(1.-max(detail.r,detail.g))*range*confidence;
      albedo=max(vec3(0.),albedo-weight*sharedHue*skyChroma);
    }else if(exposed>0.){
      float sharedHue=sat(dot(chroma,skyChroma)/max(1.e-7,length(chroma)*length(skyChroma)));
      float blue=smoothstep(.01,.15,albedo.b-albedo.r);
      // Bound the red-channel estimate on pale, air-filled ridges.
      // Use a local footprint only where it stays on the same material.
      vec3 mean=textureLod(neutralColor,q,3.).rgb;
      float core=smoothstep(.86,1.,textureLod(zones,q,3.).a);
      // The mip can straddle a nearer slope. Reject that footprint
      // instead of tracing the depth contour with a bright halo.
      float relief=lum(plateTone)-lum(mean);
      core*=1.-smoothstep(.11,.23,abs(relief));
      ridgeFold=exposed*core*clamp(relief/max(.18,lum(mean)),-.30,.36);
      ridgeHaze=smoothstep(.46,.84,mix(plateTone.b,mean.b,core));
      float floorLight=min(albedo.r,.31*albedo.g);
      vec3 loss=mix(vec3(0.,.31,.82),vec3(.85,.70,.74),ridgeHaze);
      vec3 ground=mix(albedo,vec3(floorLight),loss);
      albedo=mix(albedo,ground,exposed*sharedHue*blue);
    }
    // Restore shadowed masonry without touching measured glazing.
    if(structure>0. && daylight>0.){
      float range=photoPath(path)/photoPath(1.);
      float blue=smoothstep(.02,.33,base.b-base.r);
      float cool=sat(2.*range)*blue;
      vec3 mean=textureLod(neutralColor,q,2.).rgb;
      float support=sat(1.-dot(textureLod(zones,q,2.),vec4(1.)));
      float recess=support*smoothstep(.0,.20,lum(mean)-lum(plateTone));
      float solid=structure;
#ifdef INCIDENT_MATERIAL
      solid*=1.-glazing;
#endif
      albedo*=1.-solid*daylight*(.28*recess+cool*vec3(.12,.29,.37));
      // A repeated depth and front normal carry little information about
      // neighbouring faces. Recover broad planes, not window-frame edges,
      // from the original mip chain. Reject mixed footprints and glazing.
      float candidate=solid*smoothstep(.48,.76,path)*(1.-detail.b);
      if(candidate>0.){
        vec2 face=textureLod(surfaceData,q,0.).rg*2.-1.;
        float front=smoothstep(.82,.95,face.y)*(1.-smoothstep(.025,.20,abs(face.x)));
        float same=1.-smoothstep(.004,.04,abs(textureLod(depthData,q,3.).r-path));
        float wall=sat(1.-dot(textureLod(zones,q,4.),vec4(1.)));
        flatWall=candidate*front*same*support*smoothstep(.32,.86,wall);
        vec3 block=textureLod(neutralColor,q,4.).rgb;
        // Colour differences at block scale are still present even where
        // registration assigns an entire group one depth and roughness.
        skyCast=smoothstep(.13,.30,block.b-block.r);
        facet=clamp((lum(mean)-lum(block))/(.05+.065*lum(block)),-1.,1.);
      }
    }
#endif
  }
  albedo*=1.-.26*wet;
#else
  if(path>.51 && features.y>.5){
    float optical=textureLod(depthData,p,2.).r;
    // A mip straddling a roof or the sky is not a path to this receiver.
#ifdef INCIDENT_MATERIAL
    float sameLayer=1.-smoothstep(1./255.,6./255.,abs(optical-path));
    path=mix(path,optical,sameLayer*smoothstep(.51,.66,path));
#else
    path=mix(path,optical,smoothstep(.51,.66,path));
#endif
  }
  float column=features.y*smoothstep(.53,.98,path);
#ifdef DEPTH_ONLY_AIR
  // The plate already contains clear-day aerial perspective. Retain storm and twilight depth.
  column*=1.-.48*day()*(1.-max(climate.x,max(climate.y,cover.x)));
#endif
  float blueAir=column*smoothstep(.04,.40,base.b-base.r);
  float residual=.16;
  albedo=mix(albedo,vec3(lum(albedo)),residual*blueAir);
  ambient*=1.-.18*blueAir;
  // Direct light already uses the cloud shadow. Attenuate only the
  // photographic daylight fill for gaps newly closed by the rain deck.
  float extraShade=max(0.,rainSheet()-smoothstep(.64,.94,cover.y));
  ambient*=1.-.24*day()*extraShade;
  // Treat the glow as diffuse sky irradiance, leaving the original direct
  // and shadow terms alone. Exposed slopes receive more than the forest floor.
  float arch=photoTwilight();
  if(arch>.0){
    float toward=.5+.5*cos((skyYaw(p.x)-skyCamera.y));
    float openSky=geom.b*space.g*(.44+.56*geom.a);
    vec3 bounce=mix(vec3(.49,.015,.09),vec3(.85,.15,-.16),toward);
    ambient*=1.+arch*openSky*bounce;
  }
  beam*=1.-.80*column;
#endif
#else
  vec3 ambient=mix(vec3(.265,.53,1.18),vec3(.54,.65,.78),lightCurve.y);
  ambient*=pow(lightCurve.x,2.2);
  ambient*=mix(.24,1.,space.g)*mix(.33,1.,geom.b)*(.68+.32*geom.a)*(1.-cover.x*.25);
#endif
  vec3 tint=mix(mix(vec3(1.,.93,.79),vec3(1.,.49,.24),dusk()),vec3(.53,.69,1.),lightDir.w);
#ifdef SCENE_LIGHTING
  tint=sceneBeamColour(tint);
#endif
#ifndef PHOTO_AERIAL_SEGMENT
  ambient*=1.+.29*ridgeBounce(space.r,space.g,cloud);
#endif
#ifdef INCIDENT_MATERIAL
  // The registered surface path resolves this direct contribution below.
  vec2 side=textureLod(surfaceData,p,0.).rg*2.-1.;
  float upright=smoothstep(.70,.98,length(side))*(1.-max(zone.a,zone.b));
  if(lightDir.w==0.)beam*=1.-upright;
#endif
#ifdef PHOTO_AERIAL_SEGMENT
  // Solve the incident hemisphere before evaluating the material. The
  // same finite column then attenuates the receiver and the city behind.
  vec3 skyLinear=vec3(0.),urban=vec3(0.);
  float T=1.;
  if(path>0. && features.y>.5){
    T=weatherT(path,airOptics);
#ifdef AIR_RECEIVER
    skyLinear=airRay().rgb;
#else
    vec3 sky=skyGradient(p,max(0.,rayElevation(p)),length(weatherUV(p-sun.xy)),length(weatherUV(p-moon.xy)));
    skyLinear=pow(max(sky,vec3(0.)),vec3(2.2));
#endif
#ifdef DIRECTIONAL_DUSK
    // Open terrain uses the same physical atmosphere as the sky.
    // It already includes extinction along the slant path to the sun.
    // Local cloud visibility and the slope cosine are in beam. The
    // camera segment is integrated separately below, exactly once.
    if(terrainLight>0. && diffuseGround.w>0.){
      float white=diffuseGround.w;
      vec3 over=.5*diffuseGround.rgb/white;
      vec3 low=skyLinear;
      // A tilted hemisphere sees (1+cos(tilt))/2 of the upper dome.
      // Replace the grazing fraction by the same directional horizon
      // as the visible sky, without a second direct beam.
      float view=.5+.5*sat(geom.a);
      vec3 dome=mix(low,over,view);
      vec3 incident=space.g*geom.b*dome*view;
      ambient=mix(ambient,incident,terrainLight);
      tint=mix(tint,solarGround.rgb/white,terrainLight*(1.-lightDir.w));
    }
#endif
    float nightView=night()*habitat.z;
    if(nightView>0.){
      urban=cityRadiance(p);
      float skyFraction=.5+.5*sat(geom.a);
      // The same visible night sky illuminates every orientation. Tilt
      // changes the visible solid angle, never the incident spectrum.
      // Only the covered part sees the broad under-cloud meter.
      vec3 dome=mix(photoAmbient(),skyLinear,openNightSky());
      vec3 incident=space.g*(geom.b*dome*skyFraction+urban*(1.-skyFraction));
      ambient=mix(ambient,incident,nightView);
    }
  }
#endif
  vec3 result=albedo*(ambient+beam*tint*1.14);
#ifdef CANOPY_MOTION
  result*=1.+roll*(1.-reveal);
#endif
  if(beam>.0001 && rough<.94){
    vec2 xy=textureGrad(surfaceData,q,dx,dy).rg*2.-1.;
    vec3 normal=normalize(vec3(xy,geom.a));
    vec3 halfway=normalize(lightDir.xyz+vec3(0.,.84,.54));
    float gloss=clamp(1.-rough+.35*wet,.05,.96);
    float sparkle=pow(max(0.,dot(normal,halfway)),8.+gloss*105.);
    result+=beam*tint*gloss*sparkle*(.055+.27*wet);
  }
#ifdef PHOTO_LIGHTING
  // A wet surface reflects the available sky, even when neither luminary
  // is above the horizon. The shadow ray changes source at twilight and
  // must not switch this diffuse reflection on or off.
  float skyView=geom.b*(.25+.75*geom.a);
  result+=ambient*skyView*wet*(1.-rough)*(.035+.1*(1.-geom.a));
#if defined(PHOTO_AERIAL_SEGMENT) || defined(INCIDENT_MATERIAL)
  // Evaluate all surface radiance before the camera segment. This path is
  // available on an opaque V2 plate, independently of the glazing pass.
  vec3 forwardSource=vec3(0.),glint=vec3(0.);
#ifdef INCIDENT_MATERIAL
  result=incidentLight(p,result,albedo,geom,space,sunlit,side,upright,forwardSource,glint);
#endif
  if(path>.0 && features.y>.5){
#ifndef PHOTO_AERIAL_SEGMENT
    float altitude=max(0.,rayElevation(p));
    // Beer-Lambert finite segment. Calibrate the far limit to the original
    // V2 reference air fraction. No metre scale can be inferred from the
    // normalized distance map. The existing Bruneton finite-ray sample to
    // the lower cloud deck bounds extinction on short upward sightlines.
    float relative=photoPath(path)/photoPath(1.);
    float transfer=exp(log(1.-.14)*relative);
    float T=max(transfer,viewContrast(0,altitude,0.));
    vec3 sky=skyGradient(p,altitude,length(weatherUV(p-sun.xy)),length(weatherUV(p-moon.xy)));
    vec3 skyLinear=pow(max(sky,vec3(0.)),vec3(2.2));
#endif
    // Directional twilight already includes the broad atmospheric aureole.
    // Occlusion controls the additional collimated incident source *within*
    // this column. Never lay an emissive screen-space shaft over a surface.
    float peak=max(forwardSource.r,max(forwardSource.g,forwardSource.b));
#ifdef PHOTO_AERIAL_SEGMENT
    vec3 flare=forwardSource/(1.+peak);
    vec3 source=segmentLight(p,skyLinear,urban,space.g*geom.b,true,receiverRain)+flare;
    // The receiver already includes the twilight meter. Beer-Lambert
    // is the only remaining dry attenuation along this finite segment.
#ifdef DIRECTIONAL_DUSK
    // Separate the diffuse and clear-sun colour responses in scene
    // linear radiance. The camera column still attenuates both exactly once.
    float daylightKey=smoothstep(3.,18.,sun.z)*sun.w*(1.-skyLens.w);
    float remote=smoothstep(.49,.82,path);
    float pale=smoothstep(.40,.82,lum(base));
    float unlit=smoothstep(-5.,1.,sun.z)*(1.-daylightKey);
    float backWall=remote*structure*(1.-.35*flatWall);
    result*=1.-backWall*unlit*(.13+.38*pale)*vec3(1.,.97,.86);
    // Bring the sky-facing slope and the shadowed skyline towards the
    // same diffuse illuminant without washing out individual rooflines.
    float slopeView=space.g*geom.b*(.5+.5*geom.a);
    result+=terrainShare*unlit*.20*skyLinear*slopeView;
    // Preserve the green of wet crowns under diffuse skylight. Leaf
    // pigments are absent in dormant or snow-covered foliage.
    float leaf=smoothstep(.006,.10,base.g-base.b)*smoothstep(-.04,.026,base.g-base.r);
    float foliage=leaf*sat(zone.b+terrainShare);
    result*=1.+foliage*unlit*vec3(-.095,.19,-.18);
    float masonryArea=structure*space.a*(1.-detail.b);
#ifdef INCIDENT_MATERIAL
    masonryArea*=1.-glazing;
#endif
    if(daylightKey>.0){
      float blue=smoothstep(.012,.15,base.b-base.r);
      float shade=1.-smoothstep(.28,.62,lum(result));
      float cool=structure*shade*blue;
      float pane=0.;
#ifdef INCIDENT_MATERIAL
      // Smooth, cool, recessed panes in the V2 material map receive
      // sky reflection even on a front-facing wall. Keep independent
      // measured glazing, roof edges and rough masonry out of this term.
      float windowShare=remote*structure*upright*blue*(1.-glazing)*(1.-detail.b)
          *(1.-smoothstep(.42,.64,rough));
      float access=sat(space.g*geom.b);
      pane=max(glazing,upright*abs(side.x));
      // Replace some diffuse return with a bounded reflection. Its
      // spectral balance follows the current sky, before haze and fog.
      float reflection=daylightKey*windowShare;
      result*=1.-reflection*vec3(.34,.29,.22);
      result+=reflection*(.022+.062*abs(side.x))*access*skyLinear;
#endif
      float facadeGlow=smoothstep(.63,.84,path)*smoothstep(-.98,-.18,cos(skyYaw(p.x)-skyCamera.y));
      vec3 contrast=mix(vec3(.68,.82,.91),vec3(1.34,1.17,1.04),pale);
      vec3 scale=mix(vec3(1.),contrast,structure);
      scale+=cool*mix(vec3(-.24,.015,.29),vec3(-.39,.17,.71),pane);
      // A distant pixel can contain an entire bay. An additive trim
      // highlight on every pale pixel makes the whole block emissive.
      // Keep near trim. Far opaque surfaces use the actual projected
      // beam, visibility and sky access already in the incident light.
      float distant=remote*masonryArea;
      float edge=(structure-distant)*smoothstep(.38,.67,lum(base));
      result+=daylightKey*(edge*vec3(.138,.087,.038)+cool*mix(vec3(.0,.005,.021),vec3(.0,.039,.119),pane));
      float crown=smoothstep(.15,.44,lum(base));
      scale+=foliage*mix(vec3(-.42,.13,-.56),vec3(1.12,1.33,-.82),crown);
      scale+=terrainShare*(1.-leaf)*vec3(-.32,.024,.41);
      result*=mix(vec3(1.),scale,daylightKey);
      // A depth layer alone cannot distinguish an exposed crest from
      // a wooded near face. Let the measured sky excess set the weight
      // over a broad range of distances, without moving the silhouette.
      if(terrainShare>0.){
        float ridgeAir=smoothstep(.74,1.,path)*mix(.26,1.,ridgeHaze);
        float litSlope=daylightKey*terrainShare;
        float closeSlope=litSlope*(1.-ridgeAir);
        result*=1.-closeSlope*vec3(.55,.46,.47);
        // Blue air is already present in the photographic reference.
        // Suppress its neutral pedestal in direct light without changing
        // visibility or colour on protected snow and bare pale rock.
        float veil=litSlope*blue*(1.-max(detail.r,detail.g));
        source*=1.-veil*mix(vec3(.99,.66,.43),vec3(.46,.17,.04),ridgeAir);
        result+=veil*ridgeAir*vec3(.013,.042,.103);
      }
      // Reflect the warm horizon principally on exposed faces. Skylit
      // recesses keep their cooler spectrum and local black level.
      float fill=mix(.08+.92*pale,1.,pane);
#ifdef INCIDENT_MATERIAL
      fill*=1.-.68*windowShare;
#endif
      result=mix(result,vec3(.82,.65,.49),.17*facadeGlow*(structure-distant)*daylightKey*fill);
      if(distant>0.){
        // The plate contains sunlit masonry as well as skylit recesses.
        // Limit the second illumination of its bright faces. An exposed
        // return can retain its highlight, while a turned or occluded
        // plane sees a cooler diffuse hemisphere. Never dim the air path.
        float openView=sat(geom.b*space.g);
        float litFace=smoothstep(.05,.70,geom.r)*geom.g;
        float exposure=openView*(.40+.60*litFace);
        vec3 shadeTint=mix(vec3(.58,.75,.98),vec3(1.12,1.12,1.04),exposure);
        float shoulder=1./(1.+.31*lum(result));
        // Indirect light from an exposed street still reaches a shaded
        // face. Keep its spectral response and the dark window recesses.
        vec3 bounce=albedo*openView*skyBounce.rgb*(1.-litFace);
        float masonry=smoothstep(.40,.74,rough)*(1.-blue);
        result+=distant*daylightKey*bounce*mix(vec3(.58,.45,.33),vec3(1.26,.95,.68),masonry);
        result*=mix(vec3(1.),shadeTint*shoulder,distant*daylightKey);
      }
    }
    // Recover crown and fold contrast before the camera column. On
    // sunlit ridges, warmer facets rise out of cooler self-shadow. Keep
    // equal energy across flat patches and never sharpen the sky mask.
    if(ridgeFold!=0.){
      result*=1.+ridgeFold*mix(vec3(.85),vec3(1.48,1.05,.32),daylightKey);
      result+=max(0.,ridgeFold)*daylightKey*vec3(.27,.115,.004);
    }
    if(flatWall>0.){
      float diffuse=smoothstep(-2.,10.,sun.z);
      float strength=flatWall*diffuse*(.43+.57*daylightKey);
      vec3 shade=mix(vec3(.38,.58,.82),vec3(.26,.42,.70),skyCast);
      vec3 sunward=mix(vec3(1.61,1.35,1.12),vec3(1.13,1.30,1.35),skyCast);
      vec3 faceLight=mix(shade,sunward,.5+.5*facet);
      result*=mix(vec3(1.),faceLight,strength);
    }
    // In a window looking away from a low sun the plate already carries
    // warm horizon fill. Recover the shadow side before the air segment.
    // Use physical yaw and depth, never screen position or calendar time.
    float lowSun=smoothstep(-3.,2.,sun.z)*(1.-smoothstep(9.,24.,sun.z));
    float grazing=lowSun*smoothstep(.10,.72,-cos(skyCamera.y))*habitat.z
                 *(1.-max(climate.x,max(climate.y,cover.x)));
    if(grazing>0.){
      float farWall=structure*smoothstep(.54,.76,path);
      float ridge=terrainShare*smoothstep(.64,.86,path);
      // Preserve glints and fine facade contrast. Suppress the broad
      // baked fill more strongly on pale, hazy rear facades.
      float lift=smoothstep(.045,.39,lum(result));
      result*=1.-grazing*farWall*(.27+.30*lift)*vec3(1.,.93,.77);
      // The skylight chromaticity is shared across adjacent slopes,
      // while each slope keeps its own relief and aerial perspective.
      float y=lum(result);
      vec3 skyTint=clamp(skyLinear/max(.0001,lum(skyLinear)),vec3(.78),vec3(1.24));
      vec3 slope=y*mix(vec3(.90,1.,1.13),skyTint,.32);
      result=mix(result,slope,grazing*ridge*.61);
    }
#endif
    result=result*T+(1.-T)*source;
#ifdef DIRECTIONAL_DUSK
    // The daylight plate is an illuminated observation. Preserve its
    // per-texel colour and shadow ratios even when the display grid does
    // not coincide with the photograph. Low sun and weather fade back
    // to the full incident solution above.
    float proxyBeam=gain_structure.w;
    float lightMatch=proxyBeam>0. ? smoothstep(0.,proxyBeam,daylightKey) : 0.;
    // The workshop has reconciled the photographed air across terrain and
    // masonry for this plate. Older neutral plates retain their original path.
    float farField=0.;
#ifdef INCIDENT_MATERIAL
    farField=gain_rock.w*smoothstep(.57,.82,path);
#endif
    float ridgeShare=farField*terrainShare*(1.-max(detail.r,detail.g));
    float facade=sat(structure+ridgeShare)*space.a*(1.-detail.b)*sceneLight.x*smoothstep(7.,28.,sun.z)*lightMatch;
    if(facade>0.){
      // Capture azimuth is unknown. The mean positive cosine over a
      // vertical cylinder is horizontal length / pi. Interpolate to a
      // horizontal roof, then apply only the change in visible direct
      // irradiance. Rough walls respond more than polished glass.
      float projected=mix(length(lightDir.xy)/PI,lightDir.z,geom.a);
      float beamDelta=sunlit*geom.r*geom.g-proxyBeam*projected;
      vec3 fill=mix(skyBounce.rgb,skyFill.rgb,.40+.60*remote);
      vec3 gain=max(vec3(0.),fill+mix(.10,.38,rough)*beamDelta*sunTint.rgb);
      vec3 daylightPlate=plateTone;
#ifdef INCIDENT_MATERIAL
      if(farField>0.){
        // Use one fill on both sides of the skyline. Retain directional
        // response on measured turns without imprinting the zone boundary.
        float turned=smoothstep(.05,.45,abs(side.x))*upright;
        gain=mix(gain,skyFill.rgb,farField*(1.-.32*turned));
        // Sample a vertical panel and its two neighbourhoods on the existing
        // mip chain. Never blur the plate itself or fetch a second picture.
        float wall=farField*structure*upright;
        if(wall>0.){
          float fine=lum(plateTone);
          vec2 off=vec2(0.,2.5/float(textureSize(neutralColor,0).y));
          float panel=(fine+lum(textureLod(neutralColor,q-off,0.).rgb)
                           +lum(textureLod(neutralColor,q+off,0.).rgb))/3.;
          float mean=lum(textureLod(neutralColor,q,2.).rgb);
          float block=lum(textureLod(neutralColor,q,4.).rgb);
          float fold=clamp((panel-mean+.65*(mean-block))/.138,-1.,1.);
          float support=sat(1.-dot(textureLod(zones,q,2.),vec4(1.)));
          float relief=smoothstep(.012,.10,abs(fine-mean)+abs(mean-block));
          float confidence=wall*support*mix(.53,1.,max(turned,relief));
          float shade=1.-smoothstep(.38,.73,mix(fine,panel,.42));
          float sunSide=smoothstep(.43,.82,mix(fine,panel,.36));
          vec3 tone=plateTone-vec3(.100,.108,.115)*smoothstep(.1,.38,fine)
              +vec3(.004,.006,.027)*shade+vec3(.093,.049,-.024)*sunSide
              +vec3(.037,.035,.023)*fold;
          daylightPlate=mix(plateTone,clamp(tone,0.,1.),confidence);
        }
      }
#endif
      vec3 reflected=pow(daylightPlate,vec3(2.2))*gain;
      // The photograph carries the proxy column. Attenuate only the
      // additional optical depth, retaining the full path for live
      // specular and forward scatter. Fog is still integrated in photoAir.
      float extra=min(1.,T*exp(gain_glazing.w*photoPath(path)));
      vec3 relative=mix(source,reflected,extra)+T*glint+(extra-T)*flare;
      result=mix(result,relative,facade*mix(.95,.99,remote));
    }
#endif
#else
    vec3 source=skyLinear*column+forwardSource/(1.+peak);
    float extinction=night()*smoothstep(.53,.85,path);
    result=result*(1.-.80*extinction)*T+(1.-T)*source;
#endif
  }
#else
  // Uncalibrated or retired views keep the original photographic airlight.
  if(column>.0){
    float altitude=max(0.,rayElevation(p));
    vec3 airlight=skyGradientAt(p,altitude,length(weatherUV(p-sun.xy)),length(weatherUV(p-moon.xy)),
                                skyYaw(p.x)-skyCamera.y,photoOpenSky());
    float extinction=night()*smoothstep(.53,.85,path);
#ifdef DEPTH_ONLY_AIR
    // A legacy plate already carries its clear-day air colour. Use the
    // registered near/far ramp as the length fraction of a *single* slab.
    // Normalise the Beer-Lambert loss by its far endpoint; rain and mist
    // are still owned by atmosphere, including on the reflected path.
    float opticalDepth=airOptics.x*photoPath(1.);
    if(opticalDepth>.0001)
      column=(1.-exp(-opticalDepth*column))/(1.-exp(-opticalDepth));
#endif
    result=mix(result*(1.-.80*extinction),pow(max(airlight,vec3(0.)),vec3(2.2)),.14*column);
  }
  // The seasonal photo pass below already applies rain and mist. Only
  // calibrated window views have a separate near-field rain segment.
#endif
  // Roll off bright petals and plaster before display encoding. Scale
  // all channels together to preserve hue and leave midtones unchanged.
  float peak=max(result.r,max(result.g,result.b));
  float excess=max(0.,peak-.80);
  result*=1.-excess*excess/(max(.80,peak)*(.20+excess));
#else
  result+=sheen*mix(vec3(.06,.09,.15),vec3(.54,.66,.78),day())*(.35+.65*cloud);
#endif
  vec3 rgb=pow(clamp(result,0.,1.),vec3(1./2.2));
#ifdef PHOTO_LIGHTING
  vec4 layers=vec4(path,0.,0.,0.);
  if(climate.x>.001){
    // Distance estimates can change abruptly at a segmentation boundary.
    // Integrate the extinction footprint, never blur colour or the sky mask.
    vec2 size=vec2(textureSize(depthData,0));
    float lod=max(0.,log2(size.y/2160.));
    float local=textureLod(depthData,q,lod+3.25).r;
    float broad=textureLod(depthData,q,lod+5.1).r;
    float support=mix(local,broad,.60);
    float confidence=1.-smoothstep(.005,.065,abs(space.r-support));
    layers.x=mix(support,space.r,.11+.53*confidence);
#ifdef PHOTO_AERIAL_SEGMENT
    if(airOptics.z>1.5){
      // Broad mips spanning a roof and the sky can make the roof whiter
      // than its neighbours. Allow each scale to contribute only while
      // it still describes this receiver. Preserve the canopy path above.
      float close=1.-smoothstep(.02,.10,abs(local-path));
      float wide=1.-smoothstep(.02,.10,abs(broad-path));
      layers.x=path+.4*close*(local-path)+.3*wide*(broad-path);
    }
#endif
#ifdef CANOPY_MOTION
    vec2 coord=q*size-seasonRect.xy;
    if(all(greaterThanEqual(coord,vec2(0.)))&&all(lessThan(coord,seasonRect.zw))){
      vec4 gate=crownData(ivec2(coord),1);
      // A confirmed opening must retain the distant foliage it exposes.
      if(gate.r>.5 && gate.b<.5 && gate.g<.5)
        layers.x=mix(space.r,layers.x,smoothstep(.08,.5,gate.g));
    }
    if(reveal>0.){
      layers.x=min(layers.x,textureGrad(depthData,q,dx,dy).r);
      layers.yz=vec2(rear.w,reveal);
    }
#endif
  }
  return photoAir(rgb,p,path,valleyDepth(p,path),cloud,layers,true,receiverRain);
#else
  return alpineAir(rgb,p,space.r,valleyDepth(p,space.r),cloud);
#endif
}

vec3 preserve(vec2 p,vec2 pixel){
 return photoGrad(p,vec2(pixel.x,0.),vec2(0.,pixel.y));
}

// Material-space lighting for registered aperture photographs.
// Axes: right, towards the observer, up. All UVs here are source UVs.
// The scene unit is the render destination during this pass, so can
// temporarily carry the packed optical data without another texture unit.
uniform sampler2D neutralColor;
uniform vec4 solarDisk; // visible fraction at the window
uniform vec4 solarGlass; // direct RGB chromaticity, dielectric F0
vec3 observerRay(vec2 p){
  return skyRay(p)*vec3(-1.,1.,-1.);
}
float paneBeam(vec3 n,float roughness,vec3 v,vec3 l){
  float nl=sat(dot(n,l)),nv=sat(dot(n,v));
  if(min(nl,nv)<=0.)return 0.;
  vec3 halfDir=normalize(l+v);
  float alpha=sq(max(.0525,roughness));
  float f=F_Schlick(solarGlass.w,1.,sat(dot(v,halfDir)));
  float V=V_GGX_SmithCorrelated(alpha,nl,nv);
  float D=D_GGX(alpha,sat(dot(n,halfDir)));
  return PI*nl*V*D*(2.*f/(1.+f));
}

// PBRT bump mapping: finite differences of the recessed glazing mask
// in the local tangent frame. Only affect the exposed portion of trim,
// leaving the original wall/pane orientations and silhouettes intact.
float revealLight(vec2 p,vec3 n,vec3 v,vec3 l,float glass){
  if(glass>=.999)return 0.;
  vec2 px=1./vec2(textureSize(scene,0));
  vec2 dx=vec2(px.x,0.),dy=vec2(0.,px.y);
  vec2 dh=vec2(textureLod(scene,p+dx,0.).a-textureLod(scene,p-dx,0.).a,
               textureLod(scene,p-dy,0.).a-textureLod(scene,p+dy,0.).a);
  float edge=length(dh);
  if(edge<.02)return 0.;
  vec3 t=normalize(vec3(n.y,-n.x,0.));
  vec3 b=cross(t,n);
  vec3 normal=normalize(n+dh.x*t-dh.y*b);
  float facing=sat(dot(normal,l));
  float visible=sat(dot(normal,v));
  // A bevel represents only a fraction of the footprint. Use a rough
  // dielectric response for unresolved fittings, not another smooth pane.
  float spec=paneBeam(normal,.42,v,l);
  return (1.-glass)*sat(edge)*visible*(facing+.35*spec);
}

// GPU Gems 3 ch.13: radial illumination decay on the occlusion buffer,
// not the photographed colours. Only rays in view can scatter through
// an opening. The sky itself and foreground stay in their own passes.
float apertureLight(vec2 p,vec3 v){
  vec2 delta=sun.xy-p;
  if(solarDisk.x<=0.)return 0.;
  float mu=dot(-v,lightDir.xyz);
  if(mu<.90)return 0.;
  float phase=pow(.0144/max(.0144,1.7744-1.76*mu),1.5);
  float angle=skyFov();
  float radius=.004675*float(textureSize(zones,0).x)/angle;
  float lod=max(0.,log2(radius));
  float exposed=solarDisk.x;

  // Integrate only sky visibility. LOD tracks the widening solar cone.
  float ray=0.,weight=1.,mass=0.;
  const int taps=24;
  for(int i=0;i<taps;++i){
    float t=(float(i)+.5)/float(taps);
    float sky=textureLod(zones,p+t*delta,max(0.,lod+log2(t))).r;
    ray+=sky*weight;
    mass+=weight;
    weight*=.958;
  }
  // Angular visibility only. Distance is integrated once, in materialAt.
  return (ray/mass)*phase*exposed*smoothstep(.90,.98,mu);
}
// Irradiance from adjacent verticals. For surfaces turned away from the
// beam we see the unlit side, but the opposing wall sees the sun. Gather
// unlit reflectance, not a feedback copy of the shaded image. The cosine
// pair is the diffuse form factor; the horizon pass bounds sky visibility.
vec3 surroundings(vec2 p,vec3 n,vec3 l,float d,float visibility,float access){
  vec2 dim=vec2(textureSize(neutralColor,0));
  float radius=(.065-.045*d)*dim.y;
  vec3 gathered=vec3(0.);
  float facing=0.;
  for(int i=0;i<2;i++){
    float s=i==0?-1.:1.;
    vec2 at=p+vec2(s,.50)*radius/dim;
    float lod=max(0.,log2(radius)-1.);
    float z=textureLod(depthData,at,lod).r;
    vec4 mask=textureLod(zones,at,lod);
    vec3 dir=normalize(vec3(s,1.,-.35));
    float view=sat(dot(n,dir));
    float light=sat(dot(-dir,l));
    float valid=(1.-mask.r)*(1.-textureLod(details,at,lod).b);
    float falloff=1.-smoothstep(.04,.45,abs(d-z));
    float weight=view*light*valid*falloff;
    vec3 rho=pow(textureLod(neutralColor,at,lod).rgb,vec3(2.2));
    gathered+=rho*weight;
    facing+=weight;
  }
  return gathered*(.38+.62*visibility)*access/max(1.,facing);
}
vec3 horizonReflection(vec3 n,vec3 v,vec3 l,float rough,float access){
  // Integrate the broad horizon portion of a GGX lobe against the
  // directional radiance atlas, before the display transform. Never
  // move the reflection centre or duplicate the solar disk.
  vec3 r=reflect(-v,n);
  float alpha=max(.025,sq(rough));
  float arc=atan(r.x,-r.y)-atan(l.x,-l.y);
  float altitude=asin(clamp(r.z,-1.,1.));
  float footprint=alpha*1.75;
  float visible=smoothstep(-footprint,footprint,altitude);
  float angle=max(0.,altitude)+alpha*.33;
  vec3 colour=groundRadiance(angle,arc);
  vec3 mean=groundRadiance(angle,.5*PI);
  // Only the directional excess belongs here. The prefiltered sky
  // probe has already supplied the isotropic environment.
  vec3 incident=max(vec3(0.),colour-.5*mean);
  float nv=sat(dot(n,v));
  float f=F_Schlick(solarGlass.w,1.,nv);
  float effective=2.*f/(1.+f);
  return (incident/(.14+max(incident.r,max(incident.g,incident.b))))*
          visible*access*effective*(1.-.5*rough);
}
vec3 incidentLight(vec2 p,vec3 diffuse,vec3 albedo,vec4 geom,vec4 space,
                   float localBeam,vec2 side,float upright,out vec3 forwardSource,out vec3 glint){
  forwardSource=vec3(0.);
  glint=vec3(0.);
  // Calibrated verticals only. Open sky/water and protected fractions
  // are resolved outside this function. No use of the display grade.
  vec4 pane=textureLod(scene,p,0.);
  vec3 l=lightDir.xyz,v=observerRay(p);
  float coverVisibility=sat(geom.g);
  float reception=sat(geom.r)*coverVisibility;
#ifndef PHOTO_AERIAL_SEGMENT
  // Keep the existing sky irradiance and add the directional component
  // from the visible hemisphere. The directional slice supplies the
  // sunlight-facing vs. shaded ratio, never a painted screen gradient.
  if(upright>.001 && duskState.w>0.){
    float a=atan(side.x,-side.y)-skyCamera.y;
    vec3 incident=groundRadiance(.125*PI,a);
    vec3 mean=groundRadiance(.125*PI,.5*PI);
    vec3 ratio=clamp(incident/max(mean,vec3(.04)),vec3(.55),vec3(1.8));
    float view=space.g*geom.b*upright*duskState.w*(1.-climate.x);
    diffuse*=mix(vec3(1.),ratio,.50*view);
  }
#endif
  if(sun.z<=0. || lightDir.w>.0)return diffuse;
  // Keep the sensor's direct irradiance on vertical receivers. The
  // low-sun fade in direct() describes horizontal ground illumination.
  float transmission=localBeam/max(.0001,direct());
  float flux=mix(sun.w*(1.-climate.x)*transmission,localBeam,sceneLight.x);
  vec3 beam=solarGlass.rgb*flux;
  // Strongly anisotropic forward scatter near the solar direction. The
  // incoming light is warmer than skylight but includes the diffuse halo.
  float density=apertureLight(p,v);
  vec3 scatter=mix(solarGlass.rgb,sqrt(max(solarGlass.rgb,vec3(0.))),.72);
  forwardSource=scatter*flux*density;
  vec2 xy=2.*pane.rg-1.;
  vec3 glassN=normalize(vec3(xy.x,sqrt(max(.0001,1.-dot(xy,xy))),xy.y));
  float specular=pane.a>0.?paneBeam(glassN,pane.b,v,l)*coverVisibility*pane.a:0.;
  float reveal=0.;
  vec3 direct=albedo*reception*upright*(1.-pane.a);
  vec3 indirect=vec3(0.);
  if(upright>.05){
    vec3 wall=normalize(vec3(side,sqrt(max(.0,1.-dot(side,side)))));
    reveal=revealLight(p,wall,v,l,pane.a)*coverVisibility*upright;
    float access=geom.b*space.g;
    float edge=abs(dot(wall,normalize(vec3(-l.y,l.x,.001))));
    vec3 bounce=surroundings(p,wall,l,space.r,coverVisibility,access);

    float grazing=1.-smoothstep(.02,.5,l.z);
    // At low sun the illuminated horizon is a broad source. The
    // silhouette of a vertical surface masks most of it on frontal
    // faces. A tangent wall and its recessed trim see the open side.
    float flank=smoothstep(-.85,.2,dot(wall,l));
    float belt=flank*edge*access*coverVisibility*grazing;
    float backlight=sat(-dot(l,v));
    float ridge=smoothstep(.02,.55,backlight)*grazing;
    // Grazing skylight is masked by neighbouring elevations. At low
    // sun, less blue fill enters an enclosed street than an open roof.
    float exposure=sat(access*coverVisibility);
    float disc=smoothstep(0.,.2679,sun.z);
    float clear=flux*ridge*disc;
    diffuse*=1.-clear*(1.-exposure)*vec3(.11,.19,.27);
    vec3 broad=mix(solarGlass.rgb,sqrt(max(solarGlass.rgb,vec3(0.))),.65);
    vec3 fill=albedo*(1.10*belt+1.45*bounce);
    indirect+=flux*broad*fill;
    // The low solar hemisphere illuminates opposing walls, reveals,
    // and the small upward-facing fraction of vertical relief. Evaluate
    // the band in the original lens at this ray's azimuth.
    float delta=(skyYaw(p.x)-skyCamera.y);
    float hemisphere=.5+.5*cos(delta);
    float upper=access*sqrt(coverVisibility);
    float exposureBand=hemisphere*upper*upper;
    vec3 diffuseBand=mix(broad,solarGlass.rgb,.58);
    indirect+=clear*diffuseBand*albedo*exposureBand*(.45+.55*edge);
    // Single scattering across the full view. Use the same directional
    // beam but a broader Henyey-Greenstein lobe for the air between
    // depth layers; the narrow near-disk shaft is handled above.
    const float g=.52;
    float hg=(1.-g*g)/pow(max(.01,1.+g*g-2.*g*backlight),1.5);
    float visibility=exposure*(.25+.75*exposure);
    forwardSource+=clear*broad*(.017*hg)*visibility*upright;
    // The specular footprint also sees the opposite, sunlit side of
    // the street. Use a cosine-weighted indirect lobe below the sky.
    vec3 r=reflect(-v,glassN);
    float opposing=sat(-dot(r,l));
    float viewGround=1.-smoothstep(-.35,.32,r.z);
    float exposedWall=sat(.24+.76*coverVisibility)*access;
    vec3 ground=diffuseBand*opposing*viewGround*exposedWall*(1.-pane.b*pane.b);
    float f=F_Schlick(solarGlass.w,1.,sat(dot(v,glassN)));
    float fresnel=2.*f/(1.+f);
    // The reflected hemisphere contains lit verticals above the
    // horizon as well. Use the opposing irradiance as a proxy for the
    // unseen part, falling to zero outside the rough horizon lobe.
    float nearHorizon=1.-smoothstep(.02,.18+sq(pane.b),abs(r.z));
    float form=exposedWall*nearHorizon*(1.-pane.b)*sat(.5-.5*dot(r,l));
    vec3 horizonWall=diffuseBand*form;
    indirect+=fresnel*pane.a*clear*(ground+horizonWall);
    if(pane.a>0. && duskState.w>0.){
      vec3 horizon=horizonReflection(glassN,v,l,pane.b,access);
      indirect+=pane.a*flux*disc*duskState.w*horizon;
    }
    // Part of the field below the horizon consists of lit neighbours.
    // Reuse the directional interreflection above, modulated by Fresnel.
    indirect+=pane.a*flux*broad*bounce*fresnel;
  }
#ifdef PHOTO_AERIAL_SEGMENT
  // A recessed window and its reveals share a vertical exposure, even
  // when the bright framing has zero pane coverage. Keep the sharp GGX
  // disk strictly on the measured pane. The much wider reflected horizon
  // and lit returns in the reveal follow the registered facade normal.
  vec3 surface=diffuse+beam*(direct*1.14+albedo*(reveal*.58))+indirect*upright;
  glint=beam*specular;
  float turn=smoothstep(.14,.48,abs(side.x));
  float registration=max(pane.a,smoothstep(.05,.33,abs(xy.x)));
  float coverage=upright*turn*registration*space.a*(1.-smoothstep(.59,.76,pane.b));
  if(coverage>0. && flux>0.){
    vec3 normal=vec3(normalize(side),0.);
    float view=sat(dot(v,normal));
    vec3 reflected=reflect(-v,normal);
    // Broad solar sky on the exposed flank. At low altitude it occupies
    // a narrow band above the horizon. Lower panes see the street instead.
    float horizon=smoothstep(-.067,.048,reflected.z);
    float upper=smoothstep(-.05,.09,reflected.z);
    float low=1.-smoothstep(.10,.40,l.z);
    float exposed=sat(space.g*geom.b)*coverVisibility;
    float flank=smoothstep(-.016,.046,normal.x*l.x);
    float field=sat(flux)*coverage*smoothstep(.015,.25,view)*smoothstep(0.,.48,sun.z);
    float key=field*flank*exposed;
    float clearPane=1.-pane.b*pane.b;
    float detail=smoothstep(.015,.44,lum(albedo));
    float textureGain=.19+1.16*detail+.28*clearPane;
    // Swap the isotropic baked return for directional reflected light.
    // Keep absorption stronger on the cooler, shaded face. The original
    // fine-scale pane / mullion contrast modulates both reflected lobes.
    surface*=1.-field*low*vec3(.97,.88,.79);
    // A polished vertical surface integrates the brighter sky above
    // the solar disc as well as the narrow, redder direct beam. The
    // amber part of this lobe persists at very low solar elevations.
    vec3 warm=solarGlass.rgb;
    warm.g+=.30*(warm.r-warm.g);
    warm.b*=mix(.12,.64,warm.b);
    vec3 cool=vec3(.135,.20,.25);
    float band=.06+.50*horizon+.66*upper;
    glint+=key*textureGain*band*mix(cool*(.28+.72*geom.r),warm*(2.70+1.15*upper),low);
  }
  // The proxy-daylight path retains the same glint. Both branches apply
  // the camera's finite air segment later, including the full fog column.
  return surface+glint;
#else
  float air=1.-.80*features.y*smoothstep(.53,.98,space.r);
  return diffuse+air*beam*(direct*1.14+specular+reveal*.58)+
         sqrt(air)*indirect*upright;
#endif
}

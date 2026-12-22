// Static visibility on an authored height field. Relief is measured
// in fractions of the photo height, in the same units as the ray.
// XY points to the right and towards the viewer, Z is up.
uniform sampler2D surfaceData;
uniform vec4 lightDir, calibration;

void main(){
  vec2 p=uv;
  vec4 field0=textureLod(surfaceData,p,0.);
  vec2 xy=field0.rg*2.-1.;
  vec3 n=normalize(vec3(xy,sqrt(max(0.,1.-dot(xy,xy)))));
  vec3 L=lightDir.xyz;
  float facing=max(dot(n,L),0.);
  float visibility=1.;
  float span=length(L.xy);
  if(span>.015 && L.z>.001 && facing>.0){
    vec2 stepUV=L.xy/(span*vec2(camera.x,1.));
    float slope=L.z/span;
    float px=1./float(textureSize(surfaceData,0).y);
#ifdef PHOTO_LIGHTING
    // One code step in the inferred 8-bit relief can span several
    // pixels at grazing angles. Match the receiver and caster footprints.
    float grazing=1.-smoothstep(.13,.34,L.z);
    float receiver=textureLod(surfaceData,p,grazing).b;
#else
    float receiver=field0.b;
#endif
    // Stagger distances in source space. A shared geometric progression
    // leaves conspicuous terraces in long shadows from a wooded bank.
    float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
    float reach=px*(1.2+.6*jitter);
    for(int i=0;i<40;i++){
      vec2 q=p+stepUV*reach;
      float rayHeight=receiver+reach*slope/calibration.x+.0027;
      if(rayHeight>1. || any(lessThan(q,vec2(0.))) || any(greaterThan(q,vec2(1.))))break;
      float mip=max(0.,log2(reach/px)-3.6);
#ifdef PHOTO_LIGHTING
      mip=max(mip,grazing);
#endif
      float blocker=textureLod(surfaceData,q,mip).b;
      // Finite light diameter and the texel footprint soften distant
      // occluders. The height channel is calibrated in source heights.
      float band=.004+reach*(.011/calibration.x+.12);
#ifdef PHOTO_LIGHTING
      band+=grazing*(2./255.);
#endif
      visibility=min(visibility,1.-smoothstep(.0,band,blocker-rayHeight));
      if(visibility<.002)break;
      reach=reach*1.16+px;
    }
  }
  // Cache geometry terms only. Moving clouds never invalidate the trace.
  frag=vec4(facing,visibility,field0.a,n.z);
}

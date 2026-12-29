float relief(vec2 p){
  vec3 base=texture(photo,photoUV(p)).rgb;
  return lum(base)*.78+.22*max(base.r,base.b);
}

vec3 terrain(vec2 p,vec4 area,vec3 src){
  float daylight=day(),warm=warmth();
  float forest=area.b*features.w;
  float snow=climate.z;
  float alpine=features.x;
  vec2 detail=textureLod(details,p,alpine>.5?2.65:1.4).rg;
  float peak=area.a;
  float existingSnow=detail.r*peak;
  float oldMist=detail.g;
  float level=lum(src);
  // Remove the warm baked alpine light before applying the present light.
  float oldSun=smoothstep(.01,.19,src.r-src.b*.96)*peak;
  float aligned=mix(1.,smoothstep(-.1,.38,habitat.w*camera.z),abs(habitat.w));
  vec3 neutral=mix(src,vec3(.82,.89,1.)*max(level,src.r*.76),oldSun);
  neutral*=1.-oldSun*(.26+.12*cover.x)*(1.-warm*aligned);
  // Cloud light cools the sunlit snowfield and softens its original tint
  // without recolouring the spruce or the unclassified foreground.
  float snowfield=peak*smoothstep(.18,.58,level)*(.54+.46*existingSnow);
  neutral=mix(neutral,lum(neutral)*vec3(.91,1.,1.075),snowfield*(.26+.64*cover.x));
  float l=level*.78+.22*max(src.r,src.b);
  float rise=max(0.,camera.w);
  float facing=0.,occlusion=0.;
  if(direct()>.001 || snow>.001 || warm>.001){
    vec2 dir=normalize(vec2(camera.z,-max(.12,camera.w)));
    vec2 unit=vec2(1.,camera.x)/(photoView.z*float(textureSize(photo,0).x));
    vec2 grad=vec2(relief(p+vec2(unit.x*2.,0.))-relief(p-vec2(unit.x*2.,0.)),
                   relief(p+vec2(0.,unit.y*2.))-relief(p-vec2(0.,unit.y*2.)));
    facing=dot(-grad,dir);
    // The horizon search has no visible effect under dense overcast.
    if(direct()>.025)for(int j=1;j<=4;j++) {
      float k=float(j*j);
      vec2 q=p+dir*unit*k*1.45;
      float obstruction=(relief(q)-l-.029*k*rise)*(1.-texture(zones,q).r);
      occlusion=max(occlusion,obstruction);
    }
  }
  float slope=smoothstep(-.13,.26,facing+.22*rise);
  float shade=1.-.69*smoothstep(.016,.21,occlusion);
  // Trace from each slope toward the same moving layers as the sky.
  vec2 shadow=mix(p,sun.xy,.38+.29*rise);
  float passing=cover.x>.002 && sun.z>-5.?depthCloud(cloudAt(shadow)):0.;
  float solar=direct()*(1.-.91*passing);
  // Backlit folds stay cool when the sun is low; the opposite face catches alpenglow.
  float exposed=shade*(.16+.84*slope);
  float crest=peak*smoothstep(.30,.69,level)*mix(.52,1.,existingSnow)*smoothstep(.04,.17,camera.y-p.y);
  float alpenglow=smoothstep(-4.,.2,sun.z)*(1.-smoothstep(3.,12.,sun.z))*crest*(1.-passing)*sun.w*mix(.38,1.,aligned);
  float winterLight=season.w*.12;
  vec3 seasons=season.x*vec3(.64,1.,.53)+season.y*vec3(.32,.79,.47)+season.z*vec3(1.,.53,.13)+season.w*vec3(.58,.64,.69);
  float broadleaf=habitat.x*.52;
  float grove=field(p*vec2(3.4,4.8));
  vec3 conifer=mix(vec3(.29,.70,.54),vec3(.35,.58,.63),season.w*.67);
  vec3 green=mix(conifer,seasons,broadleaf*(.6+.72*grove));
  neutral=mix(neutral,level*green*1.53,forest*(alpine>.5?.72:.56));
  float frost=snow*smoothstep(.048,.23,level+grove*.09-facing*.32)*max(alpine,max(peak,forest));
  neutral=mix(neutral,vec3(.72,.83,.93)*(.53+level*.59+grove*.22),frost*.86);
  float lowLight=.185+focus.y*.19*smoothstep(0.,32.,moon.z)*(1.-cover.x);
  vec3 ambient=mix(vec3(.072,.135,.206)+lowLight,vec3(.80,.865,.975),daylight);
  vec3 light=mix(vec3(1.,.46,.19),vec3(1.,.958,.85),smoothstep(.0,25.,sun.z));
  vec3 base=neutral*ambient*(.96-.14*cover.x-.065*passing+solar*exposed*.16);
  base+=neutral*light*solar*(.16+exposed*.39);
  base+=light*.026*solar+vec3(.045,.030,.017)*warm*exposed;
  base=mix(base,light*vec3(1.22,1.,.88)*(.41+.71*l),alpenglow*(.39+.53*exposed));
  // Retain texture on bright snow instead of clipping all channels to white.
  vec3 bright=max(base-.78,vec3(0.));
  base+=bright/(1.+bright*3.45)-bright;
  // Atmospheric perspective stays predominantly in distant relief.
  float distanceFog=alpine>.5?1.-smoothstep(camera.y-.17,camera.y,p.y):peak;
  float vapor=field(vec2(p.x*.81-air.y*1.85,p.y*6.4+air.x*.002));
  float ribbon=oldMist*smoothstep(.21,.71,vapor)*(.04+.10*cover.x+.22*climate.x);
  float aerial=sat(ribbon+mist(p)*(.59+.48*distanceFog)+cover.x*(.106+.085*climate.y)*distanceFog+.02*winterLight);
  return mix(base,vec3(.63,.70,.77)*(.22+.78*daylight),aerial);
}

void main(){
  vec2 p=uv;
  vec4 area=texture(zones,p);
  vec3 src=texture(photo,photoUV(p)).rgb;
  if(focus.z<.5){frag=vec4(src,1.);return;}
  float keep=textureLod(details,p,0.).b;
  vec3 room=src*mix(vec3(.53,.58,.70),vec3(.98,1.,1.),day());
  if(keep>.99|| (habitat.z>.5&&dot(area,vec4(1.))<.001)){
    frag=vec4(room,1.);return;
  }
  float sky=area.r*features.y;
  if(sky>.999){frag=vec4(skydome(p),1.);return;}
  if(area.g>.998 && features.z>.5){frag=vec4(src,1.);return;}
  vec4 soft=textureLod(zones,p,features.x>.5?3.5:1.5);
  area.ba=soft.ba;
  float root=area.b*features.w;
  if(root>.06 && air.w>.2){
    float motion = min(1.,air.w/52.);
    float pulse=sin(2.2*air.x-31.*p.x)*.48+sin(1.28*air.x-48.*p.x)*.35+sin(3.1*air.x+127.*p.x)*.17;
    float height=features.x>.5?smoothstep(.0,.103,camera.y-p.y):.58;
    vec2 q=p+vec2((pulse+clamp(air.z/78.,-.34,.34))*.0028,abs(pulse)*.00071)*motion*height*root;
    src=mix(src,texture(photo,photoUV(q)).rgb,texture(zones,q).b);
  }
  vec3 color=terrain(p,area,src);
  if(features.x<.5){
    float amount=max(area.b,max(area.a,area.g));
    color=mix(room,color,amount*.83);
  }
  if(sky>.001)color=mix(color,skydome(p),sky);
  frag=vec4(mix(color,room,keep),1.);
}

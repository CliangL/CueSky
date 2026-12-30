// Emitter colour is weighted once by absolute sky coverage. Leave the
// cloud-shadow value from the land pass in the environment's alpha.
void main(){
  vec2 p=uv;
#ifdef SEPARATE_SKY
  vec4 zone=texture(zones,p);
  bool extra=skyLens.z>.5 && features.x>.5 && habitat.y>.5 && habitat.z<.5 &&
      zone.g>.999 && p.y>camera.y+.004 && p.y<1.-camera.y+.12;
  float weight=extra ? 1. : zone.r;
  if(weight<=.999){
    float fixedArea=textureLod(details,p,0.).b;
    weight*=zone.g>.999 || fixedArea>.999 ? 0. : 1.-fixedArea;
  }else weight=1.;
  if(extra)p.y=camera.y+.048-p.y;
#else
  float weight=photoSkyArea(p);
#endif
  if(weight<=.001)discard;
  frag=vec4(weight*skydome(p),0.);
}

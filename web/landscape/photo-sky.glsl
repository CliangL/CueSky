// Emitter colour is weighted once by absolute sky coverage. Leave the
// cloud-shadow value from the land pass in the environment's alpha.
void main(){
  vec2 p=uv;
  float weight=photoSkyArea(p);
  if(weight<=.001)discard;
  frag=vec4(weight*skydome(p),0.);
}

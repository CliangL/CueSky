uniform highp sampler2D waveInput;
uniform vec4 butterfly; // half length of this stage, size/2, vertical, stage
// Inverse Stockham FFT. Each stage reads only from the previous buffer.
// The two complex fields use the same reordering and twiddle.
void main(){
  ivec2 dst=ivec2(gl_FragCoord.xy);
  bool y=butterfly.z>.5;
  int j=y?dst.y:dst.x;
  int span=int(butterfly.x);
  int i=j/(span*2)*span+j%span;
  ivec2 first=y?ivec2(dst.x,i):ivec2(i,dst.y);
  ivec2 stepIndex=y?ivec2(0,butterfly.y):ivec2(butterfly.y,0);
  vec4 a=decodeWave(texelFetch(waveInput,first,0),butterfly.w-1.);
  vec4 b=decodeWave(texelFetch(waveInput,first+stepIndex,0),butterfly.w-1.);
  float phase=PI*float(j%(2*span))/butterfly.x;
  vec4 rotated=b*cos(phase)+b.yxwz*vec4(-1.,1.,-1.,1.)*sin(phase);
  frag=encodeWave(a+rotated,butterfly.w);
}

// D3DCompiler_47 can overflow its stack when both cloud rays are inlined
// with the FFT, ice and rain response. Keep all three evaluations on the
// GPU, without mixing shoreline coverage or applying night exposure twice.
const light = `
uniform vec4 lightDir;
void main(){
  vec2 center=mix(sun.xy,moon.xy,lightDir.w);
  float lakeTransmission=cover.x>.002 ? 1.-depthCloud(cloudAt(center)) : 1.;
  frag=vec4(lakeTransmission,0.,0.,1.);
}`;

export function lakePasses(
  gl,
  own,
  program,
  shading,
  composite,
  resolve,
  openRain = false,
) {
  const transmit = program(light);
  const surface = program(
    (openRain ? "#define OPEN_RAIN_LAKE\n" : "#define LAKE_SPLIT\n") +
      composite,
  );
  const mist = !openRain && program("#define LAKE_MIST\n" + shading + resolve);
  const tx = gl.TEXTURE_2D;
  const fb = gl.FRAMEBUFFER;
  // Unit 9 is used by the environment only. Save its real binding after
  // the scene's maps have been uploaded and restore before each next frame.
  let plate;
  function target(texture) {
    const frame = own("Framebuffer");
    let width = 0,
      height = 0;
    return (w, h) => {
      gl.bindFramebuffer(fb, frame);
      gl.bindTexture(tx, texture);
      if (width === w && height === h) return;
      gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(tx, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texImage2D(tx, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, null);
      gl.framebufferTexture2D(fb, gl.COLOR_ATTACHMENT0, tx, texture, 0);
      if (gl.checkFramebufferStatus(fb) !== gl.FRAMEBUFFER_COMPLETE)
        throw Error("Lake atmosphere buffer unavailable");
      width = w;
      height = h;
    };
  }
  const lightTexture = own("Texture");
  const lightTarget = target(lightTexture);
  const wetTexture = mist && own("Texture");
  const wetTarget = mist && target(wetTexture);
  return {
    draw(uniforms, w, h) {
      gl.activeTexture(gl.TEXTURE9);
      plate ??= gl.getParameter(gl.TEXTURE_BINDING_2D);
      try {
        // The solar/lunar direction is constant across this draw.
        lightTarget(1, 1);
        gl.viewport(0, 0, 1, 1);
        transmit(uniforms);
        gl.bindFramebuffer(fb, null);
        gl.viewport(0, 0, w, h);
        // Match the shader's float comparison when a fog transition ends.
        if (!mist || Math.fround(uniforms.climate[0]) <= Math.fround(0.001)) {
          surface(uniforms);
        } else {
          // Preserve native raster coordinates. A 256-row strip bounds
          // scratch storage to 15 MiB at 3840 pixels, only allocated in fog.
          const rows = Math.min(256, h);
          for (let y = 0; y < h; y += rows) {
            wetTarget(w, rows);
            gl.bindTexture(tx, lightTexture);
            gl.viewport(0, -y, w, h);
            surface(uniforms);
            gl.bindFramebuffer(fb, null);
            gl.bindTexture(tx, wetTexture);
            gl.viewport(0, 0, w, h);
            gl.enable(gl.SCISSOR_TEST);
            gl.scissor(0, y, w, Math.min(rows, h - y));
            mist(uniforms);
            gl.disable(gl.SCISSOR_TEST);
          }
        }
      } finally {
        gl.disable(gl.SCISSOR_TEST);
        gl.bindFramebuffer(fb, null);
        gl.viewport(0, 0, w, h);
        gl.bindTexture(tx, plate);
      }
    },
  };
}

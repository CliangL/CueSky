import { rainSurface, wetPars } from "./wet-pane.js";
// Keep Fresnel, clear coat and emission in the same linear light buffer.
// Only the presentation pass converts the result to the display.
import { receiverCoords } from "./coverage.js";
import { roomShader } from "./interior.js";
import opticalPath from "../photo-segment.glsl?raw";
import { gradePars, gradeFragment } from "./grade.js";
import * as T from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { BlurShaderUtils } from "three/addons/shaders/DepthLimitedBlurShader.js";

export function linearDisplay(renderer, uniforms, hasGuide, look, lamps) {
  if (!renderer.extensions.has("EXT_color_buffer_float"))
    throw Error("Floating point colour buffers required for registered optics");
  // Retain the original fold through the fabric layer. Applying the master
  // luminance quotient on top would overwrite the transmitted background.
  const rejectFabric = uniforms.uBehind
    ? "if(texelFetch(uFabric,p,0).g>0.)"
    : "";
  const target = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType,
    colorSpace: T.LinearSRGBColorSpace,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  });
  // Half-size normalized convolution pyramid. Separate indoor and outdoor
  // supports prevent bright sky, moving leaves or a nearby window post
  // bleeding into facade detail. Downsampling only estimates illumination.
  const pyramid = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType,
    depthBuffer: false,
    stencilBuffer: false,
    minFilter: T.LinearMipmapLinearFilter,
    generateMipmaps: true,
  });
  const sums = new T.ShaderMaterial({
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uFabric: uniforms.uKind,
      tLight: { value: target.texture },
      uGuide: uniforms.uGain,
      uPlane: uniforms.uAxis,
      uReceiver: uniforms.uReceiver,
      uCrop: uniforms.uCrop,
    },
    vertexShader: "void main(){gl_Position=vec4(position.xy,0.,1.);}",
    fragmentShader: `
      uniform sampler2D tLight,uGuide,uPlane,uFabric;
      uniform vec4 uCrop;
      ${receiverCoords}
      void main(){
        ivec2 origin=ivec2(round(vec2(uCrop.x,1.-uCrop.y-uCrop.w)*vec2(textureSize(uGuide,0))));
        ivec2 base=ivec2(gl_FragCoord.xy)*2;
        vec4 s=vec4(0.);
        for(int j=0;j<2;j++)for(int i=0;i<2;i++){
          ivec2 src=min(base+ivec2(i,j),textureSize(tLight,0)-1);
          ivec2 p=origin+src;
          float a=texelFetch(uGuide,p,0).a;
          if(a==0.)continue;
          ${rejectFabric ? rejectFabric + "continue;" : ""}
          float m=(a*255.-1.)/254.;
          float l=max(0.,dot(texelFetch(tLight,src,0).rgb,vec3(.2126,.7152,.0722)));
          vec2 ys=vec2(l,m*m);
          if(texelFetch(uPlane,receiverCell(p),0).a>.5)s.zw+=ys;else s.xy+=ys;
        }
        gl_FragColor=s*.25;
      }
    `,
  });
  const reduce = new FullScreenQuad(sums);
  // Use Khronos' shoulder on the remaining display headroom. Keep the
  // calibrated reference white point below the onset of compression.
  const peak = Math.max(...uniforms.skyTarget.value.toArray());
  const knee = Math.max(
    0.76,
    Math.min(
      0.96,
      T.ColorManagement.colorSpaceToWorking(
        new T.Color(peak, peak, peak),
        T.SRGBColorSpace,
      ).r,
    ),
  );
  const shoulder = T.ShaderChunk.tonemapping_pars_fragment
    .replace(
      "NeutralToneMapping( vec3 color )",
      "NeutralToneMapping( vec3 color, float StartCompression )",
    )
    .replace("const float StartCompression = 0.8 - 0.04;", "");
  if (!shoulder.includes("float StartCompression )"))
    throw Error("Unexpected Neutral tone mapper");
  const output = new T.ShaderMaterial({
    uniforms: {
      ...look?.uniforms,
      ...lamps,
      uFabric: uniforms.uKind,
      uAir: uniforms.uAir,
      uFogFrame: uniforms.uFogFrame,
      uSolarResponse: uniforms.uSolarResponse,
      uMatch: uniforms.uMatch,
      uOpticalLens: uniforms.uOpticalLens,
      uDielectric: uniforms.uDielectric,
      uPane: uniforms.uPane,
      uWetGeometry: uniforms.uWetGeometry,
      uZone: uniforms.uZone,
      tLow: { value: pyramid.texture },
      tLight: { value: target.texture },
      uGuide: uniforms.uGain,
      uPlane: uniforms.uAxis,
      uReceiver: uniforms.uReceiver,
      uCrop: uniforms.uCrop,
      tDrops: { value: null },
      tExterior: uniforms.uScene,
      tReference: { value: null },
      uReuseLight: { value: false },
      uWet: { value: new T.Vector2() },
      uSupport: { value: 0 },
      uLightField: { value: null },
      uLampBand: { value: new T.Vector2(0,1) },
      uEmit: { value: 0 },
      toneMappingExposure: { value: 1 },
      uGaussian: { value: BlurShaderUtils.createSampleWeights(2, 1) },
    },
    depthWrite: false,
    depthTest: false,
    vertexShader: "void main(){gl_Position=vec4(position.xy,0.,1.);}",
    fragmentShader: `
      #include <common>
      ${shoulder}
      ${opticalPath}
      uniform vec4 uAir;
      ${look ? gradePars : ""}
      uniform sampler2D tLight,uGuide,uPlane,tLow,uZone,uFabric;
      uniform sampler2D tReference;
      uniform bool uReuseLight;
      uniform vec4 uCrop;
      ${receiverCoords}
      uniform float uSupport,uGaussian[3];
      uniform float uSolarResponse, uEmit, uMatch;
      uniform sampler2D uLightField;
      uniform vec2 uLampBand;
      ${wetPars}
      // Separable tent, bilinear form of the 1-2-1 reconstruction used in
      // pmndrs/postprocessing convolution.upsampling.frag (see NOTICE).
      // The reduction pyramid contains only registered light cores.
      vec3 citySpread(vec2 at,float level){
        vec2 d=.5/vec2(textureSize(uLightField,int(level)));
        return .25*(textureLod(uLightField,at+d,level).rgb+
          textureLod(uLightField,at-d,level).rgb+
          textureLod(uLightField,at+vec2(d.x,-d.y),level).rgb+
          textureLod(uLightField,at+vec2(-d.x,d.y),level).rgb);
      }

      // Registered luminance quotient transfer, adapted from the detail
      // layer in Petschnigg et al. The low frequencies come from the GPU,
      // including reflections. Normalize only over the same side of the
      // window. The reserved zero rejects all moving and mixed surfaces.
      float referenceY(float a){
        float r=(255.*a-1.)/254.;
        return r*r;
      }
      float Y(vec3 x){return dot(x,vec3(.2126,.7152,.0722));}
      ${lamps ? roomShader : ""}
      vec3 transferDetail(ivec2 src,ivec2 p,vec3 color){
        float a=texelFetch(uGuide,p,0).a;
        if(a==0.)return color;
        ${rejectFabric ? rejectFabric + "return color;" : ""}
        float area=texelFetch(uPlane,receiverCell(p),0).a;
        float paneShare=texelFetch(uFabric,p,0).r;
        // The registered detail belongs to transmitted light. Weight its
        // confidence by the estimated surface signal relative to airlight,
        // continuously over the same optical column as the base pass.
        float support=uSupport;
        if(uAir.z>0. && area>.5){
          float z=texelFetch(uZone,receiverCell(p),0).b;
          vec2 at=(vec2(p)+.5)/vec2(textureSize(uGuide,0));
          float T=surfaceT(z,uAir,fogUV(at));
          float signal=max(0.,Y(color));
          float transmitted=T*signal/max(1.e-6,signal+(1.-T));
          // The registered exterior guide already includes clear air.
          // A dark pane in matching daylight is not a low-confidence
          // sample. Fade its detail only over the extra column. Restore
          // the signal test as illumination changes or mist/rain sets in.
          float match=uMatch*(1.-smoothstep(0.,.08,uAir.y+uAir.w));
          support*=mix(transmitted,min(1.,T/referenceT(z)),match);
        }
        vec2 st=(vec2(src)+.5)/vec2(textureSize(tLight,0));
        float level=area>.5?2.:0.;
        // Each of the three Gaussian taps spans two neighbouring texels.
        // Regroup the four weights into two linear samples per axis, keeping
        // the fractional phase (including odd sizes and cropped windows).
        vec2 size=vec2(textureSize(tLow,int(level)));
        vec2 center=st*size-.5;
        vec2 f=fract(center),base=floor(center)+.5;
        vec2 left=uGaussian[1]+uGaussian[0]*(1.-f);
        vec2 right=uGaussian[1]+uGaussian[0]*f;
        vec2 lo=(base-uGaussian[1]*(1.-f)/left)/size;
        vec2 hi=(base+1.+uGaussian[1]*f/right)/size;
        vec4 sum=left.y*(left.x*textureLod(tLow,lo,level)
                         +right.x*textureLod(tLow,vec2(hi.x,lo.y),level))
                +right.y*(left.x*textureLod(tLow,vec2(lo.x,hi.y),level)
                          +right.x*textureLod(tLow,hi,level));
        vec2 low=area>.5?sum.zw:sum.xy;
        float val=Y(color);
        if(val<=0.||low.y<=0.)return color;
        float dest=referenceY(a)*low.x/low.y;
        // Do not amplify near-black quantization; the offset is one
        // 8-bit display step in the linear toe of the sRGB transfer.
        float eps=1./(255.*12.92);
        // The output contains a view-dependent lobe. Restoring the
        // reference luminance of that fraction erases the reflected light.
        float live=uSolarResponse*paneShare*area;
        // Leave window mullions and dark recesses on the registered
        // detail path. Only a bounded positive residual can bypass it.
        float excess=max(0.,val-dest);
        float lifted=dest+.32*live*min(excess,.75*dest)*smoothstep(.01,.18,val);
        return color*mix(1.,(lifted+eps)/(val+eps),support);
      }
      void main(){
        ivec2 src=ivec2(gl_FragCoord.xy);
        vec3 c=max(vec3(0.),texelFetch(tLight,src,0).rgb);
        // All three samples are linear and share the same pixel centre.
        // Subtract the captured exterior, never the preceding frame.
        // Thus the correction cannot accumulate or trail a moving car.
        if(uReuseLight){
          vec3 change=texelFetch(tExterior,src,0).rgb-texelFetch(tReference,src,0).rgb;
          c=max(vec3(0.),c+change);
        }
        vec2 frame=gl_FragCoord.xy/vec2(textureSize(tLight,0));
        vec2 loc=uCrop.xy+vec2(frame.x,1.-frame.y)*uCrop.zw;
        // The daytime guide contains unlit windows. Its local normalisation
        // must not suppress an observed emissive pixel or outline its frame.
        float lamp=0.;
        bool lit=uEmit>0. && loc.y>=uLampBand.x && loc.y<=uLampBand.y;
        if(lit)lamp=textureLod(uLightField,loc,0.).a;
        if(uSupport>0.){
          ivec2 p=src+ivec2(round(vec2(uCrop.x,1.-uCrop.y-uCrop.w)*vec2(textureSize(uGuide,0))));
          vec3 raw=c;
          c=transferDetail(src,p,c);
          if(lit){
            float near=textureLod(uLightField,loc,2.).a;
            c=mix(c,raw,smoothstep(.0,.21,lamp+near));
          }
        }
        // Khronos PBR Neutral via Three. The photographed plate already
        // has a black level, so cancel the toe offset in the shoulder.
        vec2 uv=vec2(uCrop.x,1.-uCrop.y-uCrop.w)+uCrop.zw*gl_FragCoord.xy/vec2(textureSize(tLight,0));
        if(lit && uEmit>1.){
          vec3 spread=.082*citySpread(loc,1.)+.049*citySpread(loc,2.)+.035*citySpread(loc,4.);
          // This lens lobe bypasses both land and fog compositing.
          if(uAir.z>1.5){
            float z=textureLod(uZone,receiverUV(uv),0.).b;
            spread*=mix(1.,surfaceT(z,uAir,loc),smoothstep(0.,.30,uAir.y+uAir.w));
          }
          c+=spread*(1.-min(c,vec3(1.)));
        }
        ${lamps ? "c=insideLight(c,uv,frame);" : ""}
        if(uWet.x>0.)c=wetPane(c,uv,frame);
        ${lamps ? "c=glassLamp(c,uv);" : ""}
        float start=mix(.76,${knee.toFixed(6)},textureLod(uZone,receiverUV(uv),0.).r);
        if(max3(c)>start)c=NeutralToneMapping(c+vec3(.04),start);
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
        ${look ? gradeFragment : ""}
      }
    `,
  });
  const screen = new FullScreenQuad(output);
  let surface;
  let lampMap=null,source=null,revision=0,baseRevision;
  function bindLights(field) {
    if(source!==field){
      lampMap?.dispose();
      lampMap=null;
      source=field;
      revision=0;
      if(field){
        lampMap=new T.DataTexture(field.buf,field.width,field.height);
        lampMap.magFilter=T.LinearFilter;
        lampMap.minFilter=T.LinearMipmapLinearFilter;
        lampMap.generateMipmaps=true;
      }
      output.uniforms.uLightField.value=lampMap;
      output.uniforms.uLampBand.value.fromArray(field?.band ?? [0,1]);
    }
    if(field&&revision!==field.revision){
      // An intervening schedule change, source switch or first allocation
      // always needs the entire field. Three merges adjacent RGBA ranges.
      lampMap.clearUpdateRanges();
      if(revision && field.pulseCells && field.baseRevision===baseRevision)
        for(const cell of field.pulseCells)lampMap.addUpdateRange(cell*4,4);
      baseRevision=field.baseRevision;
      revision=field.revision;
      lampMap.needsUpdate=true;
    }
    output.uniforms.uEmit.value=field?(field.glow?2:1):0;
  }
  return {
    precompile(scene, camera) {
      // Compile for the linear light target, not the sRGB presentation pass.
      renderer.setRenderTarget(target);
      try { renderer.compile(scene, camera); }
      finally { renderer.setRenderTarget(null); }
      // Match FullScreenQuad's position/UV layout so Three can reuse the
      // linked program when the first full-size frame becomes available.
      const present = new T.Mesh(new T.PlaneGeometry(2, 2).deleteAttribute("normal"), output);
      try { renderer.compile(present, camera); }
      finally { present.geometry.dispose(); }
    },
    render(scene, camera, weight, field, pane, reference) {
      let wetPane;
      if (pane) {
        surface ??= rainSurface();
        wetPane=surface.update(renderer,pane);
        output.uniforms.tDrops.value=surface.texture;
      } else if (surface) {
        surface.dispose();
        surface=null;
        output.uniforms.tDrops.value=null;
      }
      output.uniforms.uWet.value.set(wetPane ? 1 : 0,wetPane?.water ?? 0);
      bindLights(field);
      const { width, height } = renderer.domElement;
      target.setSize(width, height);
      const data = uniforms.uGain.value.image,
        crop = uniforms.uCrop.value;
      const aligned =
        Math.abs(data.width * crop.z - width) < 0.001 &&
        Math.abs(data.height * crop.w - height) < 0.001 &&
        Math.abs(data.width * crop.x - Math.round(data.width * crop.x)) <
          0.001 &&
        Math.abs(data.height * crop.y - Math.round(data.height * crop.y)) <
          0.001;
      output.uniforms.uSupport.value = hasGuide && aligned ? weight : 0;
      output.uniforms.tReference.value = reference ?? null;
      output.uniforms.uReuseLight.value = !!reference;
      if (reference) {
        screen.render(renderer);
        return { format: "RGBA16F", registeredSupport: output.uniforms.uSupport.value,
          draws: 1 + (wetPane ? 1 : 0), ...(wetPane && {wetPane}) };
      }
      renderer.setRenderTarget(target);
      try {
        renderer.render(scene, camera);
      } finally {
        renderer.setRenderTarget(null);
      }
      let calls = renderer.info.render.calls;
      if (output.uniforms.uSupport.value > 0) {
        pyramid.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
        renderer.setRenderTarget(pyramid);
        try {
          reduce.render(renderer);
        } finally {
          renderer.setRenderTarget(null);
        }
        calls += renderer.info.render.calls;
      }
      screen.render(renderer);
      return {
        format: "RGBA16F",
        registeredSupport: output.uniforms.uSupport.value,
        draws: calls + renderer.info.render.calls + (wetPane ? 1 : 0),
        ...(wetPane && {wetPane}),
      };
    },
    // Present the existing linear framebuffer a second time before this
    // animation tick ends. No second sky, rainfall, or physics simulation.
    ungraded: look
      ? (read) => {
          const level = look.uniforms.uGradeLevel,
            saved = level.value;
          try {
            level.value = 0;
            output.uniformsNeedUpdate = true;
            screen.render(renderer);
            read();
          } finally {
            level.value = saved;
            output.uniformsNeedUpdate = true;
            screen.render(renderer);
          }
        }
      : undefined,
    dispose() {
      lampMap?.dispose();
      surface?.dispose();
      reduce.dispose();
      sums.dispose();
      pyramid.dispose();
      screen.dispose();
      output.dispose();
      target.dispose();
    },
  };
}

// Copy display codes in the same GL context. Convert them to linear light
// before writing the sRGB attachment. An implicit conversion during a buffer
// upload can otherwise apply the output curve twice on Metal.
export function opticalTransfer(renderer, gl) {
  const target = new T.WebGLRenderTarget(1, 1, {
    depthBuffer: false, colorSpace: T.SRGBColorSpace,
    minFilter: T.LinearMipmapLinearFilter, generateMipmaps: true,
  });
  const codes = new T.WebGLRenderTarget(1, 1, {depthBuffer:false});
  const source = { value: codes.texture };
  const shader = new T.ShaderMaterial({
    uniforms: { codes: source }, depthTest: false, depthWrite: false,
    vertexShader: "void main(){gl_Position=vec4(position.xy,0.,1.);}",
    fragmentShader: `uniform sampler2D codes;
      void main(){
        gl_FragColor=sRGBTransferEOTF(texelFetch(codes,ivec2(gl_FragCoord.xy),0));
      }`,
  });
  const copy = new FullScreenQuad(shader);
  // The landscape owns slots 0..15. Weather, seasonal, light and vehicle
  // textures can change while the same camera and program are active.
  const slots = new Array(16);
  let width, height, codesTarget, linearTarget, direct, directFrames = 0, reference;
  renderer.resetState();
  gl.bindVertexArray(null);
  return {
    texture: target.texture,
    get directFrames() { return directFrames; },
    get reference() { return reference; },
    capture(enabled) {
      if (!enabled) {
        reference?.dispose();
        reference = null;
        return;
      }
      if (!reference) {
        reference = new T.FramebufferTexture(width, height);
        reference.colorSpace = T.SRGBColorSpace;
      }
      renderer.setRenderTarget(target);
      try { renderer.copyFramebufferToTexture(reference); }
      finally { renderer.setRenderTarget(null); }
    },
    // Use only targets created for this drawing buffer, in this context.
    // Other renderers retain display-space compositing and the copy pass.
    destination(w, h, linear) {
      direct = w === width && h === height
        ? (linear && linearTarget) || codesTarget : null;
      return direct;
    },
    start() {
      for (let i = 0; i < slots.length; i++) {
        gl.activeTexture(gl.TEXTURE0 + i);
        slots[i] = gl.getParameter(gl.TEXTURE_BINDING_2D);
      }
      renderer.resetState();
      // resetState clears Three's cache after resetting the actual GL state.
      // Seed the same unpack defaults for partial texture uploads. Querying
      // UNPACK_ROW_LENGTH mid-frame makes ANGLE wait for queued 4K draws.
      const { state } = renderer;
      state.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      state.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
      state.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    },
    update(sameExposure = false) {
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      const resized = w !== width || h !== height;
      if (resized) {
        codes.setSize(w,h);
        target.setSize(w,h);
        renderer.setViewport(0,0,w,h);
        width = w;
        height = h;
      }
      if (resized || !direct) {
        renderer.setRenderTarget(codes);
        codesTarget = { frame: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) };
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        gl.blitFramebuffer(0,0,w,h,0,0,w,h,gl.COLOR_BUFFER_BIT,gl.NEAREST);
      }
      const written = !resized && direct?.linear;
      direct = null;
      if (written) {
        directFrames++;
        // The external draw bypassed Three's automatic mip generation.
        // Moving detail uses level zero. Keep the rough optical pyramid
        // paired with its lighting capture instead of rebuilding it per car.
        if (!sameExposure) {
          renderer.state.bindTexture(gl.TEXTURE_2D, written, gl.TEXTURE0);
          gl.generateMipmap(gl.TEXTURE_2D);
        }
      } else {
        renderer.setRenderTarget(target);
        try {
          copy.render(renderer);
          if (resized) {
            const attachment = key => gl.getFramebufferAttachmentParameter(
              gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, key);
            linearTarget = attachment(gl.FRAMEBUFFER_ATTACHMENT_COLOR_ENCODING) === gl.SRGB &&
              attachment(gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE) === gl.TEXTURE
              ? { frame: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
                  linear: attachment(gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME) } : null;
          }
        } finally { renderer.setRenderTarget(null); }
      }
      return resized;
    },
    end() {
      renderer.resetState();
      gl.bindVertexArray(null);
      slots.forEach((v,i)=>{
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D,v);
      });
    },
    dispose() {
      reference?.dispose();
      copy.dispose();
      shader.dispose();
      target.dispose();
      codes.dispose();
    }
  };
}

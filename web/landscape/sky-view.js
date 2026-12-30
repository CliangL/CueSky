// Skydome before aperture coverage. On bounded drivers the small probes
// use separate draws to keep the same output layout. Attachment 0 is the
// displayed sky for Three. Attachment 1 stays on the GPU, before exposure.
// Like the environment target, GL row 0 is the TOP of the uncropped image.
// Across contexts use RGBA8 display colours, flipY=false, uv=(x,y/horizon).
// Optional attachment 2 samples the unobserved upper hemisphere for
// facade reflections. Longitude increases to camera right; row 0 is up.
export function skyViewSource(shareSky, hemisphere) {
  return `
    ${shareSky ? "uniform float directSky;" : ""}
    ${shareSky ? "" : "layout(location=1) out vec4 skyBeforeExposure;"}
    ${
      hemisphere
        ? `
    ${shareSky ? "" : "layout(location=2) out vec4 facadeSky;"}
    vec3 hemisphereLight(){
      // The facade probe has its own full-sphere longitude.
      float az=(uv.x-.5)*2.*PI, alt=(1.-uv.y)*.5*PI;
      float h=alt*camera.x/skyFov();
      vec2 p=vec2(.5+az/skyFov(),skyHorizon()-h);
      vec2 solar=vec2(0.,(radians(sun.z)-alt)*camera.x/skyFov());
      vec2 lunar=vec2(0.,(radians(moon.z)-alt)*camera.x/skyFov());
      // This probe covers a hemisphere, including the back of the lens.
      float da=az-skyCamera.y, dm=az-skyCamera.z;
      solar.x=atan(sin(da),cos(da))*camera.x/skyFov();
      lunar.x=atan(sin(dm),cos(dm))*camera.x/skyFov();
      vec3 fieldColour=skyGradientAt(p,alt,length(solar),length(lunar),da);
      #ifdef SCENE_LIGHTING
        return sceneExposure(fieldColour);
      #else
        return nightExposure(fieldColour);
      #endif
    }`
        : ""
    }
    void main(){
      vec2 p=vec2(uv.x,uv.y*skyHorizon());
      ${shareSky ? `
      float weight=1.;
      ${hemisphere ? "if(directSky>2.5){frag=vec4(hemisphereLight(),1.);return;}" : ""}
      if(directSky==1.){
        p=uv;
        weight=photoSkyArea(p);
        if(weight<=.001) discard;
      }` : ""}
      vec3 sky=skydome(p);
      ${shareSky ? "if(directSky>.5){frag=vec4(weight*sky,step(1.5,directSky));return;}" : "skyBeforeExposure=vec4(sky,1.);"}
      #ifdef SCENE_LIGHTING
        frag=vec4(sceneExposure(sky),1.);
      #else
        frag=vec4(nightExposure(sky),1.);
      #endif
      ${hemisphere && !shareSky ? "if(duskMix()>0.) facadeSky=vec4(hemisphereLight(),1.);" : ""}
    }`;
}

export function createSkyView(
  gl,
  own,
  program,
  readback = true,
  facadeLight = false,
  riverDome = false,
  dispose,
  shareSky = false,
) {
  const width = 256,
    height = 72;
  const data = readback ? new Uint8Array(width * height * 4) : null;
  const hemisphere =
    readback && facadeLight
      ? { width, height, data: new Uint8Array(data.length) }
      : null;
  const view = { data, width, height, horizon: 0, version: 0, duskMix: 0 };
  const frame = own("Framebuffer"),
    colour = own("Renderbuffer");
  const single = shareSky && own("Framebuffer");
  const render = program(skyViewSource(shareSky, hemisphere));
  let last = -Infinity,
    weather,
    raw,
    targets = 0,
    rawReady = false,
    facadeBuffer;

  // Slot 0 is borrowed only for the photo river resolve, which reads its
  // registered source from neutralColor (unit 9), never from photo.
  function bindRaw(active = gl.getParameter(gl.ACTIVE_TEXTURE), master) {
    gl.activeTexture(gl.TEXTURE0);
    const previous = master ?? gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.bindTexture(gl.TEXTURE_2D, raw);
    gl.activeTexture(active);
    return () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, previous);
      gl.activeTexture(active);
    };
  }

  function bind(active, master) {
    if (raw && rawReady) return bindRaw(active, master);
  }

  function attachColour(buffer, target) {
    const prior = gl.getParameter(gl.RENDERBUFFER_BINDING);
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
    try {
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height);
      gl.framebufferRenderbuffer(
        gl.FRAMEBUFFER,
        target,
        gl.RENDERBUFFER,
        buffer,
      );
    } finally {
      gl.bindRenderbuffer(gl.RENDERBUFFER, prior);
    }
  }

  function attachRaw() {
    raw = own("Texture");
    const restore = bindRaw(),
      tx = gl.TEXTURE_2D;
    try {
      gl.activeTexture(gl.TEXTURE0);
      gl.texStorage2D(tx, 1, gl.RGBA8, width, height);
      gl.texParameteri(tx, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(tx, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(tx, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(tx, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, tx, raw, 0);
    } finally {
      restore();
    }
  }

  // Only stable samples may use the previous CPU observation. During
  // startup on a slow driver keep the poster until the first observation
  // arrives, without stalling the UI. At dusk both views share one fence.
  let transfer, paired, fence, sampled = -Infinity, interval = 500;
  const pair = hemisphere ? new Uint8Array(data.byteLength * 2) : null;
  let pendingAt = 0, tail, drainAt = 0, nextRead = Infinity;
  // Leave headroom over several frames instead of waiting for an empty
  // command stream immediately before a CPU observation. Water-only
  // updates and inactive daylight probes never reserve this time.
  function approaching(now) {
    // The next environment refresh may follow the deadline by up to 95 ms.
    return now >= nextRead - 180 && now <= nextRead + 100;
  }
  // The sample fence alone says nothing about frames already queued
  // behind it. Wait for the latest full optical pass, not just terrain.
  function submitted() {
    if (!fence) return;
    const latest = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!latest) return;
    if (tail) gl.deleteSync(tail);
    tail = latest;
  }
  function cancel() {
    if (fence) gl.deleteSync(fence);
    if (tail) gl.deleteSync(tail);
    fence = tail = null;
    drainAt = 0;
  }
  // A ready PBO can still stall behind later draws in ANGLE. When a
  // sample is pending, let only the current
  // queue drain before collecting it. Never block a forced scene change.
  function ready(now) {
    if (!tail) return true;
    if (gl.clientWaitSync(tail, 0, 0) !== gl.TIMEOUT_EXPIRED) return true;
    if (!drainAt) drainAt = now;
    return now - drainAt >= 110;
  }
  dispose?.push(cancel);
  function collect() {
    if (!fence) return;
    // Never wait for a busy tail indefinitely. Forced samples are separate.
    const current = performance.now() - pendingAt < 160 ? tail ?? fence : fence;
    const status = gl.clientWaitSync(current, 0, 0);
    if (status === gl.TIMEOUT_EXPIRED) return;
    cancel();
    if (status === gl.WAIT_FAILED || gl.isContextLost()) return;
    const pack = gl.PIXEL_PACK_BUFFER;
    const previous = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
    try {
      gl.bindBuffer(pack, transfer);
      const dest = paired ? pair : data;
      dest[3] = 0;
      if (paired) dest[data.byteLength + 3] = 0;
      const start = performance.now();
      gl.getBufferSubData(pack, 0, dest);
      if (paired) {
        if (dest[data.byteLength + 3] !== 255 || dest[3] !== 255)
          throw Error("Hemisphere sample read failed");
        data.set(dest.subarray(0, data.byteLength));
        hemisphere.data.set(dest.subarray(data.byteLength));
      }
      const blocked = performance.now() - start;
      // A signalled fence can still wait on the driver. Back off only
      // redundant CPU samples; forced and boundary frames remain synchronous.
      interval = blocked > 12 ? Math.min(4000, Math.max(2000, interval * 2))
        : Math.max(500, interval - 250);
      if (data[3] !== 255) throw Error("Sky sample read failed");
      view.version++;
    } finally {
      gl.bindBuffer(pack, previous);
    }
  }
  function update(u, budget, relight) {
    const { now, force } = budget;
    const dusk = u.duskState?.[0] ?? 0;
    // At midday the registered channel needs just the unexposed GPU
    // attachment. It must not wake a twilight-only CPU or facade probe.
    const water = riverDome && !u.climate[3] && u.features[1] > 0;
    const observe = readback === true || (readback && dusk > 0);
    let readCPU = observe;
    const count = hemisphere && dusk > 0 ? 3 : water || dusk > 0 ? 2 : 1;
    if (!readCPU && !water && !dusk) {
      cancel();
      nextRead = Infinity;
      rawReady = false;
      view.duskMix = 0;
      if (hemisphere) view.facade = null;
      return;
    }
    const stable =
      !force &&
      targets === count &&
      rawReady === count > 1 &&
      !relight &&
      weather === budget.weather &&
      view.duskMix > 0 === dusk > 0 &&
      now >= last;
    if (stable && now - last < 500) return;
    const initial = shareSky && !targets && dispose && readCPU && !budget.reduced;
    const defer = initial || (dispose && readCPU && stable && !budget.reduced && !budget.quiet);
    if (!defer) cancel();
    else if (now - sampled < interval || fence) readCPU = false;
    if (readCPU) sampled = now;
    nextRead = dispose && observe &&
      !budget.quiet && !budget.reduced ? Math.max(now + 500, sampled + interval) : Infinity;
    const draw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    const viewport = gl.getParameter(gl.VIEWPORT);
    const shader = gl.getParameter(gl.CURRENT_PROGRAM);
    const pack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      if (!targets) {
        // Defer allocation until linking is done.
        attachColour(colour, gl.COLOR_ATTACHMENT0);
      }
      if (count > 1 && !raw) attachRaw();
      if (count === 3 && !facadeBuffer) {
        facadeBuffer = own("Renderbuffer");
        attachColour(facadeBuffer, gl.COLOR_ATTACHMENT2);
      }
      if (targets !== count) {
        gl.drawBuffers(
          [
            gl.COLOR_ATTACHMENT0,
            gl.COLOR_ATTACHMENT1,
            gl.COLOR_ATTACHMENT2,
          ].slice(0, shareSky ? 1 : count),
        );
        if (
          gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE
        )
          throw Error("Sky sample buffer unavailable");
        targets = count;
      }
      gl.viewport(0, 0, width, height);
      render(shareSky ? { ...u, directSky: 0 } : u);
      // ANGLE can compile the entire dome again on the first draw with a
      // different number of colour targets. Use one output for every draw
      // on constrained drivers. Only the two tiny probes need extra draws.
      // Keep the original frame attachments for the paired PBO read below.
      if (single && count > 1) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, single);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, raw, 0);
        render({ ...u, directSky: 2 });
        if (count === 3 && readCPU) {
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, facadeBuffer);
          render({ ...u, directSky: 3 });
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      }
      if (defer && readCPU) {
        const allocate = !transfer;
        transfer ??= own("Buffer");
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, transfer);
        if (allocate) gl.bufferData(gl.PIXEL_PACK_BUFFER,
          data.byteLength * (hemisphere ? 2 : 1), gl.STREAM_READ);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
        paired = count === 3;
        if (paired) {
          gl.readBuffer(gl.COLOR_ATTACHMENT2);
          try {
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data.byteLength);
          } finally {
            gl.readBuffer(gl.COLOR_ATTACHMENT0);
          }
        }
        pendingAt = performance.now();
        fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      }
      const asyncRead = defer && fence;
      if (readCPU && !asyncRead) {
        if (pack || defer) gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        data[3] = 0;
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
        if (hemisphere && dusk > 0) {
          gl.readBuffer(gl.COLOR_ATTACHMENT2);
          try {
            hemisphere.data[3] = 0;
            gl.readPixels(
              0,
              0,
              width,
              height,
              gl.RGBA,
              gl.UNSIGNED_BYTE,
              hemisphere.data,
            );
          } finally {
            gl.readBuffer(gl.COLOR_ATTACHMENT0);
          }
        }
      }
      if (gl.isContextLost()) return;
      if (readCPU && !asyncRead && data[3] !== 255) throw Error("Sky sample read failed");
      if (hemisphere) {
        if (!asyncRead && dusk > 0 && hemisphere.data[3] !== 255)
          throw Error("Hemisphere sample read failed");
        view.facade = dusk > 0 ? hemisphere : null;
      }
      view.horizon = u.skyLens[1] > 0 ? u.skyLens[0] : u.camera[1];
      rawReady = count > 1;
      view.duskMix = dusk;
      view.lens = [
        (u.skyLens[1] * Math.PI) / 180,
        u.camera[0],
        u.skyCamera[0], 0,
      ];
      // A GPU-only refresh is not a new CPU observation.
      if ((readCPU && !asyncRead) || !readback) view.version++;
      last = now;
      weather = budget.weather;
      if (initial && asyncRead) {
        gl.flush();
        view.pending = () => {
          collect();
          if (fence) return true;
          delete view.pending;
          if (!view.version) last = -Infinity;
          return false;
        };
        return false;
      }
    } finally {
      if (pack || defer) gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
      gl.viewport(...viewport);
      gl.useProgram(shader);
    }
  }
  // Reuse the large skydome program for a full-resolution aperture. Only
  // attachment 0 is active there. Metering retains its own projection.
  const drawSky = shareSky ? u => render({ ...u, directSky: 1 }) : null;
  return { view, update, bind, collect, submitted, ready, approaching, drawSky };
}

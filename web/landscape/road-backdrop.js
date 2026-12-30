// Native WebGL coordinates. Night masks can follow a wider, separately
// registered path. Include the daylight quads and their rotated corners.
export function roadRect([width,height], {dayBounds,roadBounds}) {
  const bounds = [dayBounds,roadBounds].filter(Boolean);
  if (!bounds.length) return null;
  const x = Math.max(0,Math.min(...bounds.map(b=>b[0]))-24);
  const y = Math.max(0,Math.min(...bounds.map(b=>b[1]))-24);
  const right = Math.min(width,Math.max(...bounds.map(b=>b[0]+b[2]))+24);
  const top = Math.min(height,Math.max(...bounds.map(b=>b[1]+b[3]))+24);
  return [x,y,right-x,top-y];
}

// The river atlas and the clean road backdrop use upright master rows.
// The persistent exterior target uses bottom-up, cropped viewport rows.
// Expand for the source filters, rotated road sprites and rounding.
export function motionRows(height, crop, size, river, lamps) {
  if (!river || !(river[1] > 0) || !(crop[3] > 0)) return null;
  const road = lamps && roadRect(size, lamps);
  let top = river[0], end = top + river[1];
  if (road) {
    top = Math.min(top, road[1]);
    end = Math.max(end, road[1] + road[3]);
  }
  const row = y => height * (1 - (y / size[1] - crop[1]) / crop[3]);
  const from = Math.max(0, Math.floor(row(end + 8)) - 2);
  const to = Math.min(height, Math.ceil(row(top - 8)) + 2);
  return to > from && to - from < height ? [from, to - from] : null;
}

// Keep only clean pavement, after the fixed city lights but before vehicles.
// Use a same-format GPU blit. No canvas readback, scaling or extra sampler.
// The surrounding material scope owns and releases both GL objects.
export function roadBackdrop(gl,own) {
  let frame, store, rect;
  return (sky,size,lamps,refresh)=>{
    if (refresh) {
      const next=roadRect(size,lamps);
      if (!next) return false;
      if (!rect || next[2]!==rect[2] || next[3]!==rect[3]) {
        frame ??= own("Framebuffer");
        store ??= own("Renderbuffer");
        gl.bindFramebuffer(gl.FRAMEBUFFER,frame);
        gl.bindRenderbuffer(gl.RENDERBUFFER,store);
        gl.renderbufferStorage(gl.RENDERBUFFER,gl.RGBA8,next[2],next[3]);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.RENDERBUFFER,store);
        const ok=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
        gl.bindFramebuffer(gl.FRAMEBUFFER,sky);
        if (!ok) { rect=null; return false; }
      }
      rect=next;
    }
    if (!rect) return false;
    const [x,y,w,h]=rect;
    if (refresh) {
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,frame);
      gl.blitFramebuffer(x,y,x+w,y+h,0,0,w,h,gl.COLOR_BUFFER_BIT,gl.NEAREST);
    } else {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER,frame);
      gl.blitFramebuffer(0,0,w,h,x,y,x+w,y+h,gl.COLOR_BUFFER_BIT,gl.NEAREST);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,sky);
    return true;
  };
}

// Optional display-referred look for the private fixed-camera preview. This
// never feeds back into indirect lighting, the reflection probes or geometry.
import * as T from "three";
import { checkBytes, samePhoto } from "./identity.js";

export async function readGrade(map, grade, load) {
  if (grade === undefined) return null;
  samePhoto(map, grade);
  const { x, y, w, h, size, files } = grade;
  if (
    grade.version !== 1 ||
    grade.space !== "srgb" ||
    !files ||
    ![x, y, w, h, size].every(Number.isSafeInteger) ||
    x < 0 ||
    y < 0 ||
    w < 1 ||
    h < 1 ||
    x + w > map.width ||
    y + h > map.height ||
    size < 2 ||
    size > 65
  )
    throw Error("Invalid display grade");
  const [mask, day, low] = await Promise.all(
    ["mask", "day", "lowSun"].map(async (role) => {
      const bytes = await load("grade/" + role + ".bin");
      if (bytes.byteLength !== (role === "mask" ? w * h : size ** 3 * 4))
        throw Error("Bad display grade size");
      await checkBytes(bytes, files[role]);
      return bytes;
    }),
  );
  return { x, y, w, h, size, mask, day, low };
}

export function displayGrade(input, resources) {
  if (!input) return null;
  const { x, y, w, h, size, mask, day, low } = input;
  const bind = (texture, filter) => {
    texture.magFilter = texture.minFilter = filter;
    texture.unpackAlignment = 1;
    texture.flipY = false;
    texture.needsUpdate = true;
    resources.push(texture);
    return { value: texture };
  };
  const sun = { value: 0 },
    level = { value: 0 };
  return {
    uniforms: {
      uGradeMask: bind(
        new T.DataTexture(mask, w, h, T.RedFormat),
        T.NearestFilter,
      ),
      uGradeOrigin: { value: new T.Vector2(x, y) },
      uGradeDay: bind(
        new T.Data3DTexture(day, size, size, size),
        T.LinearFilter,
      ),
      uGradeLow: bind(
        new T.Data3DTexture(low, size, size, size),
        T.LinearFilter,
      ),
      uGradeSun: sun,
      uGradeLevel: level,
    },
    update(light) {
      const [daylight, direct, sky] = light.sceneLight;
      // No time/season or scene identifiers. Overcast light softens the
      // low-sun look. At night retain the original low-key exposure.
      sun.value = T.MathUtils.clamp((1 - daylight) * direct, 0, 1);
      level.value = T.MathUtils.clamp(Math.max(daylight, direct + sky), 0, 1);
    },
    stats: () => ({
      version: 1,
      size,
      lowSun: sun.value,
      strength: level.value,
    }),
  };
}

export const gradePars = `
  uniform highp sampler3D uGradeDay, uGradeLow;
  uniform sampler2D uGradeMask;
  uniform vec2 uGradeOrigin;
  uniform float uGradeSun, uGradeLevel;
`;

// Adapted from Three.js r186 LUTPass (MIT), folded into the last pass.
// Work in sRGB after conversion. Fetch the registered weight without
// interpolation in original top-down photo coordinates.
export const gradeFragment = `
  ivec2 cell = ivec2(floor(vec2(uv.x,1.-uv.y)*vec2(textureSize(uGuide,0))))-ivec2(uGradeOrigin);
  if(uGradeLevel>0. && all(greaterThanEqual(cell,ivec2(0))) &&
     all(lessThan(cell,textureSize(uGradeMask,0)))){
    float weight=texelFetch(uGradeMask,cell,0).r*uGradeLevel;
    if(uAir.z>0.)weight*=surfaceT(texture2D(uZone,receiverUV(uv)).b,uAir,fogUV(uv));
    if(weight>0.){
      float stepLut=1./float(textureSize(uGradeDay,0).x);
      vec3 pos=vec3(.5*stepLut)+clamp(gl_FragColor.rgb,0.,1.)*(1.-stepLut);
      vec3 graded=mix(texture(uGradeDay,pos).rgb,texture(uGradeLow,pos).rgb,uGradeSun);
      gl_FragColor.rgb=mix(gl_FragColor.rgb,graded,weight);
    }
  }
`;

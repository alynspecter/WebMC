export function compileProgram(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const make = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Shader compile failed: ${gl.getShaderInfoLog(s)}`);
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, make(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Program link failed: ${gl.getProgramInfoLog(p)}`);
  return p;
}

export function uniforms<T extends string>(gl: WebGL2RenderingContext, p: WebGLProgram, names: readonly T[]): Record<T, WebGLUniformLocation | null> {
  const out = {} as Record<T, WebGLUniformLocation | null>;
  for (const n of names) out[n] = gl.getUniformLocation(p, n);
  return out;
}

/**
 * Vanilla-style lightmap: brightness f / (4 - 3f) per light level, sky light scaled by the time of
 * day (uBrightness), block light slightly warm, the two added, then the default gamma (0.5 mix
 * toward 1 - (1 - x)^4) and a small lift so level 0 is not pure black. Also used on the CPU for
 * entities (lightColor in light.ts must match).
 */
const LIGHT_GLSL = `
float lightCurve(float l) { float f = clamp(l, 0.0, 15.0) / 15.0; return f / (4.0 - 3.0 * f); }
vec3 lightColor(float sky, float block, float day) {
  float b = lightCurve(block);
  vec3 lm = vec3(lightCurve(sky) * day) + b * vec3(1.0, 0.85 + 0.15 * b, 0.7 + 0.3 * b);
  lm = clamp(lm, 0.0, 1.0);
  lm = mix(lm, 1.0 - pow(1.0 - lm, vec3(4.0)), 0.5);
  return mix(lm, vec3(0.75), 0.04);
}`;

export const BLOCK_VS = `#version 300 es
layout(location = 0) in uvec4 aPos;   // x, y, z (1/256 block, +256 bias), normal | ao << 8
layout(location = 1) in uvec2 aUV;    // u, v (1/256 block)
layout(location = 2) in uint aLayer;   // texture layer | sky << 16 | block << 22 (quarter levels)
layout(location = 3) in uint aTint;    // biome tint 0xRRGGBB | mode << 24 (1 whole texture, 2 overlay pixels)
uniform mat4 uViewProj;
uniform vec3 uOrigin;                 // section origin relative to the camera
out vec3 vUV;
out float vShade;
out float vDist;
out vec2 vLight;
out vec4 vTint;
const float FACE[8] = float[8](0.6, 0.6, 0.5, 1.0, 0.8, 0.8, 0.85, 1.0);
const float AO[4] = float[4](0.5, 0.68, 0.84, 1.0);
void main() {
  vec3 p = uOrigin + (vec3(aPos.xyz) - 256.0) / 256.0;
  uint n = aPos.w & 255u;
  uint ao = (aPos.w >> 8u) & 3u;
  vShade = FACE[n] * AO[ao];
  vUV = vec3(vec2(aUV) / 256.0, float(aLayer & 0xffffu));
  vLight = vec2(float((aLayer >> 16u) & 63u), float((aLayer >> 22u) & 63u)) / 4.0;
  vTint = vec4(float((aTint >> 16u) & 255u), float((aTint >> 8u) & 255u), float(aTint & 255u), float(aTint >> 24u)) / vec4(255.0, 255.0, 255.0, 1.0);
  vDist = length(p);
  gl_Position = uViewProj * vec4(p, 1.0);
}`;

export const BLOCK_FS = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform sampler2DArray uTex;
uniform vec3 uFogColor;
uniform vec2 uFog;          // start, end
uniform float uAlphaCutoff;
uniform float uBrightness;
in vec3 vUV;
in float vShade;
in float vDist;
in vec2 vLight;
in vec4 vTint;
out vec4 outColor;
${LIGHT_GLSL}
void main() {
  vec4 c = texture(uTex, vUV);
  if (c.a < uAlphaCutoff) discard;
  // Biome tint: mode 1 tints the whole texture; mode 2 only pixels marked with alpha 252 (grass
  // block side overlay; mipmaps blend the marker, giving a partial tint at a distance).
  if (vTint.w > 0.5) {
    float amount = vTint.w > 1.5 ? clamp((1.0 - c.a) * 85.0, 0.0, 1.0) : 1.0;
    c.rgb = mix(c.rgb, c.rgb * vTint.rgb, amount);
  }
  vec3 rgb = c.rgb * vShade * lightColor(vLight.x, vLight.y, uBrightness);
  float f = clamp((vDist - uFog.x) / max(uFog.y - uFog.x, 0.001), 0.0, 1.0);
  outColor = vec4(mix(rgb, uFogColor, f), c.a);
}`;

export const LINE_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
uniform mat4 uViewProj;
void main() { gl_Position = uViewProj * vec4(aPos, 1.0); }`;

export const LINE_FS = `#version 300 es
precision mediump float;
uniform vec4 uColor;
out vec4 outColor;
void main() { outColor = uColor; }`;

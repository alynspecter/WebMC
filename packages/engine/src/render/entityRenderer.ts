import { compileProgram, uniforms } from "./gl";
import { multiply as multiplyMat, perspective } from "./math";
import { ENTITY_FLOATS } from "../entity/models";

const VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUV;
layout(location = 2) in float aShade;
uniform mat4 uViewProj;
uniform mat4 uModel;
out vec2 vUV;
out float vShade;
out float vDist;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vUV = aUV;
  vShade = aShade;
  vDist = length(wp.xyz);
  gl_Position = uViewProj * wp;
}`;

const FS = `#version 300 es
precision mediump float;
in vec2 vUV;
in float vShade;
in float vDist;
uniform sampler2D uTex;
uniform vec3 uFogColor;
uniform vec2 uFog;
uniform float uBrightness;
uniform vec4 uTint;
uniform vec4 uOverlay; // rgb mixed in by a (creeper flash: white)
out vec4 outColor;
void main() {
  vec4 c = texture(uTex, vUV);
  if (c.a < 0.1) discard;
  vec3 rgb = mix(c.rgb, uOverlay.rgb, uOverlay.a) * uTint.rgb * vShade * uBrightness;
  float f = clamp((vDist - uFog.x) / max(1.0, uFog.y - uFog.x), 0.0, 1.0);
  outColor = vec4(mix(rgb, uFogColor, f), c.a * uTint.a);
}`;

export interface EntityDraw {
  /** Vertices in the entity's local space (blocks), ENTITY_FLOATS per vertex. */
  vertices: Float32Array;
  texture: WebGLTexture;
  /** World position relative to the camera, rotation about y (radians), uniform scale. */
  x: number;
  y: number;
  z: number;
  rotY: number;
  rotX?: number;
  scale?: number;
  tint?: [number, number, number, number];
  /** Full model matrix (column-major, camera-relative); overrides x/y/z/rotY/rotX/scale. */
  matrix?: Float32Array;
  /** Colour mixed over the texture (rgb, amount), e.g. the creeper's white flash. */
  overlay?: [number, number, number, number];
  /** Where to sample light (camera-relative), when the draw origin is not inside the entity. */
  light?: [number, number, number];
}

const WHITE = [1, 1, 1, 1] as const;
const NONE = [0, 0, 0, 0] as const;

/** Column-major model matrix: translate · rotY · rotX · scale. */
function modelMatrix(d: Pick<EntityDraw, "x" | "y" | "z" | "rotY" | "rotX" | "scale" | "matrix">): Float32Array {
  if (d.matrix) return d.matrix;
  const s = d.scale ?? 1;
  const cy = Math.cos(d.rotY), sy = Math.sin(d.rotY);
  const cx = Math.cos(d.rotX ?? 0), sx = Math.sin(d.rotX ?? 0);
  // R = Ry * Rx
  return new Float32Array([
    cy * s, 0, -sy * s, 0,
    sy * sx * s, cx * s, cy * sx * s, 0,
    sy * cx * s, -sx * s, cy * cx * s, 0,
    d.x, d.y, d.z, 1,
  ]);
}

/**
 * Draws entities (box models), dropped items and the first-person hand with one small shader.
 * Textures are 2D images keyed by name; images that are not loaded yet or missing use a generated
 * fallback so a model always shows.
 */
export class EntityRenderer {
  private readonly program: WebGLProgram;
  private readonly u: Record<"uViewProj" | "uModel" | "uTex" | "uFogColor" | "uFog" | "uBrightness" | "uTint" | "uOverlay", WebGLUniformLocation | null>;
  private readonly vao: WebGLVertexArrayObject;
  private readonly vbo: WebGLBuffer;
  private capacity = 0;
  private scratch = new Float32Array(1 << 15);
  private readonly textures = new Map<string, WebGLTexture>();
  /** Texture keys whose image file was not found (shown in the debug overlay). */
  readonly missing = new Set<string>();

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.program = compileProgram(gl, VS, FS);
    this.u = uniforms(gl, this.program, ["uViewProj", "uModel", "uTex", "uFogColor", "uFog", "uBrightness", "uTint", "uOverlay"] as const);
    this.vbo = gl.createBuffer()!;
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    const stride = ENTITY_FLOATS * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 20);
    gl.bindVertexArray(null);
  }

  private upload(w: number, h: number, data: ArrayBufferView | TexImageSource): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    if (ArrayBuffer.isView(data)) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data as Uint8Array);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, data as TexImageSource);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  /** Texture from raw 16x16 (or w×h) RGBA pixels, cached by key (items, held blocks). */
  pixelTexture(key: string, w: number, h: number, pixels: () => Uint8ClampedArray): WebGLTexture {
    let t = this.textures.get(key);
    if (!t) {
      t = this.upload(w, h, new Uint8Array(pixels().buffer.slice(0)));
      this.textures.set(key, t);
    }
    return t;
  }

  /**
   * Entity texture by path (under /textures/entity/), loaded once. Until the image arrives (or
   * if it does not exist) a speckled texture in the fallback colour is used.
   */
  entityTexture(path: string | null, color: [number, number, number], load: (path: string) => Promise<ImageBitmap | null>): WebGLTexture {
    const key = path ? `entity:${path}` : `color:${color.join(",")}`;
    let t = this.textures.get(key);
    if (t) return t;
    t = this.upload(16, 16, fallbackPixels(color));
    this.textures.set(key, t);
    if (path) {
      load(path)
        .then((img) => {
          if (!img) {
            this.missing.add(path);
            return;
          }
          const gl = this.gl;
          gl.bindTexture(gl.TEXTURE_2D, t!);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
          img.close();
        })
        .catch(() => this.missing.add(path));
    }
    return t;
  }

  /** Texture from an image URL (paintings...), loaded once; a colour fallback until then or if missing. */
  imageTexture(key: string, url: string, load: (url: string) => Promise<ImageBitmap | null>, color: [number, number, number]): WebGLTexture {
    let t = this.textures.get(key);
    if (t) return t;
    t = this.upload(16, 16, fallbackPixels(color));
    this.textures.set(key, t);
    load(url)
      .then((img) => {
        if (!img) return void this.missing.add(url);
        const gl = this.gl;
        gl.bindTexture(gl.TEXTURE_2D, t!);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
        img.close();
      })
      .catch(() => this.missing.add(url));
    return t;
  }

  /** Texture from a canvas, re-uploaded when `version` changes (sign text). */
  canvasTexture(key: string, version: string, draw: () => HTMLCanvasElement | OffscreenCanvas): WebGLTexture {
    let t = this.textures.get(key);
    if (t && this.canvasVersions.get(key) === version) return t;
    const canvas = draw();
    const gl = this.gl;
    if (!t) {
      t = this.upload(canvas.width, canvas.height, canvas as TexImageSource);
      this.textures.set(key, t);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas as TexImageSource);
    }
    this.canvasVersions.set(key, version);
    return t;
  }
  private readonly canvasVersions = new Map<string, string>();

  private ensure(floats: number): void {
    if (floats <= this.capacity) return;
    const gl = this.gl;
    this.capacity = Math.max(floats, this.capacity * 2, 1 << 15);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.capacity * 4, gl.DYNAMIC_DRAW);
  }

  /** World pass: call after the opaque world, with the same view-projection. Returns draw calls. */
  draw(vp: Float32Array, list: readonly EntityDraw[], fog: { color: [number, number, number]; start: number; end: number }, brightness: number, opts: { blend?: boolean } = {}): number {
    if (!list.length) return 0;
    const gl = this.gl;
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.u.uViewProj, false, vp);
    gl.uniform1i(this.u.uTex, 0);
    gl.uniform3f(this.u.uFogColor, fog.color[0], fog.color[1], fog.color[2]);
    gl.uniform2f(this.u.uFog, fog.start, fog.end);
    gl.uniform1f(this.u.uBrightness, brightness);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(this.vao);
    gl.disable(gl.CULL_FACE);
    if (opts.blend) {
      // Translucent pass (smoke): alpha blending, depth tested but not written.
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
    } else gl.disable(gl.BLEND);
    // One upload per pass (ImmediatelyFast-style batching): all vertices are packed into a scratch
    // array first; per-draw bufferSubData calls were a large part of the entity cost.
    let total = 0;
    for (const d of list) total += d.vertices.length;
    this.ensure(total);
    if (this.scratch.length < total) this.scratch = new Float32Array(Math.max(total, this.scratch.length * 2));
    let offset = 0;
    for (const d of list) {
      this.scratch.set(d.vertices, offset);
      offset += d.vertices.length;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.scratch, 0, total);
    offset = 0;
    // Redundant state changes skipped (most draws share a texture, tint and overlay).
    let tex: WebGLTexture | null = null;
    let tint = "", over = "";
    for (const d of list) {
      gl.uniformMatrix4fv(this.u.uModel, false, modelMatrix(d));
      const t = d.tint ?? WHITE;
      const tk = `${t[0]},${t[1]},${t[2]},${t[3]}`;
      if (tk !== tint) {
        gl.uniform4f(this.u.uTint, t[0], t[1], t[2], t[3]);
        tint = tk;
      }
      const o = d.overlay ?? NONE;
      const ok = `${o[0]},${o[1]},${o[2]},${o[3]}`;
      if (ok !== over) {
        gl.uniform4f(this.u.uOverlay, o[0], o[1], o[2], o[3]);
        over = ok;
      }
      if (d.texture !== tex) {
        gl.bindTexture(gl.TEXTURE_2D, d.texture);
        tex = d.texture;
      }
      gl.drawArrays(gl.TRIANGLES, offset / ENTITY_FLOATS, d.vertices.length / ENTITY_FLOATS);
      offset += d.vertices.length;
    }
    gl.enable(gl.CULL_FACE);
    if (opts.blend) {
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    gl.bindVertexArray(null);
    return list.length;
  }

  /** First-person pass: clears depth and draws in view space with its own 70° projection. */
  drawFirstPerson(list: readonly EntityDraw[], aspect: number, brightness: number, view?: Float32Array): void {
    if (!list.length) return;
    const gl = this.gl;
    gl.clear(gl.DEPTH_BUFFER_BIT);
    let proj = perspective((70 * Math.PI) / 180, aspect, 0.01, 10);
    if (view) proj = multiplyMat(proj, view);
    this.draw(proj, list, { color: [0, 0, 0], start: 1000, end: 1001 }, brightness);
  }
}

/** Speckled 16x16 texture in a colour, so untextured models still read as shapes. */
export function fallbackPixels(color: [number, number, number]): Uint8Array {
  const px = new Uint8Array(16 * 16 * 4);
  let seed = color[0] * 31 + color[1] * 7 + color[2];
  for (let i = 0; i < 256; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const k = 0.85 + ((seed >> 16) % 30) / 100;
    px[i * 4] = Math.min(255, color[0] * k);
    px[i * 4 + 1] = Math.min(255, color[1] * k);
    px[i * 4 + 2] = Math.min(255, color[2] * k);
    px[i * 4 + 3] = 255;
  }
  return px;
}

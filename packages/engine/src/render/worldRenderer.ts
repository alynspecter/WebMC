import { MIN_Y, sectionKey } from "../core/coords";
import type { SectionMesh } from "../mesh/mesher";
import { WORDS_PER_QUAD, WORDS_PER_VERTEX } from "../mesh/mesher";
import { RangeAllocator, type Allocation } from "./allocator";
import { BLOCK_FS, BLOCK_VS, LINE_FS, LINE_VS, compileProgram, uniforms } from "./gl";
import { Frustum, multiply, perspective, viewRotation } from "./math";
import { SectionOcclusion, VIS_ALL } from "./occlusion";
import { missingTexture, TEX_SIZE } from "../assets/missingTexture";
import type { AABB } from "../physics/aabb";

const BYTES_PER_QUAD = WORDS_PER_QUAD * 4;
/**
 * Geometry lives in fixed-size pages (one vertex buffer each), like Sodium's render regions and
 * DivineVoxel's buffer pages, instead of one growing arena. Measured on ANGLE/D3D11 (integrated
 * AMD): a buffer that has gone idle is moved to fast GPU storage, and the next write re-copies the
 * whole buffer. With one 160 MB arena every mesh upload cost ~10 ms of GPU time (frames 5 -> 16 ms
 * while chunks loaded); a page is 2.6 MB, so an upload re-copies only that page.
 */
const PAGE_QUADS = 1 << 15;
/** Largest single allocation (a section's opaque or translucent quads); the shared index buffer covers it. */
const MAX_ALLOC_QUADS = 1 << 16;

interface Page {
  vbo: WebGLBuffer;
  vao: WebGLVertexArrayObject;
  alloc: RangeAllocator;
}

type PagedAllocation = Allocation & { page: number };
const OVERLAY_BOXES = 12;

export interface Camera {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  fovDeg: number;
  /** Extra view-space transform applied after the camera rotation (view bobbing, hurt tilt). */
  view?: Float32Array;
}

export interface RenderSettings {
  renderDistanceChunks: number;
  skyColor: [number, number, number];
  brightness: number;
}

export interface RenderStats {
  sections: number;
  drawnSections: number;
  culledSections: number;
  drawCalls: number;
  quadsDrawn: number;
  arenaQuads: number;
  arenaUsed: number;
  textureLayers: number;
  maxTextureLayers: number;
  gpuMs: number;
  /** Sections in the frustum but hidden behind terrain (occlusion culling). */
  occludedSections: number;
  /** Geometry pages in use. */
  pages: number;
}

interface SectionEntry {
  cx: number;
  sy: number;
  cz: number;
  opaque: PagedAllocation | null;
  translucent: PagedAllocation | null;
  /** CPU copy of the translucent quads and their centres (section-relative), for depth sorting. */
  transData: Uint32Array | null;
  transCenters: Float32Array | null;
  /** Camera block the translucent quads were last sorted for ("" = never). */
  sortedFor: string;
}

/** Centre of each packed quad (section-relative blocks), from its 4 vertices. */
function quadCenters(data: Uint32Array, quads: number): Float32Array {
  const out = new Float32Array(quads * 3);
  for (let q = 0; q < quads; q++) {
    let x = 0, y = 0, z = 0;
    for (let k = 0; k < 4; k++) {
      const o = (q * 4 + k) * WORDS_PER_VERTEX;
      x += (data[o] & 0xffff) - 256;
      y += (data[o] >>> 16) - 256;
      z += (data[o + 1] & 0xffff) - 256;
    }
    out[q * 3] = x / 1024;
    out[q * 3 + 1] = y / 1024;
    out[q * 3 + 2] = z / 1024;
  }
  return out;
}

/**
 * WebGL2 world renderer. All section meshes live in one vertex arena; every quad k uses indices
 * 4k..4k+3 from a single static index buffer, so a section is drawn with one drawElements call
 * using an offset — no per-section buffers or VAO switches.
 */
export class WorldRenderer {
  readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly u: Record<"uViewProj" | "uOrigin" | "uTex" | "uFogColor" | "uFog" | "uAlphaCutoff" | "uBrightness", WebGLUniformLocation | null>;
  private readonly lineProgram: WebGLProgram;
  private readonly lu: Record<"uViewProj" | "uColor", WebGLUniformLocation | null>;
  private readonly ibo: WebGLBuffer;
  private readonly pages: Array<Page | null> = [];
  private readonly sections = new Map<number, SectionEntry>();
  private readonly texture: WebGLTexture;
  private readonly layerOf = new Map<string, number>();
  private readonly crackBase: number;
  readonly textureLayers: number;
  readonly maxTextureLayers: number;
  private readonly frustum = new Frustum();
  private readonly overlayVao: WebGLVertexArrayObject;
  private readonly overlayVbo: WebGLBuffer;
  private readonly lineVao: WebGLVertexArrayObject;
  private readonly lineVbo: WebGLBuffer;
  private lastStats: RenderStats | null = null;
  /** Cave culling; `occlusion.enabled = false` draws everything in the frustum. */
  readonly occlusion = new SectionOcclusion();
  private frameCam = { x: 0, y: 0, z: 0 };

  constructor(
    readonly canvas: HTMLCanvasElement,
    textureNames: readonly string[],
    /** Imported texture-pack pixels (16x16 RGBA) by texture name. */
    overrides?: ReadonlyMap<string, Uint8ClampedArray>,
    /** Pixels for textures that were not imported (default: the missing texture). */
    fallback: (name: string) => Uint8ClampedArray = missingTexture,
    /** Breaking stage pixels when destroy_stage_N was not imported (default: fully transparent). */
    crackFallback: (stage: number) => Uint8ClampedArray = () => new Uint8ClampedArray(TEX_SIZE * TEX_SIZE * 4),
  ) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL2 is not available in this browser");
    this.gl = gl;
    this.program = compileProgram(gl, BLOCK_VS, BLOCK_FS);
    this.u = uniforms(gl, this.program, ["uViewProj", "uOrigin", "uTex", "uFogColor", "uFog", "uAlphaCutoff", "uBrightness"] as const);
    this.lineProgram = compileProgram(gl, LINE_VS, LINE_FS);
    this.lu = uniforms(gl, this.lineProgram, ["uViewProj", "uColor"] as const);

    // Texture array: block textures, then 10 crack stages.
    this.maxTextureLayers = gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS) as number;
    const names = [...textureNames];
    const needed = names.length + 10;
    if (needed > this.maxTextureLayers) {
      throw new Error(`This GPU supports ${this.maxTextureLayers} texture array layers; ${needed} are needed. (Texture atlasing fallback is not implemented yet.)`);
    }
    this.textureLayers = needed;
    this.crackBase = names.length;
    const pixels = new Uint8Array(TEX_SIZE * TEX_SIZE * 4 * needed);
    names.forEach((n, i) => {
      this.layerOf.set(n, i);
      pixels.set(overrides?.get(n) ?? fallback(n), i * TEX_SIZE * TEX_SIZE * 4);
    });
    // Breaking stages: the imported destroy_stage_N textures.
    for (let s = 0; s < 10; s++) pixels.set(overrides?.get(`destroy_stage_${s}`) ?? crackFallback(s), (this.crackBase + s) * TEX_SIZE * TEX_SIZE * 4);
    this.texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, TEX_SIZE, TEX_SIZE, needed, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAX_LEVEL, 4);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);

    // Geometry pages share one index buffer (quad k uses vertices 4k..4k+3).
    this.ibo = this.buildIndexBuffer(MAX_ALLOC_QUADS);

    // Small dynamic buffer for the crack overlay (6 quads per outline box).
    this.overlayVbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.overlayVbo);
    gl.bufferData(gl.ARRAY_BUFFER, OVERLAY_BOXES * 6 * BYTES_PER_QUAD, gl.DYNAMIC_DRAW);
    this.overlayVao = this.makeVao(this.overlayVbo, this.ibo);

    this.lineVbo = gl.createBuffer()!;
    this.lineVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.bindVertexArray(null);
  }

  private animations: Array<{ layer: number; mips: Uint8Array[][]; sequence: number[]; frametime: number; shown: number }> = [];

  /**
   * Animated textures (water, lava, fire, campfire, ...): frames as 16x16 RGBA. Mip levels are
   * built once per frame on the CPU so only the animated layer is touched each update.
   */
  setAnimations(list: Array<{ name: string; frames: ArrayLike<number>[]; sequence: number[]; frametime: number }>): void {
    this.animations = [];
    for (const a of list) {
      const layer = this.layerOf.get(a.name);
      if (layer === undefined || !a.frames.length) continue;
      const mips = a.frames.map((f) => {
        const levels: Uint8Array[] = [Uint8Array.from(f as ArrayLike<number>)];
        for (let size = TEX_SIZE / 2; size >= 1; size /= 2) {
          const prev = levels[levels.length - 1], ps = size * 2, out = new Uint8Array(size * size * 4);
          for (let y = 0; y < size; y++)
            for (let x = 0; x < size; x++)
              for (let c = 0; c < 4; c++) {
                const i = (yy: number, xx: number) => ((y * 2 + yy) * ps + (x * 2 + xx)) * 4 + c;
                out[(y * size + x) * 4 + c] = (prev[i(0, 0)] + prev[i(0, 1)] + prev[i(1, 0)] + prev[i(1, 1)]) >> 2;
              }
          levels.push(out);
        }
        return levels;
      });
      this.animations.push({ layer, mips, sequence: a.sequence.length ? a.sequence : a.frames.map((_, i) => i), frametime: Math.max(1, a.frametime), shown: -1 });
    }
  }

  /** Advance animated textures to game tick `tick` (20 per second). */
  tickAnimations(tick: number): void {
    if (!this.animations.length) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
    for (const a of this.animations) {
      const frame = a.sequence[Math.floor(tick / a.frametime) % a.sequence.length];
      if (frame === a.shown) continue;
      a.shown = frame;
      a.mips[frame]?.forEach((px, level) => {
        const size = TEX_SIZE >> level;
        if (level <= 4) gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, a.layer, size, size, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      });
    }
  }

  textureLayer(name: string): number {
    return this.layerOf.get(name) ?? 0;
  }

  private buildIndexBuffer(quads: number): WebGLBuffer {
    const gl = this.gl;
    const idx = new Uint32Array(quads * 6);
    for (let q = 0, v = 0, i = 0; q < quads; q++, v += 4) {
      idx[i++] = v; idx[i++] = v + 1; idx[i++] = v + 2;
      idx[i++] = v; idx[i++] = v + 2; idx[i++] = v + 3;
    }
    const b = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    return b;
  }

  private makeVao(vbo: WebGLBuffer, ibo: WebGLBuffer): WebGLVertexArrayObject {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(0);
    const stride = WORDS_PER_VERTEX * 4;
    gl.vertexAttribIPointer(0, 4, gl.UNSIGNED_SHORT, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribIPointer(1, 2, gl.UNSIGNED_SHORT, stride, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribIPointer(2, 1, gl.UNSIGNED_INT, stride, 12);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribIPointer(3, 1, gl.UNSIGNED_INT, stride, 16);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bindVertexArray(null);
    return vao;
  }

  /** A new page of `quads` quads (normally PAGE_QUADS). */
  private addPage(quads: number): number {
    const gl = this.gl;
    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, quads * BYTES_PER_QUAD, gl.DYNAMIC_DRAW);
    const page: Page = { vbo, vao: this.makeVao(vbo, this.ibo), alloc: new RangeAllocator(quads) };
    let i = this.pages.indexOf(null);
    if (i < 0) i = this.pages.push(page) - 1;
    else this.pages[i] = page;
    return i;
  }

  private release(a: PagedAllocation): void {
    const page = this.pages[a.page];
    if (!page) return;
    page.alloc.release(a);
    // Free empty pages, keeping one spare so a section moving between pages does not churn.
    if (page.alloc.used === 0 && this.pages.filter((p) => p && p.alloc.used === 0).length > 1) {
      this.gl.deleteVertexArray(page.vao);
      this.gl.deleteBuffer(page.vbo);
      this.pages[a.page] = null;
    }
  }

  private sortTranslucent(e: SectionEntry, ox: number, oy: number, oz: number): void {
    const c = e.transCenters!, src = e.transData!;
    const n = c.length / 3;
    const order = new Uint32Array(n);
    const dist = new Float32Array(n);
    for (let q = 0; q < n; q++) {
      order[q] = q;
      const x = ox + c[q * 3], y = oy + c[q * 3 + 1], z = oz + c[q * 3 + 2];
      dist[q] = x * x + y * y + z * z;
    }
    order.sort((a, b) => dist[b] - dist[a]);
    const out = new Uint32Array(src.length);
    for (let i = 0; i < n; i++) out.set(src.subarray(order[i] * WORDS_PER_QUAD, order[i] * WORDS_PER_QUAD + WORDS_PER_QUAD), i * WORDS_PER_QUAD);
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pages[e.translucent!.page]!.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, e.translucent!.start * BYTES_PER_QUAD, out);
  }

  private upload(data: Uint32Array, quads: number): PagedAllocation | null {
    if (quads === 0) return null;
    if (quads > MAX_ALLOC_QUADS) quads = MAX_ALLOC_QUADS; // cannot happen for a 16^3 section; never overrun
    let a: Allocation | null = null;
    let page = -1;
    for (let i = 0; i < this.pages.length && !a; i++) {
      const p = this.pages[i];
      if (p && (a = p.alloc.alloc(quads))) page = i;
    }
    if (!a) {
      page = this.addPage(Math.max(PAGE_QUADS, quads));
      a = this.pages[page]!.alloc.alloc(quads)!;
    }
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pages[page]!.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, a.start * BYTES_PER_QUAD, data, 0, quads * WORDS_PER_QUAD);
    return { ...a, page };
  }

  /** Replace (or remove, if empty) the mesh of one section. */
  setSection(cx: number, sy: number, cz: number, mesh: SectionMesh | null, visibility?: Uint8Array): void {
    const key = sectionKey(cx, sy, cz);
    this.removeByKey(key);
    this.occlusion.set(cx, sy, cz, mesh?.visibility ?? visibility ?? VIS_ALL);
    if (!mesh || mesh.opaqueQuads + mesh.translucentQuads === 0) return;
    this.sections.set(key, {
      cx,
      sy,
      cz,
      opaque: this.upload(mesh.opaque, mesh.opaqueQuads),
      translucent: this.upload(mesh.translucent, mesh.translucentQuads),
      transData: mesh.translucentQuads > 1 ? mesh.translucent.slice(0, mesh.translucentQuads * WORDS_PER_QUAD) : null,
      transCenters: mesh.translucentQuads > 1 ? quadCenters(mesh.translucent, mesh.translucentQuads) : null,
      sortedFor: "",
    });
  }

  private removeByKey(key: number): void {
    const e = this.sections.get(key);
    if (!e) return;
    if (e.opaque) this.release(e.opaque);
    if (e.translucent) this.release(e.translucent);
    this.sections.delete(key);
  }

  removeColumn(cx: number, cz: number): void {
    for (let sy = 0; sy < 24; sy++) this.removeByKey(sectionKey(cx, sy, cz));
    this.occlusion.removeColumn(cx, cz);
  }

  /**
   * Entity culling (as Sodium does): a box in world coordinates is drawn only if it is in the
   * frustum of the frame being rendered and in a section the occlusion walk reached.
   */
  boxVisible(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
    const c = this.frameCam;
    if (!this.frustum.intersectsBox(x0 - c.x, y0 - c.y, z0 - c.z, x1 - c.x, y1 - c.y, z1 - c.z)) return false;
    const sx0 = Math.floor(x0) >> 4, sx1 = Math.floor(x1) >> 4, sz0 = Math.floor(z0) >> 4, sz1 = Math.floor(z1) >> 4;
    const sy0 = (Math.floor(y0) - MIN_Y) >> 4, sy1 = (Math.floor(y1) - MIN_Y) >> 4;
    for (let sx = sx0; sx <= sx1; sx++) for (let sz = sz0; sz <= sz1; sz++) for (let sy = sy0; sy <= sy1; sy++) if (this.occlusion.isReachable(sx, sy, sz)) return true;
    return false;
  }

  clear(): void {
    this.occlusion.clear();
    for (const key of [...this.sections.keys()]) this.removeByKey(key);
  }

  /**
   * Fraction of the device's pixels rendered (1 = native). Lower values cut the per-pixel GPU
   * work, which dominates on integrated GPUs and high-DPI screens; the canvas is scaled up.
   */
  renderScale = 1;

  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2) * this.renderScale;
    const w = Math.floor(this.canvas.clientWidth * dpr);
    const h = Math.floor(this.canvas.clientHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  render(
    cam: Camera,
    settings: RenderSettings,
    overlay?: { x: number; y: number; z: number; boxes: readonly AABB[]; crackStage: number } | null,
    /** Extra opaque pass (entities) with the same view-projection and fog; returns draw calls. */
    afterOpaque?: (vp: Float32Array, fog: { color: [number, number, number]; start: number; end: number }) => number,
    /** Translucent extras (smoke) after the translucent world, so ice and water don't cover them. */
    afterTranslucent?: (vp: Float32Array, fog: { color: [number, number, number]; start: number; end: number }) => number,
  ): RenderStats {
    const t0 = performance.now();
    const gl = this.gl;
    this.resize();
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    const [sr, sg, sb] = settings.skyColor;
    gl.clearColor(sr, sg, sb, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);

    const far = (settings.renderDistanceChunks + 2) * 16 * 1.5;
    const proj = perspective((cam.fovDeg * Math.PI) / 180, this.canvas.width / Math.max(1, this.canvas.height), 0.05, far);
    const vp = multiply(cam.view ? multiply(proj, cam.view) : proj, viewRotation(cam.yaw, cam.pitch));
    this.frustum.update(vp);
    this.frameCam = { x: cam.x, y: cam.y, z: cam.z };
    this.occlusion.update(Math.floor(cam.x) >> 4, (Math.floor(cam.y) - MIN_Y) >> 4, Math.floor(cam.z) >> 4, settings.renderDistanceChunks + 1);
    const fogEnd = settings.renderDistanceChunks * 16;

    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.u.uViewProj, false, vp);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
    gl.uniform1i(this.u.uTex, 0);
    gl.uniform3f(this.u.uFogColor, sr, sg, sb);
    gl.uniform2f(this.u.uFog, fogEnd * 0.75, fogEnd);
    gl.uniform1f(this.u.uBrightness, settings.brightness);
    // The bound page changes only when the next section lives in another one.
    let boundPage = -1;
    const bindPage = (i: number) => {
      if (i === boundPage) return;
      gl.bindVertexArray(this.pages[i]!.vao);
      boundPage = i;
    };

    const visible: Array<[SectionEntry, number, number, number, number]> = [];
    let culled = 0;
    let occluded = 0;
    const maxDist = (settings.renderDistanceChunks + 1) * 16;
    for (const e of this.sections.values()) {
      const ox = e.cx * 16 - cam.x;
      const oy = MIN_Y + e.sy * 16 - cam.y;
      const oz = e.cz * 16 - cam.z;
      if (Math.abs(ox + 8) > maxDist + 8 || Math.abs(oz + 8) > maxDist + 8 || !this.frustum.intersectsBox(ox, oy, oz, ox + 16, oy + 16, oz + 16)) {
        culled++;
        continue;
      }
      if (!this.occlusion.isReachable(e.cx, e.sy, e.cz)) {
        occluded++;
        continue;
      }
      visible.push([e, ox, oy, oz, (ox + 8) ** 2 + (oy + 8) ** 2 + (oz + 8) ** 2]);
    }

    let drawCalls = 0;
    let quads = 0;
    // Opaque + cutout, front to back (helps early depth rejection).
    visible.sort((a, b) => a[4] - b[4]);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.uniform1f(this.u.uAlphaCutoff, 0.5);
    for (const [e, ox, oy, oz] of visible) {
      if (!e.opaque) continue;
      bindPage(e.opaque.page);
      gl.uniform3f(this.u.uOrigin, ox, oy, oz);
      gl.drawElements(gl.TRIANGLES, e.opaque.size * 6, gl.UNSIGNED_INT, e.opaque.start * 24);
      drawCalls++;
      quads += e.opaque.size;
    }
    if (afterOpaque) {
      drawCalls += afterOpaque(vp, { color: [sr, sg, sb], start: fogEnd * 0.75, end: fogEnd });
      gl.useProgram(this.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
      boundPage = -1;
    }
    // Translucent faces of nearby sections sorted back to front (vanilla re-sorts translucent
    // geometry when the camera moves): water under ice, ice in front of water, etc. At most a few
    // sections per frame; far sections keep their order.
    const camKey = `${Math.floor(cam.x)},${Math.floor(cam.y)},${Math.floor(cam.z)}`;
    let sorts = 0;
    for (const [e, ox, oy, oz, d2] of visible) {
      if (sorts >= 6) break;
      if (!e.translucent || !e.transData || !e.transCenters || e.sortedFor === camKey || d2 > 48 * 48) continue;
      this.sortTranslucent(e, ox, oy, oz);
      e.sortedFor = camKey;
      sorts++;
    }
    // Translucent, back to front.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.uniform1f(this.u.uAlphaCutoff, 0.01);
    for (let i = visible.length - 1; i >= 0; i--) {
      const [e, ox, oy, oz] = visible[i];
      if (!e.translucent) continue;
      bindPage(e.translucent.page);
      gl.uniform3f(this.u.uOrigin, ox, oy, oz);
      gl.drawElements(gl.TRIANGLES, e.translucent.size * 6, gl.UNSIGNED_INT, e.translucent.start * 24);
      drawCalls++;
      quads += e.translucent.size;
    }
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    if (afterTranslucent) {
      drawCalls += afterTranslucent(vp, { color: [sr, sg, sb], start: fogEnd * 0.75, end: fogEnd });
      gl.useProgram(this.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
      boundPage = -1;
    }

    if (overlay) drawCalls += this.drawOverlay(vp, cam, overlay);
    gl.bindVertexArray(null);

    this.lastStats = {
      sections: this.sections.size,
      drawnSections: visible.length,
      culledSections: culled,
      drawCalls,
      quadsDrawn: quads,
      arenaQuads: this.pages.reduce((n, p) => n + (p?.alloc.capacity ?? 0), 0),
      arenaUsed: this.pages.reduce((n, p) => n + (p?.alloc.used ?? 0), 0),
      pages: this.pages.filter((p) => p).length,
      textureLayers: this.textureLayers,
      maxTextureLayers: this.maxTextureLayers,
      gpuMs: performance.now() - t0,
      occludedSections: occluded,
    };
    return this.lastStats;
  }

  /** Block outline (lines) plus the breaking-crack overlay. */
  private drawOverlay(vp: Float32Array, cam: Camera, o: { x: number; y: number; z: number; boxes: readonly AABB[]; crackStage: number }): number {
    const gl = this.gl;
    let calls = 0;
    const bx = o.x - cam.x, by = o.y - cam.y, bz = o.z - cam.z;
    if (o.crackStage >= 0 && o.crackStage <= 9) {
      // Crack faces on each outline box of the block (non-full blocks crack only where they are),
      // positions and texture coordinates in 1/16 units relative to the block.
      const boxes = (o.boxes.length ? o.boxes : [{ minX: 0, minY: 0, minZ: 0, maxX: 1, maxY: 1, maxZ: 1 }]).slice(0, OVERLAY_BOXES);
      const words = new Uint32Array(boxes.length * 6 * WORDS_PER_QUAD);
      const layer = this.crackBase + o.crackStage;
      let w = 0;
      for (const bb of boxes) {
        const X0 = Math.round(bb.minX * 16), Y0 = Math.round(bb.minY * 16), Z0 = Math.round(bb.minZ * 16);
        const X1 = Math.round(Math.min(1, bb.maxX) * 16), Y1 = Math.round(Math.min(1, bb.maxY) * 16), Z1 = Math.round(Math.min(1, bb.maxZ) * 16);
        const faces: Array<Array<[number, number, number, number, number]>> = [
          [[X0, Y0, Z0, Z0, 16 - Y0], [X0, Y0, Z1, Z1, 16 - Y0], [X0, Y1, Z1, Z1, 16 - Y1], [X0, Y1, Z0, Z0, 16 - Y1]],
          [[X1, Y0, Z1, 16 - Z1, 16 - Y0], [X1, Y0, Z0, 16 - Z0, 16 - Y0], [X1, Y1, Z0, 16 - Z0, 16 - Y1], [X1, Y1, Z1, 16 - Z1, 16 - Y1]],
          [[X0, Y0, Z0, X0, Z0], [X1, Y0, Z0, X1, Z0], [X1, Y0, Z1, X1, Z1], [X0, Y0, Z1, X0, Z1]],
          [[X0, Y1, Z1, X0, Z1], [X1, Y1, Z1, X1, Z1], [X1, Y1, Z0, X1, Z0], [X0, Y1, Z0, X0, Z0]],
          [[X1, Y0, Z0, 16 - X1, 16 - Y0], [X0, Y0, Z0, 16 - X0, 16 - Y0], [X0, Y1, Z0, 16 - X0, 16 - Y1], [X1, Y1, Z0, 16 - X1, 16 - Y1]],
          [[X0, Y0, Z1, X0, 16 - Y0], [X1, Y0, Z1, X1, 16 - Y0], [X1, Y1, Z1, X1, 16 - Y1], [X0, Y1, Z1, X0, 16 - Y1]],
        ];
        // Same packing as the mesher: 1/256 block with a one-block bias, full light.
        for (const f of faces)
          for (const [x, y, z, u, v] of f) {
            words[w++] = ((x * 16 + 256) | ((y * 16 + 256) << 16)) >>> 0;
            words[w++] = ((z * 16 + 256) | (7 << 16) | (3 << 24)) >>> 0;
            words[w++] = ((u * 16) | ((v * 16) << 16)) >>> 0;
            words[w++] = (layer | (60 << 16)) >>> 0;
            words[w++] = 0;
          }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.overlayVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, words);
      gl.bindVertexArray(this.overlayVao);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.DST_COLOR, gl.SRC_COLOR);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(-1, -1);
      gl.depthMask(false);
      gl.uniform1f(this.u.uAlphaCutoff, 0.01);
      gl.uniform1f(this.u.uBrightness, 1);
      gl.uniform3f(this.u.uOrigin, bx, by, bz);
      gl.drawElements(gl.TRIANGLES, boxes.length * 36, gl.UNSIGNED_INT, 0);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      calls++;
    }
    const lines: number[] = [];
    const e = 0.002;
    for (const b of o.boxes) {
      const x0 = bx + b.minX - e, y0 = by + b.minY - e, z0 = bz + b.minZ - e;
      const x1 = bx + b.maxX + e, y1 = by + b.maxY + e, z1 = bz + b.maxZ + e;
      const c = [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
      for (const [a, d] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) lines.push(...c[a], ...c[d]);
    }
    if (lines.length) {
      gl.useProgram(this.lineProgram);
      gl.uniformMatrix4fv(this.lu.uViewProj, false, vp);
      gl.uniform4f(this.lu.uColor, 0, 0, 0, 0.6);
      gl.bindVertexArray(this.lineVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lineVbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lines), gl.STREAM_DRAW);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.LINES, 0, lines.length / 3);
      gl.disable(gl.BLEND);
      gl.useProgram(this.program);
      calls++;
    }
    return calls;
  }

  get stats(): RenderStats | null {
    return this.lastStats;
  }
}

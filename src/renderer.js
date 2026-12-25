import { VERT } from './shaders/common.js';
import { INGEST, FLOW, MOSH, ASCII_CELLS, BASE, EDGE } from './shaders/passes.js';
import { EFFECT_SHADERS } from './shaders/effects.js';
import { buildAtlas, GLYPH_COUNT, RAMP_COUNT } from './atlas.js';
import { applyH, centroid, invert3, mappingCorners, quadSize, quadTilt, squareToQuad } from './geometry.js';

const BLOCK = 16; // macrobloco do datamosh, em px da textura
const MAX_SOURCE = 1280;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('webgl2');
    this.gl = gl;
    this.motion = 1;
    this.lost = false;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => {
      this.lost = false;
      this.init();
      if (this.px) this.resize(canvas.width, canvas.height, this.px);
    });
    this.init();
  }

  init() {
    const gl = this.gl;
    gl.bindVertexArray(gl.createVertexArray());
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.programs = {
      ingest: this.program(INGEST),
      flow: this.program(FLOW),
      mosh: this.program(MOSH),
      cells: this.program(ASCII_CELLS.replace('__GLYPHS__', GLYPH_COUNT).replaceAll('__RAMP__', RAMP_COUNT)),
      base: this.program(BASE),
      edge: this.program(EDGE),
    };
    for (const [id, code] of Object.entries(EFFECT_SHADERS)) this.programs[`fx-${id}`] = this.program(code);
    this.video = this.texture(gl.LINEAR);
    this.atlas = this.texture(gl.NEAREST);
    this.targets = null;
    this.cur = 0;
    this.feedback = 0;
    this.moshActive = false;
    this.heldAt = -1;
    this.cellIndex = 0;
    this.cellsLive = false;
    this.ready = false;
  }

  program(fragment) {
    const gl = this.gl;
    const p = gl.createProgram();
    for (const [type, code] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, fragment]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, code);
      gl.compileShader(s);
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    // O estado é lido só no primeiro uso, para o driver compilar em paralelo.
    return { handle: p, uniforms: null };
  }

  use(name) {
    const gl = this.gl, prog = this.programs[name];
    if (!prog.uniforms) {
      if (!gl.getProgramParameter(prog.handle, gl.LINK_STATUS) && !gl.isContextLost()) {
        const logs = gl.getAttachedShaders(prog.handle).map((s) => gl.getShaderInfoLog(s)).join('\n');
        throw new Error(`Shader ${name}: ${logs || gl.getProgramInfoLog(prog.handle)}`);
      }
      prog.uniforms = {};
      const n = gl.getProgramParameter(prog.handle, gl.ACTIVE_UNIFORMS) ?? 0;
      for (let i = 0; i < n; i++) {
        const { name: key } = gl.getActiveUniform(prog.handle, i);
        prog.uniforms[key.replace('[0]', '')] = gl.getUniformLocation(prog.handle, key);
      }
    }
    gl.useProgram(prog.handle);
    return prog.uniforms;
  }

  texture(filter, w = 0, h = 0, levels = 1) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    if (w) gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
    return t;
  }

  target(filter, w, h, levels = 1) {
    const gl = this.gl, tex = this.texture(filter, w, h, levels), fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo, w, h };
  }

  bind(uniform, unit, tex) {
    if (uniform === undefined) return;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(uniform, unit);
  }

  /** w e h em pixels reais; px = pixels reais por pixel de design. */
  resize(w, h, px) {
    if (this.canvas.width === w && this.canvas.height === h && this.px === px && this.targets) return;
    const gl = this.gl;
    this.canvas.width = w;
    this.canvas.height = h;
    this.px = px;
    if (this.targets) {
      for (const t of Object.values(this.targets).flat()) { gl.deleteFramebuffer(t.fbo); gl.deleteTexture(t.tex); }
    }
    const k = Math.min(1, MAX_SOURCE / Math.max(w, h));
    const sw = Math.max(2, Math.round(w * k)), sh = Math.max(2, Math.round(h * k));
    const levels = Math.floor(Math.log2(Math.max(sw, sh))) + 1;
    this.cell = [Math.max(6, Math.round(7.4 * px)), Math.max(10, Math.round(12.6 * px))];
    const [cw, ch] = this.cell;
    this.targets = {
      src: [0, 1].map(() => this.target(gl.LINEAR, sw, sh, levels)),
      held: this.target(gl.LINEAR, sw, sh),
      mosh: [0, 1].map(() => this.target(gl.LINEAR, sw, sh)),
      flow: this.target(gl.NEAREST, Math.ceil(sw / BLOCK), Math.ceil(sh / BLOCK)),
      cells: [0, 1].map(() => this.target(gl.NEAREST, Math.ceil(w / cw), Math.ceil(h / ch))),
    };
    this.rebuildAtlas();
    this.cellsLive = false;
    this.moshActive = false;
    this.heldAt = -1;
    this.ready = false;
  }

  /** Chamado de novo quando a fonte termina de carregar. */
  rebuildAtlas() {
    if (!this.cell) return;
    const gl = this.gl;
    this.shapes = buildAtlas(...this.cell);
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.shapes.canvas);
  }

  draw(target) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.fbo ?? null);
    gl.viewport(0, 0, target?.w ?? this.canvas.width, target?.h ?? this.canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Recebe um quadro novo da câmera ou da demonstração. */
  ingest(source, transform) {
    if (this.lost) return;
    const gl = this.gl;
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    this.cur ^= 1;
    const u = this.use('ingest'), out = this.targets.src[this.cur];
    this.bind(u.uVideo, 0, this.video);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.uniform2f(u.uOut, out.w, out.h);
    gl.uniform2fv(u.uScale, transform.scale);
    gl.uniform2fv(u.uOffset, transform.offset);
    this.draw(out);
    gl.bindTexture(gl.TEXTURE_2D, out.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.freshFrame = true;
    this.ready = true;
  }

  prepare(id, time) {
    const gl = this.gl, t = this.targets, src = t.src[this.cur], prev = t.src[this.cur ^ 1];
    if (id === 'ascii') {
      const u = this.use('cells');
      this.bind(u.uSrc, 0, src.tex);
      gl.uniform2f(u.uRes, this.canvas.width, this.canvas.height);
      gl.uniform2fv(u.uCell, this.cell);
      gl.uniform1f(u.uTime, time);
      gl.uniform1f(u.uMotion, this.motion);
      gl.uniform3fv(u.uShapeA, this.shapes.shapeA);
      gl.uniform3fv(u.uShapeB, this.shapes.shapeB);
      gl.uniform1iv(u.uRamp, this.shapes.ramp);
      this.bind(u.uPrevCells, 1, t.cells[this.cellIndex].tex);
      gl.uniform1i(u.uKeep, this.cellsLive ? 1 : 0);
      this.cellIndex ^= 1;
      this.draw(t.cells[this.cellIndex]);
      this.cellsLive = true;
    } else if (id === 'glitch') {
      if (this.heldAt < 0 || Math.abs(time - this.heldAt) > 0.7) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src.fbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.held.fbo);
        gl.blitFramebuffer(0, 0, src.w, src.h, 0, 0, src.w, src.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        this.heldAt = time;
      }
    } else if (id === 'mosh') {
      if (this.moshActive && !this.freshFrame) return;
      let u = this.use('flow');
      this.bind(u.uSrc, 0, src.tex);
      this.bind(u.uPrevSrc, 1, prev.tex);
      gl.uniform1f(u.uBlock, BLOCK);
      this.draw(t.flow);
      u = this.use('mosh');
      this.bind(u.uSrc, 0, src.tex);
      this.bind(u.uPrevSrc, 1, prev.tex);
      this.bind(u.uFlow, 2, t.flow.tex);
      this.bind(u.uFeedback, 3, t.mosh[this.feedback].tex);
      gl.uniform1f(u.uBlock, BLOCK);
      gl.uniform1f(u.uTime, time);
      gl.uniform1f(u.uMotion, this.motion);
      gl.uniform1i(u.uSeed, this.moshActive ? 0 : 1);
      this.feedback ^= 1;
      this.draw(t.mosh[this.feedback]);
      this.moshActive = true;
    }
  }

  common(name, frame, layer) {
    const gl = this.gl, u = this.use(name), t = this.targets;
    this.bind(u.uSrc, 0, t.src[this.cur].tex);
    const aux = { ascii: this.atlas, glitch: t.held.tex, mosh: t.mosh[this.feedback].tex, dither: t.src[this.cur ^ 1].tex }[layer?.id];
    if (aux) this.bind(u.uAux, 1, aux);
    this.bind(u.uAux2, 2, t.cells[this.cellIndex].tex);
    gl.uniform2f(u.uRes, this.canvas.width, this.canvas.height);
    gl.uniform1f(u.uPx, this.px);
    gl.uniform1f(u.uTime, frame.time);
    gl.uniform1f(u.uMotion, this.motion);
    gl.uniform1f(u.uAlpha, frame.alpha);
    gl.uniform1f(u.uReveal, layer?.reveal ?? 1);
    gl.uniform2fv(u.uQuad, frame.corners);
    gl.uniformMatrix3fv(u.uToLocal, true, frame.toLocal);
    gl.uniformMatrix3fv(u.uToView, true, frame.toView);
    gl.uniform2fv(u.uBox, frame.box);
    gl.uniform2fv(u.uTilt, frame.tilt);
    gl.uniform2fv(u.uCell, this.cell);
    gl.uniform3fv(u.uAccent, frame.accent);
  }

  /** Limita o desenho à área em volta da moldura. */
  scissor(quad, margin) {
    const gl = this.gl;
    const xs = quad.map((p) => p.x), ys = quad.map((p) => p.y);
    const x0 = Math.max(0, Math.floor(Math.min(...xs) - margin));
    const y0 = Math.max(0, Math.floor(this.canvas.height - Math.max(...ys) - margin));
    const x1 = Math.ceil(Math.max(...xs) + margin), y1 = Math.ceil(this.canvas.height - Math.min(...ys) + margin);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0));
  }

  /**
   * @param {{time:number, quad:{x:number,y:number}[]|null, presence:number,
   *   layers:{id:string, reveal:number}[], accent:number[]}} scene
   */
  render(scene) {
    if (this.lost || !this.ready) return;
    const gl = this.gl;
    const frame = this.frameUniforms(scene);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    const layers = frame.alpha > 0 ? scene.layers : [];
    if (!layers.some((l) => l.id === 'mosh')) this.moshActive = false;
    if (!layers.some((l) => l.id === 'ascii')) this.cellsLive = false;
    for (const layer of layers) this.prepare(layer.id, scene.time);
    this.freshFrame = false;

    this.common('base', frame);
    this.draw(null);
    if (!layers.length) return;

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.scissor(frame.quad, 2);
    for (const layer of layers) {
      this.common(`fx-${layer.id}`, frame, layer);
      this.draw(null);
    }
    this.scissor(frame.quad, 110 * this.px);
    this.common('edge', frame);
    this.draw(null);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
  }

  frameUniforms({ time, quad, presence, accent }) {
    const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const off = {
      time, accent, alpha: 0, corners: new Float32Array(8), toLocal: identity, toView: identity, box: [1, 1], tilt: [0, 0],
    };
    if (!quad || presence <= 0.001) return off;
    // Abre a partir do centro, passando um pouco do tamanho antes de assentar.
    const c = centroid(quad), t = presence - 1;
    const grow = this.motion < 1 ? 1 : 0.72 + 0.28 * (1 + 2.4 * t * t * t + 1.4 * t * t);
    const q = quad.map((p) => ({ x: c.x + (p.x - c.x) * grow, y: c.y + (p.y - c.y) * grow }));
    const map = mappingCorners(q);
    const toView = squareToQuad(map), toLocal = toView && invert3(toView);
    if (!toLocal || !Number.isFinite(applyH(toLocal, c.x, c.y).x)) return off;
    return {
      time, accent, quad: q, alpha: Math.min(1, presence * 1.6),
      corners: new Float32Array(q.flatMap((p) => [p.x, p.y])),
      toLocal, toView, box: quadSize(map), tilt: quadTilt(map),
    };
  }
}

// Transforma os pontos das mãos em: quadrilátero, dedos levantados e efeito.
import { orderQuad, polygonArea, smoothstep } from './geometry.js';

export const WRIST = 0;
export const THUMB_TIP = 4;
export const INDEX_TIP = 8;
export const INDEX = [5, 6, 7, 8];
/** Dedos que escolhem o efeito: médio, anelar e mínimo. */
export const PICKERS = [[9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];

const v = (a, b) => [b.x - a.x, b.y - a.y, (b.z ?? 0) - (a.z ?? 0)];
const len = (a) => Math.hypot(a[0], a[1], a[2]);

/**
 * Quanto o dedo está esticado, de 0 a 1. Usa os pontos 3D, então funciona com a
 * mão em qualquer direção: compara a reta base-ponta com o comprimento do dedo e
 * exige que ele continue a direção da palma em vez de dobrar sobre ela.
 */
export function fingerExtension(world, [mcp, pip, dip, tip], from = 0.55) {
  const bones = len(v(world[mcp], world[pip])) + len(v(world[pip], world[dip])) + len(v(world[dip], world[tip]));
  const reach = v(world[mcp], world[tip]);
  const palm = v(world[WRIST], world[mcp]);
  const reachLen = len(reach), palmLen = len(palm);
  if (bones < 1e-6 || reachLen < 1e-6 || palmLen < 1e-6) return 0;
  const along = (reach[0] * palm[0] + reach[1] * palm[1] + reach[2] * palm[2]) / (reachLen * palmLen);
  return smoothstep(from, 0.97, reachLen / bones) * smoothstep(-0.15, 0.45, along);
}

/** Filtro One Euro: firme com a mão parada, rápido quando ela se move. */
export class OneEuro {
  constructor(minCutoff = 1.6, beta = 7, dCutoff = 1.2) {
    Object.assign(this, { minCutoff, beta, dCutoff, x: null, dx: 0 });
  }
  static alpha(cutoff, dt) {
    const r = 2 * Math.PI * cutoff * dt;
    return r / (r + 1);
  }
  next(value, dt) {
    if (this.x === null) return (this.x = value);
    this.dx += OneEuro.alpha(this.dCutoff, dt) * ((value - this.x) / dt - this.dx);
    this.x += OneEuro.alpha(this.minCutoff + this.beta * Math.abs(this.dx), dt) * (value - this.x);
    return this.x;
  }
}

// Dedo relaxado fica meio curvo; só conta como levantado quando está quase reto.
const PICKER_FROM = 0.79;
const RAISE_AT = 0.62;
const LOWER_AT = 0.38;
const HOLD_MS = 260; // tolera quadros em que o modelo perde a mão

class HandSlot {
  constructor() { this.reset(); }
  reset() {
    this.seen = -Infinity;
    this.wrist = null;
    this.index = null;
    this.thumb = null;
    this.landmarks = null;
    this.filters = Array.from({ length: 4 }, () => new OneEuro());
    this.extension = [0, 0, 0];
    this.raised = [false, false, false];
    this.indexUp = 0;
    this.fresh = true;
  }
  update(hand, unit, now) {
    const dt = Math.min(0.1, Math.max(0.001, (now - this.seen) / 1000));
    const [ix, iy, tx, ty] = this.filters;
    const i = hand.view[INDEX_TIP], t = hand.view[THUMB_TIP];
    // O filtro trabalha em fração da altura, para reagir igual em qualquer tela.
    this.index = { x: ix.next(i.x / unit, dt) * unit, y: iy.next(i.y / unit, dt) * unit };
    this.thumb = { x: tx.next(t.x / unit, dt) * unit, y: ty.next(t.y / unit, dt) * unit };
    const k = this.fresh ? 1 : 1 - Math.exp(-dt / 0.045);
    PICKERS.forEach((joints, n) => {
      this.extension[n] += k * (fingerExtension(hand.world, joints, PICKER_FROM) - this.extension[n]);
      this.raised[n] = this.extension[n] > (this.raised[n] ? LOWER_AT : RAISE_AT);
    });
    this.indexUp += k * (fingerExtension(hand.world, INDEX) - this.indexUp);
    this.wrist = hand.view[WRIST];
    this.landmarks = hand.view;
    this.seen = now;
    this.fresh = false;
  }
}

export class FrameGesture {
  constructor() {
    this.slots = [new HandSlot(), new HandSlot()];
    this.order = null; // últimos cantos, mesmo com a moldura fechada
    this.armed = false;
    this.last = null;
    this.interval = 33; // média entre detecções, em ms
  }

  /**
   * @param {{view: {x:number,y:number}[], world: {x:number,y:number,z:number}[]}[]} hands
   * @param {number} viewH altura da tela em pixels
   * @param {number} now milissegundos
   */
  update(hands, viewH, now) {
    if (this.last !== null) this.interval += 0.2 * (Math.min(400, now - this.last) - this.interval);
    this.last = now;
    // Em computador lento uma única falha já dura muito; a tolerância acompanha.
    const hold = Math.max(HOLD_MS, this.interval * 2.5);
    for (const s of this.slots) if (now - s.seen > hold && s.wrist) s.reset();
    this.assign(hands).forEach((hand, n) => hand && this.slots[n].update(hand, viewH, now));

    const [a, b] = this.slots;
    const present = this.slots.filter((s) => s.wrist);
    let quad = null;
    let status = present.length === 0 ? 'no-hands' : 'one-hand';
    if (present.length === 2) {
      const points = orderQuad([a.index, b.index, b.thumb, a.thumb], this.order);
      this.order = points;
      const area = Math.abs(polygonArea(points)) / (viewH * viewH);
      const pointing = Math.min(a.indexUp, b.indexUp);
      // Histerese: mais fácil manter a moldura do que abrir.
      this.armed = area > (this.armed ? 0.004 : 0.012) && pointing > (this.armed ? 0.12 : 0.3);
      status = this.armed ? 'framing' : 'closed';
      if (this.armed) quad = points;
    } else {
      this.armed = false;
    }
    return {
      status,
      quad,
      count: present.reduce((sum, s) => sum + s.raised.filter(Boolean).length, 0),
      hands: present.map((s) => ({ landmarks: s.landmarks, raised: s.raised, index: s.index, thumb: s.thumb })),
    };
  }

  /** A tela mudou só de resolução: converte as posições guardadas. */
  rescale(k) {
    const scale = (p) => p && { x: p.x * k, y: p.y * k };
    for (const s of this.slots) {
      for (const key of ['wrist', 'index', 'thumb']) s[key] = scale(s[key]);
      s.landmarks = s.landmarks?.map(scale) ?? null;
    }
    this.order = this.order?.map(scale) ?? null;
  }

  /** Liga cada mão detectada à mesma vaga do quadro anterior pela distância do pulso. */
  assign(hands) {
    const list = hands.slice(0, 2);
    if (!list.length) return [];
    const cost = (hand, slot) => {
      if (!slot.wrist) return null;
      const w = hand.view[WRIST];
      return Math.hypot(w.x - slot.wrist.x, w.y - slot.wrist.y);
    };
    const [a, b] = this.slots;
    if (list.length === 1) {
      const da = cost(list[0], a), db = cost(list[0], b);
      if (da === null && db === null) return [list[0]];
      const useA = db === null || (da !== null && da <= db);
      return useA ? [list[0]] : [undefined, list[0]];
    }
    if (!a.wrist && !b.wrist) return list.sort((p, q) => p.view[WRIST].x - q.view[WRIST].x);
    const straight = (cost(list[0], a) ?? 0) + (cost(list[1], b) ?? 0);
    const crossed = (cost(list[1], a) ?? 0) + (cost(list[0], b) ?? 0);
    return straight <= crossed ? list : [list[1], list[0]];
  }
}

/**
 * Detectar as mãos é mais lento que a câmera. Entre uma detecção e outra, a moldura
 * segue a velocidade medida por um instante e desliza até o ponto certo, sem saltos.
 */
export class QuadMotion {
  constructor() { this.reset(); }
  reset() {
    this.target = null;
    this.velocity = null;
    this.time = 0;
    this.interval = 33;
    this.shown = null;
  }
  /** Moldura detectada em um quadro capturado no instante `time` (ms). */
  observe(quad, time) {
    const dt = time - this.time;
    // Um salto deste tamanho é moldura nova ou troca de cantos, não movimento.
    const side = Math.hypot(quad[2].x - quad[0].x, quad[2].y - quad[0].y);
    const jumped = this.target?.some((p, i) => Math.hypot(p.x - quad[i].x, p.y - quad[i].y) > side * 0.6);
    if (this.target && !jumped && dt > 0 && dt < 500) {
      this.interval += 0.3 * (dt - this.interval);
      this.velocity = quad.map((p, i) => {
        const old = this.velocity?.[i] ?? { x: 0, y: 0 };
        return {
          x: old.x + 0.65 * ((p.x - this.target[i].x) / dt - old.x),
          y: old.y + 0.65 * ((p.y - this.target[i].y) / dt - old.y),
        };
      });
    } else if (jumped || dt >= 500 || !this.target) {
      this.velocity = null;
      this.shown = null;
    }
    this.target = quad;
    this.time = time;
  }
  rescale(k) {
    for (const key of ['target', 'velocity', 'shown']) {
      this[key] = this[key]?.map((p) => ({ x: p.x * k, y: p.y * k })) ?? null;
    }
  }
  /** Moldura a desenhar agora. */
  at(now, dt) {
    if (!this.target) return null;
    // Nunca adivinha além do tempo de uma detecção e pouco: evita passar do ponto.
    const reach = Math.min(260, 50 + this.interval * 1.3);
    const ahead = Math.min(reach, Math.max(0, now - this.time)) * 0.8;
    const goal = this.target.map((p, i) => ({
      x: p.x + (this.velocity?.[i].x ?? 0) * ahead,
      y: p.y + (this.velocity?.[i].y ?? 0) * ahead,
    }));
    const k = 1 - Math.exp(-dt / 0.028);
    this.shown = this.shown
      ? this.shown.map((p, i) => ({ x: p.x + (goal[i].x - p.x) * k, y: p.y + (goal[i].y - p.y) * k }))
      : goal;
    return this.shown;
  }
}

/** Só troca de efeito quando a contagem fica estável, para não piscar no meio do gesto. */
export class StableCount {
  constructor(delay = 170) {
    Object.assign(this, { delay, value: 0, candidate: 0, since: 0 });
  }
  next(count, now) {
    if (count !== this.candidate) {
      this.candidate = count;
      this.since = now;
    }
    if (this.candidate !== this.value && now - this.since >= this.delay) this.value = this.candidate;
    return this.value;
  }
}

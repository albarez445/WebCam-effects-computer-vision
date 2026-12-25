// Cena e mãos desenhadas: mostram o projeto antes da câmera e servem de teste.
// As mãos sintéticas passam pelo mesmo código de gestos que as mãos reais.

const DIRS = [[0.05, -1], [-0.14, -0.98], [-0.34, -0.93]];
const MCP = [[0.02, -1.0], [-0.2, -0.94], [-0.4, -0.8]];
const LEN = [[0.42, 0.28, 0.22], [0.38, 0.26, 0.21], [0.3, 0.2, 0.18]];

/** 21 pontos de uma mão com o polegar para +x. `raised` vai de 0 a 1 por dedo. */
export function handShape(raised, spread = 0) {
  const p = [
    [0, 0], [0.26, -0.14], [0.52, -0.34], [0.8, -0.42 + spread * 0.1], [1.08, -0.44 + spread * 0.16],
    [0.26, -0.97], [0.4, -1.36], [0.5, -1.6], [0.6, -1.82 - spread * 0.1],
  ];
  MCP.forEach((mcp, i) => {
    const [dx, dy] = DIRS[i], [a, b, c] = LEN[i], k = raised[i];
    // Dobrado: a falange volta sobre a palma.
    const mix = (u, w) => u + (w - u) * k;
    const pip = [mcp[0] + dx * mix(0.2, a), mcp[1] + dy * mix(0.2, a)];
    const dip = [mix(pip[0] + 0.03, pip[0] + dx * b), mix(pip[1] + 0.24, pip[1] + dy * b)];
    const tip = [mix(dip[0] + 0.02, dip[0] + dx * c), mix(dip[1] + 0.2, dip[1] + dy * c)];
    p.push(mcp, pip, dip, tip);
  });
  return p;
}

/** Quais dedos mostrar levantados para cada contagem: primeiro uma mão, depois a outra. */
export const fingersFor = (count) => [0, 1, 2, 3, 4, 5].map((i) => i < count);

const W = 1280, H = 720;
const ORDER = [1, 2, 3, 4, 5, 6];
const HOLD = 4.6;

export class Demo {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.width = W * 0.75;
    this.canvas.height = this.height = H * 0.75;
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.ctx.scale(0.75, 0.75);
    this.lift = new Array(6).fill(0);
    this.last = 0;
    this.compact = false; // telas em pé: moldura menor e centralizada
  }

  /** Desenha o instante t (segundos) e devolve as mãos no formato do rastreador. */
  frame(t, forced = null) {
    const dt = Math.min(0.1, Math.max(0, t - this.last));
    this.last = t;
    const count = forced ?? ORDER[Math.floor(t / HOLD) % ORDER.length];
    fingersFor(count).forEach((up, i) => {
      this.lift[i] += (Number(up) - this.lift[i]) * (1 - Math.exp(-dt * 13));
    });
    this.scene(t);
    const s = this.compact ? 116 : 168;
    const sway = Math.sin(t * 0.62), breathe = Math.sin(t * 0.41);
    const cx = W * (this.compact ? 0.5 : 0.6) + sway * (this.compact ? 14 : 34), cy = H * 0.47 + Math.sin(t * 0.83) * 12;
    const half = (this.compact ? 236 : 372) + breathe * (this.compact ? 10 : 26);
    const tilt = Math.sin(t * 0.5) * 0.07;
    return [-1, 1].map((side, n) => {
      const pts = handShape(this.lift.slice(n * 3, n * 3 + 3), breathe * 0.5 + side * sway * 0.5);
      const angle = 0.2 + side * tilt;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const ox = cx + side * half + side * -10, oy = cy + s * 1.06 + side * sway * 16;
      const px = pts.map(([x, y]) => {
        const rx = x * cos - y * sin, ry = x * sin + y * cos;
        return { x: ox - side * rx * s, y: oy + ry * s };
      });
      this.hand(px, side);
      return {
        points: px.map((p) => ({ x: p.x / W, y: p.y / H })),
        world: px.map((p) => ({ x: p.x / 2000, y: p.y / 2000, z: 0 })),
      };
    });
  }

  scene(t) {
    const c = this.ctx;
    const sky = c.createLinearGradient(0, 0, 0, H);
    [['#2b2f86', 0], ['#7a4fae', 0.34], ['#f0789a', 0.62], ['#ffc48a', 0.86]].forEach(([k, s]) => sky.addColorStop(s, k));
    c.fillStyle = sky;
    c.fillRect(0, 0, W, H);

    const sun = c.createRadialGradient(W * 0.79, H * 0.6, 10, W * 0.79, H * 0.6, 420);
    sun.addColorStop(0, 'rgba(255,244,205,.95)');
    sun.addColorStop(0.17, 'rgba(255,226,160,.9)');
    sun.addColorStop(0.19, 'rgba(255,205,150,.42)');
    sun.addColorStop(1, 'rgba(255,170,140,0)');
    c.fillStyle = sun;
    c.fillRect(0, 0, W, H);

    c.fillStyle = 'rgba(255,236,232,.5)';
    for (let i = 0; i < 6; i++) {
      const x = ((i * 283 + t * (7 + i * 2)) % (W + 420)) - 210, y = 92 + ((i * 137) % 260);
      for (let k = 0; k < 4; k++) {
        c.beginPath();
        c.ellipse(x + k * 40 - 60, y - (k % 2) * 11, 58, 13 + (k % 3) * 5, 0, 0, 7);
        c.fill();
      }
    }

    this.balloon(W * (this.compact ? 0.5 : 0.6) + Math.sin(t * 0.35) * 46, H * 0.42 + Math.sin(t * 0.7) * 16, 112, ['#ff5d6c', '#fff1d6', '#2f56d9'], t);
    this.balloon(W * 0.17 + Math.sin(t * 0.22 + 2) * 30, H * 0.36 + Math.sin(t * 0.5 + 1) * 12, 58, ['#ffb52e', '#6a38b5', '#fff1d6'], t);
    this.balloon(W * 0.9 + Math.sin(t * 0.27 + 4) * 24, H * 0.2 + Math.sin(t * 0.6 + 3) * 10, 40, ['#19b5a5', '#fff1d6', '#ff7a4d'], t);

    [['#a4568f', 0.74, 48, 0.0052, 0], ['#693a83', 0.82, 40, 0.0078, 2], ['#38246a', 0.91, 30, 0.0104, 4]].forEach(([k, base, amp, f, ph]) => {
      c.fillStyle = k;
      c.beginPath();
      c.moveTo(0, H);
      for (let x = 0; x <= W; x += 16) c.lineTo(x, H * base + Math.sin(x * f + ph) * amp + Math.sin(x * f * 2.7 + ph) * amp * 0.3);
      c.lineTo(W, H);
      c.fill();
    });
  }

  balloon(x, y, r, colors, t) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.rotate(Math.sin(t * 0.6 + r) * 0.045);
    c.strokeStyle = '#3d2452';
    c.lineWidth = r * 0.025;
    for (const k of [-1, 1]) {
      c.beginPath();
      c.moveTo(k * r * 0.42, r * 0.98);
      c.lineTo(k * r * 0.17, r * 1.62);
      c.stroke();
    }
    c.fillStyle = '#7b4326';
    c.beginPath();
    c.roundRect(-r * 0.2, r * 1.58, r * 0.4, r * 0.3, r * 0.05);
    c.fill();

    const shape = new Path2D();
    shape.moveTo(-r * 0.2, r * 1.24);
    shape.bezierCurveTo(-r * 0.5, r * 0.86, -r, r * 0.55, -r, 0);
    shape.arc(0, 0, r, Math.PI, 0);
    shape.bezierCurveTo(r, r * 0.55, r * 0.5, r * 0.86, r * 0.2, r * 1.24);
    shape.closePath();
    c.clip(shape);
    const n = 9, turn = (t * 0.12) % (2 / n);
    for (let i = -1; i <= n; i++) {
      const a = Math.sin(((i / n + turn - 0.5) * Math.PI)), b = Math.sin((((i + 1) / n + turn - 0.5) * Math.PI));
      c.fillStyle = colors[((i % 3) + 3) % 3];
      c.fillRect(a * r, -r, (b - a) * r + 1, r * 2.3);
    }
    c.fillStyle = colors[2];
    c.fillRect(-r, r * 0.12, r * 2, r * 0.2);
    const shade = c.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r * 1.35);
    shade.addColorStop(0, 'rgba(255,255,255,.5)');
    shade.addColorStop(0.35, 'rgba(255,255,255,0)');
    shade.addColorStop(1, 'rgba(38,14,74,.72)');
    c.fillStyle = shade;
    c.fillRect(-r, -r, r * 2, r * 2.4);
    c.restore();
  }

  hand(p, side) {
    const c = this.ctx;
    const z = this.compact ? 0.69 : 1;
    const skin = '#c98467', dark = '#7d4348', light = '#e3a584';
    c.lineCap = c.lineJoin = 'round';
    const path = (ids) => {
      c.beginPath();
      ids.forEach((i, n) => (n ? c.lineTo(p[i].x, p[i].y) : c.moveTo(p[i].x, p[i].y)));
    };
    const stroke = (ids, w) => {
      for (const [color, width, off] of [[dark, w + 7, 0], [skin, w, 0], [light, w * 0.3, -w * 0.2]]) {
        c.save();
        c.translate(off * side, off * 0.4);
        c.strokeStyle = color;
        c.lineWidth = width;
        path(ids);
        c.stroke();
        c.restore();
      }
    };
    // Antebraço saindo pela borda.
    const wrist = p[0], knuckle = p[9];
    const dx = wrist.x - knuckle.x, dy = wrist.y - knuckle.y;
    const far = { x: wrist.x + dx * 2.6 + side * 130, y: wrist.y + dy * 2.6 };
    for (const [color, width] of [['#1f1650', 142 * z], ['#4038a8', 134 * z]]) {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.beginPath();
      c.moveTo(wrist.x + dx * 0.62 + side * 24, wrist.y + dy * 0.62);
      c.lineTo(far.x, far.y);
      c.stroke();
    }
    const up = [9, 13, 17].map((b, i) => [b, i]).filter(([b]) => Math.hypot(p[b + 3].x - p[b].x, p[b + 3].y - p[b].y) > 60 * z);
    for (const [b] of up) stroke([b, b + 1, b + 2, b + 3], (36 - (b - 9) * 0.9) * z);
    for (const [color, width] of [[dark, 61 * z], [skin, 54 * z]]) {
      c.strokeStyle = c.fillStyle = color;
      c.lineWidth = width;
      path([0, 1, 5, 9, 13, 17]);
      c.closePath();
      c.stroke();
      c.fill();
    }
    for (const b of [17, 13, 9]) if (!up.some(([u]) => u === b)) stroke([b, b + 1, b + 2, b + 3], (34 - (b - 9) * 0.9) * z);
    stroke([5, 6, 7, 8], 37 * z);
    stroke([1, 2, 3, 4], 41 * z);
  }
}

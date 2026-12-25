// Geometria pura (sem DOM): tudo em pixels da tela, y para baixo.

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Converte coordenadas normalizadas do vídeo para a tela, imitando object-fit: cover. */
export function coverTransform(videoW, videoH, viewW, viewH, mirror) {
  const scale = Math.max(viewW / videoW, viewH / videoH);
  // Fração do vídeo que aparece na tela.
  const sx = viewW / (videoW * scale);
  const sy = viewH / (videoH * scale);
  return {
    // uv do vídeo = uv da tela * scale + offset
    scale: [mirror ? -sx : sx, sy],
    offset: [mirror ? 0.5 + sx / 2 : 0.5 - sx / 2, 0.5 - sy / 2],
    toView(p) {
      const u = mirror ? 1 - p.x : p.x;
      return {
        x: ((u - 0.5) / sx + 0.5) * viewW,
        y: ((p.y - 0.5) / sy + 0.5) * viewH,
      };
    },
  };
}

export function centroid(pts) {
  let x = 0, y = 0;
  for (const p of pts) { x += p.x; y += p.y; }
  return { x: x / pts.length, y: y / pts.length };
}

export function polygonArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/**
 * Ordena quatro pontos em volta do centro, para que o contorno nunca se cruze.
 * `previous` mantém o canto 0 estável entre quadros: sem isso a textura giraria
 * 90 graus quando a pessoa inclina as mãos.
 */
export function orderQuad(points, previous = null) {
  const c = centroid(points);
  const sorted = [...points].sort(
    (a, b) => Math.atan2(a.y - c.y, a.x - c.x) - Math.atan2(b.y - c.y, b.x - c.x),
  );
  const cost = (shift) => {
    if (!previous) {
      const p = sorted[shift];
      return (p.x - c.x) + (p.y - c.y); // canto superior esquerdo primeiro
    }
    // Compara as formas pelo centro, para que um deslocamento rápido não conte.
    const pc = centroid(previous);
    let sum = 0;
    for (let i = 0; i < 4; i++) {
      const p = sorted[(i + shift) % 4], q = previous[i];
      sum += (p.x - c.x - q.x + pc.x) ** 2 + (p.y - c.y - q.y + pc.y) ** 2;
    }
    return sum;
  };
  let best = 0;
  for (let s = 1; s < 4; s++) if (cost(s) < cost(best)) best = s;
  return [0, 1, 2, 3].map((i) => sorted[(i + best) % 4]);
}

/** 1 = quadrilátero bem convexo, 0 = côncavo ou degenerado. */
export function convexity(q) {
  const area = Math.abs(polygonArea(q));
  if (area < 1) return 0;
  let min = Infinity;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    min = Math.min(min, (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x));
  }
  return smoothstep(0.05, 0.4, min / area);
}

/**
 * Cantos usados para o mapeamento de perspectiva. A homografia explode em formas
 * côncavas, então elas migram suavemente para o paralelogramo mais próximo.
 */
export function mappingCorners(q) {
  const k = convexity(q);
  if (k === 1) return q;
  const c = centroid(q);
  const ux = (q[1].x - q[0].x + q[2].x - q[3].x) / 4, uy = (q[1].y - q[0].y + q[2].y - q[3].y) / 4;
  const vx = (q[3].x - q[0].x + q[2].x - q[1].x) / 4, vy = (q[3].y - q[0].y + q[2].y - q[1].y) / 4;
  const fit = [
    { x: c.x - ux - vx, y: c.y - uy - vy }, { x: c.x + ux - vx, y: c.y + uy - vy },
    { x: c.x + ux + vx, y: c.y + uy + vy }, { x: c.x - ux + vx, y: c.y - uy + vy },
  ];
  return q.map((p, i) => ({ x: fit[i].x + (p.x - fit[i].x) * k, y: fit[i].y + (p.y - fit[i].y) * k }));
}

/** Matriz (linha a linha) que leva o quadrado unitário aos quatro cantos. */
export function squareToQuad([p0, p1, p2, p3]) {
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, sx = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, sy = p0.y - p1.y + p2.y - p3.y;
  const det = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(det) < 1e-6) return null;
  const g = (sx * dy2 - dx2 * sy) / det;
  const h = (dx1 * sy - sx * dy1) / det;
  return [
    p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x,
    p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y,
    g, h, 1,
  ];
}

export function invert3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  return [
    A, c * h - b * i, b * f - c * e,
    B, a * i - c * g, c * d - a * f,
    C, b * g - a * h, a * e - b * d,
  ].map((v) => v / det);
}

export function applyH(m, x, y) {
  const w = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w };
}

/** Largura e altura médias do quadrilátero, em pixels. */
export function quadSize(q) {
  return [(dist(q[0], q[1]) + dist(q[3], q[2])) / 2, (dist(q[0], q[3]) + dist(q[1], q[2])) / 2];
}

/** Inclinação aparente (-1..1), usada para mover os reflexos do holograma. */
export function quadTilt(q) {
  const top = dist(q[0], q[1]), bottom = dist(q[3], q[2]);
  const left = dist(q[0], q[3]), right = dist(q[1], q[2]);
  return [(right - left) / (right + left + 1e-3), (bottom - top) / (bottom + top + 1e-3)];
}

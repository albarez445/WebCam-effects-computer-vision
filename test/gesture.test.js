import test from 'node:test';
import assert from 'node:assert/strict';
import { applyH, convexity, coverTransform, invert3, mappingCorners, orderQuad, squareToQuad } from '../src/geometry.js';
import { fingerExtension, FrameGesture, QuadMotion, StableCount } from '../src/gesture.js';
import { fingersFor, handShape } from '../src/demo.js';

const P = (x, y) => ({ x, y });
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);

/** Duas mãos de frente uma para a outra, com `count` dedos levantados. */
function hands(count, { cx = 640, half = 330, angle = 0 } = {}) {
  const up = fingersFor(count).map(Number);
  return [-1, 1].map((side, n) => {
    const view = handShape(up.slice(n * 3, n * 3 + 3)).map(([x, y]) => {
      const px = side * half - side * x * 150, py = 150 + y * 150;
      return P(cx + px * Math.cos(angle) - py * Math.sin(angle), 360 + px * Math.sin(angle) + py * Math.cos(angle));
    });
    return { view, world: view.map((p) => ({ x: p.x / 2000, y: p.y / 2000, z: 0 })) };
  });
}
const settle = (g, list, from = 0, n = 12) => {
  let r;
  for (let i = 0; i < n; i++) r = g.update(list, 720, from + i * 33);
  return r;
};

test('homografia leva os cantos e volta', () => {
  const q = [P(100, 80), P(520, 120), P(480, 400), P(60, 340)];
  const m = squareToQuad(q), inv = invert3(m);
  [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => {
    const p = applyH(m, u, v);
    near(p.x, q[i].x); near(p.y, q[i].y);
    const b = applyH(inv, q[i].x, q[i].y);
    near(b.x, u); near(b.y, v);
  });
});

test('orderQuad desfaz cruzamentos em qualquer ordem de entrada', () => {
  const q = [P(0, 0), P(100, 10), P(110, 90), P(-5, 100)];
  for (const o of [[0, 2, 1, 3], [3, 1, 0, 2], [2, 3, 1, 0]]) assert.deepEqual(orderQuad(o.map((i) => q[i])), q);
});

test('orderQuad não gira a textura quando as mãos giram aos poucos', () => {
  const base = [P(-100, -60), P(100, -60), P(100, 60), P(-100, 60)];
  let prev = base;
  for (let d = 0; d <= 170; d += 5) {
    const r = (d * Math.PI) / 180;
    const turned = base.map((p) => P(p.x * Math.cos(r) - p.y * Math.sin(r), p.x * Math.sin(r) + p.y * Math.cos(r)));
    prev = orderQuad([turned[2], turned[0], turned[3], turned[1]], prev);
    prev.forEach((p, i) => near(p.x, turned[i].x, 1e-9));
  }
});

test('forma côncava ainda gera um mapeamento finito', () => {
  const q = [P(0, 0), P(200, 0), P(60, 50), P(0, 200)];
  assert.equal(convexity(q), 0);
  assert.ok(invert3(squareToQuad(mappingCorners(q))).every(Number.isFinite));
});

test('cover recorta o vídeo e espelha', () => {
  const t = coverTransform(1280, 720, 720, 720, true);
  near(t.toView(P(0.5, 0.5)).x, 360);
  near(t.toView(P(0.25, 0)).x, 680);
  near((680 / 720) * t.scale[0] + t.offset[0], 0.25);
});

test('conta de 0 a 6 dedos', () => {
  for (let c = 0; c <= 6; c++) {
    const r = settle(new FrameGesture(), hands(c));
    assert.equal(r.status, 'framing');
    assert.equal(r.count, c);
  }
});

test('conta certo com as mãos inclinadas', () => {
  for (const angle of [-1.2, -0.5, 0.5, 1.2]) assert.equal(settle(new FrameGesture(), hands(4, { angle })).count, 4);
});

test('mantém as mãos nas vagas quando o detector troca a ordem', () => {
  const g = new FrameGesture();
  const first = settle(g, hands(2));
  const swapped = g.update(hands(2).reverse(), 720, 12 * 33);
  assert.equal(swapped.count, 2);
  first.quad.forEach((p, i) => near(p.x, swapped.quad[i].x, 1));
});

test('uma falha curta não derruba a moldura, uma longa derruba', () => {
  const g = new FrameGesture();
  settle(g, hands(1));
  assert.equal(g.update([], 720, 12 * 33 + 60).status, 'framing');
  assert.equal(g.update([], 720, 12 * 33 + 600).status, 'no-hands');
});

test('moldura acompanha um movimento constante mesmo com detecção lenta', () => {
  const m = new QuadMotion();
  const at = (t) => [P(t, 0), P(t + 200, 0), P(t + 200, 100), P(t, 100)]; // 1 px por ms
  let shown;
  for (let t = 0; t <= 1600; t += 16) {
    if (t % 96 === 0 && t >= 96) m.observe(at(t - 80), t - 80); // chega 80 ms atrasada
    shown = m.at(t, 0.016);
  }
  assert.ok(Math.abs(shown[0].x - 1600) < 75, String(shown[0].x)); // sem previsão seriam ~150
});

test('dedo relaxado e meio curvo não conta, dedo quase reto conta', () => {
  // Dobra em graus nas três juntas, com ossos de tamanho real.
  const finger = (...bends) => {
    const world = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0.09, z: 0 }];
    let a = 0, p = world[1];
    [0.045, 0.027, 0.02].forEach((l, i) => {
      a += (bends[i] * Math.PI) / 180;
      p = { x: 0, y: p.y + l * Math.cos(a), z: p.z + l * Math.sin(a) };
      world.push(p);
    });
    return fingerExtension(world, [1, 2, 3, 4], 0.79);
  };
  assert.ok(finger(10, 20, 10) > 0.8);
  assert.ok(finger(20, 45, 20) < 0.62);
  assert.ok(finger(30, 60, 30) < 0.38);
});

test('troca na ordem dos cantos não arremessa a moldura', () => {
  const q = [P(400, 200), P(800, 200), P(800, 500), P(400, 500)];
  const m = new QuadMotion();
  for (let t = 1; t < 200; t += 33) { m.observe(q, t); m.at(t, 0.033); }
  m.observe([q[1], q[2], q[3], q[0]], 210);
  for (let t = 210; t < 330; t += 16) for (const p of m.at(t, 0.016)) assert.ok(p.x >= 390 && p.x <= 810);
});

test('contagem só muda depois de estável', () => {
  const s = new StableCount(170);
  s.next(0, 0);
  assert.equal(s.next(3, 100), 0);
  assert.equal(s.next(2, 200), 0);
  assert.equal(s.next(3, 260), 0);
  assert.equal(s.next(3, 440), 3);
});

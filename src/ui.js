import { EFFECTS } from './effects.js';
import { fingersFor, handShape } from './demo.js';

const $ = (id) => document.getElementById(id);

/** Desenho das duas mãos com os dedos que ativam cada efeito. */
function handsIcon(count) {
  const up = fingersFor(count);
  const hand = (side, raised) => {
    const p = handShape(raised.map(Number)).map(([x, y]) => [50 - side * -27 - side * x * 15.5, 40 + y * 15.5]);
    const path = (ids, cls, w) =>
      `<path class="${cls}" stroke-width="${w}" d="M${ids.map((i) => p[i].map((n) => n.toFixed(1)).join(' ')).join('L')}"/>`;
    const palm = path([0, 1, 5, 9, 13, 17, 0], 'hand', 5);
    const fingers = [9, 13, 17].map((b, i) => (raised[i] ? path([b, b + 1, b + 2, b + 3], 'up', 4.4) : ''));
    return { svg: palm + path([5, 6, 7, 8], 'hand', 4) + path([1, 2, 3, 4], 'hand', 4) + fingers.join(''), index: p[8], thumb: p[4] };
  };
  const l = hand(-1, up.slice(0, 3)), r = hand(1, up.slice(3));
  const pane = [l.index, r.index, r.thumb, l.thumb].map((q) => q.map((n) => n.toFixed(1)).join(',')).join(' ');
  return `<svg viewBox="8 2 84 44" aria-hidden="true"><polygon class="pane" points="${pane}"/><g fill="none" stroke-linecap="round" stroke-linejoin="round">${l.svg}${r.svg}</g></svg>`;
}

export function createUI({ onPin }) {
  const buttons = EFFECTS.slice(1).map((fx, i) => {
    const count = i + 1;
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = `${handsIcon(count)}<span>${fx.name}</span>`;
    b.title = `${count} ${count === 1 ? 'dedo levantado' : 'dedos levantados'}. Clique para fixar.`;
    b.setAttribute('aria-pressed', 'false');
    b.setAttribute('aria-keyshortcuts', String(count));
    b.addEventListener('click', () => onPin(count));
    $('dock').append(b);
    return b;
  });

  // Leitores de tela ouvem só o que ficou parado por um segundo, sem cada porcentagem.
  let spoken = '', timer = 0;
  const announce = (text) => {
    clearTimeout(timer);
    const plain = text.replace(/: \d+%$/, '');
    timer = setTimeout(() => {
      if (plain !== spoken) $('status').textContent = spoken = plain;
    }, 1000);
  };

  let hint = '', notice = '', noticeUntil = 0, state = '';
  return {
    /** Mensagem passageira que cobre a dica por alguns segundos. */
    notify(text) {
      notice = text;
      noticeUntil = performance.now() + 2600;
    },
    update({ active, pinned, hint: next }) {
      const key = `${active}/${pinned}`;
      if (key !== state) {
        state = key;
        buttons.forEach((b, i) => {
          b.classList.toggle('active', i + 1 === active);
          b.setAttribute('aria-pressed', String(i + 1 === pinned));
        });
      }
      const text = performance.now() < noticeUntil ? notice : next;
      if (text !== hint) {
        $('hint').textContent = hint = text;
        announce(text);
      }
    },
    error(text) {
      $('error').hidden = !text;
      $('error').textContent = text ?? '';
    },
    starting(text) {
      $('start').setAttribute('aria-disabled', String(Boolean(text)));
      $('start').textContent = text ?? 'Ligar câmera';
    },
    mode(mode) {
      document.body.dataset.mode = mode;
      $('intro').inert = mode === 'live';
      $(mode === 'live' ? 'photo' : 'start').focus({ preventScroll: true, focusVisible: false });
    },
  };
}

/** Marca na imagem os dedos contados: 1, 2, 3... na ponta de cada um. */
export function drawOverlay(ctx, view, gesture, px) {
  ctx.clearRect(0, 0, view.w, view.h);
  if (!gesture) return;
  let n = 0;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `750 ${15 * px}px "Bricolage Grotesque Variable", sans-serif`;
  for (const hand of gesture.hands) {
    [12, 16, 20].forEach((tip, i) => {
      if (!hand.raised[i]) return;
      n++;
      const p = hand.landmarks[tip], base = hand.landmarks[tip - 1];
      const d = Math.hypot(p.x - base.x, p.y - base.y) || 1;
      // Um pouco além da ponta, para não esconder o dedo.
      const x = p.x + ((p.x - base.x) / d) * 24 * px, y = p.y + ((p.y - base.y) / d) * 24 * px;
      ctx.fillStyle = '#ffc53d';
      ctx.beginPath();
      ctx.arc(x, y, 12.5 * px, 0, 7);
      ctx.fill();
      ctx.fillStyle = '#110b47';
      ctx.fillText(String(n), x, y + px);
    });
  }
  if (gesture.status === 'framing') return;
  // Sem moldura ainda: mostra quais pontos ela usa.
  ctx.fillStyle = '#ece9ff';
  for (const hand of gesture.hands) {
    for (const p of [hand.index, hand.thumb]) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5 * px, 0, 7);
      ctx.fill();
    }
  }
}

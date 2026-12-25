import '@fontsource-variable/bricolage-grotesque/standard.css';
import '@fontsource/ibm-plex-mono/latin-600.css';
import { Renderer } from './renderer.js';
import { Demo } from './demo.js';
import { Camera, cameraMessage } from './camera.js';
import { FrameGesture, QuadMotion, StableCount } from './gesture.js';
import { coverTransform } from './geometry.js';
import { createUI, drawOverlay } from './ui.js';
import { Recorder, savePhoto } from './capture.js';
import { ASCII_FONT } from './atlas.js';
import { EFFECTS } from './effects.js';
import { createTracker } from './tracker.js';

const $ = (id) => document.getElementById(id);
const stage = $('stage'), overlay = $('overlay');
const ctx = overlay.getContext('2d');

const ui = createUI({ onPin: togglePin });
let renderer;
try {
  renderer = new Renderer(stage);
} catch (err) {
  console.error(err);
  ui.error('Este navegador não tem WebGL 2, necessário para os efeitos. Atualize-o ou ative a aceleração por hardware.');
  $('start').disabled = true;
}

const demo = new Demo();
const camera = new Camera($('video'));
const recorder = new Recorder(stage);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const params = new URLSearchParams(location.search);

const state = {
  live: false,
  tracker: null,
  loading: null, // texto enquanto o rastreador carrega
  tracking: new FrameGesture(),
  stable: new StableCount(),
  gesture: null,
  pinned: params.has('efeito') ? Math.min(6, Math.max(0, Math.trunc(Number(params.get('efeito')) || 0))) : null,
  motion: new QuadMotion(), // guarda a última moldura vista enquanto ela some
  presence: 0,
  layers: [{ effect: 0, reveal: 1 }],
  view: { w: 0, h: 0, px: 1 },
  quality: 1,
  photo: false,
  detectErrors: 0,
  detecting: false,
  detectMs: 0, // média do tempo de detecção
  session: 0, // muda quando câmera ou tela mudam, para descartar respostas antigas
};

function resize() {
  const cssW = stage.clientWidth, cssH = stage.clientHeight;
  // Mudar o tamanho no meio estraga o arquivo; o CSS estica a imagem até a gravação acabar.
  if (!cssW || !cssH || recorder.active) return;
  const sameScreen = state.view.cssW === cssW && state.view.cssH === cssH;
  // Até ~2,6 megapixels; menos se o computador não acompanhar.
  const scale = Math.min(devicePixelRatio || 1, 2, Math.sqrt(2.6e6 / (cssW * cssH))) * state.quality;
  const w = Math.round(cssW * scale), h = Math.round(cssH * scale);
  const px = scale * Math.min(1.5, Math.max(0.72, Math.min(cssW, cssH) / 800));
  const ratio = w / state.view.w;
  state.view = { w, h, px, cssW, cssH };
  demo.compact = cssW / cssH < 1.25;
  renderer.resize(w, h, px);
  overlay.width = w;
  overlay.height = h;
  state.session++;
  if (sameScreen) {
    state.tracking.rescale(ratio);
    state.motion.rescale(ratio);
    return;
  }
  // Outro formato de tela: posições antigas não valem mais.
  state.gesture = null;
  state.tracking = new FrameGesture();
  state.motion.reset();
  state.presence = 0;
}

/** Aplica as mãos vistas em um quadro capturado no instante `time`. */
function applyHands(hands, transform, time) {
  const inView = hands.map((hand) => ({ view: hand.points.map(transform.toView), world: hand.world }));
  state.gesture = state.tracking.update(inView, state.view.h, time);
  if (!state.gesture.quad) return;
  if (state.presence === 0) state.motion.reset();
  state.motion.observe(state.gesture.quad, time);
  // Conta por detecção, não por quadro desenhado: uma leitura errada sozinha não troca o efeito.
  state.stable.next(state.gesture.count, time);
}

const DETECT_WIDTH = 480; // o modelo reduz para ~200 px de qualquer jeito

async function detect(transform, time) {
  const { session } = state;
  const { video } = camera;
  state.detecting = true;
  try {
    const bitmap = await createImageBitmap(video, {
      resizeWidth: DETECT_WIDTH,
      resizeHeight: Math.round((DETECT_WIDTH * video.videoHeight) / video.videoWidth),
      resizeQuality: 'medium',
    });
    const hands = await state.tracker.detect(bitmap, time);
    state.detectErrors = 0;
    state.detectMs += 0.1 * (performance.now() - time - state.detectMs);
    if (state.live && session === state.session) applyHands(hands, transform, time);
  } catch (err) {
    if (state.detectErrors++ === 0) console.error('Falha ao detectar as mãos', err);
    state.gesture = null;
  } finally {
    state.detecting = false;
  }
  if (state.tracker?.dead) {
    state.tracker = null;
    if (state.live) loadTracker();
  }
}

let lastDemo = -1;
function step(now, dt) {
  if (state.live) {
    if (camera.hasNewFrame()) {
      const v = camera.video;
      const transform = coverTransform(v.videoWidth, v.videoHeight, state.view.w, state.view.h, camera.mirrored);
      renderer.ingest(v, transform);
      if (state.tracker && !state.detecting) detect(transform, now);
    }
  } else if (now - lastDemo > 30 || lastDemo < 0) {
    lastDemo = now;
    const hands = demo.frame(now / 1000, state.pinned);
    const transform = coverTransform(demo.width, demo.height, state.view.w, state.view.h, false);
    renderer.ingest(demo.canvas, transform);
    applyHands(hands, transform, now);
  }

  const gesture = state.gesture;
  const framing = gesture?.status === 'framing';
  // Sem moldura a escolha fica como estava, para voltar no mesmo efeito.
  const active = state.pinned ?? state.stable.value;

  const target = framing ? 1 : 0;
  const speed = target ? 1 / 0.42 : -1 / 0.2;
  state.presence = Math.min(1, Math.max(0, state.presence + speed * dt));

  const layers = state.layers;
  if (layers.at(-1).effect !== active) {
    if (state.presence < 0.05) layers.length = 0;
    layers.push({ effect: active, reveal: layers.length ? 0 : 1 });
    if (layers.length > 3) layers.shift();
  }
  const top = layers.at(-1);
  top.reveal = Math.min(1, top.reveal + dt / 0.45);
  if (top.reveal === 1 && layers.length > 1) layers.splice(0, layers.length - 1);

  renderer.motion = reduced.matches ? 0.25 : 1;
  renderer.render({
    time: (now / 1000) % 3600,
    quad: state.motion.at(now, dt),
    presence: state.presence,
    accent: EFFECTS[active].accent,
    layers: layers.map((l) => ({ id: EFFECTS[l.effect].id, reveal: l.reveal })),
  });
  if (state.photo) {
    state.photo = false;
    savePhoto(stage);
    ui.notify('Foto salva nos downloads');
  }
  drawOverlay(ctx, state.view, gesture, state.view.px);
  ui.update({ active: state.presence > 0 || state.pinned !== null ? active : -1, pinned: state.pinned, hint: hintFor(gesture, active) });
}

function hintFor(gesture, active) {
  if (!state.live) return '';
  if (state.loading) return state.loading;
  if (state.detectErrors > 30) return 'O rastreamento parou. Recarregue a página.';
  if (gesture?.status === 'framing') {
    if (state.pinned !== null) return `${EFFECTS[active].name} fixado. Esc volta para os gestos`;
    return active === 0 ? 'Agora levante outros dedos para escolher o efeito' : '';
  }
  if (gesture?.status === 'closed') return 'Aponte os indicadores e afaste os dedões';
  if (gesture?.status === 'one-hand') return 'Falta a outra mão';
  return 'Mostre as duas mãos para a câmera';
}

let previous = 0, slow = 0, frames = 0, relaxed = false;
function loop(now) {
  requestAnimationFrame(loop);
  const elapsed = now - previous;
  // Placa de vídeo disputada: 30 quadros por segundo deixam espaço para o rastreador.
  const relax = state.live && state.detectMs > (relaxed ? 40 : 55);
  if (relax !== relaxed) {
    relaxed = relax;
    slow = frames = 0;
  }
  if (relaxed && elapsed < 25) return;
  previous = now;
  const dt = Math.min(0.1, elapsed / 1000);
  step(now, dt);
  if (recorder.active) showRecording(now);

  // Abaixo de ~27 quadros por segundo por um tempo: troca resolução por fluidez.
  if (elapsed < 250) {
    slow += elapsed;
    if (++frames === 120) {
      const budget = relaxed ? 46 : 37;
      if (slow / frames > budget && state.quality > 0.6 && !recorder.active) {
        state.quality *= 0.82;
        resize();
      }
      slow = frames = 0;
    }
  }
}

function togglePin(count) {
  state.pinned = state.pinned === count ? null : count;
}

async function start() {
  if ($('start').getAttribute('aria-disabled') === 'true') return;
  ui.error(null);
  ui.starting('Abrindo câmera…');
  try {
    await camera.start();
  } catch (err) {
    console.error(err);
    camera.stop();
    ui.error(err.userMessage ?? cameraMessage(err) ?? 'Não foi possível abrir a câmera. Confira a conexão dela e tente de novo.');
    ui.starting(null);
    return;
  }
  Object.assign(state, {
    live: true, pinned: null, gesture: null, presence: 0, detectErrors: 0, session: state.session + 1,
    motion: new QuadMotion(), tracking: new FrameGesture(), stable: new StableCount(), layers: [{ effect: 0, reveal: 1 }],
  });
  watchCamera();
  ui.starting(null);
  ui.mode('live');
  loadTracker();
}

/** Prepara o rastreador com a imagem da câmera já na tela. */
async function loadTracker() {
  if (state.tracker || state.loading) return;
  state.loading = 'Preparando o rastreador de mãos…';
  try {
    state.tracker = await createTracker({
      onProgress: (p) => {
        state.loading = p < 1 ? `Baixando o rastreador de mãos: ${Math.round(p * 100)}%` : 'Preparando o rastreador de mãos…';
      },
    });
    state.loading = null;
  } catch (err) {
    console.error(err);
    state.loading = null;
    camera.stop();
    backToIntro('Não foi possível carregar o rastreador de mãos. Confira a internet e tente de novo.');
  }
}

function backToIntro(message) {
  recorder.stop();
  Object.assign(state, { live: false, pinned: null, session: state.session + 1, motion: new QuadMotion(), tracking: new FrameGesture() });
  ui.mode('intro');
  ui.error(message);
}

function watchCamera() {
  $('camera').hidden = camera.devices.length < 2;
  camera.track.addEventListener('ended', () => {
    camera.stop();
    backToIntro('A câmera foi desconectada. Conecte de novo e ligue outra vez.');
  });
}

function showRecording(now) {
  const s = Math.max(0, Math.floor((now - recorder.since) / 1000));
  const text = `Parar ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  if ($('record').textContent !== text) $('record').textContent = text;
}

function toggleRecord() {
  if (recorder.active) return recorder.stop();
  try {
    recorder.start(({ saved, failed }) => {
      $('record').setAttribute('aria-pressed', 'false');
      $('record').textContent = 'Gravar vídeo';
      if (!saved) ui.notify('A gravação falhou e nada foi salvo');
      else ui.notify(failed ? 'A gravação parou antes; salvei até ali' : 'Vídeo salvo nos downloads');
      resize();
    });
    $('record').setAttribute('aria-pressed', 'true');
  } catch (err) {
    console.error(err);
    ui.notify('Este navegador não grava vídeo');
  }
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => ui.notify('Tela cheia não disponível aqui'));
}

function bindControls() {
  $('start').addEventListener('click', start);
  $('photo').addEventListener('click', () => { state.photo = true; });
  $('record').addEventListener('click', toggleRecord);
  $('fullscreen').addEventListener('click', toggleFullscreen);
  $('camera').addEventListener('click', async (e) => {
    const button = e.currentTarget;
    if (button.getAttribute('aria-disabled') === 'true') return;
    button.setAttribute('aria-disabled', 'true');
    state.session++;
    try {
      await camera.next();
      watchCamera();
    } catch (err) {
      console.error(err);
      if (camera.working) {
        watchCamera();
        ui.notify('Não foi possível trocar de câmera');
      } else {
        camera.stop();
        backToIntro('A câmera parou de responder. Confira a conexão e ligue outra vez.');
      }
    } finally {
      button.removeAttribute('aria-disabled');
    }
  });
  navigator.mediaDevices?.addEventListener?.('devicechange', async () => {
    if (!state.live) return;
    await camera.refreshDevices();
    $('camera').hidden = camera.devices.length < 2;
  });
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const key = e.key.toLowerCase();
    if (key >= '1' && key <= '6') togglePin(Number(key));
    else if (key === '0' || key === 'escape') state.pinned = null;
    else if (key === 'h') document.body.classList.toggle('quiet');
    else if (!state.live) return;
    else if (key === 's') state.photo = true;
    else if (key === 'r') toggleRecord();
    else if (key === 'f') toggleFullscreen();
  });
}

if (renderer) {
  bindControls();
  resize();
  new ResizeObserver(resize).observe(stage);
  document.fonts.load(`600 16px ${ASCII_FONT}`).then(() => renderer.rebuildAtlas()).catch(() => {});
  requestAnimationFrame((now) => { previous = now; loop(now); });
  if (import.meta.env.DEV) window.moldura = { state, renderer, step, demo };
}

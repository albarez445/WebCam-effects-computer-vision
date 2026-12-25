// O modelo leva de 5 a 50 ms por quadro. Aqui ele não trava a animação da tela.
import { HandLandmarker } from '@mediapipe/tasks-vision';
import wasmLoaderPath from '@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.wasm?url';

const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const CACHE = 'moldura-model-v1';
// A biblioteca manda estatísticas de uso ao Google. O projeto não precisa delas e a
// política de segurança da página não alcança o worker, então o envio é barrado aqui.
const METRICS = 'https://odml.pa.googleapis.com/';
const realFetch = self.fetch.bind(self);
self.fetch = (input, init) =>
  String(input?.url ?? input).startsWith(METRICS) ? Promise.reject(new TypeError('metrics off')) : realFetch(input, init);
const realOpen = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function open(method, url, ...rest) {
  if (String(url).startsWith(METRICS)) throw new TypeError('metrics off');
  return realOpen.call(this, method, url, ...rest);
};

const absolute = (path) => new URL(path, self.location.href).href;

/** Baixa o modelo uma vez e guarda no navegador, para abrir rápido e offline depois. */
async function loadModel(onProgress) {
  const cache = await self.caches?.open(CACHE).catch(() => null);
  const hit = await cache?.match(MODEL_URL);
  if (hit) return new Uint8Array(await hit.arrayBuffer());

  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error(`modelo: HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 7819105;
  const chunks = [];
  let size = 0;
  for (const reader = res.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
    onProgress(Math.min(1, size / total));
  }
  const model = new Uint8Array(await new Blob(chunks).arrayBuffer());
  await cache?.put(MODEL_URL, new Response(model)).catch(() => {});
  return model;
}

let landmarker, last = 0;

async function init(delegates) {
  const model = await loadModel((value) => postMessage({ type: 'progress', value }));
  let failure;
  for (const delegate of delegates) {
    try {
      landmarker = await HandLandmarker.createFromOptions(
        { wasmLoaderPath: absolute(wasmLoaderPath), wasmBinaryPath: absolute(wasmBinaryPath) },
        {
          baseOptions: { modelAssetBuffer: model.slice(), delegate },
          canvas: new OffscreenCanvas(1, 1),
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        },
      );
      // O primeiro quadro compila tudo; melhor gastar isso ainda na tela de abertura.
      landmarker.detectForVideo(new ImageData(64, 64), ++last);
      return delegate;
    } catch (err) {
      failure = err;
      console.warn(`Rastreamento com ${delegate} indisponível.`, err);
    }
  }
  throw failure;
}

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      postMessage({ type: 'ready', delegate: await init(data.delegates) });
    } catch (err) {
      postMessage({ type: 'failed', message: String(err?.message ?? err) });
    }
    return;
  }
  const { bitmap, now } = data;
  try {
    last = Math.max(last + 1, now); // o MediaPipe exige tempo sempre crescente
    const r = landmarker.detectForVideo(bitmap, last);
    postMessage({ type: 'hands', hands: r.landmarks.map((points, i) => ({ points, world: r.worldLandmarks[i] })) });
  } catch (err) {
    postMessage({ type: 'error', message: String(err?.message ?? err) });
  } finally {
    bitmap.close();
  }
};

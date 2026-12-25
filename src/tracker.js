const TIMEOUT = 8000;

/** Conversa com o worker que roda o MediaPipe. Um quadro por vez. */
export function createTracker({ onProgress = () => {}, delegates = ['GPU', 'CPU'] } = {}) {
  const worker = new Worker(new URL('./tracker.worker.js', import.meta.url), { type: 'module' });
  let pending = null, timer = 0;
  const settle = (key, value) => {
    clearTimeout(timer);
    const p = pending;
    pending = null;
    p?.[key](value);
  };
  const tracker = {
    delegate: null,
    dead: false,
    /** O bitmap é transferido: quem chama não pode mais usá-lo. */
    detect(bitmap, now) {
      if (tracker.dead) return Promise.reject(new Error('rastreador encerrado'));
      return new Promise((resolve, reject) => {
        pending = { resolve, reject };
        // Um worker morto por falta de memória não avisa: o silêncio é o único sinal.
        timer = setTimeout(() => tracker.close('sem resposta'), TIMEOUT);
        worker.postMessage({ type: 'detect', bitmap, now }, [bitmap]);
      });
    },
    close(reason = 'rastreador encerrado') {
      tracker.dead = true;
      worker.terminate();
      settle('reject', new Error(reason));
    },
  };
  return new Promise((resolve, reject) => {
    const fail = (message) => {
      tracker.close(message);
      reject(new Error(message));
    };
    worker.onerror = (e) => fail(e.message || 'worker');
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') onProgress(data.value);
      else if (data.type === 'ready') { tracker.delegate = data.delegate; resolve(tracker); }
      else if (data.type === 'failed') fail(data.message);
      else if (data.type === 'hands') settle('resolve', data.hands);
      else if (data.type === 'error') settle('reject', new Error(data.message));
    };
    worker.postMessage({ type: 'init', delegates });
  });
}

function download(blob, ext) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `moldura-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.${ext}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/** Precisa rodar logo depois de desenhar, enquanto o canvas ainda tem a imagem. */
export const savePhoto = (canvas) => canvas.toBlob((blob) => blob && download(blob, 'png'), 'image/png');

const TYPES = ['video/mp4;codecs=avc1.640033', 'video/mp4;codecs=avc1.640028', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

export class Recorder {
  constructor(canvas) { Object.assign(this, { canvas, rec: null, since: 0 }); }
  get active() { return this.rec !== null; }
  start(onStop) {
    const type = TYPES.find((t) => globalThis.MediaRecorder?.isTypeSupported(t));
    if (!type) throw new Error('MediaRecorder');
    const stream = this.canvas.captureStream(60);
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 14e6 });
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    let failed = false;
    rec.onerror = (e) => {
      console.error('Falha na gravação', e.error);
      failed = true;
      if (rec.state !== 'inactive') rec.stop();
    };
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      this.rec = null;
      if (chunks.length) download(new Blob(chunks, { type }), type.startsWith('video/mp4') ? 'mp4' : 'webm');
      onStop({ saved: chunks.length > 0, failed });
    };
    rec.start(1000);
    this.rec = rec;
    this.since = performance.now();
  }
  stop() { if (this.rec?.state === 'recording') this.rec.stop(); }
}

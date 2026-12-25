const MESSAGES = {
  NotAllowedError: 'O navegador bloqueou a câmera. Libere o acesso no ícone ao lado do endereço e tente de novo.',
  NotFoundError: 'Nenhuma câmera encontrada. Conecte uma webcam e tente de novo.',
  NotReadableError: 'A câmera está em uso por outro programa. Feche esse programa e tente de novo.',
};
export const cameraMessage = (err) => MESSAGES[err?.name];

export class Camera {
  constructor(video) {
    this.video = video;
    this.stream = null;
    this.devices = [];
    this.lastTime = -1;
    this.sequence = 0;
  }

  async start(deviceId) {
    const id = ++this.sequence;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw Object.assign(new Error('insecure'), { userMessage: 'A câmera só funciona em https ou em localhost.' });
    }
    const pick = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' };
    const constraints = { audio: false, video: { ...pick, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60, min: 24 } } };
    // Alguns aparelhos só abrem uma câmera por vez.
    this.stop();
    const stream = await navigator.mediaDevices.getUserMedia(constraints).catch((err) => {
      if (err.name !== 'OverconstrainedError') throw err;
      return navigator.mediaDevices.getUserMedia({ audio: false, video: deviceId ? pick : true });
    });
    if (id !== this.sequence) {
      stream.getTracks().forEach((t) => t.stop()); // outro pedido passou na frente
      throw new Error('pedido de câmera substituído');
    }
    this.stream = stream;
    this.video.srcObject = this.stream;
    await this.video.play();
    this.lastTime = -1;
    await this.refreshDevices();
  }

  async refreshDevices() {
    this.devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  }

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  get track() { return this.stream?.getVideoTracks()[0]; }
  /** Câmera traseira não deve ser espelhada. */
  get mirrored() { return this.track?.getSettings().facingMode !== 'environment'; }

  get working() { return this.track?.readyState === 'live'; }

  /** Verdadeiro uma vez por quadro novo. */
  hasNewFrame() {
    if (this.video.readyState < 2 || !this.video.videoWidth || this.video.currentTime === this.lastTime) return false;
    this.lastTime = this.video.currentTime;
    return true;
  }

  async next() {
    const current = this.track?.getSettings().deviceId;
    const i = this.devices.findIndex((d) => d.deviceId === current);
    const target = this.devices[(i + 1) % this.devices.length]?.deviceId;
    if (!target || target === current) return;
    try {
      await this.start(target);
    } catch (err) {
      await this.start(current);
      throw err;
    }
  }
}

// Photo and voice notes.

export function pickImage() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.display = 'none';
    input.onchange = () => { resolve(input.files[0] || null); input.remove(); };
    input.addEventListener('cancel', () => { resolve(null); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

async function toBitmap(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { return await createImageBitmap(file); }
}
const toBlob = (canvas, type, q) => new Promise((r) => canvas.toBlob(r, type, q));

// Shrink photos to save space: max 1600px for viewing, 160px square thumbnail for the photo planet.
export async function processImage(file) {
  const bmp = await toBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await toBlob(c, 'image/jpeg', 0.85);
  const t = document.createElement('canvas');
  t.width = t.height = 160;
  const s = Math.min(bmp.width, bmp.height);
  t.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 160, 160);
  const thumb = await toBlob(t, 'image/jpeg', 0.8);
  bmp.close?.();
  return { blob, thumb, mime: 'image/jpeg' };
}

export const canRecord = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

export class Recorder {
  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const types = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'];
    const mimeType = types.find((t) => MediaRecorder.isTypeSupported?.(t));
    this.rec = new MediaRecorder(this.stream, mimeType ? { mimeType } : undefined);
    this.chunks = [];
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.rec.start(250);
    this.t0 = Date.now();
    try {
      this.ac = new (window.AudioContext || window.webkitAudioContext)();
      const src = this.ac.createMediaStreamSource(this.stream);
      this.an = this.ac.createAnalyser();
      this.an.fftSize = 256;
      src.connect(this.an);
      this.buf = new Uint8Array(this.an.frequencyBinCount);
    } catch {}
  }
  level() {
    if (!this.an) return Math.random() * 0.4;
    this.an.getByteTimeDomainData(this.buf);
    let peak = 0;
    for (const v of this.buf) peak = Math.max(peak, Math.abs(v - 128));
    return Math.min(1, peak / 64);
  }
  get elapsed() { return Date.now() - (this.t0 || Date.now()); }
  stop() {
    return new Promise((resolve) => {
      if (!this.rec) return resolve(null);
      this.rec.onstop = () => {
        const mime = this.rec.mimeType || 'audio/mp4';
        const blob = new Blob(this.chunks, { type: mime });
        this.cleanup();
        resolve({ blob, mime, duration: this.elapsed });
      };
      this.rec.stop();
    });
  }
  cancel() { try { this.rec?.stop(); } catch {} this.cleanup(); }
  cleanup() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ac?.close?.();
    this.an = null;
  }
}

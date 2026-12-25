// Desenha os caracteres no tamanho exato da célula e mede a forma de cada um.
const CHARS = ' .\'`,:;-_~"^=+*!|/\\()<>[]{}?ilcvxzoaesnutfrjLTJCYXZUO0QSAEFHKNDGRPBM8W%&#@';
const RAMP = ' .:-=+*xo%#@';
export const RAMP_COUNT = RAMP.length;
export const GLYPH_COUNT = [...CHARS].length;
export const ASCII_FONT = '"IBM Plex Mono"';

export function buildAtlas(cellW, cellH) {
  const chars = [...CHARS];
  const canvas = document.createElement('canvas');
  canvas.width = cellW * chars.length;
  canvas.height = cellH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const size = Math.min(cellH * 0.86, cellW / 0.56);
  ctx.font = `600 ${size}px ${ASCII_FONT}, Consolas, Menlo, monospace`;
  chars.forEach((ch, i) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(i * cellW, 0, cellW, cellH);
    ctx.clip();
    ctx.fillText(ch, (i + 0.5) * cellW, cellH * 0.77);
    ctx.restore();
  });

  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  // Cobertura de tinta em 6 regiões (2 colunas x 3 linhas) por caractere.
  const shapes = chars.map((_, g) => {
    const sum = new Float32Array(6), n = new Float32Array(6);
    for (let y = 0; y < cellH; y++) {
      for (let x = 0; x < cellW; x++) {
        const k = Math.floor((y / cellH) * 3) * 2 + Math.floor((x / cellW) * 2);
        sum[k] += data[(y * canvas.width + g * cellW + x) * 4] / 255;
        n[k]++;
      }
    }
    return sum.map((s, k) => s / n[k]);
  });
  const peak = new Float32Array(6);
  for (const s of shapes) s.forEach((v, k) => { peak[k] = Math.max(peak[k], v); });
  const shapeA = new Float32Array(chars.length * 3), shapeB = new Float32Array(chars.length * 3);
  shapes.forEach((s, g) => {
    for (let k = 0; k < 3; k++) {
      shapeA[g * 3 + k] = s[k] / (peak[k] || 1);
      shapeB[g * 3 + k] = s[k + 3] / (peak[k + 3] || 1);
    }
  });
  const ink = (ch) => shapes[CHARS.indexOf(ch)].reduce((a, b) => a + b, 0);
  const ramp = new Int32Array([...RAMP].sort((a, b) => ink(a) - ink(b)).map((ch) => CHARS.indexOf(ch)));
  return { canvas, shapeA, shapeB, ramp };
}

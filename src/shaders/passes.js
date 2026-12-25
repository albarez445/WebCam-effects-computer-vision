import { HEADER, LIB, EFFECT_HEAD } from './common.js';

/** Vídeo -> quadro da tela (espelhado e recortado). */
export const INGEST = `${HEADER}
uniform sampler2D uVideo;
uniform vec2 uOut, uScale, uOffset;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uOut;
  outColor = vec4(texture(uVideo, uv * uScale + uOffset).rgb, 1.0);
}`;

/** Estimativa de movimento por blocos, como num codec: um texel por macrobloco. */
export const FLOW = `${HEADER}
uniform sampler2D uSrc, uPrevSrc;
uniform float uBlock;
out vec4 outColor;
${LIB}
float cost(vec2 c, vec2 d, vec2 size) {
  float s = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y) * uBlock * 0.42;
    s += abs(luma(textureLod(uSrc, (c + o) / size, 2.0).rgb) - luma(textureLod(uPrevSrc, (c + o + d) / size, 2.0).rgb));
  }
  return s / 9.0;
}
void main() {
  vec2 size = vec2(textureSize(uSrc, 0));
  vec2 c = gl_FragCoord.xy * uBlock;
  float still = cost(c, vec2(0), size), best = still - 0.006;
  vec2 mv = vec2(0);
  for (int y = -3; y <= 3; y++) for (int x = -3; x <= 3; x++) {
    vec2 d = vec2(x, y) * 8.0;
    float k = cost(c, d, size) + length(d) * 0.0003;
    if (k < best) { best = k; mv = d; }
  }
  vec2 coarse = mv;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 d = coarse + vec2(x, y) * 3.0;
    float k = cost(c, d, size) + length(d) * 0.0003;
    if (k < best) { best = k; mv = d; }
  }
  if (best > still * 0.72) mv = vec2(0); // ruído também "se move": só vale movimento bem explicado
  outColor = vec4((mv + 128.0) / 255.0, still, 1.0);
}`;

/**
 * Datamosh de verdade: a imagem antiga nunca é substituída, só arrastada pelos
 * vetores de movimento do vídeo novo, como um arquivo que perdeu os quadros-chave.
 */
export const MOSH = `${HEADER}
uniform sampler2D uSrc, uPrevSrc, uFlow, uFeedback;
uniform float uBlock, uTime, uMotion;
uniform bool uSeed;
out vec4 outColor;
${LIB}
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  ivec2 size = textureSize(uSrc, 0);
  vec3 cur = texelFetch(uSrc, px, 0).rgb;
  if (uSeed) { outColor = vec4(cur, 1.0); return; }

  ivec2 cell = px / int(uBlock);
  vec4 f = texelFetch(uFlow, min(cell, textureSize(uFlow, 0) - 1), 0);
  vec2 mv = round(f.xy * 255.0 - 128.0);
  float speed = length(mv);

  // Surtos: regiões que derretem sozinhas de tempos em tempos, mesmo com tudo parado.
  float beat = uTime / 2.7;
  float burst = smoothstep(0.0, 0.06, fract(beat)) * (1.0 - smoothstep(0.22, 0.5, fract(beat)));
  vec2 seed = vec2(floor(beat) * 7.31, floor(beat) * 3.17);
  vec2 q = vec2(cell) * 0.13 + seed;
  float region = smoothstep(0.54, 0.7, vnoise(q));
  vec2 curl = vec2(vnoise(q * 1.7 + vec2(0.0, 0.35)) - vnoise(q * 1.7 - vec2(0.0, 0.35)),
                   vnoise(q * 1.7 - vec2(0.35, 0.0)) - vnoise(q * 1.7 + vec2(0.35, 0.0)));
  vec2 drift = curl * 15.0 * region * burst * uMotion;

  vec2 pull = round(mv * 1.25 + drift);
  ivec2 from = clamp(px + ivec2(pull), ivec2(0), size - 1);
  vec3 old = texelFetch(uFeedback, from, 0).rgb;

  // Resíduo do P-frame: imprime só a diferença entre os quadros sobre a imagem antiga.
  vec3 before = texelFetch(uPrevSrc, clamp(px + ivec2(mv), ivec2(0), size - 1), 0).rgb;
  vec3 residue = cur - before;
  // A decisão usa a média de 4x4: ruído de sensor não abre a porta.
  vec2 uv = gl_FragCoord.xy / vec2(size);
  vec3 calm = textureLod(uSrc, uv, 2.0).rgb - textureLod(uPrevSrc, uv + mv / vec2(size), 2.0).rgb;
  float gate = smoothstep(0.025, 0.09, abs(luma(calm)));
  // Perto do branco ou do preto o resíduo perde força, em vez de estourar.
  vec3 room = mix(old, 1.0 - old, step(0.0, residue));
  vec3 col = old + residue * 0.42 * gate * min(vec3(1.0), room * 3.0);

  // Blocos que se recuperam aos poucos, para a imagem nunca virar lama.
  float slot = floor(uTime * 12.0);
  vec2 big = floor(vec2(px) / (uBlock * 2.0));
  float heal = hash21(big + slot * 1.37);
  float chance = mix(0.035, 0.012, smoothstep(0.0, 8.0, speed + length(drift) * 2.0));
  if (heal < chance) col = mix(col, cur, 0.85);
  outColor = vec4(col, 1.0);
}`;

/** Um texel por caractere: escolhe o glifo cuja forma mais parece com a imagem ali. */
export const ASCII_CELLS = `${HEADER}
#define GLYPHS __GLYPHS__
uniform sampler2D uSrc;
uniform vec2 uRes, uCell;
uniform float uTime, uMotion;
uniform vec3 uShapeA[GLYPHS];
uniform vec3 uShapeB[GLYPHS];
uniform sampler2D uPrevCells;
uniform bool uKeep;
uniform int uRamp[__RAMP__]; // caracteres neutros, do vazio ao cheio
out vec4 outColor;
${LIB}
void main() {
  vec2 cell = floor(gl_FragCoord.xy);
  vec2 origin = cell * uCell;
  float scale = float(textureSize(uSrc, 0).x) / uRes.x;
  float lod = max(0.0, log2(uCell.x * 0.5 * scale) - 0.6);
  float v[6];
  float lo = 1.0, hi = 0.0;
  for (int i = 0; i < 6; i++) {
    vec2 o = (vec2(float(i % 2), float(i / 2)) + 0.5) / vec2(2.0, 3.0);
    v[i] = luma(textureLod(uSrc, (origin + o * uCell) / uRes, lod).rgb);
    lo = min(lo, v[i]); hi = max(hi, v[i]);
  }
  // Exposição local: rosto em sala escura também precisa usar a gama toda de letras.
  vec2 mid = (origin + 0.5 * uCell) / uRes;
  float around = luma(textureLod(uSrc, mid, 6.0).rgb);
  float scene = luma(textureLod(uSrc, vec2(0.5), 12.0).rgb);
  float contrast = hi - lo;
  float base = mix(scene, around, 0.45);
  float gain = 0.42 / max(base, 0.09);
  float peak = 0.0;
  for (int i = 0; i < 6; i++) {
    // Dentro da célula, exagera o contraste para os contornos virarem / \\\\ | _ .
    float x = mix(v[i], v[i] + (v[i] - (lo + hi) * 0.5) * 2.4, smoothstep(0.04, 0.22, hi - lo));
    x = clamp(x * mix(1.0, gain, 0.7), 0.0, 1.0);
    v[i] = smoothstep(0.03, 0.96, x);
    peak = max(peak, v[i]);
  }
  vec3 a = vec3(v[0], v[1], v[2]), b = vec3(v[3], v[4], v[5]);
  // Mantém a letra anterior se a nova não for claramente melhor: sem isso, tudo cintila.
  int old = min(int(texelFetch(uPrevCells, ivec2(cell), 0).r * 255.0 + 0.5), GLYPHS - 1);
  float best = 1e9;
  int pick = 0;
  if (contrast < 0.045) {
    // Área lisa não tem forma para imitar: usa a rampa clássica, só pela luz.
    float mean = (v[0] + v[1] + v[2] + v[3] + v[4] + v[5]) / 6.0;
    float top = float(__RAMP__ - 1);
    float r = clamp(mean * top + (hash21(cell) - 0.5) * 0.7, 0.0, top);
    int slot = int(r + 0.5);
    if (uKeep) for (int i = 0; i < __RAMP__; i++) if (uRamp[i] == old && abs(r - float(i)) < 0.85) slot = i;
    pick = uRamp[slot];
  } else {
    for (int i = 0; i < GLYPHS; i++) {
      vec3 da = a - uShapeA[i], db = b - uShapeB[i];
      float k = dot(da, da) + dot(db, db);
      if (k < best) { best = k; pick = i; }
    }
    if (uKeep) {
      vec3 da = a - uShapeA[old], db = b - uShapeB[old];
      if (dot(da, da) + dot(db, db) < best + 0.06) pick = old;
    }
  }
  // Raras letras trocam sozinhas, como um terminal vivo.
  float tick = floor(uTime * 8.0);
  if (peak > 0.25 && hash21(cell + tick * 3.7) < 0.004 * uMotion) pick = int(hash21(cell - tick) * float(GLYPHS));
  outColor = vec4(float(pick) / 255.0, textureLod(uSrc, mid, lod + 1.0).rgb);
}`;

/** Fundo: vídeo levemente apagado fora da moldura, com sombra em volta dela. */
export const BASE = `${EFFECT_HEAD}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec3 col = src(p);
  if (uAlpha > 0.0) {
    float d = max(sdQuad(p), 0.0);
    vec3 quiet = mix(vec3(luma(col)), col, 0.84) * 0.84;
    col = mix(col, quiet, uAlpha);
    col *= 1.0 - 0.36 * uAlpha * exp(-d / (26.0 * uPx));
  }
  outColor = vec4(col, 1.0);
}`;

/** Contorno luminoso e cantos da moldura. */
export const EDGE = `${EFFECT_HEAD}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  float d = sdQuad(p);
  float line = 1.0 - smoothstep(0.55 * uPx, 1.35 * uPx, abs(d));
  float glow = exp(-abs(d) / (7.0 * uPx)) * 0.34 + exp(-abs(d) / (24.0 * uPx)) * 0.12;
  glow *= mix(0.4, 1.0, smoothstep(-1.0, 1.0, d / uPx)); // discreto do lado de dentro
  float corner = 1e9;
  for (int i = 0; i < 4; i++) corner = min(corner, distance(p, uQuad[i]));
  float dotc = 1.0 - smoothstep(3.4 * uPx, 4.4 * uPx, corner);
  float hi = 0.55 + 0.45 * exp(-corner / (46.0 * uPx));
  vec3 col = mix(uAccent, vec3(1), 0.55) * line * hi + uAccent * glow + vec3(dotc);
  outColor = vec4(col * uAlpha, max(max(line * hi, dotc), glow) * uAlpha);
}`;

import { EFFECT_HEAD, EFFECT_FOOT } from './common.js';

const effect = (body) => `${EFFECT_HEAD}${body}${EFFECT_FOOT}`;

const CLEAN = effect(/* glsl */ `
vec3 effect(vec2 p, vec2 l) {
  vec3 c = src(p);
  c += (c - srcLod(p, 3.0)) * 0.25;
  float sheen = (1.0 - smoothstep(0.0, 0.16, abs(l.x * 0.8 + l.y * 0.5 - 0.42 - uTilt.x))) * 0.05;
  return c * 1.05 + sheen;
}`);

// Película iridescente: a imagem vira relevo, e o relevo decide a cor refletida.
const HOLO = effect(/* glsl */ `
vec3 spectrum(float t) { return 0.5 + 0.5 * cos(TAU * (t + vec3(0.0, 0.33, 0.67))); }
float height(vec2 p) { return luma(srcLod(p, 2.6)); }
vec3 effect(vec2 p, vec2 l) {
  float e = 4.0 * uPx;
  float expo = exposure();
  float hr = height(p + vec2(e, 0)), hl = height(p - vec2(e, 0));
  float hd = height(p + vec2(0, e)), hu = height(p - vec2(0, e));
  vec2 g = vec2(hr - hl, hd - hu) * expo;
  float calm = (hr + hl + hd + hu) * 0.25 * expo; // luz sem ruído, para a cor não tremer
  float t = uTime * uMotion;

  // Refração com dispersão: cada cor entorta um pouco diferente no relevo.
  g /= 1.0 + 2.2 * length(g); // contornos fortes não podem estourar em arco-íris
  vec2 bend = (g * 24.0 + uTilt * 7.0) * uPx;
  float spread = 1.0 + length(l - 0.5) * 2.2;
  vec3 img = vec3(src(p + bend * (1.0 + 0.45 * spread)).r, src(p + bend).g, src(p + bend * (1.0 - 0.45 * spread)).b) * expo;
  float L = luma(img);
  // Fantasma deslocado: a segunda camada que se vê em adesivo holográfico.
  float ghost = luma(srcLod(p - vec2(13.0 + 40.0 * uTilt.x, 7.0 + 40.0 * uTilt.y) * uPx, 1.5)) * expo;

  float flow = vnoise(l * vec2(2.6, 2.0) + vec2(t * 0.09, -t * 0.06)) + 0.5 * vnoise(l * 5.3 - t * 0.08);
  float phase = l.x * 0.75 + l.y * 0.5 + flow * 0.5 + dot(uTilt, vec2(2.4, 1.8)) + dot(g, vec2(1.25, 0.9)) + calm * 0.34 + t * 0.045;
  vec3 film = mix(spectrum(phase * 1.15), spectrum(phase * 2.3 + 0.18), 0.3);
  film = mix(vec3(0.62), film, 0.72);

  // Prata fria como base, para o rosto continuar legível.
  vec3 silver = mix(vec3(0.055, 0.045, 0.16), vec3(0.95, 0.97, 1.0), smoothstep(0.02, 0.92, L * 0.88 + ghost * 0.12));
  vec3 col = mix(silver, img, 0.22);
  // Meios-tons recebem mais cor; luzes ficam prateadas e sombras ficam fundas.
  float tint = 0.5 + 0.42 * smoothstep(0.0, 0.35, L) * (1.0 - smoothstep(0.55, 1.0, L));
  col *= mix(vec3(1.0), film * 1.36, tint);

  // Microrranhuras de difração em losangos, alternando a direção do brilho.
  vec2 tile = vec2(l.x * uBox.x + l.y * uBox.y, l.x * uBox.x - l.y * uBox.y) / (46.0 * uPx);
  float flip = mod(floor(tile.x) + floor(tile.y), 2.0);
  vec2 dir = flip > 0.5 ? vec2(0.94, 0.34) : vec2(-0.34, 0.94);
  vec2 foil = (l - 0.5) * uBox; // presa na película, não na tela
  float groove = 0.5 + 0.5 * sin(dot(foil, dir) * TAU / max(4.0, 4.0 * uPx));
  float facet = 0.5 + 0.5 * cos(TAU * (phase * 1.1 + flip * 0.5));
  col += film * groove * facet * facet * 0.11 * (0.35 + L);

  // Faixas de luz que correm quando a moldura inclina.
  float band = l.x * 0.86 + l.y * 0.5 + uTilt.x * 1.6 - uTilt.y - t * 0.07;
  float sheen = pow(0.5 + 0.5 * cos(TAU * band), 14.0);
  col += (0.55 + 0.45 * film) * sheen * (0.10 + 0.2 * L);

  // Purpurina: cada floco acende só num certo ângulo.
  vec2 gp = foil / (5.0 * uPx);
  vec2 id = floor(gp);
  vec2 rnd = hash22(id);
  float lit = pow(max(0.0, cos(TAU * (rnd.x + phase * 2.0 + t * 0.12))), 40.0) * step(0.86, rnd.y);
  float flake = 1.0 - smoothstep(0.0, 0.42, length(fract(gp) - 0.5 - (rnd - 0.5) * 0.4));
  col += mix(vec3(1), film, 0.35) * lit * flake * 1.1;

  // Borda que acende, como acrílico iluminado de lado.
  vec2 edge = min(l, 1.0 - l) * uBox;
  col += film * exp(-min(edge.x, edge.y) / (11.0 * uPx)) * 0.18;
  // Ombro suave no lugar de corte seco no branco.
  return mix(col, 1.0 - exp(-col * 1.7), smoothstep(0.6, 1.1, col));
}`);

const ASCII = effect(/* glsl */ `
vec3 effect(vec2 p, vec2 l) {
  ivec2 ip = ivec2(p), size = ivec2(uCell);
  ivec2 cell = ip / size, inside = ip - cell * size;
  vec4 info = texelFetch(uAux2, min(cell, textureSize(uAux2, 0) - 1), 0);
  int glyph = int(info.r * 255.0 + 0.5);
  float ink = texelFetch(uAux, ivec2(glyph * size.x + inside.x, inside.y), 0).r;

  vec3 c = info.gba;
  float L = luma(c);
  float top = max(max(c.r, c.g), c.b);
  vec3 hue = (c + 0.06) / (top + 0.06); // sombra não ganha cor de ruído
  hue = clamp(mix(vec3(luma(hue)), hue, 1.45), 0.0, 1.0);
  // Letra com a cor da cena, sempre acesa; fundo é a mesma cor quase apagada.
  float wave = 0.5 + 0.5 * cos(TAU * (l.y * 0.9 - uTime * 0.13 * uMotion));
  vec3 lit = hue * mix(0.55, 1.12, smoothstep(0.0, 0.6, L * exposure())) * (0.93 + 0.17 * pow(wave, 8.0));
  vec3 back = vec3(0.018, 0.016, 0.05) + hue * L * 0.13 + srcLod(p, 5.0) * 0.07;
  return mix(back, lit, ink);
}`);

const GLITCH = effect(/* glsl */ `
// Faixa horizontal: altura e ritmo próprios, deslocada só em alguns instantes.
float slice(float y, float h, float rate, float rarity, float salt) {
  float tick = floor(uTime * rate * uMotion);
  float id = floor(y / h + hash11(tick + salt) * 9.0);
  float on = step(rarity, hash21(vec2(id, tick) + salt));
  return on * (hash21(vec2(id + 31.7, tick * 1.7) + salt) * 2.0 - 1.0);
}
vec3 effect(vec2 p, vec2 l) {
  float w = uBox.x;
  float slow = floor(uTime * 2.0 * uMotion);
  float burst = step(0.45, hash11(slow * 1.13 + 4.0)) * step(0.5, uMotion);

  float shift = slice(p.y, 74.0 * uPx, 5.0, 0.66, 1.0) * 0.10 * (0.35 + 0.65 * burst)
              + slice(p.y, 21.0 * uPx, 9.0, 0.80, 7.0) * 0.17 * burst
              + slice(p.y, 4.0 * uPx, 13.0, 0.90, 13.0) * 0.06;
  shift += (vnoise(vec2(p.y / (3.0 * uPx), uTime * 24.0)) - 0.5) * 0.006 * uMotion;
  vec2 q = p + vec2(shift * w, 0.0);

  // Blocos corrompidos: pedaços de um quadro mais velho, fora do lugar.
  vec2 bs = vec2(58.0, 22.0) * uPx;
  vec2 bid = floor(p / bs);
  // Abaixo de 3 trocas por segundo: blocos grandes não podem piscar mais que isso.
  float tick = floor(uTime * 2.8 * uMotion);
  vec2 br = hash22(bid + tick * 2.3);
  float cluster = step(0.60, vnoise(bid * 0.33 + tick * 0.7));
  float bad = cluster * step(mix(0.84, 0.60, burst), br.x);
  vec2 jump = (hash22(bid * 1.9 + tick) - 0.5) * vec2(0.42, 0.18) * uBox;

  // Separação de cor em espectro: 7 amostras em vez de 3, sem degraus.
  float split = (3.5 + 7.0 * burst + abs(shift) * 90.0) * uPx;
  vec3 sum = vec3(0), weight = vec3(0);
  for (int i = 0; i < 7; i++) {
    float k = float(i) / 6.0 * 2.0 - 1.0;
    vec3 wgt = max(vec3(0), vec3(-k, 1.0 - abs(k) * 1.5, k)) + 0.02;
    vec2 at = q + vec2(k * split, k * split * 0.12);
    vec3 s = bad > 0.5 ? textureLod(uAux, (at + jump) / uRes, 0.0).rgb : src(at);
    sum += s * wgt; weight += wgt;
  }
  vec3 col = sum / weight;

  // Pixel sorting: trechos claros escorrem até encontrar uma parte escura.
  float lane = floor(p.y / (2.0 * uPx));
  float zone = smoothstep(0.55, 0.72, vnoise(vec2(p.y / (90.0 * uPx), floor(uTime * 1.6 * uMotion) * 5.1)));
  if (zone > 0.0) {
    float reach = (0.25 + 0.75 * hash11(lane + 9.0)) * 150.0 * uPx * zone;
    float cut = clamp(luma(textureLod(uSrc, vec2(0.5), 12.0).rgb) * 0.8, 0.08, 0.6);
    vec3 run = col;
    for (int i = 1; i <= 18; i++) {
      vec3 s = srcLod(vec2(q.x - reach * float(i) / 18.0, (lane + 0.5) * 2.0 * uPx), 1.0);
      float ls = luma(s);
      if (ls < cut) break;
      if (ls > luma(run) + 0.02) run = mix(run, s, 0.85);
    }
    col = mix(col, run, zone * 0.9);
  }

  // Cores trocadas nos blocos: ciano, magenta e verde de memória corrompida.
  if (bad > 0.5) {
    float kind = br.y;
    vec3 swap = kind < 0.4 ? col.brg : kind < 0.75 ? vec3(1.0 - col.r, col.g, 0.75 + 0.25 * col.b) : vec3(1.0, col.g * 0.35, 0.55 + col.b * 0.4);
    col = mix(col, floor(swap * 5.0 + 0.5) / 5.0, 0.82);
  }
  col = clamp(col * max(1.0, exposure()), 0.0, 1.0);
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.35);
  col *= 0.94 + 0.06 * step(0.5, fract(p.y / (3.0 * uPx)));
  col += (hash21(p + fract(uTime) * 91.0) - 0.5) * 0.05 * uMotion;
  return col;
}`);

const MOSH = effect(/* glsl */ `
vec3 mosh(vec2 p) { return textureLod(uAux, p / uRes, 0.0).rgb; }
vec3 effect(vec2 p, vec2 l) {
  vec3 c = mosh(p);
  // Meio macrobloco, alinhado com a grade real do passo MOSH.
  float mb = 8.0 * uRes.x / float(textureSize(uAux, 0).x);
  vec2 id = floor(p / mb), cell = (id + 0.5) * mb;
  vec3 low = vec3(0);
  for (int i = 0; i < 4; i++) low += mosh(cell + (vec2(i & 1, i >> 1) - 0.5) * 0.5 * mb);
  low *= 0.25;
  float base = luma(low), L = luma(c);
  // Croma em baixa resolução, mais forte onde a imagem velha se soltou da nova.
  float torn = smoothstep(0.05, 0.3, abs(L - luma(src(p))));
  vec3 col = L + mix(c - L, low - base, 0.7) * (1.15 + 0.45 * torn);
  vec3 blur = (mosh(p + vec2(1.5, 0) * uPx) + mosh(p - vec2(1.5, 0) * uPx) + mosh(p + vec2(0, 1.5) * uPx) + mosh(p - vec2(0, 1.5) * uPx)) * 0.25;
  col += (L - luma(blur)) * 0.5;
  // Erro de quantização por bloco: até uma parede lisa parece vídeo comprimido demais.
  float dc = floor(base * 14.0 + hash21(floor(id * 0.5))) / 14.0 - base;
  col = clamp((col + dc * mix(0.35, 0.8, torn)) * max(1.0, exposure()), 0.0, 1.0);
  return mix(col, col * col * (3.0 - 2.0 * col), 0.3);
}`);

const CRT = effect(/* glsl */ `
vec3 lin(vec3 c) { return c * c * (0.3 * c + 0.7); }
vec3 beam(vec2 q, vec3 chroma) {
  // Erro de convergência: vermelho e azul se afastam perto das bordas do tubo.
  float n = (q.x - 0.5) * 0.0045 + 0.0011;
  vec2 a = toView(q - vec2(n, 0)), b = toView(q + vec2(n, 0));
  vec3 c = vec3(srcLod(b, 1.0).r, srcLod((a + b) * 0.5, 1.0).g, srcLod(a, 1.0).b);
  float L = luma(c);
  return lin(clamp(L + mix(c - L, chroma, 0.6) * 1.28, 0.0, 1.0));
}
vec3 effect(vec2 p, vec2 l) {
  float t = uTime * uMotion;
  vec2 c = l * 2.0 - 1.0;
  vec2 w = c * (1.0 + vec2(0.05, 0.075) * c.yx * c.yx); // vidro abaulado
  vec2 q = w * 0.5 + 0.5;

  float r = 0.075 * min(uBox.x, uBox.y);
  vec2 a = abs(w) * uBox * 0.5 - uBox * 0.5 + r + 3.0 * uPx;
  float tube = length(max(a, 0.0)) + min(max(a.x, a.y), 0.0) - r;
  float glass = 1.0 - smoothstep(-1.2 * uPx, 1.2 * uPx, tube);

  // Leve tremor de sincronismo e uma faixa que sobe devagar.
  float roll = fract(q.y + t * 0.11);
  float hum = smoothstep(0.0, 0.12, roll) * (1.0 - smoothstep(0.12, 0.3, roll));
  vec2 s = q;
  s.x += (vnoise(vec2(q.y * 190.0, t * 38.0)) - 0.5) * 0.0016 + hum * 0.0022 * sin(q.y * 60.0 + t * 9.0);

  // Linhas de varredura: feixe gaussiano que engorda onde a imagem é clara.
  float lines = max(8.0, uBox.y / max(4.0, 4.6 * uPx));
  float y = s.y * lines, id = floor(y);
  // Croma borrado na horizontal, como sinal composto.
  vec2 v0 = toView(s), cx = vec2(0.006 * uBox.x, 0.0);
  vec3 soft = (srcLod(v0 + cx, 1.5) + srcLod(v0 - cx, 1.5) + srcLod(v0 - 2.0 * cx, 1.5)) / 3.0;
  soft -= luma(soft);
  vec3 col = vec3(0);
  for (int i = -1; i <= 1; i++) {
    float line = id + float(i) + 0.5;
    vec3 b = beam(vec2(s.x, line / lines), soft);
    vec3 dy = (y - line) / (0.32 + 0.24 * sqrt(b));
    col += b * exp(-dy * dy);
  }

  // Grade de fósforo só na vertical, no pixel real: assim não forma moiré com as linhas.
  float unit = max(1.0, floor(uPx + 0.35));
  float tri = mod(floor(gl_FragCoord.x / unit), 3.0);
  vec3 mask = vec3(tri < 0.5, tri > 0.5 && tri < 1.5, tri > 1.5);
  col *= mix(vec3(0.62), vec3(1.62), mask) * 1.42;

  // Halo: a luz espalha dentro do vidro.
  vec2 v = toView(q);
  vec3 halo = lin(srcLod(v, 3.6)) * 0.55 + lin(srcLod(v, 5.2)) * 0.45;
  col += halo * halo * 0.30 + halo * 0.10;

  float expo = max(1.0, exposure());
  col *= expo * expo * (1.0 + hum * 0.10); // ao quadrado: aqui a luz é linear
  col *= mix(0.42, 1.0, pow(clamp(16.0 * q.x * (1.0 - q.x) * q.y * (1.0 - q.y), 0.0, 1.0), 0.28));
  col = pow(col / (1.0 + 0.45 * col), vec3(1.0 / 2.15));
  col += (hash21(p + fract(uTime) * 57.0) - 0.5) * 0.035 * uMotion;

  // Reflexo da janela no vidro.
  float gl = 1.0 - smoothstep(0.1, 0.85, length((l - vec2(0.2, 0.08)) * vec2(1.0, 1.9)));
  col += vec3(0.75, 0.85, 1.0) * gl * gl * 0.085;

  // Moldura de plástico do tubo.
  vec3 rim = mix(vec3(0.035, 0.034, 0.045), vec3(0.15, 0.15, 0.18), (1.0 - smoothstep(0.0, 7.0, tube / uPx)) * (0.4 + 0.6 * l.y));
  return mix(rim, col, glass);
}`);

const DITHER = effect(/* glsl */ `
float bayer(ivec2 p) { // 8x8, calculada bit a bit
  int x = p.x & 7, y = p.y & 7, v = 0;
  for (int i = 0; i < 3; i++) {
    int bx = (x >> i) & 1, by = (y >> i) & 1;
    v |= ((bx ^ by) << (5 - 2 * i)) | (by << (4 - 2 * i));
  }
  return (float(v) + 0.5) / 64.0;
}
// Do escuro ao claro; vizinhos contrastam para o padrão de pontos aparecer.
const vec3 TONES[5] = vec3[5](
  vec3(0.090, 0.055, 0.235), vec3(0.365, 0.145, 0.560), vec3(0.905, 0.290, 0.420),
  vec3(1.000, 0.665, 0.300), vec3(1.000, 0.955, 0.830));
// Média dos dois últimos quadros: o ruído da webcam não faz os pontos piscarem.
float tap(vec2 c, float lod) {
  lod = max(0.0, lod + log2(float(textureSize(uSrc, 0).x) / uRes.x));
  vec2 uv = c / uRes;
  return 0.5 * (luma(textureLod(uSrc, uv, lod).rgb) + luma(textureLod(uAux, uv, lod).rgb));
}
vec3 effect(vec2 p, vec2 l) {
  float s = max(2.0, floor(3.0 * uPx + 0.5));
  ivec2 id = ivec2(floor(p / s));
  vec2 c = (vec2(id) + 0.5) * s;
  float lod = log2(s);
  float L = tap(c, lod), near = tap(c, lod + 1.6), far = luma(srcLod(c, 7.0));
  float scene = luma(textureLod(uSrc, vec2(0.5), 12.0).rgb);
  float d = L - near;
  L += sign(d) * max(abs(d) - 0.012, 0.0) * 1.1 + (L - far) * 0.22;
  L *= mix(1.0, 0.46 / max(scene, 0.12), 0.55);
  L = smoothstep(0.02, 0.98, L);
  float level = clamp(L, 0.0, 1.0) * 4.0;
  int k = int(min(floor(level) + step(bayer(id), fract(level)), 4.0));
  return TONES[k];
}`);

export const EFFECT_SHADERS = { clean: CLEAN, holo: HOLO, ascii: ASCII, glitch: GLITCH, mosh: MOSH, crt: CRT, dither: DITHER };

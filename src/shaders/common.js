// Convenção: toda posição é em pixels da tela com y para baixo, igual ao vídeo.
export const HEADER = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

export const VERT = `${HEADER}
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const LIB = /* glsl */ `
#define TAU 6.28318530718
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x),
             mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
`;

/** Uniforms e funções que todo efeito recebe. */
export const EFFECT_HEAD = `${HEADER}
uniform sampler2D uSrc;   // quadro atual, com mipmaps
uniform sampler2D uAux;   // textura extra do efeito
uniform sampler2D uAux2;
uniform vec2 uRes;        // tamanho da tela em px
uniform float uPx;        // quantos px reais valem 1 px de design
uniform float uTime;
uniform float uMotion;    // 1 normal, menor quando a pessoa pede menos movimento
uniform float uAlpha;
uniform float uReveal;    // 0..1 na troca de efeito
uniform vec2 uQuad[4];
uniform mat3 uToLocal;    // px -> 0..1 dentro da moldura
uniform mat3 uToView;     // 0..1 -> px
uniform vec2 uBox;        // largura e altura da moldura em px
uniform vec2 uTilt;
uniform vec2 uCell;       // célula do ASCII em px
uniform vec3 uAccent;
out vec4 outColor;
${LIB}
vec2 toLocal(vec2 p) { vec3 h = uToLocal * vec3(p, 1.0); return h.xy / h.z; }
vec2 toView(vec2 l) { vec3 h = uToView * vec3(l, 1.0); return h.xy / h.z; }
vec3 src(vec2 p) { return textureLod(uSrc, p / uRes, 0.0).rgb; }
// lod é relativo à tela, não à textura: 0 = nítido, n = média de 2^n px.
vec3 srcLod(vec2 p, float lod) {
  float bias = log2(float(textureSize(uSrc, 0).x) / uRes.x);
  return textureLod(uSrc, p / uRes, max(0.0, lod + bias)).rgb;
}
// Quarto escuro pede mais luz, parede clara pede menos: ganho pela média da cena.
float exposure() {
  float scene = luma(textureLod(uSrc, vec2(0.5), 12.0).rgb);
  return clamp(mix(1.0, 0.42 / max(scene, 0.1), 0.6), 0.75, 1.9);
}
float sdQuad(vec2 p) {
  float d = dot(p - uQuad[0], p - uQuad[0]);
  float s = 1.0;
  for (int i = 0, j = 3; i < 4; j = i, i++) {
    vec2 e = uQuad[j] - uQuad[i], w = p - uQuad[i];
    vec2 b = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-4), 0.0, 1.0);
    d = min(d, dot(b, b));
    bvec3 c = bvec3(p.y >= uQuad[i].y, p.y < uQuad[j].y, e.x * w.y > e.y * w.x);
    if (all(c) || all(not(c))) s = -s;
  }
  return s * sqrt(d);
}
`;

/** O efeito define vec3 effect(vec2 p, vec2 l); isto recorta na moldura e faz a troca. */
export const EFFECT_FOOT = /* glsl */ `
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  float d = sdQuad(p);
  float a = clamp(0.5 - d, 0.0, 1.0) * uAlpha;
  if (a <= 0.0) discard;
  vec2 l = toLocal(p);
  if (uReveal < 1.0) {
    vec2 cell = floor(p / (14.0 * uPx));
    float order = clamp(dot(l, vec2(0.62, 0.38)), 0.0, 1.0) * 0.62 + hash21(cell) * 0.38;
    a *= step(order, uReveal * 1.02);
    if (a <= 0.0) discard;
  }
  outColor = vec4(clamp(effect(p, l), 0.0, 1.0) * a, a);
}`;

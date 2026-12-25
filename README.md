# Moldura

Faça uma moldura com as mãos na frente da webcam: a área entre os dois indicadores e os dois dedões ganha um efeito visual, ao vivo. Os outros dedos levantados escolhem qual.

| Dedos levantados (somando as duas mãos) | Efeito |
| --- | --- |
| 0 | Só a moldura |
| 1 | Holográfico |
| 2 | ASCII |
| 3 | Glitch |
| 4 | Datamosh |
| 5 | CRT |
| 6 | Dithering |

Contam médio, anelar e mínimo de cada mão. Qualquer combinação vale.

## Rodar

Precisa de [Node](https://nodejs.org) 22.12 ou mais novo e um navegador com WebGL 2.

```sh
git clone https://github.com/albarez445/WebCam-effects-computer-vision.git
cd WebCam-effects-computer-vision
npm install
npm run dev
```

Abra http://localhost:5173 e clique em **Ligar câmera**. Na primeira vez o navegador baixa o modelo de mãos do Google (cerca de 8 MB) e guarda em cache. A imagem aparece logo, mas em computador simples o rastreador pode levar perto de um minuto para ficar pronto.

`npm test` roda os testes de gestos e geometria. `npm run build` gera a versão final em `dist/`; fora de `localhost` a câmera exige https.

## Atalhos

| Tecla | Ação |
| --- | --- |
| `1` a `6` | Fixa um efeito (de novo para soltar) |
| `0` ou `Esc` | Volta para os gestos |
| `S` | Salva foto |
| `R` | Grava vídeo |
| `F` | Tela cheia |
| `H` | Esconde a interface |

Foto, vídeo e tela cheia funcionam com a câmera ligada.

`?efeito=4` no endereço abre a demonstração já naquele efeito.

## Dicas para o rastreamento

- Luz de frente e as duas mãos inteiras na imagem.
- Mostre as palmas ou as costas das mãos, não o perfil.
- Em computador simples, feche outras abas: o rastreador e os efeitos dividem a placa de vídeo.

## Como funciona

- `src/tracker.worker.js`: MediaPipe Hand Landmarker em um worker, para a detecção não travar a tela.
- `src/gesture.js`: suaviza os pontos, monta o quadrilátero, conta dedos e prevê a posição entre detecções.
- `src/renderer.js` e `src/shaders/`: WebGL 2 sem bibliotecas. O datamosh estima movimento por blocos e arrasta a imagem antiga; o ASCII escolhe cada letra pela forma, não só pelo brilho.
- `src/demo.js`: cena e mãos desenhadas da abertura, que passam pelo mesmo código de gestos.

## Privacidade

O vídeo é processado no navegador e nunca é enviado. O MediaPipe enviaria estatísticas de uso ao Google; o worker bloqueia esse envio.

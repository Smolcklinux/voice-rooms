// Lote 4 (parte) — itens 23, 24 e 25 do check-up 2026-12-16:
// 23) molduras CSS em lista mais leves (pausa fora da tela, sem filter/
//     box-shadow/background-position animados em loop);
// 24) seletor de emojis com pôster na grade, animação só no hover/foco;
// 25) prévia de entrada só no cartão selecionado, demais pôster.
// Item 22 (entradas vetoriais) NÃO é mexido aqui.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const css = read('src/index.css');
const icons = read('src/components/icons.tsx');
const animatedEmoji = read('src/components/AnimatedEmoji.tsx');
const petEmojis = read('src/components/PetEmojis.tsx');
const euPanels = read('src/components/EuPanels.tsx');
const accessories = read('src/components/AccessoriesPanel.tsx');
const entryPoster = read('src/components/EntryPoster.tsx');

/* ---------- 23) molduras leves em lista ---------- */

// IntersectionObserver compartilhado (um só), com rootMargin para
// retomar antes de entrar na tela, e pausa geral com a aba escondida.
assert.match(icons, /let frameObserver: IntersectionObserver \| null = null;/, 'observador único compartilhado');
assert.match(icons, /new IntersectionObserver\(/, 'usa IntersectionObserver');
assert.match(icons, /rootMargin: '96px'/, 'retoma antes de aparecer');
assert.match(icons, /fallou-tab-hidden/, 'aba escondida pausa as molduras');
assert.match(icons, /frame-offscreen/, 'classe de pausa fora da tela');
// Só avatar com moldura paga o observador.
assert.match(icons, /if \(!hasFrame \|\| !frameRef\.current\) return;/, 'sem moldura, sem observador');
// CSS pausa anel, arte pintada e partículas frame-fx fora da tela.
assert.match(css, /\.avatar-frame\.frame-offscreen::before/, 'pausa o anel fora da tela');
assert.match(css, /\.avatar-frame\.frame-offscreen > \.avatar-frame-img/, 'pausa a arte pintada fora da tela');
assert.match(css, /\.avatar-frame\.frame-offscreen \.frame-fx::after/, 'pausa partículas fora da tela');
assert.match(css, /html\.fallou-tab-hidden \.avatar-frame/, 'pausa com aba escondida');
assert.match(css, /animation-play-state: paused !important;/, 'pausa de verdade, não remove a animação');

// Sem filter drop-shadow animado no loop da Constelação: só opacity/scale.
const constelacao = css.match(/@keyframes constelacao-brilho \{[^}]+\}[^}]+\}/)?.[0] ?? '';
assert.ok(constelacao.length > 0, 'constelacao-brilho existe');
assert.doesNotMatch(constelacao, /filter/, 'constelação sem filter no loop');
assert.match(constelacao, /opacity/, 'constelação cintila por opacity');
assert.match(constelacao, /scale/, 'constelação cintila por scale');

// Brilho neon: box-shadow fixo no ::after, pulso só de opacity.
const glow = css.match(/@keyframes frame-glow-pulse \{[^}]+\}[^}]+\}/)?.[0] ?? '';
assert.doesNotMatch(glow, /box-shadow/, 'glow neon sem box-shadow animado');
assert.match(glow, /opacity/, 'glow neon pulsa por opacity');
assert.match(css, /\.avatar-frame-neon::after \{[^}]*box-shadow:[^}]*animation: frame-glow-pulse/, 'sombra fixa + pulso de opacity no ::after');

// Neve de Natal: transform, não background-position.
const snow = css.match(/@keyframes frame-snow-fall \{[^}]+\}[^}]+\}/)?.[0] ?? '';
assert.doesNotMatch(snow, /background-position/, 'neve sem background-position animado');
assert.match(snow, /translateY\(26px\)/, 'neve desce por transform no período do padrão');
assert.match(css, /\.avatar-frame-natal \{\s*\/\*[^*]*\*\/\s*overflow: hidden;/, 'neve recortada no círculo');

// O momento continua: anéis ainda giram e reduced-motion desliga.
assert.match(css, /@keyframes frame-spin \{\s*to \{ transform: rotate\(360deg\); \}/, 'anel continua girando na tela');
assert.match(css, /\.avatar-frame-neon::after,/, 'reduced-motion cobre o ::after neon');

/* ---------- 24) seletor de emojis: pôster na grade ---------- */

// Botão do emoji animado: pôster parado, Lottie só com hover/foco.
assert.match(animatedEmoji, /onMouseEnter=\{\(\) => setActive\(true\)\}/, 'emoji anima no hover');
assert.match(animatedEmoji, /onFocus=\{\(\) => setActive\(true\)\}/, 'emoji anima no foco');
assert.match(animatedEmoji, /onMouseLeave=\{\(\) => setActive\(false\)\}/, 'emoji volta ao pôster ao sair');
assert.match(animatedEmoji, /active \? \(\s*<AnimatedEmojiView/, 'Lottie só monta ativo');
assert.match(animatedEmoji, /\{def\.emoji\}/, 'pôster é o caractere do emoji');
// A reação na sala continua animada (AnimatedEmojiView intacta).
assert.match(animatedEmoji, /lottie\.loadAnimation\(/, 'reação na sala continua Lottie');

// Pets da grade parados; só o ativo recebe a classe de animação.
assert.match(petEmojis, /active \? def\.anim : ''/, 'pet só anima ativo');
assert.match(petEmojis, /onMouseEnter=\{\(\) => setActive\(true\)\}/, 'pet anima no hover');
assert.match(petEmojis, /onFocus=\{\(\) => setActive\(true\)\}/, 'pet anima no foco');
assert.doesNotMatch(petEmojis, /className=\{`relative block \$\{def\.anim\}`\}/, 'pet não anima mais sempre');

/* ---------- 25) prévia de entrada só no selecionado ---------- */

assert.ok(entryPoster.length > 0, 'EntryPoster existe');
assert.match(entryPoster, /entry-poster-\$\{item\.id\}/, 'pôster identificável por item');
assert.doesNotMatch(entryPoster, /from '\.\/EntryEffect'|entryImages|<video|<img/, 'pôster não monta cena, imagem nem vídeo');

// Loja (EuPanels): preview condicionado ao selecionado, pôster nos demais.
assert.match(euPanels, /selected\?\.id === item\.id \? \(/, 'loja: prévia só no selecionado');
assert.match(euPanels, /<EntryPoster item=\{item\} \/>/, 'loja: pôster nos demais cartões');
assert.equal((euPanels.match(/<EntryEffectPreview/g) ?? []).length, 1, 'loja: um único ponto de prévia');

// Mochila (AccessoriesPanel): seleção por hover/foco/toque, padrão o vestido.
assert.match(accessories, /selectedEntryId === item\.id \? \(/, 'mochila: prévia só no selecionado');
assert.match(accessories, /const selectedEntryId = selectedId \|\| state\.equipped\['entry'\] \|\| '';/, 'mochila: padrão é o item vestido');
assert.match(accessories, /onMouseEnter=\{\(\) => setSelectedId\(item\.id\)\}/, 'mochila: hover seleciona');
assert.match(accessories, /<EntryPoster item=\{item\} hint=/, 'mochila: pôster nos demais cartões');
assert.equal((accessories.match(/<EntryEffectPreview/g) ?? []).length, 1, 'mochila: um único ponto de prévia');
// Tocar continua vestindo (comportamento da mochila preservado).
assert.match(accessories, /onClick=\{\(\) => \{ setSelectedId\(item\.id\); tap\(item\); \}\}/, 'mochila: toque seleciona e veste');

console.log('perf-lote4-itens23-25: ok');

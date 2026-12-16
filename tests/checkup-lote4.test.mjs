// LOTE 4 do check-up 2026-12-16: itens 41, 48, 49
// (App.tsx / Festa.tsx / EuTab.tsx / Planet.tsx).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const app = read('src/App.tsx');
const festa = read('src/components/Festa.tsx');
const eu = read('src/components/EuTab.tsx');
const planet = read('src/components/Planet.tsx');

/* 41 — nenhum Suspense invisível nos arquivos do lote; espera tem texto */
for (const [name, src] of [['App', app], ['Festa', festa], ['EuTab', eu], ['Planet', planet]]) {
  assert.doesNotMatch(src, /fallback=\{null\}/, `${name}: Suspense fallback null faz toque parecer morto`);
}
assert.match(app, /function OverlayFallback/, 'App: fallback visível reutilizável');
assert.match(app, /function TabFallback/, 'App: aba com esqueleto + texto');
assert.match(eu, /function PanelFallback/, 'Eu: painel lazy com espera visível');
assert.match(planet, /Abrindo o perfil…/, 'Planeta: perfil lazy com espera visível');

/* 41 — DM e grant: z distintos e sem se cobrir */
assert.match(app, /z-\[62\][^"]*max-w-md/, 'DM no topo em z-[62]');
assert.match(app, /z-\[61\][\s\S]{0,200}dmToast \? 'top-28' : 'top-3'/, 'grant z-[61] desce quando a DM está aberta');

/* 48 — modais/folhas com teto dvh e rolagem interna */
assert.equal((festa.match(/max-h-\[calc\(100dvh-2rem\)\][^"]*overflow-y-auto overscroll-contain/g) ?? []).length, 3,
  'Festa: 3 modais com max-height dvh + rolagem interna');
assert.doesNotMatch(eu, /max-h-\[\d+vh\]/, 'Eu: folhas em dvh, não vh');
assert.match(eu, /max-h-\[88dvh\] w-full max-w-lg overflow-y-auto overscroll-contain/,
  'Eu: configurações/convite/CP com teto e rolagem');
assert.match(planet, /max-h-\[85dvh\][^"]*overflow-y-auto overscroll-contain/, 'Planeta: filtros em dvh');

/* 48 — toast acima das folhas, sem cobrir presente grande (z-[70]) */
assert.match(festa, /z-\[60\][^"]*animate-pop-in/, 'Festa: toast acima dos modais z-50');
assert.match(eu, /z-\[85\][^"]*animate-pop-in/, 'Eu: toast acima das folhas z-70/80');
assert.match(app, /z-\[65\] max-w-\[calc\(100vw-2rem\)\][^"]*animate-pop-in/,
  'App na sala: aviso abaixo do vídeo de presente grande z-[70]');

/* 49 — Planeta: rAF pausa oculto/fora da tela, sem willChange permanente */
assert.match(planet, /document\.hidden \|\| !onScreen/, 'Planeta: rAF pausa com aba oculta/fora da tela');
assert.match(planet, /IntersectionObserver/, 'Planeta: globo fora da tela não pinta');
assert.match(planet, /now - lastPaint < 33/, 'Planeta: giro sozinho a ~30fps');
assert.doesNotMatch(planet, /willChange/, 'Planeta: sem willChange permanente nas bolhas');
assert.match(planet, /max-w-\[96px\][\s\S]{0,300}truncate/, 'Planeta: rótulos truncados com teto');

/* 49 — Festa: trava de carga + Em Alta por calor */
assert.match(festa, /loadInFlightRef/, 'Festa: trava de carga concorrente');
assert.match(festa, /loadPendingRef\.current = true/, 'Festa: pedido durante carga vira uma recarga');
assert.match(festa, /if \(c\.key === 'em-alta'\) setSortFilter\('calor'\)/, 'Em Alta ordena por calor, não riqueza');
assert.match(festa, /sortFilter === 'calor'[\s\S]{0,400}heatScore/, 'calor: participantes primeiro, heatScore desempata');

console.log('checkup-lote4: OK');

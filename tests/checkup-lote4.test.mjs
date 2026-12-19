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
assert.doesNotMatch(festa, /\{toast && \(/, 'Festa: sem render local; toast global z-84 acima dos modais');
// Toast profissional (2026-12-19): Eu não desenha toast local; quem
// desenha é o viewport global único z-84 (toast.css), acima das folhas.
assert.doesNotMatch(eu, /\{toast && \(/, 'Eu: sem render local de toast');
assert.match(read('src/components/toast.css'), /z-index: 84/, 'toast global z-84 acima das folhas');
assert.doesNotMatch(app, /z-\[65\] max-w-\[calc\(100vw-2rem\)\][^"]*animate-pop-in/, 'App: aviso passageiro no toast global, sem pílula local');

/* 49 — Planeta: rAF pausa oculto/fora da tela, sem willChange permanente */
assert.doesNotMatch(planet, /requestAnimationFrame/, 'Planeta sem globo: nenhum rAF contínuo');
assert.doesNotMatch(planet, /willChange/, 'Planeta: sem willChange permanente nas bolhas');

/* 49 — Festa: trava de carga + Em Alta por calor */
assert.match(festa, /requestGenerationRef/, 'Festa: trava de carga concorrente por geração');
assert.match(festa, /abortRef\.current\?\.abort\(\)/, 'Festa: pedido novo aborta a carga anterior');
assert.match(festa, /\['calor', 'Em Alta'\]/, 'Em Alta é ordenação por calor, sem categoria duplicada');
assert.match(read('src/lib/roomListPerf.ts'), /'calor'[\s\S]{0,400}roomHeatScore/, 'calor: participantes primeiro, heatScore desempata');

console.log('checkup-lote4: OK');

// Frente Eu combinado A (criador A, 84/100 — Gabriel, 2026-12-17).
// Conferência estática do contrato da implementação: barra única do
// app, SVIP/Aristocracia/CP/Nível Social nomeados, Riqueza × Carisma
// rotulados, família honesta (só neste aparelho), selo real do
// Gemini em tudo (Gabriel: selo em tudo, sem placeholder), sem
// laranja/emoji novo e nenhuma função do Eu antigo
// perdida (carteira/mochila/convide/tarefas/minha sala/configurações).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const eu = read('src/components/EuTab.tsx');
const panels = read('src/components/EuPanels.tsx');
const profile = read('src/components/UserProfile.tsx');
const badge = read('src/components/AdminBadge.tsx');
const nav = read('src/components/BottomNav.tsx');
const app = read('src/App.tsx');

// --- barra única: Planeta/Festa/Momentos/Mensagens/Eu, nesta ordem ---
const labels = [...nav.matchAll(/label: '([^']+)'/g)].map((m) => m[1]);
assert.deepEqual(
  labels,
  ['Planeta', 'Festa', 'Momentos', 'Mensagens', 'Eu'],
  'BottomNav é Planeta/Festa/Momentos/Mensagens/Eu, nesta ordem',
);
for (const id of ['nav-planeta', 'nav-festa', 'nav-momento', 'nav-mensagem', 'nav-eu']) {
  assert.ok(nav.includes(`testId: '${id}'`), `BottomNav tem ${id}`);
}
assert.equal(
  [...app.matchAll(/<BottomNav[\s>]/g)].length,
  1,
  'App monta a BottomNav uma única vez (barra única para todas as abas)',
);
// EuTab não tem barra própria: nem importa/monta a BottomNav, nem
// desenha outra barra fixa embaixo nem repete os testids da navegação.
assert.doesNotMatch(eu, /BottomNav|bottom-nav/, 'EuTab sem barra própria (BottomNav)');
assert.doesNotMatch(eu, /nav-(planeta|festa|momento|mensagem|eu)/, 'EuTab sem testid de navegação');
assert.doesNotMatch(eu, /fixed bottom-0/, 'EuTab sem barra fixa própria embaixo');
// Respiro final para a última linha não ficar atrás da barra única.
assert.match(eu, /pb-2[48]|pb-32/, 'EuTab com respiro final sobre a barra única');

// --- SVIP / Aristocracia / CP / Nível Social nomeados e funcionais ---
for (const label of ['SVIP', 'Aristocracia', 'CP']) {
  assert.match(
    eu,
    new RegExp(`label: '${label}'|>${label}<|>${label} `),
    `${label} nomeado na Eu (não some no redesign)`,
  );
}
assert.match(eu, /Nível Social Lv\. ?\{level\.level\}/, 'Nível Social nomeado com nível na Eu');
assert.match(eu, /panel === 'svip' && <SvipPanel/, 'painel SVIP abre de verdade');
assert.match(eu, /panel === 'aristocracy' && \(?\s*<AristocracyPanel/, 'painel Aristocracia abre de verdade');
assert.match(eu, /panel === 'cp' && \(/, 'painel CP abre de verdade');
assert.match(eu, /CP — Parceiro/, 'CP explicado como parceiro, não sigla muda');
assert.match(panels, /title="SVIP"/, 'painel SVIP nomeado');
assert.match(panels, /Aristocracia/, 'painel Aristocracia nomeado');

// --- Riqueza × Carisma rotulados, separados, sem número inventado ---
assert.match(
  eu,
  /Riqueza( Lv\. ?\{wealth\.level\}|<\/span>[\s\S]{0,200}Lv\. \{wealth\.level\})/,
  'Riqueza rotulada com nível',
);
assert.match(eu, /presentes que você enviou/, 'Riqueza rotulada pela origem: enviou');
assert.match(
  eu,
  /Carisma( Lv\. ?\{charisma\.level\}|<\/span>[\s\S]{0,200}Lv\. \{charisma\.level\})/,
  'Carisma rotulado com nível, separado da Riqueza',
);
assert.match(eu, /presentes que você recebeu/, 'Carisma rotulado pela origem: recebeu');
// Origem de cada um dita no código que alimenta a tela (enviados ×
// recebidos) — rótulo sem origem vira número solto.
assert.match(eu, /Riqueza = presentes ENVIADOS; Carisma = presentes RECEBIDOS/, 'origem Riqueza/Carisma declarada');

// --- família só neste aparelho, dito na Eu (não só dentro do painel) ---
assert.match(
  eu,
  /Família[\s\S]{0,220}?(só neste aparelho|neste celular|neste aparelho)|só neste aparelho[\s\S]{0,220}?[Ff]amília/,
  'Eu diz que a família por enquanto é só neste aparelho',
);
assert.match(eu, /data-testid="eu-family-card"/, 'cartão Família na Eu');
assert.match(eu, /panel === 'family' && <FamilyPanel/, 'painel Família abre de verdade');
assert.match(
  panels,
  /fica neste celular|neste aparelho/,
  'painel Família honesto: fica neste aparelho, sem prometer convite entre aparelhos',
);

// --- selo real do Gemini em tudo (Gabriel): placeholder fora ---
// Nenhum "selo em criação" (nem "selo admin em criação") nem
// testid de placeholder sobra na Eu, no perfil ou nos painéis.
for (const [name, src] of [['EuTab', eu], ['UserProfile', profile], ['EuPanels', panels]]) {
  assert.doesNotMatch(
    src,
    /selo[^<\n]{0,30}em criação/i,
    `${name} sem placeholder "selo em criação" (selo real no lugar)`,
  );
  assert.doesNotMatch(src, /seal-placeholder/, `${name} sem testid de placeholder de selo`);
}
// O selo de verdade é arte do Gemini (sealArt/SealBadge) dentro do
// AdminBadges, com a família de cargos: dono, equipe e staff/super
// admin — derivado do UID canônico, nunca de nome/bio/item.
assert.match(badge, /sealArt|SealBadge/, 'AdminBadge usa a arte real do selo (sealArt/SealBadge)');
assert.match(badge, /dono/i, 'selo do dono na família de selos');
assert.match(badge, /equipe/i, 'selo da equipe na família de selos');
assert.match(badge, /super admin|staff/i, 'selo staff/super admin na família de selos');
assert.match(badge, /canonicalUid\(uid\)/, 'selo só pelo UID canônico');
// E ele aparece onde o placeholder estava: Eu, perfil e medalhas.
assert.match(eu, /<StaffSealLarge uid=\{profile\.uid\}/, 'Eu: selo real único pelo UID no palco');
assert.doesNotMatch(eu, /<AdminBadges uid=\{profile\.uid\}/, 'Eu: selo do dono sem duplicar ao lado do nome');
assert.match(profile, /<(AdminBadges|SealBadge) uid=\{person\.uid\}/, 'perfil: selo real pelo UID ao lado do nome');
assert.match(panels, /AdminBadges|SealBadge|sealArt/, 'painel de medalhas: selo real, não espaço reservado');

// --- sem laranja e sem emoji novo no EuTab ---
assert.doesNotMatch(
  eu,
  /orange|#f97316|#fb923c|#ea580c|#ff7a00|#ff8c00/i,
  'EuTab sem laranja (cores do app: violeta/ciano/dourado da moeda)',
);
assert.doesNotMatch(
  eu,
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u,
  'EuTab sem emoji (ícone de interface, não emoji)',
);
assert.doesNotMatch(eu, /épico|raro|lendário/i, 'sem épico/raro/lendário na Eu');
assert.doesNotMatch(eu, />Vídeo</, 'sem selo Vídeo na Eu');

// --- funções/painéis preservados do Eu antigo bom ---
// Carteira cheia (cristais E ouros), não quadrado vazio.
assert.match(eu, /data-testid="eu-wallet-card"/, 'cartão Minha carteira');
assert.match(eu, /Minha carteira/, 'carteira nomeada');
assert.match(eu, /cristais[\s\S]{0,200}ouros/, 'carteira com cristais E ouros');
assert.match(eu, /panel === 'wallet' && \(?\s*<WalletPanel/, 'painel carteira abre de verdade');
// Mochila fácil de equipar.
assert.match(eu, /data-testid="eu-backpack-card"/, 'cartão Minha mochila');
assert.match(eu, /label: 'Mochila'|Minha mochila|ver mochila/, 'mochila nomeada');
assert.match(eu, /panel === 'accessories' && \(?\s*<AccessoriesPanel/, 'mochila abre de verdade');
// Convide e Ganhe.
assert.match(eu, /data-testid="eu-invite-earn-card"/, 'cartão Convide e Ganhe');
assert.match(eu, /Convide e Ganhe/, 'convide nomeado');
assert.match(eu, /panel === 'invite-earn' && \([\s\S]{0,200}<InvitePanel/, 'convide abre de verdade');
// Tarefas.
assert.match(eu, /label: 'Tarefas'|>\s*Tarefas\s*</, 'Tarefas nomeada na Eu');
assert.match(eu, /panel === 'tasks' && \(?\s*<TasksPanel/, 'painel tarefas abre de verdade');
// Minha sala (cartão único com ocupantes, entrar/editar; sem atalho duplicado).
assert.match(eu, /label: 'Minha sala'|>\s*Minha sala\s*</, 'Minha sala nomeada na Eu');
assert.match(eu, /Entrar na sala/, 'minha sala: entrar');
assert.match(eu, /Editar sala/, 'minha sala: editar');
// Configurações na engrenagem, com sair/excluir preservados.
assert.match(eu, /data-testid="eu-settings-btn"/, 'engrenagem de configurações');
assert.match(eu, /aria-label="Configurações"/, 'configurações nomeadas para acessibilidade');
assert.match(eu, /panel === 'settings' && \(/, 'painel configurações abre de verdade');
assert.match(eu, /Sair da conta/, 'configurações: sair da conta preservado');
assert.match(eu, /data-testid="eu-delete-account-btn"/, 'configurações: excluir conta preservado');

console.log('eu-combinado-a: ok');

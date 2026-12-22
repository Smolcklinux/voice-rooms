// Ranking no Eu (Gabriel, 2026-12-22): atalho na grade abre página
// própria Riqueza/Carisma/Popularidade, Semana/Mês/Total, pódio,
// lista e minha posição — só dado real, barra padrão visível, voltar.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const eu = read('src/components/EuTab.tsx');
const page = read('src/components/RankingPanel.tsx');
const lib = read('src/lib/ranking.ts');
const api = read('api/leaderboard.ts');

// Atalho na grade do Eu, sem tirar nenhum existente nem prateleira.
assert.match(eu, /label: 'Ranking', icon: 'trophy'[^}]*setPanel\('ranking'\)/, 'atalho Ranking abre a página');
for (const label of ['Mochila', 'Molduras', 'Entradas', 'Nível Social', 'SVIP', 'Aristocracia', 'CP', 'Medalha', 'Tarefas', 'Momento']) {
  assert.match(eu, new RegExp(`label: '${label}'`), `atalho ${label} preservado`);
}
assert.doesNotMatch(eu, /Prateleira do pet/, 'prateleira do pet continua fora');
assert.match(eu, /\| 'ranking'/, 'panel ranking na união');
assert.match(eu, /panel === 'ranking'[\s\S]*?<RankingPanel profile=\{profile\} onClose=\{closePanel\}/, 'render da página no Eu');

// Página: barra padrão visível (z-30 < BottomNav z-40), voltar screen.
assert.match(page, /fixed inset-0 z-30/, 'página abaixo da barra padrão');
assert.doesNotMatch(page, /z-50|BottomNav/, 'sem cobrir a barra nem barra própria');
assert.match(page, /useBackClose\(true, onClose, BACK_PRIORITY\.screen, 'ranking-eu'\)/, 'voltar fecha a página');
assert.match(page, /data-testid="ranking-back"/, 'botão voltar visível');

// Abas e períodos pedidos.
for (const label of ['Riqueza', 'Carisma', 'Popularidade', 'Semana', 'Mês', 'Total']) {
  assert.match(page, new RegExp(`label: '${label}'`), `aba/período ${label}`);
}
assert.match(page, /Pódio/, 'pódio top 3');
assert.match(page, /ranking-my-position/, 'minha posição fixa');
assert.match(page, /ranking-empty/, 'vazio honesto');
assert.match(page, /ranking-retry/, 'erro com tentar de novo');
assert.doesNotMatch(page, /épico|raro|lendário/i, 'sem selo de raridade');

// Dado real agregado no servidor: presentes de sala pública e seguidores.
assert.match(lib, /\/api\/leaderboard\?ranking=/, 'cliente busca ranking agregado');
assert.match(lib, /Authorization: `Bearer/, 'sessão exigida');
assert.doesNotMatch(lib, /gifts_log|from\('follows'\)/, 'celular não baixa histórico inteiro');
assert.match(api, /rankingPeriod === 'semana' \? 7/, 'semana = 7 dias');
assert.match(api, /rankingPeriod === 'mes' \? 30/, 'mês = 30 dias');
assert.match(api, /eq\('is_public', true\)[\s\S]*eq\('has_password', false\)/, 'só sala pública sem senha');
assert.match(api, /add\(riqueza, g\.from_uid/, 'riqueza = enviou');
assert.match(api, /add\(carisma, g\.to_uid/, 'carisma = recebeu');
assert.match(api, /add\(popularidade, f\.following_uid, 1\)/, 'popularidade = seguidores');
assert.match(api, /banned_at,banned_until/, 'banido permanente e temporário fora');
assert.match(api, /photo_removed_at/, 'foto removida pela staff não volta');
assert.match(api, /for \(const \[uid\] of list\) wanted\.add\(uid\)/, 'perfis de todos os pontuados, posição exata');
assert.doesNotMatch(api + lib, /Math\.random/, 'nenhuma pontuação inventada');

console.log('ranking-eu: ok');

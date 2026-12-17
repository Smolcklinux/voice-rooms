import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Planeta primeira tela (Gabriel, 2026-12-16): abas Popular/Descobrir/
// Novatos no topo da primeira dobra, palco de conhecidos online ao
// abrir, novato encontra gente/salas para conhecer, nunca abre vazio
// nem inventa dados. Modelo: Palco Vivo refinado 2.
const planet = readFileSync('src/components/Planet.tsx', 'utf8');
const nav = readFileSync('src/components/BottomNav.tsx', 'utf8');

// Abas novas, nesta ordem, e a aba antiga saiu.
assert.match(planet, /type PlanetTab = 'popular' \| 'discover' \| 'newcomer'/);
const tabsAt = planet.indexOf("label: 'Popular'");
assert.ok(tabsAt > -1 && tabsAt < planet.indexOf("label: 'Descobrir'"));
assert.ok(planet.indexOf("label: 'Descobrir'") < planet.indexOf("label: 'Novatos'"));
assert.doesNotMatch(planet, /'recommend'|Recomendados/, 'aba Recomendados antiga saiu');
// Abas renderizam ANTES do palco e do globo (primeira dobra).
assert.ok(planet.indexOf('role="tablist"') < planet.indexOf('data-testid="planet-stage"'));
assert.ok(planet.indexOf('data-testid="planet-stage"') < planet.indexOf('constellation-person-'));
// Abertura em Descobrir (palco acima já mostra a turma conhecida).
assert.match(planet, /useState<PlanetTab>\('discover'\)/);

// Palco: conhecidos = seguindo/seguidores reais online agora.
assert.match(planet, /export function stageKnownOnline/);
assert.match(planet, /following\.has\(u\.uid\) \|\| followers\.has\(u\.uid\)/);
assert.match(planet, /refreshFollowsFromCloud\(profile\.uid\)/, 'relações vêm da nuvem');
assert.match(planet, /Sua turma em casa/);
assert.match(planet, /data-testid="stage-join"/);
assert.match(planet, /Entrar junto com/, 'botão quente entra junto na sala pública');
// Sem conhecido online: gente/salas reais para conhecer, sem fingir turma.
assert.match(planet, /Gente para conhecer/);
assert.match(planet, /Nenhum conhecido online/);
assert.match(planet, /relationUids\.has\(u\.uid\)/, 'conhecido offline não vira "para conhecer"');
// Vazio honesto com saída (não abre vazio).
assert.match(planet, /Ainda não tem gente por aqui/);
assert.match(planet, /stageOnlyEmpty/, 'globo não duplica o vazio do palco');

// Bases por aba sobre UMA base só; filtros e contadores honestos.
assert.match(planet, /Popular também mostra gente real recente/, 'Popular não abre vazio com conta novata');
assert.match(planet, /quickCounts\[key\]/, 'contador do chip vem do mesmo filtro');
assert.match(planet, /applyPlanetFilters\(base, quickFilter, draft\.gender/);
assert.match(planet, /tabSubtitle/, 'linha honesta de contagem por aba');

// Popular: salas públicas com gente, mais movimentadas primeiro, com
// cadeado de senha sem revelar quem está dentro.
assert.match(planet, /export function sortPopularRooms/);
assert.match(planet, /!r\.isPrivate && \(r\.participants \?\? 0\) > 0/);
assert.match(planet, /Salas movimentadas agora/);
assert.match(planet, /com senha/);
assert.match(planet, /Ver todas as salas/);
assert.match(planet, /Nenhuma sala movimentada agora/);

// Novatos recentes com quando chegou (created_at real) e Seguir real.
assert.match(planet, /export function newcomerWhen/);
assert.match(planet, /chegou hoje/);
assert.match(planet, /followUser\(c, profile\.uid\)/);
assert.match(planet, /Seguir guarda a pessoa na sua turma do palco/);
assert.doesNotMatch(planet, /Seguir avisa quando/, 'sem promessa sem dependência no servidor');

// Busca por nome/UID continua.
assert.match(planet, /Buscar por nome ou UID/);
assert.match(planet, /searchUsers\(q, profile\.uid\)/);

// Barra inferior padrão intacta; sem laranja e sem emoji no Planeta.
for (const label of ['Planeta', 'Festa', 'Momentos', 'Mensagens', 'Eu']) {
  assert.match(nav, new RegExp(`label: '${label}'`));
}
assert.doesNotMatch(planet, /orange|#f97316|#fb923c|solargold/i, 'sem laranja');
assert.doesNotMatch(planet, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, 'sem emoji');
assert.doesNotMatch(planet, /épico|lendário/i);

console.log('planeta primeira tela ok');

// Mochila-Casa (83/100) + bolha com prazo (Gabriel, 2026-12-16, Opção B).
// Prazo/renovação/transição: lógica pura executada (merge do servidor)
// + paridade cliente x catálogo SQL da migração 071 (não aplicada aqui).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mergeServerOwned } from '../src/lib/walletDecision.ts';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const accessories = read('../src/lib/accessories.ts');
const social = read('../src/lib/social.ts');
const panel = read('../src/components/AccessoriesPanel.tsx');
const shop = read('../src/components/EuPanels.tsx');
const eu = read('../src/components/EuTab.tsx');
const sql = read('../supabase/migrations/071_mochila_casa_bolha_prazo.sql');
const rollback = read('../supabase/migrations/071_mochila_casa_bolha_prazo_rollback.sql');
const DAY = 86_400_000;
const now = Date.parse('2026-12-17T12:00:00-03:00');

// --- preço-base proposto: preço permanente antigo = price7 (7 dias) ---
const BUBBLES = [
  ['bubble-pink', 5, 20], ['bubble-fofo', 8, 30], ['bubble-ouro', 15, 60],
  ['bubble-neon', 20, 80], ['bubble-natal', 23, 90],
];
for (const [id, price1, price7] of BUBBLES) {
  assert.match(
    accessories,
    new RegExp(`id: '${id}', price7: ${price7},.*unlock: \\{ type: 'shop', price: ${price1} \\}`),
    `${id}: cliente price7=${price7} (1 dia=${price1})`,
  );
  assert.match(
    sql,
    new RegExp(`"bubble:${id}": \\["crystal", ${price1}, ${price7}, true,`),
    `${id}: SQL com prazo e mesmo price7`,
  );
  // 1/3/7/31 = round(price7 * 1/2/4/10 / 4); renovação = metade.
  const prices = [1, 2, 4, 10].map((mult) => Math.round((price7 * mult) / 4));
  assert.equal(prices[2], price7, `${id}: 7 dias custa o preço antigo`);
  assert.ok(prices[0] < prices[1] && prices[1] < prices[2] && prices[2] < prices[3], `${id}: prazos crescem`);
}
assert.match(sql, /PREÇO-BASE PROPOSTO/, 'preço-base declarado na migração');
assert.match(accessories, /Preço-base PROPOSTO/, 'preço-base declarado no cliente');

// --- categoria com prazo e exceções ---
assert.match(accessories, /TIMED_CATEGORIES.*new Set\(\['frame', 'entry', 'bubble'\]\)/s, 'bolha é categoria com prazo');
assert.match(accessories, /isNeverExpiringBubble/, 'bolha padrão nunca expira');
assert.match(sql, /item_id <> 'bubble-default'/, 'transição poupa a bolha padrão');
assert.match(sql, /if p_bubble = 'bubble-default' then\s+return true;/, 'servidor: padrão sempre vestível');

// --- transição justa: permanente antigo -> 31 dias sem custo ---
assert.match(sql, /kind = 'bubble'[\s\S]*?and permanent;/, 'transição só de bolha permanente');
assert.match(sql, /interval '31 days'/, 'transição de 31 dias no servidor');
assert.match(social, /export function migrateLegacyBubbleOwnership/, 'transição local existe');
assert.match(social, /bubbleTransitionExpiry\(now\)/, 'transição local usa 31 dias');
assert.match(accessories, /BUBBLE_TRANSITION_DAYS = 31/, '31 dias declarados');

// Merge: prova/linha permanente antiga de bolha não ressuscita permanente.
const isShop = (kind, id) => kind === 'bubble' && id !== 'bubble-default';
const merged = mergeServerOwned(
  { owned: { bubble: ['bubble-pink'] }, equipped: { bubble: 'bubble-pink' }, expires: {} },
  [{ kind: 'bubble', itemId: 'bubble-pink', expiresAt: null, permanent: true }],
  isShop, now, [],
);
assert.equal(merged.expires['bubble:bubble-pink'], now + 31 * DAY, 'merge converte permanente em 31 dias');
assert.equal(merged.equipped['bubble'], 'bubble-pink', 'quem já tinha continua vestido na transição');
// Segunda sincronização não estica o prazo de novo.
const merged2 = mergeServerOwned(
  merged,
  [{ kind: 'bubble', itemId: 'bubble-pink', expiresAt: null, permanent: true }],
  isShop, now + 10 * DAY, [],
);
assert.equal(merged2.expires['bubble:bubble-pink'], now + 31 * DAY, 'transição não renova sozinha');
// Vencida fica na mochila, mas desequipa.
const expired = mergeServerOwned(
  { owned: { bubble: ['bubble-pink'] }, equipped: { bubble: 'bubble-pink' }, expires: { 'bubble:bubble-pink': now - DAY } },
  [{ kind: 'bubble', itemId: 'bubble-pink', expiresAt: now - DAY, permanent: false }],
  isShop, now, [],
);
assert.ok(expired.owned['bubble'].includes('bubble-pink'), 'bolha vencida fica na mochila');
assert.equal(expired.equipped['bubble'], undefined, 'bolha vencida desequipa');

// --- prune/equipar no cliente ---
assert.match(social, /if \(!isTimedCategory\(category\)\)/, 'prune mantém item com prazo vencido na mochila');
assert.doesNotMatch(social, /category !== 'frame' && category !== 'entry'/, 'prune não apaga bolha vencida');
assert.match(social, /const expired =\s+isTimedCategory\(category\)/, 'equipar confere prazo de bolha');
assert.match(social, /return isTimedCategory\(category\)\s+\? ownAccessory\(category, id, \{ expiresAt: Date\.now\(\) \+ LEVEL_TIMED_DAYS/, 'nível coleta com 7 dias (moldura e bolha)');

// --- renovação: metade em ouros, antecipada somando dias ---
assert.match(sql, /p_kind not in \('frame', 'entry', 'bubble'\)/, 'servidor renova bolha');
assert.doesNotMatch(sql, /Renove quando vencer/, 'servidor não recusa renovação antecipada');
assert.match(sql, /greatest\(now\(\), coalesce\(owned\.expires_at, now\(\)\)\)\s+\+ make_interval\(days => p_days\)/, 'renovação soma na validade atual');
assert.match(sql, /gold_price := greatest\(1, round\(crystal_price::numeric \/ 2\)::integer\)/, 'renovação é metade do preço');
assert.match(sql, /when 'bubble-green' then 2/, 'bolha verde prova pelo nível 2');
assert.match(sql, /when 'bubble-purple' then 5/, 'bolha roxa prova pelo nível 5');
assert.match(panel, /Renovar antes de vencer \(soma dias\)/, 'mochila oferece renovação antecipada');
assert.match(panel, /Math\.max\(nowMs, renewCurrentExpiry\) \+ renewDays/, 'folha mostra nova data somando dias');
assert.match(panel, /Nada foi cobrado/, 'erro de renovação diz que nada foi cobrado');

// --- Mochila-Casa: palco, abas, equipar em botão, validade com data ---
assert.match(panel, /Minha mochila/, 'nome é Minha mochila');
assert.match(panel, /useState\('frame'\)/, 'mochila abre em Molduras');
for (const label of ['Molduras', 'Entradas', 'Bolhas', 'Pet', 'Mais']) {
  assert.match(panel, new RegExp(`label: '${label}'`), `aba ${label}`);
}
assert.match(panel, /Cadeira da sala/, 'palco mostra a cadeira');
assert.match(panel, /Seu perfil/, 'palco mostra o perfil ao lado');
assert.match(panel, /Oi, cheguei na sala!/, 'palco mostra a bolha com frase real');
assert.match(panel, /Equipado — tirar/, 'equipar/desequipar em palavras no botão');
assert.match(panel, /validityLabel\(expAt, nowMs\)/, 'validade sempre com data');
assert.doesNotMatch(panel, /LottieFiles/, 'rodapé vetorial antigo saiu');
assert.doesNotMatch(panel, /loja é simulada/, 'FAQ defasado saiu');

// --- Loja: busca, já tem/estender, confirmação com saldo depois ---
assert.match(shop, /data-testid="shop-search"/, 'loja tem busca');
assert.match(shop, /Você já tem · \{validityLabel\(exp\)\}/, 'loja diz já tem com data');
assert.match(shop, /Estender validade/, 'loja estende somando dias');
assert.match(shop, /Comprar e equipar/, 'confirmação: comprar e equipar');
assert.match(shop, /Só comprar, equipar depois/, 'confirmação: só comprar');
assert.match(shop, /Saldo: \{balance\.toLocaleString\('pt-BR'\)\} →/, 'confirmação mostra saldo antes → depois');
assert.match(shop, /Nada foi cobrado/, 'erro de compra visível e honesto');
assert.doesNotMatch(shop, /Loja simulada/, 'texto de loja simulada saiu');

// --- Eu: cartões grandes juntos, sem duplicar nas grades ---
assert.match(eu, /data-testid="eu-backpack-card"/, 'cartão Minha mochila no Eu');
// Forma nova (Eu A): Loja é atalho da grade com testId próprio;
// o botão renderiza data-testid a partir dele — mesmo cartão,
// mesmo destino (painel shop), sem voltar ao cartão grande antigo.
assert.match(
  eu,
  /\{ label: 'Loja', icon: 'store', onClick: \(\) => setPanel\('shop'\), testId: 'eu-shop-card' \}/,
  'atalho Loja no Eu abre a loja com testId eu-shop-card',
);
assert.match(
  eu,
  /data-testid=\{shortcut\.testId \?\? `eu-shortcut-\$\{shortcut\.label\}`\}/,
  'grade renderiza o testId do atalho como data-testid no botão',
);
assert.match(eu, /vencendo/, 'cartão avisa item vencendo');
assert.doesNotMatch(eu, /label: 'Meus acessórios'/, 'nome antigo saiu do Eu');

// --- migração/rollback íntegros ---
assert.match(sql, /^begin;/m, '071 transacional');
assert.match(sql, /^commit;/m, '071 fecha transação');
assert.match(sql, /falou_bubble_allowed/, '071 cria regra da bolha vestida');
assert.match(rollback, /drop function if exists public\.falou_bubble_allowed/, 'rollback tira a regra nova');
assert.match(rollback, /"bubble:bubble-pink": \["crystal", 20, 0, false/, 'rollback volta bolha permanente');

console.log('mochila-casa-bolha-prazo: ok');

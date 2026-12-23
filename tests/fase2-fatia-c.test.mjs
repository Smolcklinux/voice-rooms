// Fase 2 fatia C (migração 055): ouro e posse de loja no servidor.
// SQL não é aplicado aqui: o teste confere as proteções no arquivo,
// o catálogo do servidor contra o catálogo real do cliente e a
// lógica pura de decisão/idempotência do cliente.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const sql = read('../supabase/migrations/055_fase2_ouro_posse_loja.sql');
const rollback = read('../supabase/migrations/055_fase2_ouro_posse_loja_rollback.sql');

// Transacional, com a proteção da gift_refund antiga logo após begin.
assert.match(sql, /^begin;\n\n-- Banco tem função antiga gift_refund/m, 'abre transação');
assert.match(sql, /set local check_function_bodies = off;/, 'check_function_bodies off');
assert.ok(
  sql.indexOf('set local check_function_bodies = off;') < sql.indexOf('create table'),
  'proteção antes de qualquer DDL',
);
assert.match(sql, /^commit;/m, 'fecha transação');

// Tabelas com RLS sem políticas (sem acesso direto do cliente).
for (const table of [
  'owned_items', 'gold_claims', 'checkin_state', 'lucky_bags',
  'lucky_bag_claims', 'megaphone_sends', 'falou_migration_marks',
]) {
  assert.match(sql, new RegExp(`create table if not exists public\\.${table}`), `tabela ${table}`);
  assert.match(
    sql,
    new RegExp(`alter table public\\.${table} enable row level security`),
    `RLS ligada em ${table}`,
  );
}
assert.doesNotMatch(sql, /create policy/, 'sem política: só RPC security definer');
assert.match(
  sql,
  /primary key \(uid, kind, item_id\)/,
  'owned_items PK uid+kind+item',
);
assert.match(
  sql,
  /primary key \(uid, claim_day, source, ref\)/,
  'claim uma vez por fonte/dia',
);
assert.match(sql, /primary key \(bag_id, uid\)/, 'saco: uma parte por pessoa');
assert.match(sql, /unique \(bag_id, share_index\)/, 'saco: parte não repete');

// Ouro ganho: valores do servidor, teto 300, dia de São Paulo.
assert.match(sql, /array\[20, 25, 30, 35, 40, 50, 80\]/, 'check-in 7 dias');
assert.match(sql, /when 'friends' then 20/, 'tarefa friends 20');
assert.match(sql, /when 'party' then 30/, 'tarefa party 30');
assert.match(sql, /when 'ludo' then 25/, 'tarefa ludo 25');
assert.match(sql, /when 'tip-live' then 20/, 'tarefa tip-live 20');
assert.match(sql, /wanted := 50;\n    label := 'Baú do tesouro/, 'baú do tesouro 50');
assert.match(sql, /wanted := 30;\n    label := 'Baú da família'/, 'baú da família 30');
assert.match(sql, /wanted := 100;\n    label := 'Meta diária/, 'meta da sala 100');
assert.match(sql, /least\(wanted, greatest\(0, 300 - earned\)\)/, 'teto anti-farm 300/dia');
assert.match(sql, /America\/Sao_Paulo/, 'dia em America/Sao_Paulo');
assert.match(
  sql,
  /allowed <= 0 and p_source <> 'task'/,
  'teto cheio não marca check-in/baú (fica para amanhã)',
);
assert.match(sql, /cs\.last_day = today - 1 then cs\.streak \+ 1 else 1/, 'sequência do check-in no servidor');
assert.doesNotMatch(sql, /gold_claim\(p_source text, p_ref text default ''\)[\s\S]{0,120}p_amount/, 'claim não aceita valor do cliente');

// Troca cristal->ouro transacional com teto.
assert.match(sql, /exchange_crystal_gold\(p_key text\)/, 'RPC de troca');
assert.match(sql, /exchanged \+ 100 > 500/, 'teto de 500 cristais/dia na troca');
assert.match(sql, /'crystal', -100, 'Troca de cristais por ouros'/, 'debita 100 cristais');
assert.match(sql, /'gold', 70, 'Troca de cristais'/, 'credita 70 ouros');
assert.match(sql, /existing\.delta <> -100/, 'chave repetida devolve prova sem trocar de novo');

// Catálogo do servidor espelha accessories.ts (preço/moeda/prazo).
// A 071 (Mochila-Casa) republicou o catálogo com a bolha com prazo;
// a paridade é contra a versão mais nova, o resto do teste é da 055.
const accessories = read('../src/lib/accessories.ts');
const catalogSql = read('../supabase/migrations/071_mochila_casa_bolha_prazo.sql');
const catalogMatch = catalogSql.match(/falou_shop_catalog\(\)[\s\S]*?select '(\{[\s\S]*?\})'::jsonb/);
assert.ok(catalogMatch, 'catálogo JSON no SQL');
const serverCatalog = JSON.parse(catalogMatch[1]);
const cats = accessories.split(/\n  \{\n    id: '(\w+)',/);
let shopCount = 0;
for (let i = 1; i < cats.length; i += 2) {
  const cat = cats[i];
  const body = cats[i + 1];
  const re = /\{ id: '([^']+)',(?: frameScale:[^,]+, frameCenter: \[[^\]]+\],)?(?: price7: (\d+),)? name: '([^']+)',.*?unlock: \{ type: 'shop', price: (\d+) \}(?:, price7: (\d+))?/g;
  for (const m of body.matchAll(re)) {
    shopCount += 1;
    const [, id, price7Before, name, price, price7After] = m;
    const price7 = price7Before ?? price7After;
    const entry = serverCatalog[`${cat}:${id}`];
    assert.ok(entry, `catálogo do servidor tem ${cat}:${id}`);
    assert.equal(entry[0], cat === 'pet' ? 'gold' : 'crystal', `${id} moeda`);
    assert.equal(entry[1], Number(price), `${id} preço base`);
    assert.equal(entry[2], Number(price7 ?? 0), `${id} price7`);
    assert.equal(entry[3], cat === 'frame' || cat === 'entry' || cat === 'bubble', `${id} prazo`);
    assert.equal(entry[4], name, `${id} nome`);
  }
}
assert.equal(Object.keys(serverCatalog).length, shopCount, 'catálogo sem item a mais nem a menos');
assert.match(sql, /when 1 then 1 when 3 then 2\s*\n\s*when 7 then 4 when 31 then 10/, 'multiplicadores 1/2/4/10');
assert.match(sql, /round\(p_price7::numeric \* mult \/ 4\)/, 'price7 proporcional');
assert.match(sql, /greatest\(now\(\), coalesce\(owned\.expires_at, now\(\)\)\)\s*\n\s*\+ make_interval\(days => p_days\)/, 'renovar soma dias na validade');
assert.match(sql, /Item permanente não tem prazo/, 'permanente sem prazo');
assert.match(sql, /already_owned/, 'permanente já possuído não debita de novo');

// Renovação com ouro: metade do preço, posse anterior provada.
assert.match(sql, /shop_renew_gold\(/, 'RPC de renovação');
assert.match(sql, /greatest\(1, round\(crystal_price::numeric \/ 2\)::integer\)/, 'metade do preço em ouros');
assert.match(sql, /Sem posse anterior deste item para renovar/, 'renovar exige posse provada');
assert.match(sql, /'frame-oficial'|'frame-constelacao-'/, 'Oficial/Constelação fora da renovação (permanentes)');

// Vestir moldura de loja exige posse; regras da casa preservadas.
assert.match(sql, /falou_owned_valid\(p_uid, 'frame', p_frame\)\s*\n\s*or public\.falou_panel_grant_valid\(p_uid, p_frame\)/, 'loja exige posse ou painel');
assert.match(sql, /if p_frame = 'frame-oficial' then\s*\n\s*return p_uid = 1;/, 'Oficial só UID 1');
assert.match(sql, /p_frame = 'frame-constelacao-' \|\| p_pet_id/, 'Constelação do próprio pet');
assert.match(sql, /055-legacy-equipped-frame/, 'legado só na primeira aplicação');
assert.match(sql, /now\(\) \+ interval '7 days'/, 'legado de 7 dias para quem já vestia');
assert.match(sql, /on conflict \(uid, kind, item_id\) do nothing/, 'legado idempotente');
assert.doesNotMatch(sql.replace(/^--.*$/gm, ''), /profiles\.gold|\bp\.gold\b/, 'profiles.gold não é prova de ouro');

// Saco da sorte e megafone no servidor.
assert.match(sql, /lucky_bag_send\(/, 'saco nasce com débito');
assert.match(sql, /p_total > 1000/, 'saco teto 1.000');
assert.match(sql, /shares_sum <> p_total/, 'partes somam o total');
assert.match(sql, /bag\.from_uid = me/, 'remetente não pega o próprio saco');
assert.match(sql, /1000 - credited_today/, 'teto de crédito do saco 1.000/dia');
assert.match(sql, /interval '90 seconds'/, 'saco expira em 90s');
assert.match(sql, /expires_at \+ interval '30 seconds'/, 'graça de 30s');
assert.match(sql, /Saco da sorte sem prova no servidor/, 'saco forjado não credita');
assert.match(sql, /megaphone_begin\(p_key text\)/, 'megafone reserva');
assert.match(sql, /megaphone_confirm\(p_key text\)/, 'megafone confirma com débito');
assert.match(sql, /'gold', -500, 'Megafone'/, 'megafone 500 ouros');
assert.match(sql, /interval '10 minutes'/, 'cooldown de 10 min no servidor');

// RPCs só para autenticado; helpers revogados.
for (const fn of [
  'gold_claim(text, text)', 'gold_daily_get()', 'exchange_crystal_gold(text)',
  'shop_buy(text, text, integer, text)', 'shop_renew_gold(text, text, integer, text)',
  'owned_items_get()',
  'lucky_bag_send(text, integer, integer, integer[], text, text)',
  'lucky_bag_claim(text)', 'lucky_bag_refund(text)',
  'megaphone_begin(text)', 'megaphone_confirm(text)', 'megaphone_cancel(text)',
]) {
  assert.match(
    sql,
    new RegExp(`grant execute on function public\\.${fn.replace(/[()\[\]]/g, '\\$&')} to authenticated`),
    `${fn} só autenticado`,
  );
}
for (const helper of ['falou_shop_catalog()', 'falou_owned_valid(bigint, text, text)', 'falou_today_sp()']) {
  assert.match(
    sql,
    new RegExp(`revoke all on function public\\.${helper.replace(/[()\[\]]/g, '\\$&')} from authenticated`),
    `${helper} revogado do cliente`,
  );
}

// Rollback desfaz sem apagar a carteira da 054.
assert.match(rollback, /drop table if exists public\.owned_items/, 'rollback apaga posse');
assert.match(rollback, /drop function if exists public\.shop_buy/, 'rollback apaga shop_buy');
assert.match(rollback, /frame-fofo','frame-neon-vivo'/, 'rollback volta à regra da 053');
assert.doesNotMatch(rollback, /drop table if exists public\.wallets/, 'rollback mantém carteira da 054');

// Cliente: decisão pura.
const {
  decideAdoption,
  decideGoldTransition,
  parseGoldClaimProof,
  parseShopProof,
  parseOwnedItems,
  mergeServerOwned,
  classifyWalletError,
} = await import('../src/lib/walletDecision.ts');

// Sem a 055 vale a fatia B; com a 055 o ouro do servidor manda sempre.
assert.deepEqual(
  decideAdoption({ crystals: 5, gold: 1750 }, { crystals: 9, gold: 1000 }, true),
  { crystals: 9, gold: 1750 },
  'sem 055: ouro local preservado depois da primeira sync',
);
assert.deepEqual(
  decideAdoption({ crystals: 5, gold: 1750 }, { crystals: 9, gold: 1000 }, true, true),
  { crystals: 9, gold: 1000 },
  'com 055: ouro do servidor é a verdade',
);
assert.equal(
  decideGoldTransition({ crystals: 0, gold: 1750 }, { crystals: 0, gold: 1000 }, false).notice,
  true,
  'primeira adoção diferente avisa',
);
assert.equal(
  decideGoldTransition({ crystals: 0, gold: 1000 }, { crystals: 0, gold: 1000 }, false).notice,
  false,
  'saldo igual não avisa',
);
assert.equal(
  decideGoldTransition({ crystals: 0, gold: 1750 }, { crystals: 0, gold: 1000 }, true).notice,
  false,
  'depois da transição não avisa de novo',
);

const claim = parseGoldClaimProof({
  status: 'claimed', credited: 20, requested: 25, streak: 3,
  crystals: 10, gold: 1020, earned_today: 20, duplicate: false,
});
assert.equal(claim?.credited, 20);
assert.equal(parseGoldClaimProof({ ...claim, earned_today: 301, status: 'claimed', requested: 25, streak: 3, crystals: 10, gold: 1, duplicate: false }), null, 'ganho acima do teto não adota');
assert.equal(parseGoldClaimProof(null), null);

const proof = parseShopProof(
  {
    kind: 'frame', item_id: 'frame-fofo', price: 160, currency: 'crystal',
    expires_at: '2027-01-01T00:00:00Z', permanent: false,
    crystals: 840, gold: 1000, duplicate: false, already_owned: false,
  },
  'frame',
  'frame-fofo',
);
assert.equal(proof?.price, 160);
assert.equal(
  parseShopProof(
    { kind: 'frame', item_id: 'frame-fofo', price: 1, currency: 'crystal', expires_at: null, permanent: false, crystals: 0, gold: 0, duplicate: false, already_owned: false },
    'frame', 'frame-fofo',
  ),
  null,
  'item com prazo sem validade não adota',
);

const owned = parseOwnedItems([
  { kind: 'pet', item_id: 'pet-coroa-real', expires_at: null, permanent: true },
  { kind: 'frame', item_id: 'frame-fofo', expires_at: '2027-01-01T00:00:00Z', permanent: false },
]);
assert.equal(owned?.length, 2);
assert.equal(parseOwnedItems([{ kind: 'pet' }]), null, 'posse torta não adota');

// Merge: loja manda o servidor; fora da loja fica; vestido sem posse sai.
const isShop = (kind, id) =>
  ['frame:frame-fofo', 'pet:pet-coroa-real', 'wave:wave-neon'].includes(`${kind}:${id}`);
const merged = mergeServerOwned(
  {
    owned: { frame: ['frame-fofo', 'frame-purple'], pet: ['pet-coroa-real'], wave: ['wave-neon'] },
    equipped: { frame: 'frame-fofo', wave: 'wave-neon' },
    petEquipped: ['pet-coroa-real'],
    expires: { 'frame:frame-fofo': 1, 'frame:frame-purple': 9999999999999 },
  },
  owned,
  isShop,
  Date.parse('2026-12-16T00:00:00Z'),
);
assert.deepEqual(merged.owned.frame.sort(), ['frame-fofo', 'frame-purple'], 'nível fica, loja vem do servidor');
assert.deepEqual(merged.owned.wave, [], 'onda de loja sem prova sai da mochila');
assert.equal(merged.equipped.wave, undefined, 'vestido sem posse desequipa');
assert.equal(merged.equipped.frame, 'frame-fofo', 'vestido com posse válida fica');
assert.deepEqual(merged.petEquipped, ['pet-coroa-real']);
assert.equal(merged.expires['frame:frame-fofo'], Date.parse('2027-01-01T00:00:00Z'), 'validade do servidor');
assert.equal(merged.expires['frame:frame-purple'], 9999999999999, 'validade fora da loja intacta');

assert.equal(classifyWalletError('function public.shop_buy() does not exist'), 'missing');
assert.equal(classifyWalletError('Sem posse anterior deste item para renovar'), 'definitive');
assert.equal(classifyWalletError('Saco da sorte sem prova no servidor.'), 'definitive');
assert.equal(classifyWalletError('Limite de troca de hoje atingido'), 'definitive');
assert.equal(classifyWalletError('TypeError: Failed to fetch'), 'failed', 'rede é incerto, nunca fallback local');

// Cliente ligado nas RPCs com chave pendente e fallback honesto.
const walletServer = read('../src/lib/walletServer.ts');
for (const rpc of [
  'gold_claim', 'gold_daily_get', 'exchange_crystal_gold', 'shop_buy',
  'shop_renew_gold', 'owned_items_get', 'lucky_bag_send', 'lucky_bag_claim',
  'lucky_bag_refund', 'megaphone_begin', 'megaphone_confirm', 'megaphone_cancel',
]) {
  assert.match(
    walletServer,
    new RegExp(`(sb\\.rpc\\('${rpc}'|shopRpc\\(uid, '${rpc}')`),
    `cliente chama ${rpc}`,
  );
}
assert.match(walletServer, /pendingKey\(uid, fingerprint\)/, 'chave pendente reusada');
assert.match(walletServer, /takeGoldTransitionNotice/, 'aviso de transição do ouro');
assert.match(walletServer, /mergeServerOwned/, 'posse do servidor sincroniza a mochila');

const room = read('../src/components/RoomView.tsx');
assert.match(room, /luckyBagSendOnServer\(/, 'saco debita no servidor');
assert.match(room, /luckyBagClaimOnServer\(/, 'pegar saco credita no servidor');
assert.match(room, /megaphoneBeginOnServer\(/, 'megafone reserva no servidor');
assert.match(room, /megaphoneConfirmOnServer\(/, 'megafone debita só com entrega');
assert.match(room, /claimGoldOnServer\(profile\.uid, 'treasure'/, 'baú do tesouro no servidor');
assert.match(room, /isGoldServerMode\(profile\.uid\)\) return;/, 'wire não credita saco com a 055');

const walletPanel = read('../src/components/WalletPanel.tsx');
const checkinAction = read('../src/lib/checkinAction.ts');
assert.match(checkinAction, /claimGoldOnServer\(uid, 'checkin'/, 'check-in no servidor');
assert.match(walletPanel, /performCheckin\(profile\.uid\)/, 'carteira usa o check-in compartilhado');
assert.match(walletPanel, /exchangeOnServer\(profile\.uid\)/, 'troca no servidor');
assert.match(walletPanel, /takeMigrationNotice\(profile\.uid\)/, 'aviso honesto de migração/quarentena na carteira (094: ouro migra)');

const shop = read('../src/components/EuPanels.tsx');
assert.match(shop, /shopBuyOnServer\(/, 'loja compra no servidor');
assert.match(shop, /claimGoldOnServer\(uid, 'family_chest'/, 'baú da família no servidor');
const tasks = read('../src/components/TasksPanel.tsx');
assert.match(tasks, /claimGoldOnServer\(profile\.uid, 'task'/, 'tarefa paga no servidor');
const backpack = read('../src/components/AccessoriesPanel.tsx');
assert.match(backpack, /shopRenewGoldOnServer\(/, 'renovação com ouro no servidor');
const studio = read('../src/components/PetStudio.tsx');
assert.match(studio, /shopBuyOnServer\(\s*\n?\s*profile\.uid, 'pet'/, 'loja do pet no servidor');

console.log('fase2-fatia-c: OK');

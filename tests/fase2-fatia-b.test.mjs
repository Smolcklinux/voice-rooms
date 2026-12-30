// Fase 2 fatia B (migração 054): carteira no servidor. SQL não é
// aplicado aqui: o teste confere as proteções no arquivo e a lógica
// pura do cliente (adoção de saldo, prova, classificação de erro).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(
  new URL('../supabase/migrations/054_fase2_carteira_servidor.sql', import.meta.url),
  'utf8',
);
const rollback = readFileSync(
  new URL('../supabase/migrations/054_fase2_carteira_servidor_rollback.sql', import.meta.url),
  'utf8',
);

// Transacional, tabelas com RLS sem política (sem acesso direto).
assert.match(sql, /^begin;/m, 'migração abre transação');
assert.match(sql, /^commit;/m, 'migração fecha transação');
assert.match(sql, /create table if not exists public\.wallets/, 'tabela wallets');
assert.match(sql, /create table if not exists public\.wallet_ledger/, 'tabela wallet_ledger');
assert.match(sql, /idempotency_key text not null unique/, 'chave de idempotência única');
assert.match(sql, /crystals bigint not null default 0 check \(crystals >= 0/, 'saldo nunca negativo');
for (const table of ['wallets', 'wallet_ledger', 'lucky_progress', 'lucky_state']) {
  assert.match(
    sql,
    new RegExp(`alter table public\\.${table} enable row level security`),
    `RLS ligada em ${table}`,
  );
}
assert.doesNotMatch(sql, /create policy[^;]*on public\.(wallets|wallet_ledger)/, 'sem política: cliente direto não acessa');

// Seed honesto: 1.000 ouros, 0 cristais; saldo local não migra.
assert.match(sql, /insert into public\.wallets \(uid, crystals, gold\)\s*\n\s*values \(p_uid, 0, 1000\)/, 'seed 0 cristais + 1.000 ouros');

// Débito transacional com trava e idempotência.
assert.match(sql, /select \* into w from public\.wallets where uid = p_uid for update/, 'trava na linha da carteira');
assert.match(sql, /Saldo insuficiente/, 'débito sem saldo recusa');
assert.match(sql, /reutilizada com outra movimentação/, 'chave reusada com outro valor recusa');
assert.match(sql, /least\(p_delta, 10000000 - current_balance\)/, 'crédito corta no teto registrando o real');

// Crédito só de fonte provada, valor nunca do cliente.
assert.match(sql, /from public\.welcome_claims where uid = me/, 'baú exige marca da 053');
assert.match(sql, /key := 'welcome:' \|\| me::text/, 'baú uma vez por conta');
assert.match(sql, /from public\.invites where invitee_uid = me/, 'convite exige registro');
assert.match(sql, /key := 'invite:' \|\| me::text/, 'convite uma vez por conta');
assert.match(sql, /from public\.invite_chests where uid = me and chest = chest_n/, 'baú do convide exige abertura');
assert.match(sql, /grant_row\.to_uid <> me/, 'entrega do painel só do destinatário');
assert.match(sql, /claimed_at = coalesce\(claimed_at, now\(\)\)/, 'entrega consumida uma vez');
assert.match(sql, /key := 'panel:' \|\| grant_row\.id::text/, 'entrega credita uma vez no extrato');
assert.doesNotMatch(sql, /wallet_credit_server\(p_source text, p_ref text default null\)[\s\S]{0,200}p_amount/, 'crédito não aceita valor do cliente');

// Lucky calculado no servidor, teto diário e pendente.
assert.match(sql, /falou_lucky_entitlement/, 'retorno fixo no servidor');
assert.match(sql, /3000 - st\.returned_today/, 'teto de 3.000/dia');
assert.match(sql, /America\/Sao_Paulo/, 'dia do teto no fuso de São Paulo');
assert.match(sql, /st\.pending := st\.pending \+ due/, 'excedente fica pendente');

// Presente: catálogo/preço/trava no servidor, sem crédito inventado.
assert.match(sql, /"fallou-planet": \[4999,5,false/, 'catálogo do servidor com trava Lv.5');
assert.match(sql, /"lucky-chest": \[250,0,true/, 'Lucky no catálogo do servidor');
assert.match(sql, /total_amount := price::bigint \* p_qty \* cardinality\(recipients\)/, 'total pelo preço do servidor');
assert.match(sql, /Presente exclusivo: libera na Aristocracia nível/, 'trava de Aristocracia no servidor');
assert.match(sql, /insert into public\.gifts_log/, 'registro do presente na mesma transação');
assert.doesNotMatch(sql, /falou_wallet_apply\(\s*\n?\s*to_uid/, 'destinatário não ganha cristal inventado');
assert.match(sql, /drop policy if exists "gifts_log insert"/, 'INSERT direto em gifts_log fecha');

// RPCs só para autenticado, helpers revogados.
for (const fn of ['wallet_get()', 'wallet_spend(text, integer, text, text)',
  'wallet_credit_server(text, text)',
  'gift_send_server(uuid, text, integer, bigint[], text)']) {
  assert.match(sql, new RegExp(`grant execute on function public\\.${fn.replace(/[()\[\]]/g, '\\$&')} to authenticated`), `${fn} só autenticado`);
}
assert.match(sql, /revoke all on function public\.falou_wallet_apply/, 'helper interno revogado');

// Rollback desfaz e reabre gifts_log.
assert.match(rollback, /drop table if exists public\.wallets/, 'rollback apaga carteira');
assert.match(rollback, /create policy "gifts_log insert"/, 'rollback reabre INSERT direto');

// Cliente: decisão pura.
const {
  parseServerWallet,
  decideAdoption,
  classifyWalletError,
  parseGiftProof,
  parseCreditProof,
} = await import('../src/lib/walletDecision.ts');

assert.deepEqual(parseServerWallet({ crystals: 1000, gold: 1000 }), { crystals: 1000, gold: 1000 });
assert.equal(parseServerWallet({ crystals: -1, gold: 0 }), null, 'saldo negativo não adota');
assert.equal(parseServerWallet({ crystals: 1.5, gold: 0 }), null, 'fracionário não adota');
assert.equal(parseServerWallet(null), null);

// Primeira sync adota cristal e ouro do servidor; depois, cristal é
// do servidor e ouro local não é apagado.
assert.deepEqual(
  decideAdoption({ crystals: 5000, gold: 300 }, { crystals: 1000, gold: 1000 }, false),
  { crystals: 1000, gold: 1000 },
  'primeira adoção: servidor manda (saldo local sem prova não migra)',
);
assert.deepEqual(
  decideAdoption({ crystals: 5000, gold: 1750 }, { crystals: 900, gold: 1000 }, true),
  { crystals: 900, gold: 1750 },
  'depois: cristal do servidor, ouro local preservado',
);

assert.equal(classifyWalletError('function public.wallet_get() does not exist'), 'missing');
assert.equal(classifyWalletError('Saldo insuficiente.'), 'insufficient');
assert.equal(classifyWalletError('Presente exclusivo: libera na Aristocracia nível 3.'), 'definitive');
assert.equal(classifyWalletError('TypeError: Failed to fetch'), 'failed', 'rede é incerto, nunca fallback local');
// Teste real 30/12: recusa de presença não debitou; tratar como incerto
// travava todo presente seguinte no aparelho.
for (const msg of [
  'Você não está nesta sala.',
  'Entre na sala antes de enviar presente.',
  'Destinatário precisa estar na sala agora.',
  'Presente precisa de uma sala.',
  'Carteira não encontrada.',
]) assert.equal(classifyWalletError(msg), 'definitive', msg);
assert.equal(classifyWalletError('qualquer recusa nova do servidor', '42501'), 'definitive', 'SQLSTATE = revertido');
assert.equal(classifyWalletError('connection failure', '08006'), 'failed', 'classe 08 é incerto');
assert.equal(classifyWalletError('canceling statement due to statement timeout', '57014'), 'failed', 'timeout é incerto');

const proof = parseGiftProof(
  { total: 200, crystals: 800, lucky_paid: 40, lucky_pending: 0, lucky_milestone: 10, duplicate: false },
  200,
);
assert.equal(proof?.luckyPaid, 40);
assert.equal(
  parseGiftProof({ total: 100, crystals: 800, lucky_paid: 0, lucky_pending: 0, lucky_milestone: 0, duplicate: false }, 200),
  null,
  'prova com total diferente não anima',
);
assert.equal(parseCreditProof({ credited: 1000, crystals: 1000, gold: 1000, duplicate: false })?.credited, 1000);
assert.equal(parseCreditProof({ credited: -5, crystals: 0, gold: 0, duplicate: false }), null);

// Cliente ligado nas RPCs, sem débito local em erro de rede.
const walletServer = readFileSync(new URL('../src/lib/walletServer.ts', import.meta.url), 'utf8');
assert.match(walletServer, /sb\.rpc\('gift_send_server'/, 'presente debita pela RPC');
assert.match(walletServer, /sb\.rpc\('wallet_spend'/, 'loja/troca debitam pela RPC');
assert.match(walletServer, /sb\.rpc\('wallet_credit_server'/, 'crédito provado pela RPC');
assert.match(walletServer, /pendingKey\(uid, fingerprint\)/, 'chave pendente reusada na repetição');
const room = readFileSync(new URL('../src/components/RoomView.tsx', import.meta.url), 'utf8');
assert.match(room, /sendGiftOnServer\(profile\.uid/, 'sala usa débito no servidor');
assert.match(room, /sent\.status === 'failed'/, 'falha não cai para débito local');
const walletPanel = readFileSync(new URL('../src/components/WalletPanel.tsx', import.meta.url), 'utf8');
assert.match(walletPanel, /fetchServerStatement/, 'extrato do servidor na carteira');
// Recarga gratuita da fase de teste (Gabriel, 2026-12-16): credita
// de verdade via fonte provada test_recharge, com texto honesto de
// que nenhum pagamento real é feito — sem o texto antigo.
assert.doesNotMatch(walletPanel, /Recarga de verdade ainda não está ativa/, 'texto antigo da recarga inativa saiu');
assert.match(walletPanel, /creditProvenSource\(profile\.uid, 'test_recharge'/, 'recarga de teste credita pela fonte provada no servidor');
assert.match(walletPanel, /Recarga gratuita da fase de teste — nenhum pagamento real é feito/, 'texto honesto na carteira');
assert.match(walletPanel, /credit\.status === 'failed'/, 'falha da recarga não credita nem finge sucesso');
const rechargeModal = readFileSync(new URL('../src/components/RechargeModal.tsx', import.meta.url), 'utf8');
assert.match(rechargeModal, /Recarga gratuita da fase de teste — nenhum pagamento real é feito e nenhuma cobrança acontece/, 'texto honesto no modal de recarga');

console.log('fase2-fatia-b: OK');

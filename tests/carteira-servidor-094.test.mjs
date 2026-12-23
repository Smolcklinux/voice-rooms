// Ponte 094 (carteira autoritativa pós-091): SQL não é aplicado
// aqui — o teste confere as proteções no arquivo e o contrato do
// cliente. A prova de comportamento é a simulação PGlite do lote
// (sql/094_simulacao_pglite.mjs, 106/106 em 2026-12-22).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const sql = read('../supabase/migrations/094_ponte_carteira_servidor.sql');
const rollback = read('../supabase/migrations/094_ponte_carteira_servidor_rollback.sql');
const walletServer = read('../src/lib/walletServer.ts');
const walletDecision = read('../src/lib/walletDecision.ts');
const db = read('../src/lib/db.ts');
const walletPanel = read('../src/components/WalletPanel.tsx');
const quarantinePanel = read('../src/components/AdminWalletQuarantine.tsx');

// Transação única, fail-closed pós-091.
assert.equal((sql.match(/^begin;/gm) ?? []).length, 1, 'um begin');
assert.equal((sql.match(/^commit;/gm) ?? []).length, 1, 'um commit');
assert.match(sql, /ponte 091 não aplicada/, 'aborta sem a 091');
assert.match(sql, /coluna de saldo em fonte desconhecida/, 'aborta com fonte de saldo inesperada');
assert.match(sql, /tabela de carteira em variante desconhecida/, 'não sobrescreve carteira desconhecida');

// Tabelas fechadas: RLS sem política + revoke.
for (const t of ['wallets', 'wallet_ledger', 'wallet_migrations',
  'wallet_migration_challenges', 'wallet_absorbed_sources', 'wallet_config']) {
  assert.match(sql, new RegExp(`alter table public\\.${t} enable row level security`), `RLS ${t}`);
  assert.match(sql, new RegExp(`revoke all on public\\.${t} from public, anon, authenticated`), `revoke ${t}`);
}
assert.doesNotMatch(sql, /create policy[^;]*on public\.(wallets|wallet_ledger|wallet_migrations)/,
  'sem política nas tabelas da carteira');
assert.match(sql, /Extrato da carteira é imutável/, 'ledger imutável por trigger');
assert.match(sql, /unique \(uid, idempotency_key\)/, 'idempotência composta no ledger');

// Migração: desafio uso único, tetos, quarentena, recibo assinado.
assert.match(sql, /wallet_migration_challenge/, 'desafio do servidor');
assert.match(sql, /consumed_at is null and expires_at > now\(\)/, 'nonce uso único com prazo');
assert.match(sql, /50000/, 'teto cristais plausível');
assert.match(sql, /20000/, 'teto ouro plausível');
assert.match(sql, /quarantined_device/, 'mesmo aparelho outra conta quarentena');
assert.match(sql, /quarantined_deadline/, 'fora do prazo quarentena');
assert.match(sql, /receipt_secret/, 'recibo assinado com segredo do servidor');
assert.match(sql, /wallet_absorbed_sources/, 'fontes absorvidas sem crédito duplo');
assert.match(sql, /'not_migrated'::text, null::bigint, null::bigint/,
  'antes de migrar saldo é null, nunca 0 inventado');

// admin_grants fechada + reconciliação uma vez por entrega.
assert.match(sql, /admin_grants own select/, 'leitura só da própria entrega');
assert.match(sql, /revoke insert, update, delete on public\.admin_grants/, 'escrita direta fechada');
assert.match(sql, /'panel:' \|\| g\.id::text/, 'entrega credita uma vez');
assert.match(sql, /Não cabe inteira no teto: fica pendente/, 'entrega não corta em silêncio');

// RPCs atômicas e hierarquia.
for (const rpc of ['wallet_get', 'wallet_spend', 'wallet_credit_server',
  'gift_send_server', 'gold_claim', 'exchange_crystal_gold',
  'admin_wallet_snapshots', 'admin_wallet_quarantine_release']) {
  assert.match(sql, new RegExp(`create or replace function public\\.${rpc}\\(`), `RPC ${rpc}`);
  assert.match(sql, new RegExp(`grant execute on function public\\.${rpc}\\(`), `grant ${rpc}`);
}
assert.match(sql, /Quarentena da carteira é só do UID 1|Liberar quarentena é só do UID 1/,
  'quarentena só UID 1');
assert.match(sql, /case when actor_uid = 1 then w\.crystals else null end/,
  'snapshot: saldo só UID 1, null honesto sem migração');
assert.match(sql, /Limite de recarga de teste de hoje/, 'recarga teste com teto diário');
assert.match(sql, /greatest\(0, 300 - earned\)/, 'ouro ganho teto 300/dia');
assert.match(sql, /exchanged_today \+ 100 > 500/, 'troca teto 500/dia');

// Rollback de contenção não apaga saldo.
assert.doesNotMatch(rollback, /drop table/i, 'rollback não apaga tabelas');
assert.match(rollback, /revoke all on function/, 'rollback revoga RPCs');

// Cliente: migra na sync, fallback honesto, sem débito local pós-servidor.
assert.match(walletDecision, /parseWalletStatus/, 'cliente lê status honesto');
assert.match(walletDecision, /MIGRATION_CRYSTAL_CAP = 50_000/, 'teto espelhado no cliente');
assert.match(walletServer, /migrateLocalBalance/, 'sync migra o saldo local');
assert.match(walletServer, /wallet_migration_challenge/, 'cliente pede desafio');
assert.match(walletServer, /wallet_migration_claim/, 'cliente declara uma vez');
// Bloqueadores do cliente (validação 2026-12-22): pós-migração sem
// as RPCs da 055/065/072, loja e megafone debitam via wallet_spend
// da 094 (não travam, não debitam local); saco e roleta têm trava
// explícita dita como trava, sem débito; XP local continua.
assert.match(walletServer, /shopSpendFallback/,
  'loja sem shop_buy debita via wallet_spend depois da migração');
assert.match(walletServer, /spendOnServer\(\s*uid, currency, price, label/,
  'preço do catálogo debitado no saldo do servidor');
assert.match(walletServer, /spendOnServer\(uid, 'gold', 500, 'Megafone', 'megaphone'\)/,
  'megafone sem RPC debita 500 ouros via wallet_spend no confirm');
assert.match(walletServer, /O saco da sorte ainda não migrou para o servidor — envio travado/,
  'saco sem RPC: trava explícita antes de debitar');
assert.match(walletServer, /sua parte não foi creditada para não sumir depois/,
  'pegar saco sem RPC: sem crédito fantasma');
assert.match(walletServer, /A roleta ainda não migrou para o servidor — sorteio travado/,
  'roleta sem RPC: trava explícita, nunca vencedor escolhido no aparelho');
assert.match(walletServer, /XP local continua valendo mesmo depois da/,
  'XP sem xp_claim continua local pós-migração');
// Aviso de migração/quarentena persiste até exibir uma vez: a sync
// da abertura descarta o resultado, então ele mora no aparelho e a
// carteira consome ao mostrar.
assert.match(walletServer, /saveMigrationNotice\(uid, notice\)/,
  'migração persiste o aviso antes de devolver');
assert.match(walletServer, /export function takeMigrationNotice/,
  'aviso consumido só ao exibir');
assert.match(walletPanel, /takeMigrationNotice\(profile\.uid\)/,
  'carteira exibe o aviso guardado');
// Renumeração para 094 no cliente/teste (número antigo é reações Momentos).
for (const [name, src] of [['walletServer', walletServer],
  ['walletDecision', walletDecision], ['db', db],
  ['WalletPanel', walletPanel], ['AdminWalletQuarantine', quarantinePanel]]) {
  assert.doesNotMatch(src, /\b092\b/, `${name} sem referência ao número antigo`);
}
assert.match(db, /admin_wallet_snapshots/, 'painel lê snapshot rico');
assert.match(db, /listWalletQuarantine/, 'painel lista quarentena');
assert.match(db, /decideWalletQuarantine/, 'painel decide quarentena com motivo');

console.log('carteira-servidor-094: ok');

// 072: gold_claim com prova completa (Ludo/família resgatáveis),
// saco sorteado no servidor contando nos 300, roleta do servidor.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync('supabase/migrations/072_economia_prova_saco_roleta.sql', 'utf8');
const rollback = readFileSync('supabase/migrations/072_economia_prova_saco_roleta_rollback.sql', 'utf8');
const room = readFileSync('src/components/RoomView.tsx', 'utf8');
const wallet = readFileSync('src/lib/walletServer.ts', 'utf8');
const wire = readFileSync('src/lib/wireGuard.ts', 'utf8');
const moderation = readFileSync('src/lib/roomModeration.ts', 'utf8');
const tasks = readFileSync('src/components/TasksPanel.tsx', 'utf8');
const eu = readFileSync('src/components/EuPanels.tsx', 'utf8');

// Ludo/família: prova real, não unproven eterno
assert.match(sql, /ludo_match_proofs/);
assert.match(sql, /finished_at >= lp\.started_at \+ interval '90 seconds'/);
assert.match(sql, /ludo_match_begin/);
assert.match(sql, /ludo_match_finish/);
assert.doesNotMatch(sql, /Ludo ainda não tem resultado/);
assert.match(sql, /family_chest[\s\S]{0,900}room_presence_daily[\s\S]{0,900}wallet_ledger[\s\S]{0,900}gold_claims/);
assert.doesNotMatch(sql, /Família ainda vive só no aparelho/);
// refs inventadas: sala precisa existir + presença + meta/contribuição
assert.match(sql, /room_daily[\s\S]{0,400}gifts_today < 100/);
assert.match(sql, /joined_at <= now\(\) - interval '10 minutes'/);
// tarefa capped não consome
assert.doesNotMatch(sql, /allowed <= 0 and p_source <> 'task'/);
assert.match(tasks, /proof\.status === 'capped'[\s\S]{0,300}sem perder o resgate/);
assert.match(eu, /kind: 'family_chest',\s+tasksDone: doneCount/);

// Saco: catálogo, divisão do servidor, ordem aleatória, teto único
assert.match(sql, /p_total not in \(100, 500, 1000\)/);
assert.match(sql, /p_parts < 5 or p_parts > 10/);
assert.match(sql, /server_shares := array_fill/);
assert.match(sql, /max_share := ceil\(p_total::numeric \/ p_parts \* 2\)/);
assert.doesNotMatch(sql, /values \(p_bag_id, me, p_total, p_parts, p_shares/);
assert.match(sql, /order by random\(\)/);
assert.match(sql, /amount := least\(share::bigint, 300 - credited_today\)/);
assert.match(sql, /Teto diário de 300 ouros já atingido hoje — a parte fica/);
assert.match(sql, /sum\(bc\.credited\)[\s\S]{0,200}claimed_shares|claimed_shares[\s\S]{0,80}sum\(bc\.credited\)/);
assert.doesNotMatch(wallet, /shares: draft\.shares,\s+expiresAt/);
assert.match(room, /shares = undefined/);

// Roleta: servidor sorteia, só admin, verify no recebimento
assert.match(sql, /room_wheel_spin/);
assert.match(sql, /room_wheel_verify/);
assert.match(sql, /m\.seat is not null/);
assert.match(sql, /interval '8 seconds'/);
assert.match(sql, /So o dono ou admin da sala gira a roleta/);
assert.match(room, /spinWheelOnServer\(room\.code\)/);
assert.match(room, /verifyWheelSpin\(msg\.spinId\)/);
assert.doesNotMatch(room, /Math\.random\(\) \* names\.length/);
assert.match(wire, /spinId/);
assert.match(moderation, /'wheel',\s*\] as const/);

// Troca/Lucky intactos: 072 não mexe
assert.doesNotMatch(sql, /exchange_crystal_gold|lucky.*countdown/i);

// Rollback volta 065/055 e apaga o novo
assert.match(rollback, /drop table if exists public\.room_wheel_spins/);
assert.match(rollback, /drop table if exists public\.ludo_match_proofs/);
assert.match(rollback, /create or replace function public\.gold_claim/);
assert.match(rollback, /create or replace function public\.lucky_bag_refund/);

console.log('economia-prova-saco-roleta-072 ok');

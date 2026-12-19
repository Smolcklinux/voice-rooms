// Regressão A2/A3 (auditoria PK 2026-12-17): replay de presente
// pontuando infinitas vezes e placar PK forjável pela autoridade.
// Correção local: migração 073 (NÃO aplicada) + cliente usando o
// servidor como verdade, com legacy só quando a RPC não existe.
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const mig = read('supabase/migrations/073_pk_servidor_presente_por_destinatario.sql');
const rollback = read('supabase/migrations/073_pk_servidor_presente_por_destinatario_rollback.sql');
const pkServer = read('src/lib/pkServer.ts');
const room = read('src/components/RoomView.tsx');
const serverRpc = read('src/lib/serverRpc.ts');
const giftGuard = read('src/lib/giftGuard.ts');
const walletDecision = read('src/lib/walletDecision.ts');
const wireGuard = read('src/lib/wireGuard.ts');
const types = read('src/lib/types.ts');
const voice = read('src/lib/voice.ts');
const livekit = read('src/lib/voice-sdk/engine-livekit.ts');

assert.ok(mig.length > 0, 'migração 073 existe (072 é da frente saco/roleta)');
assert.match(mig, /Rode DEPOIS da 072/, '073 depois da 072');
assert.match(mig, /NÃO foi aplicada/, '073 não aplicada por esta entrega');
assert.match(mig, /aplicar esta 073 ANTES de publicar o cliente/, 'ordem: migração antes do cliente');

// A3: PK nasce/encerra no servidor, placar derivado do gifts_log.
assert.match(mig, /create table if not exists public\.room_pks/, 'tabela room_pks');
assert.match(mig, /room_pks_one_active_idx/, 'um PK ativo por sala');
assert.match(mig, /create or replace function public\.room_pk_score\(p_pk_id uuid\)/, 'room_pk_score órfã evoluída');
assert.match(mig, /create or replace function public\.room_pk_start\(/, 'room_pk_start');
assert.match(mig, /create or replace function public\.room_pk_finish\(/, 'room_pk_finish');
assert.match(mig, /falou_room_is_admin\(r\.id, me\)/, 'só dono/admin/UID 1 inicia');
assert.match(mig, /p_duration_min not in \(5, 10, 20, 30\)/, 'duração do catálogo');
assert.match(mig, /from public\.gifts_log gl/, 'placar soma gifts_log');
assert.match(mig, /gl\.to_uid in \(pk\.team_a_uid, pk\.team_b_uid\)/, 'só presente para capitão pontua');
assert.match(mig, /gl\.room_id = pk\.room_id/, 'só presente desta sala pontua');
assert.match(mig, /gl\.created_at >= pk\.lucky_starts_at[\s\S]*?then 2 else 1/, 'momento de sorte x2 pelo relógio do servidor');
assert.match(mig, /least\(pk\.ends_at,\s*coalesce\(pk\.finished_at, pk\.ends_at\)\)/, 'janela fecha no fim/encerramento');
assert.match(mig, /revoke all on table public\.room_pks from public, anon, authenticated/, 'room_pks sem acesso direto');

// A2: prova por destinatário no gift_send_server (corpo da 065 + event_ids).
assert.match(mig, /event_ids jsonb/, 'gift_send_server devolve event_ids');
assert.match(mig, /jsonb_object_agg\(g\.to_uid::text, g\.id\)/, 'mapa to_uid -> event_id');
assert.ok((mig.match(/v_event_ids;/g) ?? []).length >= 3, 'event_ids no envio novo, Lucky e retry idempotente');
assert.match(mig, /g\.from_uid = me/, 'prova amarrada ao remetente');

// Rollback honesto: apaga PK do servidor e volta gift_send_server da 065.
assert.match(rollback, /drop table if exists public\.room_pks/, 'rollback apaga room_pks');
assert.match(rollback, /drop function if exists public\.room_pk_score\(uuid\)/, 'rollback tira room_pk_score(uuid)');
assert.doesNotMatch(rollback, /event_ids jsonb/, 'rollback volta a um event_id só');
assert.match(rollback, /A3 reabre/, 'rollback declara que reabre o furo');

// Cliente: servidor é a verdade do placar.
assert.match(pkServer, /room_pk_start/, 'cliente inicia PK no servidor');
assert.match(pkServer, /room_pk_score/, 'cliente lê placar do servidor');
assert.match(pkServer, /room_pk_finish/, 'cliente encerra no servidor');
assert.match(pkServer, /isRpcMissingError\(error\)[\s\S]*?status: 'legacy'/, 'legacy só com RPC ausente');
assert.match(room, /startPkOnServer\(/, 'startPk usa o servidor');
assert.match(room, /started\.status === 'failed'\) \{ showToast\(started\.message, \{ kind: 'error' \}\); return; \}/, 'recusa do servidor não cai para PK local');
assert.match(room, /pkStateFromServerTruth\(started\.pk/, 'estado do servidor nasce da resposta (serverPkId/capitães/janela dela)');
assert.match(room, /placar\/contribuidores\/fim\/vencedor\s*\n\s*\/\/ do fio são descartados/, 'pk-state forjado não muda placar');
assert.match(room, /srv\.roomCode !== room\.code/, 'resposta de outra sala não entra');
assert.match(room, /adoptServerPk\(srv, incoming\)/, 'capitães/janela vêm do room_pk_score, não do fio divergente');
assert.match(room, /if \(pkCur\.serverPkId\) \{\s*\n\s*refreshPkSoon\(\);/, 'presente no PK do servidor só relê o placar derivado');
assert.match(types, /serverPkId\?: string/, 'PkState tipa serverPkId');
assert.match(wireGuard, /serverPkId:/, 'wire só passa serverPkId UUID');

// Cliente: idempotência por presente/evento.
assert.match(serverRpc, /String\(row\.to_uid\) === expect\.toUid/, 'gift_event_verify exige to_uid');
assert.match(walletDecision, /eventIds\?: Record<string, string>/, 'prova parseia event_ids');
assert.match(room, /serverProof\?\.eventIds\?\.\[recipient\.meta\.uid\]/, 'cada evento carrega a prova do seu destinatário');
assert.match(room, /serverProof\?\.eventIds\?\.\[recipients\[0\]\.meta\.uid\]/, 'balão anuncia com a prova do destinatário anunciado');
assert.match(giftGuard, /srv:\$\{serverEventId\}/, 'anti-replay pelo event_id provado');
assert.match(voice, /giftGuard\.accept\(clean\.id, fromId, Date\.now\(\), clean\.serverEventId\)/, 'PeerJS usa anti-replay provado');
assert.match(livekit, /giftGuard\.accept\(clean\.id, sender\.identity, Date\.now\(\), clean\.serverEventId\)/, 'LiveKit usa anti-replay provado');
assert.match(room, /const giftKey = event\.serverEventId/, 'PK local deduplica pelo event_id provado');

console.log('pk-servidor-presente-destinatario: OK');

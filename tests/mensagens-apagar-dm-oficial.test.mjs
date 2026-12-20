import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const msg = readFileSync('src/components/Mensagem.tsx', 'utf8');
const db = readFileSync('src/lib/db.ts', 'utf8');
const social = readFileSync('src/lib/social.ts', 'utf8');
const m075 = readFileSync('supabase/migrations/075_apagar_dm_oficial_so_clear_uid1.sql', 'utf8');
const rb = readFileSync('supabase/migrations/075_apagar_dm_oficial_so_clear_uid1_rollback.sql', 'utf8');

// Lista: lixeira só em DM com pessoa, nunca no Oficial/sala.
assert.match(msg, /t\.kind === 'dm' && t\.contact && \([\s\S]*?msg-delete-\$\{t\.contact\.uid\}/, 'lixeira na lista só DM');
assert.doesNotMatch(msg, /isOfficial[\s\S]{0,200}msg-delete/, 'Oficial sem lixeira');
assert.match(msg, /confirmDeleteTarget[\s\S]*?deleteDmWith\(profile\.uid, deleteTarget\.contact\.uid\)/, 'apagar uma pela lista');
assert.match(msg, /O canal Fallou Oficial fica/, 'apagar todas preserva Oficial no texto');

// Cliente: Oficial recusado em todas as camadas.
assert.match(social, /otherUid === '0' \|\| otherUid === uid\) \{/, 'social recusa Oficial');
assert.match(db, /other === 0 \|\| other === me\) return false/, 'db recusa Oficial');
assert.match(db, /rpc\('delete_dm_conversation', \{ p_other_uid: other \}\)/, 'RPC apagar uma');
assert.match(db, /rpc\('delete_my_dm_conversations'\)/, 'RPC apagar todas');
// 089 final: sem fallback de delete direto — RPC ausente/recusa é
// falha visível, nunca delete direto na tabela como plano B.
assert.doesNotMatch(db, /dmDeleteRpcMissing/, 'sem fallback de delete direto');
assert.doesNotMatch(db, /from\('direct_messages'\)\s*\.delete\(\)/,
  'cliente nunca deleta direto na tabela');

// /clear só UID 1 no cliente.
assert.match(db, /resolveActorUid\(actorUid\) !== '1'/, '/clear cliente só UID 1');
assert.doesNotMatch(db, /Só UID 1, 2 e 3 com painel ativo podem limpar/, '/clear sem UID 2-3');

// Servidor 075.
assert.match(m075, /delete_dm_conversation[\s\S]*?p_other_uid = 0[\s\S]*?não pode ser apagado/, 'RPC recusa Oficial');
assert.match(m075, /me bigint := public\.falou_my_uid\(\)/, 'RPC confere sessão');
assert.match(m075, /delete_my_dm_conversations[\s\S]*?from_uid <> 0/, 'apagar todas preserva Oficial');
assert.match(m075, /falou_verified_actor_uid\(1\)/, '/clear servidor só UID 1');
assert.match(m075, /"direct_messages delete"[\s\S]*?using \(false\)/, 'delete direto fechado');
assert.match(rb, /drop function if exists public\.delete_dm_conversation/, 'rollback existe');

assert.match(db, /resolveActorUid\(myUid\) !== myUid/, 'apagar amarrado à sessão');
assert.match(db, /Sem fallback de delete direto/, 'falha visível sem plano B');
assert.match(m075, /coalesce\(kind, 'dm'\) <> 'megaphone'/, 'megafone fora do apagar conversa');

console.log('mensagens-apagar-dm-oficial: ok');

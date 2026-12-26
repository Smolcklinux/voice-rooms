// Integração cliente↔servidor lote 6: o cliente chama as 7 RPCs
// (register_profile, room_join, room_chat_send, gift_event_verify,
// xp_claim, megaphone_send, people_search) com fallback honesto só
// quando a função não existe no servidor atual. Recusa de regra do
// servidor novo não cai para o caminho antigo. Teste estático de
// contrato, no padrão do projeto (sem banco de produção).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

const serverRpc = read('src/lib/serverRpc.ts');
const db = read('src/lib/db.ts');
const auth = read('src/lib/auth.ts');
const wallet = read('src/lib/walletServer.ts');
const walletDecision = read('src/lib/walletDecision.ts');
const voice = read('src/lib/voice-sdk/engine-livekit.ts'); // prova do presente: motor LiveKit (PeerJS aposentado)
const giftAnnounce = read('src/lib/giftAnnounce.ts');
const wireGuard = read('src/lib/wireGuard.ts');
const types = read('src/lib/types.ts');
const roomView = read('src/components/RoomView.tsx');
const tasks = read('src/components/TasksPanel.tsx');

// Detecção de função ausente é uma só, compartilhada.
assert.match(serverRpc, /PGRST202/);
assert.match(serverRpc, /could not find the function/);
assert.match(serverRpc, /isUnverifiedSessionError/);

// isRpcMissingError estreito: só FUNÇÃO ausente conta. Coluna/
// tabela/schema-cache genérico é migração parcial ou erro interno
// da função presente — virar "missing" cairia para a escrita
// direta antiga e reabriria o buraco que a RPC fecha (refused).
{
  const fn = serverRpc.match(
    /export function isRpcMissingError[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(fn, 'isRpcMissingError existe');
  assert.doesNotMatch(fn, /\|does not exist\|schema cache/);
  // Comportamento do padrão extraído da fonte (códigos + mensagem).
  const codes = [...fn.matchAll(/e\?\.code === '([A-Z0-9]+)'/g)].map((m) => m[1]);
  assert.deepEqual(codes.sort(), ['42883', 'PGRST202']);
  const pattern = fn.match(/\/(.+)\/i\.test/);
  assert.ok(pattern, 'regex de mensagem presente');
  const re = new RegExp(pattern[1], 'i');
  const isMissing = (error) =>
    codes.includes(error?.code) || re.test(error?.message ?? '');
  // Função ausente de verdade (servidor pré-migração).
  assert.equal(isMissing({
    code: 'PGRST202',
    message: 'Could not find the function public.room_join(p_code) in the schema cache',
  }), true);
  assert.equal(isMissing({
    code: '42883',
    message: 'function public.room_join(text) does not exist',
  }), true);
  assert.equal(isMissing({
    message: 'function public.gift_event_verify(uuid) does not exist',
  }), true);
  // NÃO é RPC ausente: coluna/tabela faltando, schema cache de
  // coluna/tabela, recusa de regra e erro genérico.
  assert.equal(isMissing({
    code: '42703',
    message: 'column rooms.legacy_code does not exist',
  }), false);
  assert.equal(isMissing({
    code: '42P01',
    message: 'relation "public.room_members" does not exist',
  }), false);
  assert.equal(isMissing({
    code: 'PGRST204',
    message: "Could not find the 'legacy_code' column of 'rooms' in the schema cache",
  }), false);
  assert.equal(isMissing({
    code: 'PGRST205',
    message: "Could not find the table 'public.rooms' in the schema cache",
  }), false);
  assert.equal(isMissing({
    code: '42501',
    message: 'Você não pode entrar nesta sala agora.',
  }), false);
  assert.equal(isMissing(null), false);
  assert.equal(isMissing({ message: 'schema cache' }), false);
}

// register_profile: alocação de UID e cadastro/vínculo, com termos.
assert.match(db, /rpc\('register_profile', \{\}\)/);
assert.match(db, /rpc\('register_profile', \{/);
assert.match(db, /p_terms_version/);
assert.match(db, /uidChanged: String\(rpcUid\)/);
assert.match(auth, /termsVersion: account\.termsVersion/);
// Recusa de regra não cai para insert direto.
assert.match(db, /register_profile recusado/);

// room_join / room_chat_send dentro do db.ts (chamadores intactos).
assert.match(db, /rpc\('room_join', \{ p_code: code \}\)/);
assert.match(db, /rpc\('room_chat_send', \{/);
assert.match(db, /entrada na sala recusada pelo servidor/);
assert.match(db, /mensagem recusada pelo servidor/);

// people_search só na busca pública; painel mantém rota própria.
assert.match(db, /rpc\('people_search', \{ p_query: q \}\)/);
assert.match(db, /admin_search_users/);

// gift_event_verify: prova viaja no fio e no balão; cena/PK/balão
// só com verified/legacy, unproven descarta.
assert.match(types, /serverEventId\?: string/);
assert.match(wireGuard, /serverEventId:/);
assert.match(walletDecision, /eventId\?: string/);
// 073: prova por destinatário (event_ids), não um event_id para todos.
assert.match(roomView, /serverProof\?\.eventIds\?\.\[recipient\.meta\.uid\]/);
assert.match(roomView, /serverProof\?\.eventIds\?\.\[recipients\[0\]\.meta\.uid\]/);
assert.match(voice, /verifyGiftEventOnServer\(clean\.serverEventId/);
assert.match(voice, /verdict === 'unproven' \|\| this\.destroyed\) return/); // unproven descarta (e motor destruído também)
assert.match(giftAnnounce, /verifyGiftEventOnServer\(ann\.id/);
assert.match(serverRpc, /giftProofMatches/);
// Sala privada/com senha não anuncia nem pela prova do servidor.
assert.match(roomView, /serverProof\?\.roomIsPublic !== false/);
assert.match(roomView, /serverProof\?\.roomHasPassword !== true/);

// xp_claim: fontes provadas; ludo segue local; granted 0 honesto.
assert.match(wallet, /rpc\('xp_claim', \{ p_source: source \}\)/);
assert.match(wallet, /XP_SERVER_SOURCES/);
assert.match(tasks, /claimXpOnServer\(profile\.uid, t\.id\)/);
assert.match(tasks, /xpGranted/);

// megaphone_send: entrega do servidor; 'missing' cai no DM a DM.
assert.match(wallet, /rpc\('megaphone_send', \{/);
assert.match(roomView, /megaphoneSendOnServer\(/);
assert.match(roomView, /megaphoneConfirmOnServer\(profile\.uid\)/);

// Cadeira/convite/listagem da 063 (detalhe em
// sala-rpc-063-064-cliente.test.mjs): RPC primeiro, fallback
// direto só pré-063/sessão não vinculada.
const seats = read('src/lib/voice-sdk/seats.ts');
const roomInvites = read('src/lib/roomInvites.ts');
assert.match(serverRpc, /export async function callServerRpc/);
assert.match(seats, /seatRpc\('room_seat_take'/);
assert.match(seats, /seatRpc\('room_seat_leave'/);
assert.match(seats, /seatRpc\('seat_request_create'/);
assert.match(seats, /seatRpc\('seat_invite_create'/);
assert.match(roomInvites, /'room_invite_create'/);
assert.match(db, /'room_list_public'/);
assert.match(db, /'room_get_by_code'/);
assert.match(db, /'room_heartbeat'/);

// Recarga gratuita do Gabriel não foi fechada nesta integração.
assert.doesNotMatch(wallet, /test_recharge.*recusad/i);

console.log('integracao-cliente-rpcs: OK');

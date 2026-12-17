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
const voice = read('src/lib/voice.ts');
const giftAnnounce = read('src/lib/giftAnnounce.ts');
const wireGuard = read('src/lib/wireGuard.ts');
const types = read('src/lib/types.ts');
const roomView = read('src/components/RoomView.tsx');
const tasks = read('src/components/TasksPanel.tsx');

// Detecção de função ausente é uma só, compartilhada.
assert.match(serverRpc, /PGRST202/);
assert.match(serverRpc, /could not find the function/);
assert.match(serverRpc, /isUnverifiedSessionError/);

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
assert.match(voice, /verdict === 'unproven'\) return/);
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

// Recarga gratuita do Gabriel não foi fechada nesta integração.
assert.doesNotMatch(wallet, /test_recharge.*recusad/i);

console.log('integracao-cliente-rpcs: OK');

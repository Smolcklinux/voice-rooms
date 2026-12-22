// Bloqueador validador 063/064: cliente usa as RPCs de
// cadeira/convite/pedido e room_list_public/room_get_by_code,
// com fallback direto SÓ pré-063 (função ausente) ou sessão não
// vinculada. Recusa de regra do servidor novo nunca cai para
// escrita direta; cadeira vale na hora (sem aguardando) e recusa
// do espelho não derruba quem sentou. Teste estático de contrato,
// no padrão do projeto (sem banco de produção).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

const serverRpc = read('src/lib/serverRpc.ts');
const seats = read('src/lib/voice-sdk/seats.ts');
const sdk = read('src/lib/voice-sdk/index.ts');
const db = read('src/lib/db.ts');
const roomsApi = read('src/lib/roomsApi.ts');
const roomInvites = read('src/lib/roomInvites.ts');
const roomView = read('src/components/RoomView.tsx');

// Classificação única: ok / missing (pré-063) / unverified
// (transição) / refused (regra ou rede com função presente).
assert.match(serverRpc, /export async function callServerRpc/);
assert.match(serverRpc, /status: 'missing'/);
assert.match(serverRpc, /status: 'unverified'/);
assert.match(serverRpc, /status: 'refused'/);
assert.match(serverRpc, /isRpcKnownMissing\(name\)/);

// Cadeira: subir/descer/reparo pelo servidor, espelho em segundo
// plano com retentativa e sem derrubar a cadeira local.
for (const rpc of [
  'room_seat_take',
  'room_seat_leave',
  'seat_request_create',
  'seat_request_respond',
  'seat_invite_create',
  'seat_invite_respond',
  'room_stage_remove',
]) {
  assert.match(seats, new RegExp(`seatRpc\\('${rpc}'`), `seats usa ${rpc}`);
}
assert.match(seats, /p_code: this\.opts\.roomCode, p_seat: seat/);
assert.match(seats, /p_target_uid: Number\(uid\)/);
assert.match(seats, /p_expel: expel/);
assert.match(sdk, /clearSeatOf\(uid, true\)/, 'expulsar usa p_expel');
const setMySeat = seats.slice(seats.indexOf('async setMySeat'), seats.indexOf('private async mirrorMySeat'));
assert.doesNotMatch(setMySeat, /await/, 'subida não espera o servidor (sem aguardando)');
assert.match(seats, /delays = \[700, 1800, 4000\]/, 'espelho repete em silêncio');
assert.match(seats, /Recusa não derruba a/, 'recusa do espelho não derruba a cadeira');
// Escrita direta só atrás do legado (missing/unverified).
assert.match(seats, /rpc\.status === 'legacy'/);
assert.match(seats, /legacyWriteAllowed\('seat_request_create'\)/);
assert.doesNotMatch(seats, /catch \{\s*this\.useSupabase = false;\s*\}\s*\}\s*this\.opts\.sendSignal\(\{\s*type: 'seat-denied'/);

// Pedido guarda o id da linha para seat_request_respond; aprovar
// gera convite na cadeira escolhida e limpa o pedido.
assert.match(seats, /select\('id,uid,display_name,requested_seat,created_at'\)/);
assert.match(seats, /p_request_id: req\.id/);
assert.match(seats, /p_accept: false/);

// Trancas persistidas chegam ao SDK (carga + Realtime).
assert.match(seats, /from\('room_seat_locks'\)\.select\('seat'\)/);
assert.match(seats, /table: 'room_seat_locks'/);
assert.match(sdk, /onServerLocks:/);
assert.match(sdk, /onServerUnlock:/);

// Convite de sala pelas RPCs, com o mesmo fallback.
assert.match(roomInvites, /callServerRpc\('room_invite_create'/);
assert.match(roomInvites, /callServerRpc\('room_invite_respond'/);
assert.match(roomInvites, /rpc\.status === 'refused'\) return null/);

// Listagem e busca por código: contagem/senha/privada da RPC.
assert.match(db, /callServerRpc<DbRoomRow\[\]>\('room_list_public', \{ p_limit: 100 \}\)/);
assert.match(db, /callServerRpc<DbRoomRow\[\]>\('room_get_by_code', \{ p_code: wanted \}\)/);
assert.match(db, /row\.member_count \?\? 0/, 'contagem viva vem da RPC (sala com senha conta)');
assert.match(db, /has_password/, 'cadeado vem da RPC');
assert.match(db, /status: 'not-found'/);
assert.match(db, /callServerRpc[\s\S]*'room_gift_totals_public'/);
// not-found da RPC é definitivo: roomsApi não ressuscita privada
// alheia pela API/lista local.
const fetchByCode = roomsApi.slice(roomsApi.indexOf('export async function fetchRoomByCode'));
assert.ok(
  fetchByCode.indexOf("result.status === 'not-found'") <
    fetchByCode.indexOf("authedApiFetch(`/api/rooms?code="),
  'not-found retorna antes do fallback API/local',
);
assert.match(fetchByCode, /if \(result\.status === 'not-found'\) return null;/);

// Presença/saída/moderação persistida.
assert.match(db, /callServerRpc\('room_leave'/);
assert.match(db, /callServerRpc\('room_heartbeat'/);
assert.match(db, /export async function roomSeatLockSet/);
assert.match(db, /'room_seat_lock_set'/);
assert.match(db, /export async function roomSettingsSet/);
assert.match(db, /'room_settings_set'/);
assert.match(roomView, /db\.heartbeatRoom\(roomId\), 15_000/, 'heartbeat segura contagem e cadeira');
assert.match(roomView, /db\.roomSeatLockSet\(room\.code, seat, true\)/);
assert.match(roomView, /db\.roomSeatLockSet\(room\.code, seat, !locked\)/);
assert.match(roomView, /db\.roomSettingsSet\(room\.code, \{ stageInviteOnly: next \}\)/);
assert.match(roomView, /db\.roomSettingsSet\(room\.code, \{ seatCount: n \}\)/);
// Padrão 8 do Gabriel não vira 15 pelo default do banco.
assert.match(roomView, /Math\.min\(local, room\.seatCount\)/);

console.log('sala-rpc-063-064-cliente: OK');

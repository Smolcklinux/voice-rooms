// Salas oficiais 101 × schema real (fingerprint 2026-12-24):
// pré-101 rooms sem seat_count/announcement/live_activity e sem
// RPCs room_list_public/get_by_code/join/seat_take/mute/blacklist/
// stage_remove/admin_set; room_members(id,room_id,uid,display_name,
// is_speaker,joined_at,seat), unique owner_uid. Pós-101 a migração
// cria seat_count/announcement/is_official/official_kind/
// official_is_open. Cliente/API precisam funcionar nas duas eras.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  blockedByClosedOfficialRoom,
  canEnterClosedOfficialRoom,
  isClosedOfficialRoom,
  officialKindFromServerRow,
  visibleRooms,
  withOfficialDescription,
} from '../src/lib/officialRooms.ts';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const db = read('../src/lib/db.ts');
const roomsApi = read('../src/lib/roomsApi.ts');
const apiRooms = read('../api/rooms.ts');
const livekit = read('../api/livekit-token.ts');
const seats = read('../src/lib/voice-sdk/seats.ts');
const app = read('../src/App.tsx');
const roomView = read('../src/components/RoomView.tsx');

const closed = {
  code: '102', name: 'Sala de Jogos',
  officialKind: 'games', officialIsOpen: false,
};
const open = { ...closed, officialIsOpen: true };
const common = { code: '654321', name: 'Sala comum' };

test('fechada barra comum/staff/sem UID e libera UID 1–3', () => {
  assert.equal(isClosedOfficialRoom(closed), true);
  assert.equal(isClosedOfficialRoom(open), false);
  assert.equal(isClosedOfficialRoom(common), false);
  for (const uid of ['1', '2', '3']) {
    assert.equal(canEnterClosedOfficialRoom(uid), true, uid);
    assert.equal(blockedByClosedOfficialRoom(closed, uid), false, uid);
  }
  for (const uid of ['4', '10', '50', '100000', undefined, null, '0']) {
    assert.equal(blockedByClosedOfficialRoom(closed, uid), true, String(uid));
  }
  // Revogado: UID 2/3 perde, UID 1 nunca.
  assert.equal(blockedByClosedOfficialRoom(closed, '2', '2026-12-24'), true);
  assert.equal(blockedByClosedOfficialRoom(closed, '1', '2026-12-24'), false);
  // Aberta e comum nunca barram por esta regra.
  assert.equal(blockedByClosedOfficialRoom(open, '100000'), false);
  assert.equal(blockedByClosedOfficialRoom(common, '100000'), false);
});

test('lista esconde fechada mesmo vindo de select direto', () => {
  assert.deepEqual(visibleRooms([common, closed, open]).map((r) => r.code),
    ['654321', '102']);
  // db.listRooms filtra nos dois caminhos (RPC e select direto),
  // não só na tela da Festa/Planeta.
  assert.match(db, /withOfficialDescriptions\(visibleOfficialRooms\(/);
  assert.equal((db.match(/visibleOfficialRooms\(/g) ?? []).length, 2);
  // Planeta: presença em fechada não anexa (select com selo).
  assert.match(db, /is_official,official_kind,official_is_open/);
  assert.match(db, /official_is_open === true/);
});

test('selo oficial pós-101 e pré-101 sem inventar oficial', () => {
  // Pós-101: prova completa.
  assert.equal(officialKindFromServerRow({
    code: '101', owner_uid: 0, is_official: true,
    official_kind: 'welcome', official_is_open: false,
  }), 'welcome');
  // is_official=false nunca é oficial, mesmo código reservado.
  assert.equal(officialKindFromServerRow({
    code: '101', owner_uid: 0, is_official: false, official_kind: 'welcome',
  }), undefined);
  // Pré-101: sala de usuário código 101 continua comum dele.
  assert.equal(officialKindFromServerRow({ code: '101', owner_uid: 100000 }),
    undefined);
});

test('fetchRoomByCode/joinRoomGate/livekit barram comum em fechada', () => {
  // db: not-found definitivo p/ comum, viewer da sessão por padrão.
  assert.match(db, /blockedByClosedOfficialRoom\(room, viewer\)/);
  assert.match(db, /sessionActorUid\(\)/);
  assert.match(roomsApi, /getRoomByCodeDetailed\(code, viewerUid\)/);
  assert.match(roomsApi, /blockedByClosedOfficialRoom\(hit, viewerUid\)/);
  assert.match(roomsApi, /blockedByClosedOfficialRoom\(local, viewerUid\)/);
  // Stub de entry_info não ressuscita fechada p/ comum.
  assert.match(roomsApi, /canEnterClosedOfficialRoom\(viewerUid\)/);
  // Gate do App + dono oficial pelo caminho fresco (não visitante).
  assert.match(app, /isOfficialRoomOpen\(roomIn\)/);
  assert.match(app, /officialOwnerEntry/);
  assert.match(app, /fetchRoomByCode\(room\.code, profile\.uid\)/);
  // Token de voz: fechada sem token p/ não-dono operacional.
  assert.match(livekit, /official_closed/);
  assert.match(livekit, /canOperateOfficialOwner\(room, actor\)/);
  // API rooms: fechada some p/ não-dono na lista e por código.
  assert.match(apiRooms, /official_is_open !== true/);
  assert.match(apiRooms, /isOfficialOwner\(row, actor\)/);
});

test('escadas de colunas pré/pós-101 sem stage_invite_only/live_activity', () => {
  // livekit: degrau oficial mínimo antes de qualquer degrau sem
  // selo — stage_invite_only ausente não pode virar sala comum.
  const officialRung = livekit.indexOf(
    "'id,owner_uid,is_public,has_password,code,is_official,official_kind,official_is_open'");
  const plainRung = livekit.indexOf(
    "'id,owner_uid,is_public,has_password,seat_count,stage_invite_only,banned_until,code'");
  assert.ok(officialRung > 0 && plainRung > officialRung);
  // api/rooms: degrau oficial sem seat_count/announcement.
  assert.match(apiRooms, /ROOM_COLUMN_RUNGS/);
  assert.match(apiRooms, /created_at,is_official,official_kind,official_is_open/);
  // db extras: degrau sem live_activity e degrau só com selo.
  assert.match(db, /'id,announcement,is_official,official_kind,official_is_open'/);
  assert.match(db, /'id,is_official,official_kind,official_is_open'/);
  // Escrita pré-101: update/insert/reset sem announcement.
  assert.match(db, /variants/);
  assert.match(db, /Pré-101 não há announcement/);
});

test('room_join ausente/quebrado não quebra entrada comum nem oficial', () => {
  assert.match(db, /rpcMissing\(rpc\.error\) \|\| columnMissing\(rpc\.error\)/);
  assert.match(db, /markRpcMissing\('room_join'\)/);
  // Presença direta de hoje (room_members real). Correção cadeira
  // 25/12: presença NÃO grava seat null por cima da cadeira tomada.
  assert.match(db, /from\('room_members'\)\.upsert\(/);
  assert.match(db, /Presença NÃO toca seat\/is_speaker/);
});

test('cadeira 0: espelho upsert cria presença, limite oficial 15', () => {
  // Update de 0 linhas não finge cadeira gravada.
  assert.match(seats, /\.upsert\(\s*\{ \.\.\.base, last_seen_at/);
  assert.match(seats, /onConflict: 'room_id,uid'/);
  assert.match(seats, /display_name: this\.opts\.profile\.name/);
  // Token: oficial senta até 14 mesmo com seat_count nulo/velho.
  assert.match(livekit, /isOfficialRoom\(room\) \? 15 : \(room\.seat_count \?\? 15\)/);
  assert.match(livekit, /seat === 0 && !operationalOwner/);
});

test('anúncio oficial usa description, não extra local', () => {
  const withDesc = withOfficialDescription(
    { ...open, announcement: 'texto velho' }, '  Descrição oficial  ');
  assert.equal(withDesc.announcement, 'Descrição oficial');
  // Description vazia limpa; sem fonte mantém reserva.
  assert.equal(withOfficialDescription(open, '').announcement, undefined);
  assert.equal(
    withOfficialDescription({ ...open, announcement: 'reserva' }, null).announcement,
    'reserva');
  // Comum não é tocada.
  assert.equal(withOfficialDescription(common, 'x').announcement, undefined);
  assert.match(db, /official_rooms_list/);
  assert.match(db, /row\.description/);
  assert.match(apiRooms, /from\('official_rooms'\)/);
  assert.match(apiRooms, /description\.trim\(\)\.slice\(0, 500\)/);
  // Dentro da sala: live_state.announcement = description.
  assert.match(roomView, /live\.announcement\.trim\(\)\.slice\(0, 500\)/);
  const extras = read('../src/lib/roomExtras.ts');
  assert.match(extras, /room\.officialKind \? room\.announcement/);
});

// Fusão salas oficiais 101 — cliente (tela A + RPC real, sem fantasma).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  OFFICIAL_CATALOG,
  canAssignOfficialStaff,
  canAttendSupport,
  canOfficialOwnerActOn,
  canConfigureOfficialRooms,
  canRunOfficialRoomCommand,
  canSeeOfficialHelp,
  canTouchOfficialSlot,
  clearLegacyOfficialLocalData,
  formatShiftGroup,
  groupOfficialSlots,
  isOfficialRoom,
  isOfficialRoomOwner,
  isReservedOfficialName,
  officialKindFromServerRow,
  officialHelpText,
  officialRoomInfo,
  isOfficialRoomOpen,
  parseOfficialCommand,
  serviceStatus,
  withoutClosedOfficialRooms,
  validateSupportTicket,
  visibleRooms,
  withoutOfficialRooms,
} from '../src/lib/officialRooms.ts';
import {
  activeBlacklist,
  applyRoomMute,
  canInviteToSeat,
  canModerateRoom,
  canModerateTarget,
  isBlacklisted,
  isProtectedTarget,
  isRoomStateSenderAuthorized,
  mergeBlacklist,
  mergeMutedUids,
  seatRaceLoser,
} from '../src/lib/roomModeration.ts';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const sheet = read('../src/components/OfficialRooms.tsx');
const panel = read('../src/components/OfficialRoomsPanel.tsx');
const api = read('../src/lib/officialRoomsApi.ts');
const auth = read('../src/lib/auth.ts');
const sql = read('../supabase/migrations/101_salas_oficiais.sql');

const slot = (weekday, starts_at, ends_at, staff = [{ uid: 1, role: 'host', display_name: 'PUDIM' }]) => ({
  id: `s${weekday}-${starts_at}`, weekday, starts_at, ends_at,
  label: 'Atendimento', is_active: true, staff,
});
const supportRoom = {
  slug: 'suporte-fallou', kind: 'support', code: '103', title: 'Suporte Fallou',
  description: 'x', timezone: 'America/Sao_Paulo', room_id: 'uuid-103',
  room_code: '103', seat_count: 15, is_public: true, has_password: false,
  service_open: true, is_open: true,
  slots: [slot(0, '10:00', '18:00'), ...[1, 2, 3, 4, 5, 6].map((d) => slot(d, '09:00', '21:00'))],
};

test('3 salas oficiais, IDs 101/102/103, pet dos 6, sem laranja', () => {
  assert.deepEqual(OFFICIAL_CATALOG.map((r) => [r.code, r.name]), [
    ['101', 'Bem-vindo ao Fallou'],
    ['102', 'Sala de Jogos'],
    ['103', 'Suporte Fallou'],
  ]);
  for (const room of OFFICIAL_CATALOG) {
    assert.ok(['astuto', 'carismatico', 'apaixonado', 'energetico', 'misterioso', 'ousado']
      .includes(room.petId));
    assert.notEqual(room.color.toLowerCase(), '#f97316');
  }
});

test('officialKind só do servidor: código 101 de usuário não vira oficial', () => {
  assert.equal(officialKindFromServerRow({ code: '101', owner_uid: 100000 }), undefined);
  assert.equal(officialKindFromServerRow({ code: '101', owner_uid: 0 }), 'welcome');
  assert.equal(
    officialKindFromServerRow({ code: '654321', owner_uid: 0, official_kind: 'support' }),
    undefined,
  );
  assert.equal(
    officialKindFromServerRow({ code: '103', owner_uid: null, official_kind: 'support' }),
    undefined,
  );
  assert.equal(isOfficialRoom({ code: '101' }), false);
  assert.equal(isOfficialRoom({ code: '101', officialKind: 'welcome' }), true);
  const rooms = [
    { code: '101', name: 'Sala do usuário' },
    { code: '103', name: 'Suporte Fallou', officialKind: 'support' },
  ];
  assert.deepEqual(withoutOfficialRooms(rooms).map((r) => r.code), ['101']);
  const closed = { code: '102', name: 'Sala de Jogos', officialKind: 'games', officialIsOpen: false };
  const open = { code: '103', name: 'Suporte Fallou', officialKind: 'support', officialIsOpen: true };
  assert.equal(isOfficialRoomOpen(closed), false);
  assert.equal(isOfficialRoomOpen(open), true);
  assert.deepEqual(withoutClosedOfficialRooms([...rooms, closed, open]).map((r) => r.code),
    ['101', '103']);
  // visibleRooms (fetchRooms): comum permanece, oficial fechada some.
  assert.deepEqual(visibleRooms([...rooms, closed, open]).map((r) => r.code),
    ['101', '103']);
  assert.deepEqual(visibleRooms([{ code: '654321', name: 'Comum' }]).map((r) => r.code),
    ['654321']);
});

test('RoomInfo oficial: plataforma, pública, sem senha, 15 cadeiras', () => {
  const info = officialRoomInfo(supportRoom, 7);
  assert.equal(info.hostName, 'Fallou Oficial');
  assert.equal(info.hostUid, undefined);
  assert.equal(info.isPrivate, false);
  assert.equal(info.hasPassword, false);
  assert.equal(info.seatCount, 15);
  assert.equal(info.officialKind, 'support');
  assert.equal(info.participants, 7);
});

test('horário é do atendimento (Brasília), porta é do comando', () => {
  const groups = groupOfficialSlots(supportRoom.slots);
  assert.equal(groups.length, 2);
  assert.match(formatShiftGroup(groups[1]), /seg a sáb · 09:00 às 21:00/);
  // Segunda 2026-01-05 15:00Z = 12:00 em SP: atendimento aberto.
  const open = serviceStatus(supportRoom, new Date('2026-01-05T15:00:00Z'));
  assert.equal(open.open, true);
  assert.match(open.label, /Atendimento aberto até 21:00/);
  assert.match(open.detail, /UID 1/);
  // Segunda 03:00Z = 00:00 em SP: atendimento fechado, sala aberta.
  const closed = serviceStatus(supportRoom, new Date('2026-01-05T03:00:00Z'));
  assert.equal(closed.open, false);
  assert.doesNotMatch(closed.detail, /Sala aberta/);
});

test('donos UID 1–3: configurar, pares protegidos, staff sem virar dono', () => {
  assert.deepEqual(['1', '2', '3', '4', '10', '50', '100000'].map(isOfficialRoomOwner),
    [true, true, true, false, false, false, false]);
  assert.equal(canOfficialOwnerActOn('1', '2'), true);
  assert.equal(canOfficialOwnerActOn('1', '3'), true);
  assert.equal(canOfficialOwnerActOn('2', '1'), false);
  assert.equal(canOfficialOwnerActOn('3', '1'), false);
  assert.equal(canOfficialOwnerActOn('2', '3'), false);
  assert.equal(canOfficialOwnerActOn('3', '2'), false);
  assert.equal(canOfficialOwnerActOn('2', '5'), true);
  assert.equal(canOfficialOwnerActOn('4', '100000'), false);
  assert.equal(canAssignOfficialStaff('2', '2'), true);
  assert.equal(canAssignOfficialStaff('2', '3'), false);
  assert.equal(canAssignOfficialStaff('3', '2'), false);
  assert.equal(canAssignOfficialStaff('2', '1'), false);
  assert.equal(canAssignOfficialStaff('1', '3'), true);
  assert.equal(canAssignOfficialStaff('2', '50'), true);
});

test('hierarquia: configurar 1–3, atender 1–50, pares não tocam horário', () => {
  assert.equal(canConfigureOfficialRooms('3'), true);
  assert.equal(canConfigureOfficialRooms('4'), false);
  assert.equal(canAttendSupport('50'), true);
  assert.equal(canAttendSupport('100000'), false);
  const uid1Slot = slot(1, '09:00', '21:00');
  assert.equal(canTouchOfficialSlot('2', uid1Slot), false);
  assert.equal(canTouchOfficialSlot('3', uid1Slot), false);
  assert.equal(canTouchOfficialSlot('1', uid1Slot), true);
  const ownSlot = slot(1, '21:00', '23:00', [{ uid: 2, role: 'support', display_name: 'S' }]);
  assert.equal(canTouchOfficialSlot('2', ownSlot), true);
  assert.equal(canTouchOfficialSlot('3', ownSlot), false);
  const peerSlot = slot(1, '21:00', '23:00', [{ uid: 3, role: 'support', display_name: 'S' }]);
  assert.equal(canTouchOfficialSlot('2', peerSlot), false);
  assert.equal(canTouchOfficialSlot('3', peerSlot), true);
  assert.equal(canTouchOfficialSlot('1', peerSlot), true);
});

test('comandos oficiais: abrir/fechar/help, sem alias /fotos, sem argumento', () => {
  assert.deepEqual(parseOfficialCommand('/bem-vindos'), { command: '/bem-vindos', action: 'open', kind: 'welcome' });
  assert.equal(parseOfficialCommand(' /JOGOS ')?.kind, 'games');
  assert.equal(parseOfficialCommand('/suporte')?.action, 'open');
  assert.equal(parseOfficialCommand('/fbemvindos')?.action, 'close');
  assert.equal(parseOfficialCommand('/fjogos')?.kind, 'games');
  assert.equal(parseOfficialCommand('/fotos'), null); // alias removido (fiscal 2026-12-23)
  assert.equal(parseOfficialCommand('/fsuporte')?.kind, 'support');
  assert.equal(parseOfficialCommand('/help')?.action, 'help');
  assert.equal(parseOfficialCommand('/jogos agora'), null);
  assert.equal(parseOfficialCommand('jogos'), null);
  assert.equal(canRunOfficialRoomCommand('1'), true);
  assert.equal(canRunOfficialRoomCommand('3'), true);
  assert.equal(canRunOfficialRoomCommand('4'), false);
  assert.equal(canRunOfficialRoomCommand('100000'), false);
  assert.equal(canSeeOfficialHelp('50'), true);
  assert.equal(canSeeOfficialHelp('51'), false);
  for (const c of ['/bem-vindos','/jogos','/suporte','/fbemvindos','/fjogos','/fsuporte','/help','/pn','/clear']) {
    assert.ok(officialHelpText().includes(c), c);
  }
});

test('Festa não fixa oficial; chat oficial executa comando sem transmitir', () => {
  const festa = read('../src/components/Festa.tsx');
  const mensagem = read('../src/components/Mensagem.tsx');
  assert.doesNotMatch(festa, /<OfficialRooms/);
  assert.doesNotMatch(festa, /fixas no topo/);
  assert.match(festa, /isOfficialRoomOpen\(r\)/);
  assert.match(festa, /sala oficial está fechada/);
  assert.match(mensagem, /parseOfficialCommand\(body\)/);
  assert.match(mensagem, /runOfficialRoomCommand/);
  assert.match(mensagem, /officialHelpText/);
  const app = read('../src/App.tsx');
  const roomList = read('../src/lib/roomListApi.ts');
  const roomListPerf = read('../src/lib/roomListPerf.ts');
  const roomView = read('../src/components/RoomView.tsx');
  assert.match(app, /isOfficialRoomOpen\(roomIn\)/);
  // Porte sobre af6e58f: room_list_public_v2 é RPC morta removida
  // no head (funções mortas 2026-12-22) — NÃO volta. Oficial
  // fechada some pelo filtro do roomListPerf + visibleRooms.
  assert.doesNotMatch(roomList, /callServerRpc[^\n]*room_list_public_v2/);
  assert.match(roomListPerf, /notClosedOfficial/);
  assert.match(roomListPerf, /isOfficialRoomOpen\(room\)/);
  assert.match(roomView, /foi fechada pela equipe/);
});

test('anti-imitação cliente espelha servidor (homóglifo e leet)', () => {
  for (const name of ['Suporte Fallou', 'Fallou Oficial', 'Sala de Jogos',
    'Supоrte Fallou', 'Sup0rte F@llou', 'Bem-vindo ao Fallou']) {
    assert.equal(isReservedOfficialName(name), true, name);
  }
  assert.equal(isReservedOfficialName('Sala da Maria'), false);
});

test('ticket: denúncia exige alvo, ninguém denuncia a si mesmo', () => {
  assert.ok(validateSupportTicket(
    { kind: 'denuncia', subject: 'Assunto', details: 'detalhe suficiente', targetUid: '' },
    '100000',
  ).length > 0);
  assert.ok(validateSupportTicket(
    { kind: 'denuncia', subject: 'Assunto', details: 'detalhe suficiente', targetUid: '100000' },
    '100000',
  ).length > 0);
  assert.deepEqual(validateSupportTicket(
    { kind: 'denuncia', subject: 'Assunto', details: 'detalhe suficiente', targetUid: '5' },
    '100000',
  ), []);
});

test('logout limpa chaves fantasmas do modelo local antigo', () => {
  const removed = [];
  clearLegacyOfficialLocalData({ removeItem: (k) => removed.push(k) });
  assert.deepEqual(removed, [
    'fallou.officialRooms.config.v1', 'fallou.supportTickets.v1',
  ]);
  assert.match(auth, /fallou\.supportTickets\.v1/);
});

test('moderação oficial: donos 1–3, cadeira 0 só donos, pares intocáveis', () => {
  const authRoom = { hostUid: undefined, adminUids: [], official: true };
  assert.equal(canModerateRoom('50', authRoom), true);
  assert.equal(canModerateRoom('100000', authRoom), false);
  for (const uid of ['1', '2', '3']) assert.equal(canInviteToSeat(uid, 0, authRoom), true);
  for (const uid of ['4', '10', '11', '50']) assert.equal(canInviteToSeat(uid, 0, authRoom), false);
  assert.equal(canModerateTarget('1', '2', authRoom), true);
  assert.equal(canModerateTarget('1', '3', authRoom), true);
  assert.equal(canModerateTarget('2', '1', authRoom), false);
  assert.equal(canModerateTarget('3', '1', authRoom), false);
  assert.equal(canModerateTarget('2', '3', authRoom), false);
  assert.equal(canModerateTarget('3', '2', authRoom), false);
  assert.equal(canModerateTarget('2', '5', authRoom), true);
  assert.equal(canModerateTarget('5', '2', authRoom), false);
  assert.equal(canModerateTarget('50', '3', authRoom), false);
  assert.equal(canModerateTarget('11', '100000', authRoom), true);
  assert.equal(isProtectedTarget('2', '3', authRoom), true);
  assert.equal(isProtectedTarget('1', '3', authRoom), false);
  for (const uid of ['1', '2', '3']) {
    assert.equal(isRoomStateSenderAuthorized('seat-count', uid, authRoom), true);
    // Oficial não tem admin nomeado: room-admins não vale de ninguém.
    assert.equal(isRoomStateSenderAuthorized('room-admins', uid, authRoom), false);
    assert.equal(isRoomStateSenderAuthorized('seat-theme', uid, authRoom), true);
  }
  assert.equal(isRoomStateSenderAuthorized('seat-count', '4', authRoom), false);
  assert.equal(isRoomStateSenderAuthorized('youtube', '11', authRoom), false);
  assert.equal(isRoomStateSenderAuthorized('youtube', '2', authRoom), true);
  assert.equal(isRoomStateSenderAuthorized('stage-mode', '50', authRoom), false);
  assert.equal(isRoomStateSenderAuthorized('locked-seats', '3', authRoom), true);
  assert.equal(isRoomStateSenderAuthorized('room-mute', '50', authRoom), true);
  const future = Date.now() + 60_000;
  const black = [
    { uid: '1', name: 'A', until: future }, { uid: '2', name: 'B', until: future },
    { uid: '3', name: 'C', until: future }, { uid: '100000', name: 'D', until: future },
  ];
  assert.deepEqual(activeBlacklist(black, Date.now(), true).map((b) => b.uid), ['100000']);
  assert.equal(isBlacklisted(black, '2', Date.now(), true), false);
  assert.deepEqual(mergeBlacklist([], black, true, Date.now(), true).map((b) => b.uid), ['100000']);
  assert.deepEqual(applyRoomMute(['2', '3'], '2', true, true), []);
  assert.deepEqual(mergeMutedUids([], ['1', '2', '3', '100000'], true, true), ['100000']);
  assert.equal(seatRaceLoser('2', '100000', 0, undefined, true), '100000');
  assert.equal(seatRaceLoser('3', '5', 0, undefined, true), '5');
  assert.equal(seatRaceLoser('1', '2', 0, undefined, true), '2');
});

test('cliente usa RPC real, sem localStorage fantasma nem protocolo falso', () => {
  assert.doesNotMatch(sheet, /localStorage\.setItem/);
  assert.doesNotMatch(sheet, /SUP-\$\{/);
  assert.match(sheet, /listOfficialRooms/);
  assert.match(sheet, /createSupportTicket/);
  assert.match(sheet, /listMySupportTickets/);
  assert.match(sheet, /replySupportTicket/);
  assert.match(sheet, /Salas oficiais indisponíveis agora/);
  assert.match(api, /support_ticket_create/);
  assert.match(api, /p_target_uid/);
  assert.match(api, /101 pendente/);
});

test('painel lê/responde/nota interna/atribui e edita horário existente', () => {
  assert.match(panel, /replySupportTicket\(t\.id, reply\[t\.id\]\.trim\(\), true\)/);
  assert.match(panel, /setSupportTicketStatus/);
  assert.match(panel, /Atribuir e atender/);
  assert.match(panel, /Salvar horário/);
  assert.match(panel, /Atendimento aberto|atendimento aberto/);
  assert.match(panel, /Sala fechada/);
  assert.match(panel, /listOfficialRoomsAdmin/);
  assert.match(panel, /updateOfficialRoomDescription/);
  assert.match(panel, /canAssignOfficialStaff/);
  assert.match(panel, /Salvar descrição/);
  assert.doesNotMatch(panel, /sala sempre acessível/);
  assert.doesNotMatch(panel, /Aberta agora|Fora do horário/);
});

test('migração é 101 renumerável, sem seed de horários/plantão', () => {
  assert.match(sql, /101 \(RENUMERÁVEL\)/);
  assert.doesNotMatch(sql, /093_salas_oficiais/);
  assert.match(sql, /SEM HORÁRIOS SEED/); // variante fiscal: agenda nasce vazia
  assert.doesNotMatch(sql, /'Recepção'/);
  assert.match(sql, /target_uid/);
  assert.match(sql, /acusado não/i);
  assert.match(sql, /official_room_command/);
  assert.match(sql, /is_open boolean not null default false/);
  assert.doesNotMatch(sql, /'\/fotos','games','close'/);
  assert.match(api, /official_room_command/);
  assert.match(api, /official_rooms_admin_list/);
  assert.match(sql, /NEW\.uid not in \(1,2,3\)/);
  assert.match(sql, /uid not in \(1,2,3\)/);
  assert.match(sql, /falou_official_actor\(3\)[\s\S]*official_room_description/);
  assert.doesNotMatch(sql, /cadeira 0 da sala oficial é da equipe UID 1-10/);
});

test('poderes de dono UID 1–3 validados no servidor, não só no cliente', () => {
  const roomView = read('../src/components/RoomView.tsx');
  const livekit = read('../api/livekit-token.ts');
  // RPC única auditada na 101, com tabelas próprias de estado.
  for (const needle of [
    'official_room_owner_action', 'official_room_live_state',
    'official_room_moderation_state',
    'official_owner_', '_rejected',
    'UID 1 é intocável', 'não agem um no outro',
  ]) assert.ok(sql.includes(needle), needle);
  // Cliente: gate antes do fio p/ moderar/Cinema/jogos/config/admins.
  for (const needle of [
    "officialGate('mute'", "officialGate('kick'", "officialGate('blacklist'",
    "officialGate('stage_remove'", "officialGate('cinema'",
    "officialGate('games'", "officialGate('config'",
    'getOfficialLiveState', 'Expulsar',
  ]) assert.ok(roomView.includes(needle), needle);
  assert.ok(api.includes('runOfficialOwnerAction'));
  assert.ok(api.includes('official_room_owner_action'));
  // Anúncio da sala: descrição oficial sincroniza rooms.announcement.
  assert.ok(sql.includes("announcement = nullif(v_text, '')"));
  // API de voz: auditoria + estado oficial valendo no token.
  for (const needle of [
    'auditOfficial', 'official_room_moderation_state',
    'official_owner_close_evict',
  ]) assert.ok(livekit.includes(needle), needle);
  // Fechar continua comando, nunca a RPC de poderes.
  assert.ok(!sql.includes("'close_room'"));
});

test('rodada 2: hierarquia staff, sem admin nomeado, revogado sem poder', () => {
  const authRoom = { hostUid: undefined, adminUids: ['100000', '5'], official: true };
  // Admin nomeado não existe na oficial.
  assert.equal(canModerateRoom('100000', authRoom), false);
  assert.equal(canModerateTarget('100000', '100001', authRoom), false);
  // UID 4–10 modera alvo >=11; UID 11–50 só alvo >50.
  assert.equal(canModerateTarget('4', '10', authRoom), false);
  assert.equal(canModerateTarget('4', '11', authRoom), true);
  assert.equal(canModerateTarget('10', '50', authRoom), true);
  assert.equal(canModerateTarget('10', '100000', authRoom), true);
  assert.equal(canModerateTarget('11', '50', authRoom), false);
  assert.equal(canModerateTarget('11', '51', authRoom), true); // alvo >50
  assert.equal(canModerateTarget('50', '100000', authRoom), true);
  assert.equal(canModerateTarget('50', '4', authRoom), false);
  assert.equal(canModerateTarget('2', '50', authRoom), true);
  assert.equal(canModerateTarget('3', '2', authRoom), false);
  assert.equal(canModerateTarget('1', '3', authRoom), true);
  assert.equal(isProtectedTarget('11', '5', authRoom), true);
  assert.equal(isProtectedTarget('4', '11', authRoom), false);
  // Revogado conhecido: não modera, não manda estado, não é dono.
  const revoked = { ...authRoom, revokedUids: ['2', '5', '11'] };
  assert.equal(canModerateRoom('5', revoked), false);
  assert.equal(canModerateTarget('5', '100000', revoked), false);
  assert.equal(canModerateTarget('11', '100000', revoked), false);
  assert.equal(canModerateTarget('2', '100000', revoked), false);
  assert.equal(isRoomStateSenderAuthorized('room-mute', '5', revoked), false);
  assert.equal(isRoomStateSenderAuthorized('seat-theme', '2', revoked), false);
  assert.equal(isRoomStateSenderAuthorized('room-mute', '4', revoked), true);
  // UID 1 nunca revogado.
  assert.equal(canModerateRoom('1', { ...authRoom, revokedUids: ['1'] }), true);
});

test('rodada 2: cliente sem Virar admin oficial, config via helper, evict retry', () => {
  const roomView = read('../src/components/RoomView.tsx');
  const mensagem = read('../src/components/Mensagem.tsx');
  const roomsApi = read('../src/lib/roomsApi.ts');
  const db = read('../src/lib/db.ts');
  const seatSheet = read('../src/components/SeatSheet.tsx');
  assert.match(roomsApi, /filterVisibleRooms\(rooms\.map\(normalizeRoom\)\)/);
  assert.doesNotMatch(roomsApi, /filter\(\(r\) => isOfficialRoomOpen\(r\)\)/);
  assert.match(roomView, /updateOfficialRoomSettings\(officialSlug, \{ stageInviteOnly: next \}\)/);
  assert.match(roomView, /updateOfficialRoomSettings\(officialSlug, \{ seatTheme: id \}\)/);
  assert.match(roomView, /if \(!isOfficialRoomView\) persistRoomSetting\(db\.roomSettingsSet/); // porte: helper do head + guarda oficial
  assert.match(roomView, /Na sala oficial não há admin nomeado/);
  assert.match(roomView, /!isOfficialRoomView && isRoomOwner/);
  assert.doesNotMatch(roomView, /presentOwners\[0\]/);
  assert.match(roomView, /Staff oficial NÃO retransmite/);
  assert.match(roomView, /getProfilesOnCloud\(staffPresentKey/);
  assert.match(seatSheet, /canGoUpToThisSeat/);
  assert.match(mensagem, /attempt < 3/);
  assert.match(mensagem, /depois de 3 tentativas/);
  assert.match(db, /official_kind,official_is_open/);
  assert.match(db, /official_is_open === true/);
  // Dominó já em produção: anunciado como real.
  assert.match(OFFICIAL_CATALOG[1].announcement, /Dominó e Ludo/);
  assert.doesNotMatch(OFFICIAL_CATALOG[1].announcement, /Ludo, Dominó e Cinema/);
});

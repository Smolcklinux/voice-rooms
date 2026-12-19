import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  filterGameCinemaRooms,
  freshRoomLiveActivity,
  isRoomSuspended,
  roomGameCinemaKind,
} from '../src/lib/festaGames.ts';

const now = 1_800_000_000_000;
const room = (patch) => ({
  code: '123456',
  name: 'Sala',
  topic: 'Bate-papo',
  color: '#8b5cf6',
  isPrivate: false,
  hostName: 'Host',
  createdAt: now,
  participants: 3,
  ...patch,
});

test('aba Jogos: sinal ao vivo fresco entra com selo rolando', () => {
  assert.equal(freshRoomLiveActivity(room({ liveActivity: 'ludo', liveActivityAt: now - 30_000 }), now), 'ludo');
  assert.deepEqual(
    roomGameCinemaKind(room({ liveActivity: 'cinema', liveActivityAt: now - 5_000 }), now),
    { key: 'cinema', label: 'Cinema rolando', live: true },
  );
  assert.equal(roomGameCinemaKind(room({ liveActivity: 'pk', liveActivityAt: now }), now)?.label, 'PK rolando');
});

test('aba Jogos: sinal velho ou inventado não finge rolando', () => {
  assert.equal(freshRoomLiveActivity(room({ liveActivity: 'ludo', liveActivityAt: now - 91_000 }), now), null);
  assert.equal(freshRoomLiveActivity(room({ liveActivity: 'ludo', liveActivityAt: now + 120_000 }), now), null);
  assert.equal(freshRoomLiveActivity(room({ liveActivity: 'xadrez', liveActivityAt: now }), now), null);
  // Sem sinal fresco, tema comum não entra na lista.
  assert.equal(roomGameCinemaKind(room({ liveActivity: 'ludo', liveActivityAt: now - 91_000 }), now), null);
});

test('aba Jogos: tema Jogos/Filmes/Cinema com gente NÃO entra sem sinal fresco', () => {
  for (const topic of ['Jogos', 'Filmes', 'Cinema']) {
    assert.equal(roomGameCinemaKind(room({ topic }), now), null, `tema ${topic} sozinho fora`);
    assert.equal(
      roomGameCinemaKind(room({ topic, liveActivity: 'ludo', liveActivityAt: now - 91_000 }), now),
      null,
      `tema ${topic} com sinal velho fora`,
    );
  }
  // Tema não mascara nem troca o sinal: vale a atividade fresca.
  assert.deepEqual(
    roomGameCinemaKind(room({ topic: 'Filmes', liveActivity: 'ludo', liveActivityAt: now }), now),
    { key: 'ludo', label: 'Ludo rolando', live: true },
  );
});

test('aba Jogos: sala vazia nunca entra, nem com sinal fresco', () => {
  assert.equal(roomGameCinemaKind(room({ topic: 'Jogos', participants: 0 }), now), null);
  assert.equal(
    roomGameCinemaKind(room({ participants: 0, liveActivity: 'cinema', liveActivityAt: now }), now),
    null,
  );
});

test('aba Jogos: lista só jogo/Cinema, mais gente primeiro', () => {
  const rooms = [
    room({ code: '111111', topic: 'Música', participants: 50 }),
    room({ code: '222222', topic: 'Jogos', participants: 20 }),
    room({ code: '333333', topic: 'Bate-papo', participants: 9, liveActivity: 'ludo', liveActivityAt: now }),
    room({ code: '444444', topic: 'Filmes', participants: 0, liveActivity: 'cinema', liveActivityAt: now }),
    room({ code: '555555', topic: 'Filmes', participants: 5, liveActivity: 'cinema', liveActivityAt: now - 10_000 }),
    room({ code: '666666', topic: 'Jogos', participants: 30, liveActivity: 'pk', liveActivityAt: now - 91_000 }),
  ];
  assert.deepEqual(
    filterGameCinemaRooms(rooms, now).map((r) => r.code),
    ['333333', '555555'],
  );
});

test('Festa Jogos é lista rolável de salas, nunca tela de Ludo solo', () => {
  const festa = readFileSync('src/components/Festa.tsx', 'utf8');
  assert.doesNotMatch(festa, /<Ludo|from '.\/Ludo'|recordLudoGame/);
  assert.match(festa, /Jogos e Cinema</);
  assert.match(festa, /filterGameCinemaRooms\(visibleRooms\)/);
  assert.match(festa, /`festa-jogos-sala-\$\{room\.code\}`/);
  assert.match(festa, /<RoomCard[\s\S]*?onJoin=\{onJoin\}/, 'Jogos usa o cartão memoizado da lista');
  assert.match(festa, /Nenhum jogo ou Cinema rolando agora/);
  assert.doesNotMatch(festa, /tema Jogos\/Filmes|Sala de Jogos|Sala de Cinema/, 'tema fora da aba Jogos');
  // Final 88: Em Alta/Riqueza/Popular/Jogos numa fileira só; chip
  // Jogos (ponto verde) abre a lista, os outros voltam à Popularidade.
  assert.match(festa, /data-testid="festa-tab-jogos"/);
  assert.match(festa, /setPartyTab\('jogos'\)/);
  assert.match(festa, /\['riqueza', 'Riqueza'\]/);
  assert.match(festa, /\['popular', 'Popular'\]/);
  assert.match(festa, /\['calor', 'Em Alta'\]/);
});

test('sala suspensa (074) some da Festa; prazo vencido volta', () => {
  const iso = (ms) => new Date(ms).toISOString();
  assert.equal(isRoomSuspended(room({ roomBannedUntil: iso(now + 86_400_000) }), now), true);
  assert.equal(isRoomSuspended(room({ roomBannedUntil: 'infinity' }), now), true);
  assert.equal(isRoomSuspended(room({ roomBannedUntil: iso(now - 1) }), now), false, 'vencida não suspende');
  assert.equal(isRoomSuspended(room({ roomBannedUntil: null }), now), false);
  assert.equal(isRoomSuspended(room({}), now), false, 'sem o dado (pré-074) não inventa suspensão');
  // Nem com jogo rolando a suspensa entra na aba Jogos.
  const rooms = [
    room({ code: '111111', liveActivity: 'ludo', liveActivityAt: now - 5_000, roomBannedUntil: 'infinity' }),
    room({ code: '222222', liveActivity: 'cinema', liveActivityAt: now - 5_000 }),
    room({ code: '333333', liveActivity: 'pk', liveActivityAt: now - 5_000, roomBannedUntil: iso(now - 1) }),
  ];
  assert.deepEqual(filterGameCinemaRooms(rooms, now).map((r) => r.code), ['222222', '333333']);
  // Popularidade/busca/destaque passam por visibleRooms, que filtra.
  const festa = readFileSync('src/components/Festa.tsx', 'utf8');
  assert.match(festa, /!isRoomSuspended\(r\) &&/, 'visibleRooms fora com suspensa');
  assert.match(festa, /isRoomSuspended\(mine\)/, 'minha sala suspensa também não é injetada');
});

test('sala reporta atividade e a 079 só deixa dono/admin reportar', () => {
  const roomView = readFileSync('src/components/RoomView.tsx', 'utf8');
  const db = readFileSync('src/lib/db.ts', 'utf8');
  const sql = readFileSync('supabase/migrations/079_sala_atividade_ao_vivo.sql', 'utf8');
  assert.match(roomView, /db\.setRoomLiveActivity\(room\.code, liveActivity\)/);
  assert.match(roomView, /cinemaMode && cinema/);
  assert.match(db, /rpc\('room_live_activity_set'/);
  assert.match(sql, /falou_room_is_admin\(room_row\.id, actor\)/);
  assert.match(sql, /live_activity in \('ludo', 'cinema', 'pk'\)/);
  assert.match(sql, /live_activity_by = actor/);
  assert.match(sql, /revoke all on function public\.room_live_activity_set\(text, text\)\s+from public, anon/);
});

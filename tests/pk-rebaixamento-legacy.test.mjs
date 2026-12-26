// Regressão bloqueante (validador PK 2026-12-17): rebaixamento do
// PK do servidor (073) para pk-state legacy forjável no RoomView.
// Legacy sem serverPkId era adotado verbatim (placar/janela do fio)
// mesmo com a 073 conhecida ou PK do servidor ativo; e ao adotar PK
// do servidor, capitães/janela vinham do fio divergente.
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
import {
  pkLegacyDowngradeBlocked,
  pkServerReplacementAllowed,
  pkStateFromServerTruth,
} from '../src/lib/pkCinema.ts';

const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const room = read('src/components/RoomView.tsx');
const pkServer = read('src/lib/pkServer.ts');
const serverRpc = read('src/lib/serverRpc.ts');
const voice = read('src/lib/voice-sdk/engine-livekit.ts'); // prova do presente no LiveKit
const giftAnnounce = read('src/lib/giftAnnounce.ts');

const base = {
  id: 'pk-local-1',
  startedAt: 1_000,
  endsAt: 601_000,
  durationMin: 10,
  punishment: 'Cantar',
  teamA: { uid: '100', name: 'Ana' },
  teamB: { uid: '200', name: 'Beto' },
  scoreA: 50_000_000,
  scoreB: 0,
  contributors: [],
  luckyStartsAt: 361_000,
  luckyEndsAt: 391_000,
  finished: false,
  winner: null,
  authorityUid: '300',
  authorityEpoch: 0,
};
const serverActive = { ...base, id: 'srv-1', serverPkId: 'srv-1', scoreA: 10 };
const legacyForged = { ...base, id: 'forjado' };

// --- Comportamento: rebaixamento legacy ---
assert.equal(
  pkLegacyDowngradeBlocked(null, legacyForged, true),
  true,
  '073 conhecida-presente: legacy forjado cai mesmo sem PK atual',
);
assert.equal(
  pkLegacyDowngradeBlocked(serverActive, legacyForged, false),
  true,
  'PK serverPkId ativo: legacy forjado não substitui',
);
assert.equal(
  pkLegacyDowngradeBlocked({ ...serverActive, finished: true }, legacyForged, false),
  true,
  'PK do servidor recém-encerrado ainda não vira legacy',
);
assert.equal(
  pkLegacyDowngradeBlocked(null, legacyForged, false),
  false,
  'servidor sem 073 conhecida e sem PK do servidor: legacy de hoje continua',
);
assert.equal(
  pkLegacyDowngradeBlocked({ ...base }, legacyForged, false),
  false,
  'PK legacy atual em servidor antigo: retransmissão legacy continua',
);
assert.equal(
  pkLegacyDowngradeBlocked(serverActive, { ...legacyForged, serverPkId: 'srv-2' }, true),
  false,
  'pk-state com serverPkId não é rebaixamento (verdade vem do room_pk_score)',
);

// --- Comportamento: adoção só pela verdade do room_pk_score ---
const srv = {
  id: 'srv-1',
  roomCode: 'SALA1',
  teamAuid: '100',
  teamBuid: '200',
  scoreA: 700,
  scoreB: 300,
  contributors: [{ uid: '400', name: 'Cris', team: 'a', points: 700 }],
  authorityUid: '300',
  punishment: 'Punição do servidor',
  durationMin: 5,
  startedAt: 10_000,
  endsAt: 310_000,
  luckyStartsAt: 190_000,
  luckyEndsAt: 220_000,
  finished: false,
  winner: null,
};
// Fio divergente: capitão trocado, janela infinita, placar forjado.
const wireDivergent = {
  ...base,
  id: 'srv-1',
  serverPkId: 'srv-1',
  teamA: { uid: '999', name: 'Forjado' },
  teamB: { uid: '200', name: 'Nome do fio' },
  startedAt: 0,
  endsAt: 999_999_999_999,
  luckyStartsAt: 0,
  luckyEndsAt: 999_999_999_999,
  durationMin: 30,
  punishment: 'Punição do fio',
  scoreA: 50_000_000,
  scoreB: 49_000_000,
  finished: true,
  winner: 'a',
};
const adopted = pkStateFromServerTruth(srv, {
  roomCode: 'SALA1',
  wire: wireDivergent,
  nameForUid: (uid) => (uid === '200' ? 'Beto da sala' : undefined),
});
assert.ok(adopted, 'resposta desta sala adota');
assert.equal(adopted.teamA.uid, '100', 'capitão A é o do servidor, não o do fio');
assert.equal(adopted.teamB.uid, '200', 'capitão B é o do servidor');
assert.notEqual(adopted.teamA.name, 'Forjado', 'nome do fio com UID divergente não entra');
assert.equal(adopted.teamB.name, 'Beto da sala', 'nome vem da sala antes do fio');
assert.equal(adopted.startedAt, srv.startedAt, 'início da janela é do servidor');
assert.equal(adopted.endsAt, srv.endsAt, 'fim da janela é do servidor, não infinito do fio');
assert.equal(adopted.luckyStartsAt, srv.luckyStartsAt, 'momento de sorte é do servidor');
assert.equal(adopted.luckyEndsAt, srv.luckyEndsAt, 'fim do momento de sorte é do servidor');
assert.equal(adopted.durationMin, 5, 'duração é do servidor');
assert.equal(adopted.punishment, 'Punição do servidor', 'punição é do servidor');
assert.equal(adopted.scoreA, 700, 'placar A é do servidor');
assert.equal(adopted.scoreB, 300, 'placar B é do servidor');
assert.equal(adopted.finished, false, 'fim forjado no fio não encerra');
assert.equal(adopted.winner, null, 'vencedor forjado no fio não entra');
assert.equal(adopted.serverPkId, 'srv-1', 'serverPkId amarrado à resposta');
assert.equal(
  pkStateFromServerTruth({ ...srv, roomCode: 'OUTRA' }, { roomCode: 'SALA1', wire: wireDivergent }),
  null,
  'resposta de outra sala não entra',
);
// Sucessor que assumiu o mesmo PK não regride ao autor que saiu.
const assumed = pkStateFromServerTruth(srv, {
  roomCode: 'SALA1',
  current: { ...serverActive, authorityUid: '500', authorityEpoch: 2 },
});
assert.equal(assumed.authorityUid, '500', 'autoridade assumida (epoch>0) preservada');
assert.equal(assumed.authorityEpoch, 2, 'epoch assumido preservado');

// --- Comportamento: replay de outro PK não toma o ativo ---
const srvOther = { ...srv, id: 'srv-0', finished: true, winner: 'b' };
assert.equal(
  pkServerReplacementAllowed(serverActive, srvOther, 100_000),
  false,
  'replay de PK antigo encerrado não substitui o ativo',
);
assert.equal(
  pkServerReplacementAllowed(serverActive, srvOther, serverActive.endsAt),
  true,
  'depois da janela do atual, troca legítima entra',
);
assert.equal(
  pkServerReplacementAllowed({ ...serverActive, finished: true }, srvOther, 100_000),
  true,
  'atual encerrado: próximo PK entra',
);
assert.equal(pkServerReplacementAllowed(null, srvOther, 100_000), true, 'sem PK atual: entra');
assert.equal(pkServerReplacementAllowed(serverActive, srv, 100_000), true, 'mesmo PK: releitura entra');

// --- Fiação no RoomView (string forte) ---
assert.match(
  room,
  /pkLegacyDowngradeBlocked\(pkRef\.current, incoming, isPkServerRpcKnownPresent\(\)\)/,
  'handler rejeita legacy com 073 conhecida ou PK do servidor atual',
);
assert.match(
  pkServer,
  /isRpcKnownPresent\('room_pk_start'\)[\s\S]*?isRpcKnownPresent\('room_pk_score'\)[\s\S]*?isRpcKnownPresent\('room_pk_finish'\)/,
  'conhecida-presente cobre as três RPCs da 073',
);
assert.match(
  room,
  /fetchPkScoreOnServer\(announcedId\)\.then\(\(srv\) => \{[\s\S]*?adoptServerPk\(srv, incoming\)/,
  'PK do servidor novo só adota depois do room_pk_score responder',
);
assert.doesNotMatch(
  room,
  /samePk \? prevPk\.scoreA/,
  'adoção antiga (capitães/janela do fio, placar zero) saiu',
);
assert.match(room, /srv\.roomCode !== room\.code/, 'resposta de outra sala não entra no RoomView');
assert.match(
  room,
  /pkStateFromServerTruth\(started\.pk, \{ roomCode: room\.code/,
  'startPk também adota capitães/janela da resposta do servidor',
);

// --- giftProofMatches confere room_code ---
assert.match(serverRpc, /row\.room_code === expect\.roomCode/, 'prova confere room_code');
assert.match(serverRpc, /roomCodeRequired/, 'balão público exige room_code na prova');
assert.match(voice, /roomCode: this\.roomCode/, 'presente da sala prova contra a própria sala');
assert.match(
  giftAnnounce,
  /roomCode: ann\.roomCode,\s*\n\s*roomCodeRequired: true/,
  'balão prova contra a sala anunciada, com código exigido',
);

console.log('pk-rebaixamento-legacy: OK');

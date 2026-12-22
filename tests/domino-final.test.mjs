// Dominó Fallou FINAL (base C 86 + enxertos do validador: ouro
// anti-AFK e fingerprint do A, saída forçada/meta do dono, visual
// serpente/PRÓXIMO/plateia e casos do B, revanche só sentado) —
// regras da proposta 93, redação de mão, degradação honesta sem a
// 090 e integração RoomView/Festa.
// Engine pura + leitura estática do SQL/cliente; a simulação do
// servidor está em domino-090-simulacao-postgres.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const engine = await import('../src/lib/dominoEngine.ts');
const {
  fullSet, chainEnds, legalSides, handHasMove, orient, batidaBonus,
  scoreBatida, scoreTravada, botChoice, openingSeat, forcedOpening,
  sanitizeDominoState, DOMINO_GOLD_MIN_MANUAL, DOMINO_GOLD_DAY_CAP,
  dominoFestaLabel, dominoCountsForFesta, teamOfSeat, partnerSeat,
} = engine;
const { roomGameCinemaKind, filterGameCinemaRooms } = await import('../src/lib/festaGames.ts');

// --- conjunto duplo-6: 28 pedras únicas, 6 cada + 4 dormem = 28
const set = fullSet();
assert.equal(set.length, 28);
assert.equal(new Set(set.map(([a, b]) => `${a}|${b}`)).size, 28);
assert.equal(6 * 4 + 4, 28, 'sem compra: dorme fecha a conta');

// --- duplas: 0+2 = A, 1+3 = B, parceiro em frente
assert.deepEqual([0, 1, 2, 3].map(teamOfSeat), ['A', 'B', 'A', 'B']);
assert.equal(partnerSeat(0), 2);
assert.equal(partnerSeat(1), 3);

// --- pontas e encaixe (estado da proposta: pontas 6 e 1, pedra 6|1 joga nas duas)
const chain = [
  { a: 6, b: 3, bySeat: 0 }, { a: 3, b: 3, bySeat: 1 },
  { a: 3, b: 1, bySeat: 2 },
];
assert.deepEqual(chainEnds(chain), { left: 6, right: 1 });
assert.deepEqual(legalSides([1, 6], chainEnds(chain)), ['left', 'right']);
assert.deepEqual(legalSides([2, 2], chainEnds(chain)), [], 'sem encaixe: só passa');
assert.equal(handHasMove([[2, 4], [0, 5]], chainEnds(chain)), false);
assert.equal(handHasMove([[2, 4], [1, 5]], chainEnds(chain)), true);
assert.deepEqual(orient([1, 6], 'left', chainEnds(chain)), { a: 1, b: 6, bySeat: -1 });
assert.deepEqual(orient([1, 6], 'right', chainEnds(chain)), { a: 1, b: 6, bySeat: -1 });
assert.equal(orient([2, 2], 'left', chainEnds(chain)), null);

// --- bônus só o maior: cruzada 30 > lá-e-lô 20 > carroça 10
assert.deepEqual(batidaBonus([3, 3], { left: 3, right: 3 }), { kind: 'cruzada', points: 30 });
assert.deepEqual(batidaBonus([1, 6], { left: 6, right: 1 }), { kind: 'la-e-lo', points: 20 });
assert.deepEqual(batidaBonus([6, 6], { left: 6, right: 1 }), { kind: 'carroca', points: 10 });
assert.deepEqual(batidaBonus([1, 6], { left: 6, right: 2 }), { kind: null, points: 0 });

// --- conta da proposta: cruzada 3|3, adversários 11+8=19, +30 = 49
const hands = [[], [[3, 5]], [[2, 5]], [[5, 6]]]; // caso do B: B 8+11=19, parceiro 2|5 não conta
const batida = scoreBatida(hands, 0, [3, 3], { left: 3, right: 3 });
assert.equal(batida.opponentsPips, 19);
assert.equal(batida.points, 49);
assert.equal(batida.winnerTeam, 'A');
assert.equal(42 + batida.points, 91, 'placar da proposta: 42+49=91, faltam 9');

// --- travada: menor soma marca a diferença, empate anula, sem bônus
const travada = scoreTravada([[[0, 1]], [[6, 6]], [[2, 2]], [[5, 5]]]);
assert.equal(travada.winnerTeam, 'A');
assert.equal(travada.points, 17); // B 22 - A 5
assert.equal(travada.bonus.points, 0);
const anulada = scoreTravada([[[6, 6]], [[6, 6]], [], []]);
assert.equal(anulada.kind, 'anulada');
assert.equal(anulada.points, 0);

// --- bot determinístico: livra maior soma; sem encaixe devolve null (passa)
assert.deepEqual(botChoice([[0, 1], [6, 6]], { left: 6, right: 1 }),
  { tile: [6, 6], side: 'left' });
assert.equal(botChoice([[2, 2]], { left: 6, right: 1 }), null);

// --- abertura forçada: 6|6 > maior duplo > maior pedra
assert.equal(openingSeat([[[1, 1]], [[6, 6]], [[3, 3]], []]), 1);
assert.deepEqual(forcedOpening([[[1, 6]], [[5, 5]], [[0, 6]], []]),
  { seat: 1, tile: [5, 5] }, 'sem 6|6 nas mãos, maior duplo sai');
assert.deepEqual(forcedOpening([[[1, 6]], [[2, 6]], [[0, 5]], []]),
  { seat: 1, tile: [2, 6] }, 'sem duplo, maior pedra sai (soma, maior ponta)');
assert.deepEqual(legalSides([1, 6], { left: null, right: null }, [6, 6]), [],
  'mesa vazia: só a pedra forçada joga');
assert.deepEqual(legalSides([6, 6], { left: null, right: null }, [6, 6]), ['left']);
assert.deepEqual(botChoice([[1, 6], [6, 6]], { left: null, right: null }, [6, 6]),
  { tile: [6, 6], side: 'left' }, 'bot/timeout também respeita a saída forçada');

// --- caso do B: mão cheia do mock é alcançável nas contas de 28
assert.equal(15 + 6 + 1 + 1 + 1 + 4, 28, 'mesa 15 + mãos 6+1+1+1 + dorme 4');
assert.equal(21 + 0 + 1 + 1 + 1 + 4, 28, 'serpente cheia: mesa 21 + batida + 1+1+1 + dorme 4');
assert.equal(DOMINO_GOLD_MIN_MANUAL, 6);
assert.equal(DOMINO_GOLD_DAY_CAP, 40);

// --- redação: mão alheia nunca entra; espectador sem pedra
const rawState = {
  matchId: 'm1', roomCode: '123456', status: 'playing', version: 7,
  meta: 100, score: { A: 42, B: 10 }, handNumber: 3, creatorUid: '1',
  seats: [0, 1, 2, 3].map((seat) => ({
    seat, uid: String(100000 + seat), name: `P${seat}`, bot: seat === 3,
    botControlled: false, avatarUrl: null, color: '#7C5CFF', petId: 'astuto',
    frameId: null, handCount: seat === 0 ? 2 : 5,
    hand: [[6, 6], [5, 5]], // vazamento simulado: tem que ser descartado
    revealed: [[4, 4]], connected: true,
  })),
  queue: [], invites: [], chain, sleepCount: 4, turnSeat: 0,
  turnEndsAt: Date.now() + 30000, myHand: [[1, 6], [2, 2]],
  lastResult: null, winnerTeam: null, cheer: { A: 3, B: 1 }, myCheer: null,
  roomOwnerUid: '1', matchEpoch: 2, forcedTile: null, openingTile: [6, 6],
  myManualMoves: 7, myAutoMoves: 1, goldMinManual: 6,
  myGold: { wanted: 15, credited: 15, eligible: true, manualMoves: 7 },
  audienceCount: 9, log: 'vez', serverNow: Date.now(),
};
const mine = sanitizeDominoState(rawState, '100000');
assert.ok(mine);
assert.deepEqual(mine.myHand, [[1, 6], [2, 2]]);
assert.equal(mine.mySeat, 0);
for (const seat of mine.seats) {
  assert.equal('hand' in seat, false, 'mão alheia descartada na sanitização');
  assert.equal(seat.revealed, null, 'sem revelação no meio da mão');
}
assert.equal(mine.isRoomOwner, false);
assert.equal(mine.myGold.credited, 15);
// revelação no fim da mão: só adversários; parceiro descartado
const endState = {
  ...rawState, status: 'hand_end', chain: [], myHand: [[1, 6]],
  seats: rawState.seats.map((seat) => ({
    ...seat, revealed: seat.seat === 1 ? [[0, 1]]
      : seat.seat === 3 ? [[0, 2]] : [[0, 3]],
  })),
};
const ended = sanitizeDominoState(endState, '100000');
assert.ok(ended);
assert.equal(ended.seats[0].revealed, null, 'minha cadeira não revela');
assert.equal(ended.seats[2].revealed, null, 'parceiro não revela');
assert.deepEqual(ended.seats[1].revealed, [[0, 1]], 'adversário revela');
assert.deepEqual(ended.seats[3].revealed, [[0, 2]], 'adversário revela');
const spectator = sanitizeDominoState(rawState, '999999');
assert.deepEqual(spectator.myHand, [], 'espectador nunca recebe pedra');
assert.equal(spectator.mySeat, null);
// pedra repetida entre cadeia e minha mão derruba o estado (fail-closed)
assert.equal(sanitizeDominoState(
  { ...rawState, myHand: [[3, 3]] }, '100000'), null);
assert.equal(sanitizeDominoState({ ...rawState, meta: 75 }, '100000'), null);
assert.equal(sanitizeDominoState(null, '100000'), null);

// --- Festa: rolando / Falta 1 / sem 090 nada é fingido
const lobby1 = { roomCode: '1', status: 'lobby', humans: 3, seatsFilled: 3, missing: 1, meta: 100, score: { A: 0, B: 0 } };
assert.equal(dominoFestaLabel(lobby1), 'Dominó · Falta 1');
assert.equal(dominoFestaLabel({ ...lobby1, status: 'playing', missing: 1 }), 'Dominó rolando');
assert.equal(dominoFestaLabel(null), null);
assert.equal(dominoCountsForFesta(null), false);
const roomBase = {
  code: '123456', name: 'Sala', topic: 'Jogos', color: '#10b981',
  isPrivate: false, hostName: 'PUDIM', createdAt: 1, participants: 0,
};
assert.equal(roomGameCinemaKind({ ...roomBase, domino: lobby1 })?.label, 'Dominó · Falta 1');
assert.equal(roomGameCinemaKind({ ...roomBase, domino: null }), null,
  'tema Jogos sozinho não entra na aba Jogos');
assert.equal(filterGameCinemaRooms([{ ...roomBase, domino: lobby1 }]).length, 1);

// --- SQL 090: RLS fechada, sem grant de tabela, identidade da sessão
const sql = readFileSync('supabase/migrations/090_domino_duplas.sql', 'utf8');
assert.match(sql, /alter table public\.domino_matches enable row level security/);
assert.match(sql, /revoke all on table public\.domino_matches from public, anon, authenticated/);
assert.doesNotMatch(sql, /create policy[^;]*domino/i, 'nenhuma política: RLS fechada');
assert.match(sql, /falou_my_uid\(\)/, 'identidade vem da sessão verificada');
assert.match(sql, /grant execute on function public\.domino_act\(text, text, jsonb, text, bigint\) to authenticated/);
assert.doesNotMatch(sql, /grant execute on function public\.domino_\w+\([^)]*\) to anon/,
  'anon não executa RPC de Dominó');
assert.match(sql, /unique \(match_id, action_id\)/, 'replay por action_id');
assert.match(sql, /domino_humans\(v_state\) < 2/, 'mínimo 2 humanos');
assert.match(sql, /v_now \+ 30000/, 'convite/turno de 30s no servidor');
assert.match(sql, /180000/, 'reconexão de 3 min');
assert.doesNotMatch(sql, /crystals|gifts_log/i, 'sem aposta/cristal no Dominó');
assert.match(sql, /Só o dono da sala abre a mesa de Dominó e escolhe a meta/,
  'meta só do dono da sala');
assert.match(sql, /A saída desta mão é forçada/, 'saída forçada no servidor');
assert.match(sql, /domino_gold_credits/, 'auditoria do ouro do A');
assert.match(sql, /pg_advisory_xact_lock/, 'advisory lock do ouro');
assert.match(sql, /40 - v_domino_today/, 'teto 40/dia Dominó');
assert.match(sql, /wallet_status text not null default 'pending'/, 'ouro registrado pendente p/ carteira 094');
assert.doesNotMatch(sql, /update public\.profiles\s+set coins/, 'sem profiles.coins: saldo é local');
assert.match(sql, /'coins','diamonds'/, 'coins/diamonds presentes abortam (variante desconhecida)');
assert.doesNotMatch(sql, /(perform|select) public.falou_wallet_apply/, 'sem carteira sintética em produção');
assert.match(sql, /v_manual >= 6 and v_manual >= v_auto/,
  'anti-AFK: mínimo manual e maioria manual');
assert.match(sql, /p_actor_kind = 'manual'/, 'timeout/bot não contam como manual');
assert.match(sql, /carteira\/economia presente/,
  'pré-condição aborta se carteira sintética aparecer (reconciliar ouro)');
assert.doesNotMatch(sql, /add column if not exists/,
  'fingerprint aborta em variante desconhecida, sem remendar schema');
assert.match(sql, /Só quem está sentado na mesa pede revanche/,
  'revanche só sentado');
assert.match(sql, /match_epoch/, 'época separa ouro da revanche');
const fingerprint = readFileSync(
  'supabase/migrations/090_fingerprint_producao_somente_leitura.sql', 'utf8');
assert.match(fingerprint, /SOMENTE LEITURA/);
assert.doesNotMatch(fingerprint, /^\s*(insert|update|delete|alter|create|drop)\b/im,
  'fingerprint não altera nada');

// --- cliente: degradação honesta e mão fora do fio
const component = readFileSync('src/components/RoomDomino.tsx', 'utf8');
assert.match(component, /ainda não foi liberado neste servidor/);
assert.match(component, /migração 090/);
assert.match(component, /Ludo, Cinema e a\s+voz da sala seguem normais/);
assert.match(component, /BOT/, 'bot identificado');
assert.match(component, /JOGA/, 'JOGA legível');
assert.match(component, /NÃO JOGA/);
assert.match(component, /PONTA .*CIMA/);
assert.match(component, /Torcida grátis, sem prêmio/);
assert.match(component, /domino-chain-serpent/, 'cadeia serpente do B');
assert.match(component, /PRÓXIMO/, 'PRÓXIMO tracejado do B');
assert.match(component, /Plateia: \{state\.audienceCount\}/, 'plateia em contagem');
assert.match(component, /REVANCHE/, 'revanche na UI');
assert.match(component, /Só o dono da sala abre a mesa/, 'meta do dono na UI');
assert.match(component, /saída forçada/, 'saída forçada na UI');
assert.doesNotMatch(component, /createMatch|localStorage|setState\(\(cur\) => rematch/,
  'nada de autoridade local do B');
const dominoCss = readFileSync('src/components/domino.css', 'utf8');
assert.match(dominoCss, /\.domino-btn \{[^}]*min-height: 52px/,
  'alvos de toque >= 52px');
assert.match(dominoCss, /domino-chain-row-reverse/, 'serpente alterna sentido');
const api = readFileSync('src/lib/dominoApi.ts', 'utf8');
assert.match(api, /unavailable/, 'RPC ausente vira unavailable, não mesa fingida');
assert.doesNotMatch(api, /localStorage/, 'mão não persiste no aparelho');
const roomView = readFileSync('src/components/RoomView.tsx', 'utf8');
assert.match(roomView, /Dominó em duplas/);
assert.match(roomView, /kind: 'domino-ping'/, 'ping sem dado pelo fio');
assert.doesNotMatch(roomView, /domino-state|dominoHand|myHand/,
  'estado/mão do Dominó não viaja pelo fio da sala');
const festa = readFileSync('src/components/Festa.tsx', 'utf8');
assert.match(festa, /fetchDominoFesta/);

console.log('domino-final: OK');

// Engine pura do Ludo (arquitetura adaptada de Petit Renne,
// Copyright (c) 2026 Vinh Nguyen, MIT) — testes EXECUTÁVEIS das
// regras da casa: anel 52/centro 56, SEM captura, 6 sai/extra,
// chegada exata, prazo de 30s da vez inteira, quit/skip/finish sem
// loop, parceiro determinístico, sanitize estrito e validação de
// transição contra teleporte/vencedor forjado.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const engine = await import('../src/lib/ludoEngine.ts');
const {
  LUDO_PATH, LUDO_OFFSET, LUDO_FINISH, LUDO_MIN_MOVES_FOR_TASK,
  createLudoGame, legalMoves, applyRoll, applyMove, passTurn,
  quitLudo, skipTurn, finishLudoGame, botToken, sanitizeLudoState,
  validateTransition, ludoFinishedCountsForTask, rollDie,
} = engine;
const { maybeRecordLudoFinished } = await import('../src/lib/ludoTask.ts');

const PLAYERS = [
  { uid: '10000001', name: 'Ana' },
  { uid: '10000002', name: 'Beto' },
  { uid: '20000001', name: 'Luna', bot: true },
  { uid: '20000002', name: 'Rafa', bot: true },
];
const mk = (over = {}) => ({
  ...createLudoGame(PLAYERS, { authorityUid: '10000001', id: 'ludo-test-1', now: 1000 }),
  ...over,
});
const bumped = (prev, next) => ({ ...next, seq: (prev.seq ?? 0) + 1 });

// --- geometria nossa: anel 52 único, entradas 0/13/26/39, centro 56
assert.equal(LUDO_PATH.length, 52);
assert.equal(new Set(LUDO_PATH.map(([r, c]) => `${r},${c}`)).size, 52, 'anel sem casa repetida');
assert.deepEqual(LUDO_OFFSET, [0, 13, 26, 39]);
assert.equal(LUDO_FINISH, 56);

// --- criação e imutabilidade
assert.throws(() => createLudoGame([PLAYERS[0]]), /2 a 4/);
assert.throws(() => createLudoGame([PLAYERS[0], PLAYERS[0]]), /repetido/);
const start = mk();
assert.equal(start.turnDeadlineAt, 31_000, 'vez nasce com prazo de 30s');
assert.equal(start.moves, 0);
const frozen = JSON.stringify(start);
const rolled6 = applyRoll(start, 6, 20_000);
assert.equal(JSON.stringify(start), frozen, 'engine não muta o estado anterior');
assert.notEqual(rolled6, start);
assert.equal(rolled6.turnDeadlineAt, 31_000, 'rolar NÃO renova o prazo da vez');
assert.equal(applyRoll(start, 0), start, 'dado 0 recusado, mesma referência');
assert.equal(applyRoll(start, 7), start, 'dado 7 recusado');
assert.equal(applyRoll(start, 2.5), start, 'dado fracionário recusado');
assert.equal(applyRoll(start, Number.NaN), start, 'dado NaN recusado');
assert.equal(applyRoll(rolled6, 3), rolled6, 'rolar duas vezes recusado');
for (let i = 0; i < 200; i++) assert.ok(rollDie() >= 1 && rollDie() <= 6);

// --- sair da base só com 6; 6 dá extra; sem movimento a vez passa
assert.deepEqual(legalMoves(rolled6).map((m) => m.to), [0, 0, 0, 0], '6 sai da base para a posição 0');
const noMove = applyRoll(start, 3, 5000);
assert.equal(noMove.rolled, false);
assert.equal(noMove.turn, 1, 'sem movimento legal a vez passa');
assert.equal(noMove.turnDeadlineAt, 35_000, 'vez nova ganha prazo novo');
const stuckSix = mk({ tokens: [[56, 56, 56, 54], [-1, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1]] });
const stuckRolled = applyRoll(stuckSix, 6, 5000);
assert.equal(stuckRolled.turn, 0, '6 sem movimento rola de novo');
assert.equal(stuckRolled.rolled, false);
assert.equal(stuckRolled.turnDeadlineAt, 31_000, '6 sem movimento NÃO renova o prazo da mesma vez');
let stuckSpam = stuckSix;
for (let i = 0; i < 20; i++) stuckSpam = applyRoll(stuckSpam, 6, 5000 + i * 10_000);
assert.equal(stuckSpam.turnDeadlineAt, 31_000, 'spam de 6 sem movimento não estende a vez para sempre');
assert.equal(stuckSpam.turn, 0);
const out = applyMove(rolled6, 0, 21_000);
assert.equal(out.tokens[0][0], 0);
assert.equal(out.turn, 0, '6 dá jogada extra');
assert.equal(out.moves, 1, 'contador de movimentos sobe');
assert.equal(out.turnDeadlineAt, 51_000, 'jogada extra é vez nova com prazo novo');
assert.equal(applyMove(out, 0), out, 'mover sem rolar recusado');

// --- SEM captura: cair na casa do adversário não mexe em ninguém
// Ana na posição 10 + 3 = 13 (absoluta 13); Beto na posição 0 (absoluta 13).
const clash = mk({
  tokens: [[10, -1, -1, -1], [0, 5, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1]],
  dice: 3, rolled: true, moves: 7,
});
const clashed = applyMove(clash, 0, 5000);
assert.equal(clashed.tokens[0][0], 13);
assert.deepEqual(clashed.tokens[1], [0, 5, -1, -1], 'adversário NÃO volta para a base');
assert.equal(clashed.turn, 1, 'sem captura não há extra de captura');
assert.equal(clashed.moves, 8);

// --- chegada exata, extra ao chegar, vitória com as 4
const nearEnd = mk({
  tokens: [[54, 56, 56, 56], [-1, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1]],
  dice: 3, rolled: true,
});
assert.deepEqual(legalMoves(nearEnd), [], 'passar de 56 é ilegal');
assert.equal(applyMove(nearEnd, 0), nearEnd);
const exact = applyMove({ ...nearEnd, dice: 2 }, 0, 5000);
assert.equal(exact.tokens[0][0], 56);
assert.equal(exact.winner, 0);
assert.equal(exact.finished, true);
assert.equal(applyRoll(exact, 6), exact, 'partida encerrada não rola');
assert.equal(applyMove(exact, 1), exact, 'partida encerrada não move');
const arriveExtra = applyMove(mk({
  tokens: [[54, 10, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1]],
  dice: 2, rolled: true,
}), 0, 5000);
assert.equal(arriveExtra.turn, 0, 'chegar ao centro dá jogada extra');
assert.equal(arriveExtra.winner, null);

// --- quit: guardas, sem loop, só parceiros encerra
assert.equal(quitLudo(exact, '10000002'), exact, 'quit depois do fim não sobrescreve vencedor');
assert.equal(quitLudo(start, '99999999'), start, 'quit de desconhecido é no-op');
const quitTurn = quitLudo(mk({ dice: 4, rolled: true }), '10000001', 5000);
assert.equal(quitTurn.turn, 1, 'quem sai na própria vez passa a vez');
assert.equal(quitTurn.dice, 0);
assert.equal(quitLudo(quitTurn, '10000001'), quitTurn, 'quit repetido é no-op');
const quitOther = quitLudo(mk({ dice: 4, rolled: true }), '10000002', 5000);
assert.equal(quitOther.turn, 0, 'quit fora da vez não mexe na vez');
assert.equal(quitOther.dice, 4, 'dado pendente continua');
assert.equal(quitOther.turnDeadlineAt, 31_000, 'prazo da vez continua');
const onlyBots = quitLudo(
  mk({ players: PLAYERS.map((p, i) => (i === 0 ? { ...p, quit: true } : p)) }),
  '10000002', 5000,
);
assert.equal(onlyBots.finished, true, 'só parceiros: encerra em vez de jogar sozinho');
const nobody = quitLudo(
  mk({ players: PLAYERS.map((p, i) => (i < 3 ? { ...p, quit: true } : p)), turn: 3 }),
  '20000002', 5000,
);
assert.equal(nobody.finished, true, 'ninguém ativo encerra sem loop infinito');
assert.equal(nobody.winner, null);
const lastOne = quitLudo(
  mk({ players: PLAYERS.map((p, i) => (i > 0 ? { ...p, quit: true } : p)) }),
  '10000001', 5000,
);
assert.equal(lastOne.finished, true);

// --- skip/pass/finish
assert.equal(skipTurn(exact, 'tarde.'), exact, 'skip depois do fim é no-op');
const skipped = skipTurn(start, 'ficou sem agir.', 32_000);
assert.equal(skipped.turn, 1);
assert.equal(skipped.turnDeadlineAt, 62_000);
assert.equal(passTurn(start, 5000).turn, 1);
const botsOnlySkip = skipTurn(mk({
  players: PLAYERS.map((p) => (p.bot ? p : { ...p, quit: true })),
  turn: 2,
}), 'sem humano.', 5000);
assert.equal(botsOnlySkip.finished, true, 'skip sem humano ativo encerra');
const byProgress = finishLudoGame(mk({
  tokens: [[56, 10, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1]],
}), 'o dono fechou.');
assert.equal(byProgress.winner, 0);
assert.equal(finishLudoGame(start, 'o dono fechou.').winner, null, 'fechar no início é empate');
assert.equal(finishLudoGame(byProgress, 'de novo.'), byProgress, 'encerrada não reabre');

// --- parceiro determinístico, sem prioridade de captura
const botState = mk({
  turn: 2, dice: 6, rolled: true,
  tokens: [[13, -1, -1, -1], [-1, -1, -1, -1], [-1, 7, -1, -1], [-1, -1, -1, -1]],
});
// Luna (offset 26) com a peça 1 em 7+6=13 cairia na absoluta 39;
// a prioridade é sair da base (peça 0), nunca "capturar".
assert.equal(botToken(botState), 0);
assert.equal(botToken(botState), botToken(botState), 'mesmo estado, mesma escolha');
const botFinish = mk({
  turn: 2, dice: 2, rolled: true,
  tokens: [[-1, -1, -1, -1], [-1, -1, -1, -1], [54, 50, -1, -1], [-1, -1, -1, -1]],
});
assert.equal(botToken(botFinish), 0, 'fechar peça vem primeiro');
assert.equal(botToken(start), -1, 'sem rolar não há escolha');

// --- sanitize: formato, jogadores congelados, seq estrito
assert.ok(sanitizeLudoState(start, null), 'estado inicial válido passa');
assert.equal(sanitizeLudoState({ ...start, tokens: [[20, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1]] }, null), null, 'nascer com peça adiantada é forja');
assert.equal(sanitizeLudoState({ ...start, winner: 0, finished: true }, null), null, 'nascer com vencedor é forja');
assert.equal(sanitizeLudoState({ ...start, moves: -1 }, null), null, 'moves inválido cai');
assert.equal(sanitizeLudoState({ ...start, turnDeadlineAt: 'logo' }, null), null, 'prazo inválido cai');
assert.equal(sanitizeLudoState(start, start), start, 'retransmissão idêntica devolve a referência atual');
assert.equal(sanitizeLudoState({ ...start, log: 'reescrito' }, start), null, 'mesmo seq com conteúdo diferente cai');
assert.equal(sanitizeLudoState({ ...start, seq: 5, tokens: [[1, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1]] }, { ...start, seq: 6 }), null, 'seq para trás cai');
const botFlip = { ...start, seq: 1, players: PLAYERS.map((p, i) => (i === 1 ? { ...p, bot: true } : p)) };
assert.equal(sanitizeLudoState(botFlip, start), null, 'humano virado parceiro cai');
const nameFlip = { ...start, seq: 1, players: PLAYERS.map((p, i) => (i === 1 ? { ...p, name: 'Outro' } : p)) };
assert.equal(sanitizeLudoState(nameFlip, start), null, 'nome trocado no meio cai');
const quitBack = mk({ seq: 2, players: PLAYERS.map((p, i) => (i === 1 ? { ...p, quit: true } : p)) });
assert.equal(sanitizeLudoState({ ...start, seq: 3 }, quitBack), null, 'quit não volta atrás');
assert.equal(sanitizeLudoState({ ...start, authorityEpoch: 1, authorityUid: '10000002' }, start), null, 'epoch sobe sem seq subir cai');
assert.ok(sanitizeLudoState(bumped(start, applyRoll(start, 6, 2000)), start), 'transição legal sanitiza');
// teto do prazo: ~35s do relógio de quem recebe, nem um ms a mais
assert.ok(sanitizeLudoState({ ...start, seq: 1, turnDeadlineAt: 36_000 }, start, 1000), 'prazo no teto de 35s passa');
assert.equal(sanitizeLudoState({ ...start, seq: 1, turnDeadlineAt: 36_001 }, start, 1000), null, 'prazo além do teto cai no sanitize');
assert.equal(sanitizeLudoState({ ...start, seq: 1, turnDeadlineAt: 1000 + 3_600_000 }, start, 1000), null, 'prazo de 1h forjado cai');

// --- validateTransition: legal passa, forja cai
const legalRoll = bumped(start, applyRoll(start, 6, 20_000));
assert.equal(validateTransition(start, legalRoll), true, 'rolagem legal passa');
assert.equal(validateTransition(start, start), true, 'retransmissão idêntica passa');
assert.equal(validateTransition(start, { ...legalRoll, seq: 0 }), false, 'seq igual com conteúdo novo cai');
assert.equal(validateTransition(start, { ...legalRoll, seq: 7 }), false, 'seq pulando cai');
assert.equal(validateTransition(start, { ...legalRoll, turnDeadlineAt: 99_000 }), false, 'rolar renovando prazo cai');
const teleport = bumped(start, { ...start, tokens: [[40, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1]] });
assert.equal(validateTransition(start, teleport), false, 'teleporte de peça cai');
const forgedWinner = bumped(start, { ...start, winner: 0, finished: true });
assert.equal(validateTransition(start, forgedWinner), false, 'vencedor forjado cai');
const legalMovePrev = mk({ tokens: [[10, -1, -1, -1], [0, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1]], dice: 3, rolled: true, moves: 7 });
const legalMove = bumped(legalMovePrev, applyMove(legalMovePrev, 0, 5000));
assert.equal(validateTransition(legalMovePrev, legalMove), true, 'movimento legal passa');
assert.equal(validateTransition(legalMovePrev, { ...legalMove, moves: 99 }), false, 'contador de movimentos forjado cai');
const captureForgery = bumped(legalMovePrev, {
  ...legalMove,
  tokens: legalMove.tokens.map((row, i) => (i === 1 ? [-1, -1, -1, -1] : row)),
});
assert.equal(validateTransition(legalMovePrev, captureForgery), false, 'captura forjada cai (não há captura)');
const botPrev = mk({ turn: 2, dice: 6, rolled: true, tokens: [[-1, -1, -1, -1], [-1, -1, -1, -1], [-1, 10, -1, -1], [-1, -1, -1, -1]] });
assert.equal(validateTransition(botPrev, bumped(botPrev, applyMove(botPrev, 0, 5000))), true, 'movimento determinístico do parceiro passa');
assert.equal(validateTransition(botPrev, bumped(botPrev, applyMove(botPrev, 1, 5000))), false, 'autoridade escolhendo pelo parceiro cai');
const legalQuit = bumped(start, quitLudo(start, '10000002', 5000));
assert.equal(validateTransition(start, legalQuit), true, 'saída legal passa');
assert.equal(validateTransition(start, legalQuit, { allowQuitUid: '10000001' }), false, 'saída de outro UID cai quando restrito');
const earlySkip = bumped(start, skipTurn(start, 'ficou sem agir.', 20_000));
assert.equal(validateTransition(start, earlySkip, { now: 20_000, presentUids: ['10000001'] }), false, 'pulo antes do prazo com jogador presente cai');
assert.equal(validateTransition(start, earlySkip, { now: 20_000, presentUids: ['10000002'] }), true, 'pulo por ausência passa');
assert.equal(validateTransition(start, earlySkip, { now: 32_000, presentUids: ['10000001'] }), true, 'pulo depois do prazo passa');
const assumed = engine.assumeLudo(start, '10000002');
assert.equal(assumed.seq, (start.seq ?? 0) + 1, 'posse sobe seq exatamente 1 (broadcast não bumpa de novo)');
assert.equal(assumed.authorityEpoch, (start.authorityEpoch ?? 0) + 1);
assert.equal(validateTransition(start, assumed), true, 'sucessor assumindo passa');
assert.equal(
  validateTransition(assumed, bumped(assumed, applyRoll(assumed, 6, 20_000))),
  true,
  'sucessor continua a partida a partir da posse',
);
assert.equal(
  engine.ludoSuccessor(start, ['10000002', '20000001'], []),
  '10000002',
  'sucessor é o humano presente de menor UID (parceiro nunca)',
);
assert.equal(
  engine.ludoSuccessor(start, ['10000002', '10000009'], ['10000009']),
  '10000009',
  'moderador presente assume antes de jogador',
);
// spam ilegal: mesma referência, prazo intacto — broadcast nem sai
let spam = rolled6;
for (let i = 0; i < 10; i++) {
  assert.equal(applyRoll(spam, 6, 90_000), spam, 'rolar de novo é no-op');
  assert.equal(applyMove(spam, 99, 90_000), spam, 'mover peça inexistente é no-op');
}
assert.equal(spam.turnDeadlineAt, 31_000, 'spam ilegal não estende a vez');
// 6 sem movimento com prazo renovado é forja na transição
const stuckNext = bumped(stuckSix, applyRoll(stuckSix, 6, 5000));
assert.equal(validateTransition(stuckSix, stuckNext, { now: 5000 }), true, '6 sem movimento com prazo original passa');
assert.equal(
  validateTransition(stuckSix, { ...stuckNext, turnDeadlineAt: 99_000 }, { now: 5000 }),
  false,
  '6 sem movimento renovando prazo cai',
);
// teto do prazo também na transição (vez nova com prazo de 1h)
assert.equal(
  validateTransition(legalMovePrev, { ...legalMove, turnDeadlineAt: 5000 + 3_600_000 }, { now: 5000 }),
  false,
  'prazo além de ~35s cai no validateTransition',
);
assert.equal(
  validateTransition(legalMovePrev, { ...legalMove, turnDeadlineAt: 5000 + 35_000 }, { now: 5000 }),
  true,
  'prazo no teto passa na transição',
);
assert.equal(validateTransition(start, { ...assumed, tokens: [[9, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1]] }), false, 'assumir mexendo em peça cai');
const legalFinish = bumped(legalMovePrev, finishLudoGame(legalMovePrev, 'o dono fechou.'));
assert.equal(validateTransition(legalMovePrev, legalFinish), true, 'encerrar pelo progresso passa');
assert.equal(validateTransition(legalMovePrev, { ...legalFinish, winner: 1 }), false, 'encerrar com vencedor trocado cai');
assert.equal(validateTransition(exact, bumped(exact, { ...exact, winner: 1 })), false, 'depois do fim nada muda');

// --- tarefa: só humano real, mínimo de movimentos, dedupe persistido
const finishedReal = { ...byProgress, id: 'ludo-test-9', moves: LUDO_MIN_MOVES_FOR_TASK };
assert.equal(ludoFinishedCountsForTask(finishedReal, '10000001'), true);
assert.equal(ludoFinishedCountsForTask(finishedReal, '20000001'), false, 'parceiro não conta');
assert.equal(ludoFinishedCountsForTask(finishedReal, '10000009'), false, 'espectador/autoridade fora da mesa não conta');
assert.equal(ludoFinishedCountsForTask({ ...finishedReal, moves: 3 }, '10000001'), false, 'abrir e fechar não conta');
assert.equal(ludoFinishedCountsForTask({ ...finishedReal, moves: undefined }, '10000001'), false, 'sem contador não conta');
const quitFinished = {
  ...finishedReal,
  players: PLAYERS.map((p, i) => (i === 1 ? { ...p, quit: true } : p)),
};
assert.equal(ludoFinishedCountsForTask(quitFinished, '10000002'), false, 'quem saiu no meio não conta');
const store = new Map();
const storage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
};
let recorded = 0;
const deps = { storage, record: () => { recorded += 1; } };
assert.equal(maybeRecordLudoFinished(finishedReal, '10000001', deps), true);
assert.equal(maybeRecordLudoFinished(finishedReal, '10000001', deps), false, 'retransmissão não conta de novo');
assert.equal(recorded, 1);
assert.equal(maybeRecordLudoFinished(finishedReal, '10000002', deps), true, 'cada humano registra no próprio aparelho');
assert.equal(maybeRecordLudoFinished(finishedReal, '10000001', { storage: null, record: deps.record }), false, 'sem dedupe persistido não registra');

// --- partida inteira simulada: peças nunca voltam (sem captura)
let sim = mk();
let seed = 42;
const nextDie = () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (((t ^ (t >>> 14)) >>> 0) % 6) + 1;
};
let now = 1000;
for (let step = 0; step < 5000 && !sim.finished; step++) {
  now += 1000;
  const before = sim.tokens.map((row) => [...row]);
  sim = sim.rolled ? applyMove(sim, botToken(sim), now) : applyRoll(sim, nextDie(), now);
  sim.tokens.forEach((row, p) => row.forEach((pos, i) => {
    assert.ok(pos >= before[p][i], 'peça nunca volta para trás (sem captura)');
  }));
}
assert.equal(sim.finished, true, 'partida simulada termina');
assert.notEqual(sim.winner, null);
assert.ok(sim.moves >= LUDO_MIN_MOVES_FOR_TASK, 'partida de verdade passa do mínimo da tarefa');

// --- apresentação: parceiro identificado, sem robô, crédito MIT
const roomLudo = readFileSync(new URL('../src/components/RoomLudo.tsx', import.meta.url), 'utf8');
const solo = readFileSync(new URL('../src/components/Ludo.tsx', import.meta.url), 'utf8');
const engineSrc = readFileSync(new URL('../src/lib/ludoEngine.ts', import.meta.url), 'utf8');
const credits = readFileSync(new URL('../docs/creditos.md', import.meta.url), 'utf8');
assert.match(roomLudo, /Parceiro jogando/);
assert.match(roomLudo, /!p\.bot && !p\.quit/, 'mic só para humano na partida');
assert.match(roomLudo, /LUDO_SAFE_CELLS/, 'estrela decorativa da fusão (visual A aprovado)');
assert.match(roomLudo, /Sem captura/, 'estrela não é captura: sem captura por extenso');
assert.match(solo, /Contra o parceiro/);
assert.doesNotMatch(solo, /[Rr]obô/, 'solo sem robô');
assert.match(solo, /from '..\/lib\/ludoEngine'/, 'solo usa a mesma engine');
assert.match(roomLudo, /from '..\/lib\/ludoEngine'/, 'sala usa a mesma engine');
for (const src of [engineSrc, credits]) {
  assert.match(src, /Copyright \(c\) 2026 Vinh Nguyen/);
  assert.match(src, /d4afcf9112bacdc7fc1918cde79a3ffac532362b/);
  assert.match(src, /Permission is hereby granted/);
}
assert.doesNotMatch(engineSrc, /from 'react'|three|peerjs/i, 'engine pura sem React/three/PeerJS');

// --- ligação RoomView/Festa (defeitos do validador)
const roomView = readFileSync(new URL('../src/components/RoomView.tsx', import.meta.url), 'utf8');
const festa = readFileSync(new URL('../src/components/Festa.tsx', import.meta.url), 'utf8');
assert.match(roomView, /if \(next === cur\) return;/, 'broadcast só com mudança real (ilegal não sobe seq)');
assert.match(roomView, /alreadyVersioned/, 'nascimento seq 0 e posse sem double-bump');
assert.match(
  roomView,
  /validateTransition\(cur, clean, \{ now, presentUids, allowQuitUid \}\)/,
  'receptor valida a transição da mesma partida (teleporte cai)',
);
assert.match(roomView, /sanitizeLudoState\(msg\.state, cur, now\)/, 'receptor sanitiza com o relógio local (teto do prazo)');
assert.match(roomView, /cur\.turnDeadlineAt \?\? track\.fallbackDeadline/, 'timer segue o turnDeadlineAt da vez inteira');
assert.doesNotMatch(roomView, /ludo\.seq \?\? 0\}:\$\{ludo\.turn\}:\$\{ludo\.rolled/, 'timer não reinicia a cada ação/seq');
assert.ok(
  (roomView.match(/maybeRecordLudoFinished\(/g) ?? []).length >= 3,
  'tarefa via maybeRecord no broadcast, no receptor e no fechamento',
);
assert.doesNotMatch(roomView, /^\s*recordLudoGame\(\);/m, 'nada de recordLudoGame incondicional na sala');
assert.doesNotMatch(festa, /<Ludo|from '.\/Ludo'/, 'Festa Jogos é lista de salas, nunca Ludo solo contra parceiro');
assert.match(festa, /filterGameCinemaRooms\(visibleRooms\)/, 'aba Jogos filtra salas com jogo/Cinema rolando');
// Snapshot para quem entrou no meio (item 1 do validador): depois da
// posse, quem retransmite é o sucessor (authorityUid do estado), não
// o dono que saiu — seq > 0 aceita a autoridade do estado como
// remetente; nascimento seq 0 continua só do dono/UID 1.
assert.ok(sanitizeLudoState(assumed, null), 'snapshot seq>0 do sucessor sanitiza para quem entrou no meio');
assert.equal(assumed.authorityUid, '10000002');
assert.ok((assumed.seq ?? 0) > 0, 'snapshot do sucessor tem seq maior que 0');
assert.match(
  roomView,
  /else if \(!senderIsHost && clean\.authorityUid !== senderUid\) return;/,
  'snapshot seq>0 aceita também o authorityUid do estado (sucessor)',
);
assert.match(
  roomView,
  /\(clean\.seq \?\? 0\) === 0\) \{\s*if \(!senderIsHost\) return;/,
  'nascimento seq 0 só do dono/UID 1',
);
assert.doesNotMatch(
  roomView,
  /if \(!senderIsHost \|\| !clean\.id\) return;/,
  'trava antiga que recusava snapshot do sucessor saiu',
);

console.log('ludo-engine.test.mjs OK');

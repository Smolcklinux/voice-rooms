// Jogos em pop-up + bots (Gabriel, 2026-12-23): bots só após 10s
// de espera como OFERTA, nunca sozinhos, identificados BOT sem
// mic; aviso de subiu/desceu de cadeira some durante o jogo sem
// quebrar o chat; jogo em janela pop-up minimizável/fechável.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  BOT_OFFER_WAIT_MS,
  botsMayPlay,
  declineBotOffer,
  fillSeatsWithBots,
  nextBotOffer,
} from '../src/lib/gameBots.ts';
import {
  filterGameSeatNotices,
  isSeatSystemNotice,
  seatToastVisible,
} from '../src/lib/gameNotices.ts';
import {
  createLudoLobby,
  lobbyFillWithBots,
  lobbyLeave,
  lobbyPlayers,
  lobbyPruneAbsent,
  lobbyRemoveBots,
  lobbySit,
  lobbyStartCountdown,
  sanitizeLudoLobby,
} from '../src/lib/ludoLobby.ts';
import { LUDO_BOTS, createLudoGame, quitLudo } from '../src/lib/ludoEngine.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');
const T0 = 1_700_000_000_000;

/* ---- 1) oferta de bots: 10s esperando, ninguém entrou ---- */

test('antes dos 10s só espera (contagem visível), não oferece nem preenche', () => {
  let st = nextBotOffer(null, { humanUids: ['1'], emptyCount: 3, now: T0 });
  assert.equal(st.phase, 'waiting');
  assert.equal(st.secondsLeft, 10);
  st = nextBotOffer(st.tracker, { humanUids: ['1'], emptyCount: 3, now: T0 + 9_999 });
  assert.equal(st.phase, 'waiting');
  assert.equal(st.secondsLeft, 1);
});

test('aos 10s sem ninguém entrar OFERECE (não entra de surpresa)', () => {
  let st = nextBotOffer(null, { humanUids: ['1'], emptyCount: 3, now: T0 });
  st = nextBotOffer(st.tracker, {
    humanUids: ['1'], emptyCount: 3, now: T0 + BOT_OFFER_WAIT_MS,
  });
  assert.equal(st.phase, 'offer');
  assert.equal(st.emptyCount, 3);
});

test('humano entrou antes dos 10s: cancela e conta de novo pelas vagas novas', () => {
  let st = nextBotOffer(null, { humanUids: ['1'], emptyCount: 3, now: T0 });
  // aos 9s entra uma pessoa: vagas 3 -> 2, relógio recomeça
  st = nextBotOffer(st.tracker, { humanUids: ['1', '100001'], emptyCount: 2, now: T0 + 9_000 });
  assert.equal(st.phase, 'waiting');
  assert.equal(st.secondsLeft, 10);
  // 9s depois da entrada ainda não oferece (seriam 18s do início)
  st = nextBotOffer(st.tracker, { humanUids: ['1', '100001'], emptyCount: 2, now: T0 + 18_000 });
  assert.equal(st.phase, 'waiting');
  // 10s depois da entrada, oferece p/ as 2 vagas restantes
  st = nextBotOffer(st.tracker, { humanUids: ['1', '100001'], emptyCount: 2, now: T0 + 19_000 });
  assert.equal(st.phase, 'offer');
  assert.equal(st.emptyCount, 2);
});

test('recusou: não oferece de novo p/ a mesma configuração; vaga mudou, espera e oferece', () => {
  let st = nextBotOffer(null, { humanUids: ['1'], emptyCount: 3, now: T0 });
  st = nextBotOffer(st.tracker, { humanUids: ['1'], emptyCount: 3, now: T0 + 10_000 });
  assert.equal(st.phase, 'offer');
  const declined = declineBotOffer(st.tracker);
  st = nextBotOffer(declined, { humanUids: ['1'], emptyCount: 3, now: T0 + 60_000 });
  assert.equal(st.phase, 'declined');
  // entrou gente (vaga mudou): volta a esperar 10s
  st = nextBotOffer(st.tracker, { humanUids: ['1', '100001'], emptyCount: 2, now: T0 + 61_000 });
  assert.equal(st.phase, 'waiting');
  st = nextBotOffer(st.tracker, { humanUids: ['1', '100001'], emptyCount: 2, now: T0 + 71_000 });
  assert.equal(st.phase, 'offer');
});

test('sem humano sentado ou mesa cheia: nunca oferece', () => {
  assert.equal(nextBotOffer(null, { humanUids: [], emptyCount: 4, now: T0 }).phase, 'idle');
  assert.equal(nextBotOffer(null, { humanUids: ['1'], emptyCount: 0, now: T0 }).phase, 'idle');
});

/* ---- 2) preencher vagas + bot nunca sozinho ---- */

test('aceitou a oferta: bots completam as vagas, identificados, contagem arma', () => {
  let lobby = createLudoLobby('mesa123', '1', 'PUDIM');
  lobby = lobbyFillWithBots(lobby, LUDO_BOTS);
  assert.equal(lobby.seats.filter(Boolean).length, 4);
  const bots = lobby.seats.filter((x) => x?.bot);
  assert.equal(bots.length, 3);
  assert.ok(bots.every((b) => LUDO_BOTS.some((p) => p.uid === b.uid)));
  const players = lobbyPlayers(lobbyStartCountdown(lobby, T0));
  assert.equal(players.length, 4);
  assert.equal(players.filter((p) => p.bot).length, 3);
  assert.equal(players[0].bot, false);
});

test('sem humano real não preenche (bot não inicia mesa sozinho)', () => {
  let lobby = createLudoLobby('mesa123', '1', 'PUDIM');
  lobby = lobbyLeave(lobby, '1');
  assert.equal(lobbyFillWithBots(lobby, LUDO_BOTS), lobby);
  const seats = [null, null, null, null];
  assert.equal(fillSeatsWithBots(seats, LUDO_BOTS), seats);
});

test('humano chegando toma o lugar do bot; tirar bots volta as vagas', () => {
  let lobby = lobbyFillWithBots(createLudoLobby('mesa123', '1', 'PUDIM'), LUDO_BOTS);
  const botSeat = lobby.seats.findIndex((x) => x?.bot);
  lobby = lobbySit(lobby, '100001', 'Ana', botSeat, T0);
  assert.equal(lobby.seats[botSeat].uid, '100001');
  assert.equal(lobby.seats[botSeat].bot, undefined);
  lobby = lobbyRemoveBots(lobby);
  assert.equal(lobby.seats.filter((x) => x?.bot).length, 0);
});

test('prune de ausentes mantém bot com humano presente e tira bot sem humano', () => {
  let lobby = lobbyFillWithBots(createLudoLobby('mesa123', '1', 'PUDIM'), LUDO_BOTS);
  // dono presente: bots ficam (não estão "na sala", mas completam a mesa)
  lobby = lobbyPruneAbsent(lobby, ['1'], T0);
  assert.equal(lobby.seats.filter((x) => x?.bot).length, 3);
  // humano saiu da sala: bots saem junto, mesa não fica só de bots
  lobby = lobbyPruneAbsent(lobby, [], T0);
  assert.equal(lobby.seats.filter(Boolean).length, 0);
});

test('fio: mesa só de bots é recusada e bot forjado em UID humano é ignorado', () => {
  const soBots = {
    id: 'mesa123', hostUid: '1', hostEpoch: 0, seq: 1, phase: 'lobby',
    countdownEndsAt: null, invited: [], wanting: [],
    seats: LUDO_BOTS.slice(0, 4).map((b) => ({ uid: b.uid, name: b.name, bot: true })),
  };
  assert.equal(sanitizeLudoLobby(soBots, null, T0), null);
  const forjado = {
    ...soBots,
    seats: [
      { uid: '1', name: 'PUDIM', bot: true },
      { uid: LUDO_BOTS[0].uid, name: LUDO_BOTS[0].name, bot: true },
      null, null,
    ],
  };
  const clean = sanitizeLudoLobby(forjado, null, T0);
  assert.equal(clean.seats[0].bot, false);
  assert.equal(clean.seats[1].bot, true);
});

test('bot só joga com humano real na partida e presente na sala', () => {
  const players = [
    { uid: '1' }, { uid: LUDO_BOTS[0].uid, bot: true },
    { uid: '100001' }, { uid: LUDO_BOTS[1].uid, bot: true },
  ];
  assert.equal(botsMayPlay(players, ['1', '100001']), true);
  // humanos saíram da sala sem desistir: bot para
  assert.equal(botsMayPlay(players, []), false);
  // humanos desistiram: bot não continua
  const desistiram = players.map((p) => (p.bot ? p : { ...p, quit: true }));
  assert.equal(botsMayPlay(desistiram, ['1']), false);
  assert.equal(botsMayPlay(players.filter((p) => p.bot)), false);
});

test('último humano desistiu: engine encerra, bot não segue sozinho', () => {
  let game = createLudoGame(
    [{ uid: '1', name: 'PUDIM' }, ...LUDO_BOTS.slice(0, 3)],
    { authorityUid: '1', id: 'jogo123', now: T0 },
  );
  game = quitLudo(game, '1', T0);
  assert.equal(game.finished, true);
});

/* ---- 3) aviso de cadeira some no jogo, chat intacto ---- */

test('reconhece aviso de subiu/desceu de cadeira/palco', () => {
  for (const t of [
    'Você subiu no palco!', 'Você desceu do palco', 'Desceu do palco',
    'Ana subiu na cadeira Nº3', 'Ana foi para a plateia',
    'Alguém sentou nessa cadeira antes — você subiu na cadeira Nº2.',
  ]) assert.equal(isSeatSystemNotice(t), true, t);
  for (const t of ['Ana entrou na sala', 'mandou Rosa para Ana', 'oi gente']) {
    assert.equal(isSeatSystemNotice(t), false, t);
  }
});

test('durante o jogo some só o aviso de sistema; chat de gente fica', () => {
  const msgs = [
    { text: 'Ana subiu no palco', system: true },
    { text: 'desceu da cadeira kkkk', system: false },
    { text: 'Ana entrou na sala', system: true },
  ];
  assert.deepEqual(
    filterGameSeatNotices(msgs, true).map((m) => m.text),
    ['desceu da cadeira kkkk', 'Ana entrou na sala'],
  );
  assert.equal(filterGameSeatNotices(msgs, false), msgs);
});

test('toast de sucesso de cadeira some no jogo; erro continua', () => {
  assert.equal(seatToastVisible('Você subiu no palco!', 'success', true), false);
  assert.equal(seatToastVisible('Não consegui subir no palco agora.', 'error', true), true);
  assert.equal(seatToastVisible('Você subiu no palco!', 'success', false), true);
  assert.equal(seatToastVisible('Mesa do Ludo cancelada.', 'info', true), true);
});

/* ---- 4) pop-up + integração na tela (leitura do código) ---- */

test('janela pop-up (casca B): topo, sem cobrir mic/chat, minimizar/fechar', () => {
  const popup = read('src/components/GamePopup.tsx');
  assert.match(popup, /fixed inset-x-0 top-0 z-\[55\]/);
  assert.match(popup, /max-h-\[calc\(100dvh-132px\)\]/);
  assert.doesNotMatch(popup, /fixed inset-0/); // overlay tela cheia do A descartado
  assert.match(popup, /onClick=\{onMinimize\}/);
  assert.match(popup, /onClick=\{onClose\}/);
  assert.match(popup, /aria-label="Minimizar o jogo/);
  assert.match(popup, /aria-label="Fechar a janela do jogo/);
  assert.match(popup, /role="dialog"/);
});

test('RoomView: jogo no pop-up (não embaixo), bolinha reabre, oferta ligada', () => {
  const room = read('src/components/RoomView.tsx');
  assert.match(room, /<GamePopup[\s\S]*?<LudoLobbyView/);
  assert.match(room, /<GamePopup[\s\S]*?<RoomLudo/);
  assert.match(room, /onAcceptBots=\{acceptLudoBots\}/);
  assert.match(room, /nextBotOffer\(botOfferTrackerRef\.current/);
  assert.match(room, /lobbyFillWithBots\(cur, LUDO_BOTS\)/);
  assert.match(room, /botsMayPlay\(cur\.players/);
  assert.match(room, /filterGameSeatNotices\(/);
  assert.match(room, /<LudoBolinha/);
  // broadcast da mesma mesa não desfaz o minimizar
  assert.match(room, /curLobby\.id !== cleanLobby\.id\) setLudoLobbyHidden\(false\)/);
});

test('tela do jogo: selo BOT, oferta clara, bot sem microfone', () => {
  const ludo = read('src/components/RoomLudo.tsx');
  assert.match(ludo, /Quer jogar com bots\?/);
  assert.match(ludo, /Jogar com bots/);
  assert.match(ludo, /Esperar gente/);
  assert.match(ludo, /identificados como BOT, sem microfone/);
  assert.match(ludo, /<BotSeal \/>/);
  assert.match(ludo, /occupant && !occupant\.bot && <MicBadge/);
  assert.match(ludo, /!p\.bot && !p\.quit && <MicBadge/);
});

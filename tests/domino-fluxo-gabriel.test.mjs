// Fluxo Gabriel adaptado ao Dominó em duplas (2026-12-22):
// abre no layout da sala sem mensagem de carregando; banner/acessos
// em cima, jogadores nas cadeirinhas embaixo (nunca barra em cima);
// descer numa cadeira vaga joga (máx 4, 2 duplas), ninguém obrigado
// a convidar/descer; dono pode convidar quem está em cima e o
// convidado aceita/desce ou assiste; completou 4 -> contagem 3 s ->
// tela do jogo só dos 4; faltando gente, bots identificados só após
// opção + contagem; outros ficam na sala normal com a bolinha do
// Dominó embaixo para assistir sem cadeira e sem ver mãos; voz,
// mic, emoji e chat da sala durante o jogo.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const flow = await import('../src/lib/dominoFlow.ts');
const {
  DOMINO_COUNTDOWN_MS, DOMINO_MAX_PLAYERS, dominoCountdownWanted,
  dominoLobbyFlow, dominoCanFireStart, dominoLobbyHeadline,
  dominoPresence, dominoInvitable,
} = flow;

const at = (humans, botsOptedIn, startedAgoMs) => dominoLobbyFlow({
  humans, botsOptedIn,
  countdownStartedAt: startedAgoMs === null ? null : 100000 - startedAgoMs,
  now: 100000,
});

// máx 4, contagem de 3 s
assert.equal(DOMINO_MAX_PLAYERS, 4);
assert.equal(DOMINO_COUNTDOWN_MS, 3000);

// esperando gente: sem contagem, cadeiras vagas claras
assert.equal(at(1, false, null).phase, 'waiting');
assert.equal(at(1, false, null).vacantSeats, 3);
assert.equal(at(3, false, null).vacantSeats, 1);
assert.match(dominoLobbyHeadline(at(3, false, null), 3), /Falta 1 cadeira/);

// completou 4: contagem 3-2-1 e depois pronto para abrir o jogo
assert.equal(dominoCountdownWanted(4, false), true);
assert.equal(at(4, false, 0).phase, 'countdown-full');
assert.equal(at(4, false, 0).countdownLeft, 3);
assert.equal(at(4, false, 1100).countdownLeft, 2);
assert.equal(at(4, false, 2100).countdownLeft, 1);
assert.equal(at(4, false, 3000).phase, 'ready-to-start');
assert.equal(at(4, false, 0).botsToEnter, 0, 'mesa cheia de humanos: nenhum bot');

// faltando gente: bot só após opção explícita + contagem
assert.equal(dominoCountdownWanted(3, false), false, 'sem opção, bot não entra');
assert.equal(at(3, false, null).canOfferBots, true);
assert.equal(at(3, true, 0).phase, 'countdown-bots');
assert.equal(at(3, true, 0).botsToEnter, 1);
assert.equal(at(2, true, 0).botsToEnter, 2);
assert.equal(at(2, true, 3000).phase, 'ready-to-start');
// menos de 2 humanos: nem opção de bot (bot não substitui gente)
assert.equal(at(1, true, 0).canOfferBots, false);
assert.equal(dominoCountdownWanted(1, true), false);
assert.equal(dominoCountdownWanted(0, true), false);
// alguém levantou no meio da contagem de bots: para de contar
assert.equal(at(1, true, 1000).phase, 'waiting');

// quem dispara o start: dono, ou sentado sem o dono na mesa
assert.equal(dominoCanFireStart({ myUid: '1', creatorUid: '1', mySeat: 0, creatorSeated: true }), true);
assert.equal(dominoCanFireStart({ myUid: '9', creatorUid: '1', mySeat: 1, creatorSeated: true }), false);
assert.equal(dominoCanFireStart({ myUid: '9', creatorUid: '1', mySeat: 1, creatorSeated: false }), true);
assert.equal(dominoCanFireStart({ myUid: '9', creatorUid: '1', mySeat: null, creatorSeated: false }), false,
  'quem assiste não dispara o jogo');

// presença: jogando / querendo / assistindo
const sets = {
  seatedUids: new Set(['1', '2']), queueUids: new Set(['3']),
  invitedUids: new Set(['4']),
};
assert.equal(dominoPresence({ uid: '1', ...sets }), 'jogando');
assert.equal(dominoPresence({ uid: '3', ...sets }), 'querendo');
assert.equal(dominoPresence({ uid: '4', ...sets }), 'querendo');
assert.equal(dominoPresence({ uid: '5', ...sets }), 'assistindo');

// convite opcional do dono: só quem está em cima, não sentado, sem convite
const peers = [
  { uid: '1', onStage: true }, { uid: '2', onStage: true },
  { uid: '3', onStage: false }, { uid: '4', onStage: true },
  { uid: '5', onStage: true },
];
assert.deepEqual(
  dominoInvitable(peers, { myUid: '1', seatedUids: sets.seatedUids, invitedUids: sets.invitedUids })
    .map((p) => p.uid),
  ['5'], 'em cima + livre; sentado/convidado/plateia ficam fora');

// --- cliente: layout, sem carregando, cadeirinhas, bolinha, chat/voz
const room = readFileSync(new URL('../src/components/RoomDomino.tsx', import.meta.url), 'utf8');
const view = readFileSync(new URL('../src/components/RoomView.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/components/domino.css', import.meta.url), 'utf8');
const api = readFileSync(new URL('../src/lib/dominoApi.ts', import.meta.url), 'utf8');

assert.doesNotMatch(room, /Olhando a mesa|>Carregando|['"]Carregando/, 'sem mensagem de carregando');
assert.match(room, /domino-banner/, 'banner da sala em cima');
assert.match(room, /Voz da sala contínua/, 'voz contínua anunciada');
assert.match(room, /onToggleMic/, 'mutar/desmutar durante o jogo');
assert.match(room, /onReaction/, 'emoji durante o jogo');
assert.match(room, /domino-pairs/, 'cadeirinhas em duplas embaixo');
assert.match(room, /Descer para jogar/, 'descer na cadeira vaga joga');
assert.match(room, /kind: 'join', seat: seat\.seat/, 'cadeira tocada é a cadeira ocupada');
assert.match(room, /Querendo jogar:/);
assert.match(room, /Assistindo:/);
assert.match(room, /assistir não ocupa cadeira e não vê mão alheia/);
assert.match(room, /Quer jogar com bots\?/, 'oferta de bots após 10s (Gabriel 2026-12-23)');
assert.match(room, /Jogar com bots .*bot identificado/s, 'opção de bots identificada');
assert.match(room, /Cancelar bots e esperar gente/);
assert.match(room, /Convidar quem está em cima na sala \(opcional/);
assert.match(room, /Aceitar e descer na cadeira/);
assert.match(room, /Não, só assistir/, 'convidado pode recusar sem obrigação');
assert.match(room, /Chat da sala/, 'chat da sala durante o jogo');
assert.match(room, /domino-countdown-number/, 'contagem visível');
assert.match(api, /\{ kind: 'join'; seat\?: number \}/);

assert.match(view, /Bolinha do Dominó embaixo/, 'bolinha para quem ficou na sala normal');
assert.match(view, /tocar para assistir ao jogo sem ocupar cadeira/);
assert.match(view, /onSendRoomChat=\{sendChatText\}/, 'chat do jogo é o chat da sala');
assert.match(view, /onToggleMic=\{toggleMic\}/);
assert.match(view, /onReaction=\{sendReaction\}/);
assert.doesNotMatch(view, /setShowDomino\(true\)[^}]*domino-ping/s,
  'ping de start não arrasta quem não joga para a tela do jogo');
assert.match(css, /\.domino-chair \{/);
assert.match(css, /\.domino-countdown-number \{/);

// --- servidor 090 (local, não aplicada): cadeira escolhida + convite do dono
const sql = readFileSync(new URL('../supabase/migrations/090_domino_duplas.sql', import.meta.url), 'utf8');
assert.match(sql, /p_payload->>'seat'/, 'join respeita a cadeira tocada');
assert.match(sql, /Essa cadeira acabou de ser ocupada/, 'recusa honesta, sem sentar noutra');
assert.match(sql, /Só o dono da sala convida para a mesa/, 'convite é opção do dono');
assert.match(sql, /domino_bot_seat/, 'bots identificados do servidor');
assert.match(sql, /mínimo 2 humanos|no mínimo 2 humanos/, 'bot não substitui gente');

console.log('domino-fluxo-gabriel: OK');

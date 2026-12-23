// Ludo B na sala real (Gabriel 2026-12-22): cadeirinhas máx. 4,
// dono convida, completou 4 -> contagem 3s -> jogo só com humanos,
// sem captura, dado 3D local rotulado (092 NÃO ativado), bolinha
// para quem assiste, chat/barra de baixo preservados.
// Testes EXECUTÁVEIS do lobby puro + conferência de fonte da tela/fio.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const lobby = await import('../src/lib/ludoLobby.ts');
const {
  LUDO_COUNTDOWN_MS, createLudoLobby, lobbySit, lobbyLeave, lobbyInvite,
  lobbyAccept, lobbyDecline, lobbyStartCountdown, lobbyCountdownLeft,
  lobbyPlayers, lobbySeatedCount, sanitizeLudoLobby,
} = lobby;
const engine = await import('../src/lib/ludoEngine.ts');
const { createLudoGame, applyRoll, applyMove, legalMoves } = engine;

const HOST = '10000001';
let s = createLudoLobby('mesa-teste-1', HOST, 'Dono');
assert.equal(lobbySeatedCount(s), 1, 'dono abre já numa cadeirinha');
assert.equal(s.seats.length, 4, 'máx. 4 cadeirinhas');

// descer em vaga, vaga ocupada recusa, trocar de cadeirinha
s = lobbySit(s, '10000002', 'Ana', 1);
assert.equal(lobbySeatedCount(s), 2);
assert.equal(lobbySit(s, '10000003', 'Beto', 1), s, 'vaga ocupada: mesma referência');
assert.equal(lobbySit(s, '10000003', 'Beto', 9), s, 'índice inválido recusa');
s = lobbySit(s, '10000002', 'Ana', 2);
assert.equal(s.seats[1], null);
assert.equal(s.seats[2].uid, '10000002');

// só o dono convida; convidado aceita e desce; recusar limpa
assert.equal(lobbyInvite(s, '10000002', '10000003'), s, 'não-dono não convida');
s = lobbyInvite(s, HOST, '10000003');
assert.equal(s.invited.length, 1);
assert.equal(s.invited[0].uid, '10000003');
assert.ok(s.invited[0].expiresAt > Date.now(), 'convite com TTL');
s = lobbyDecline(s, '10000003');
assert.deepEqual(s.invited, []);
s = lobbyInvite(s, HOST, '10000003');
s = lobbyAccept(s, '10000003', 'Beto');
assert.equal(lobbySeatedCount(s), 3);
assert.deepEqual(s.invited, []);
assert.equal(lobbyAccept(s, '10000009', 'Sem convite'), s, 'aceite sem convite recusa');

// completou 4 -> contagem de 3s; levantar cancela a contagem
s = lobbySit(s, '10000004', 'Cris', 3);
assert.equal(lobbySeatedCount(s), 4);
assert.equal(lobbySit(s, '10000005', 'Quinto', 0), s, 'quinto não entra: máx. 4');
const now = 1_000_000;
s = lobbyStartCountdown(s, now);
assert.equal(s.phase, 'countdown');
assert.equal(s.countdownEndsAt, now + LUDO_COUNTDOWN_MS);
assert.equal(LUDO_COUNTDOWN_MS, 3000, 'contagem de 3 segundos');
assert.equal(lobbyCountdownLeft(s, now), 3);
assert.equal(lobbyCountdownLeft(s, now + 2100), 1);
assert.equal(lobbyStartCountdown(s, now + 500), s, 'contagem não rearma');
const players = lobbyPlayers(s);
assert.deepEqual(players.map((p) => p.uid), [HOST, '10000003', '10000002', '10000004'],
  'jogadores na ordem das cadeirinhas (duplas 0+2 x 1+3)');
const lifted = lobbyLeave(s, '10000004');
assert.equal(lifted.phase, 'lobby', 'levantar na contagem cancela');
assert.equal(lifted.countdownEndsAt, null);

// sanitize do fio: formato fechado, sem repetido, seq crescente,
// contagem só com mesa cheia e prazo curto
const wire = JSON.parse(JSON.stringify(s));
assert.ok(sanitizeLudoLobby(wire, null, now));
assert.equal(sanitizeLudoLobby(wire, s, now), null, 'seq que não avança cai');
assert.equal(sanitizeLudoLobby({ ...wire, seats: wire.seats.slice(0, 3) }, null, now), null);
const dup = JSON.parse(JSON.stringify(wire));
dup.seats[1] = { ...dup.seats[0] };
assert.equal(sanitizeLudoLobby(dup, null, now), null, 'UID repetido cai');
assert.equal(
  sanitizeLudoLobby({ ...wire, countdownEndsAt: now + 60_000 }, null, now), null,
  'prazo de contagem forjado cai',
);

// sem captura na engine: cair na casa do rival não volta ninguém
let game = createLudoGame(players, { authorityUid: HOST, id: 'ludo-b-1', now });
game = { ...game, tokens: [[10, -1, -1, -1], [49, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1]], turn: 0 };
// jogador 0 na posição 10 (anel 10); jogador 1 posição 49 -> anel (13+49)%52=10
game = applyRoll(game, 6, now);
assert.ok(legalMoves(game).some((m) => m.token === 1), '6 sai da base');
const before = JSON.stringify(game.tokens[1]);
game = applyMove(game, 0, now); // anda 6: posição 16, rival intacto
assert.equal(JSON.stringify(game.tokens[1]), before, 'peça rival nunca volta pra base');

// fonte: tela fusão, fio, dado local honesto, chat/barra preservados
const room = readFileSync(new URL('../src/components/RoomView.tsx', import.meta.url), 'utf8');
const view = readFileSync(new URL('../src/components/RoomLudo.tsx', import.meta.url), 'utf8');
const guard = readFileSync(new URL('../src/lib/wireGuard.ts', import.meta.url), 'utf8');
assert.ok(!room.includes('Aguardando jogadores'), 'sem mensagem de espera/carregando');
assert.ok(room.includes('LUDO_BOTS'), 'bots do pool completam só após oferta de 10s (Gabriel 2026-12-23)');
assert.ok(room.includes('ludo-lobby-state') && room.includes('ludo-lobby-sit'));
assert.ok(room.includes('AO VIVO'), 'bolinha para assistir');
assert.ok(!room.includes('requestServerDice('), '092/ludoDiceServer NÃO ativado');
assert.ok(room.includes('diceSource="local"'), 'dado local rotulado na tela');
assert.ok(room.includes('planLobbyPruneTick') && room.includes('planLobbyHostSuccession'), 'tick prune/sucessão ligados');
assert.ok(room.includes('ludo-lobby-want') && room.includes('frameId: peer.meta.frame'), 'querer + moldura real');
assert.ok(room.includes('sendChat') && room.includes('setShowEmojiSheet((v) => !v)'),
  'chat e emoji da sala continuam');
assert.ok(view.includes('Sem captura') && view.includes('Cadeirinhas do Ludo'));
assert.ok(view.includes('Dice3D') && view.includes('DICE_SOUND_KEY'), 'dado 3D neutro + som opcional');
assert.ok(view.includes('onToggleMic') && view.includes('speaking'), 'mute/falando nas cadeirinhas');
assert.ok(guard.includes("case 'ludo-lobby-sit'"), 'fio valida pedido de cadeirinha');
// 092/ludoDiceServer fora deste snapshot (insegura como está,
// fiscal 85): o cliente não chama requestServerDice (acima) e o
// dado é o local rotulado. SQL só entra corrigida e aprovada à parte.

console.log('ludo-sala-b: ok');

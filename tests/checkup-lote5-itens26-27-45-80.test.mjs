// Lote 5 do check-up 2026-12-16 — itens 26, 27, 45 e 80.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(p, 'utf8');
const ludo = read('src/components/RoomLudo.tsx');
// Regras moram na engine pura; RoomLudo é só apresentação.
const ludoEngine = read('src/lib/ludoEngine.ts');
const room = read('src/components/RoomView.tsx');
const seat = read('src/components/SeatSheet.tsx');
const call = read('src/components/CallOverlay.tsx');
const app = read('src/App.tsx');
const icons = read('src/components/icons.tsx');

// 26) Timer de vez + pulo automático (sem captura, bots só jogam,
// só dono abre/convida — regras que já existiam e não podem cair).
assert.match(ludoEngine, /LUDO_TURN_SECONDS = 30/, 'prazo da vez definido');
assert.match(ludoEngine, /LUDO_ABSENT_SKIP_SECONDS = 8/, 'folga de ausência definida');
assert.match(ludo, /export function ludoSkipTurn/, 'pulo de vez puro existe');
assert.match(ludoEngine, /perdeu a vez/, 'pulo é explicado no log da partida');
assert.match(ludoEngine, /SEM captura/, 'continua sem captura de peças');
assert.match(room, /ludoSkipTurn\(cur, 'saiu da sala\.'\)/, 'autoridade pula quem saiu');
assert.match(room, /ludoSkipTurn\(cur, 'ficou sem agir\.'\)/, 'autoridade pula quem não agiu');
assert.match(room, /turnLeft=\{ludoTurnLeft\}/, 'contagem da vez chega na tela');
assert.match(ludo, /Tempo da vez: \{Math\.max\(0, turnLeft\)\}s/, 'contagem visível no Ludo');
assert.match(room, /Só o dono da sala inicia o Ludo/, 'só dono abre continua');
assert.match(room, /player\.bot/, 'bot fora do timer de vez (joga pelo efeito de bots)');

// 27) Peças deslocadas na mesma casa + alvo de toque de 44px.
assert.match(ludo, /tokenStacks/, 'agrupamento por casa para deslocar');
assert.match(ludo, /stack\.dx/, 'deslocamento horizontal aplicado');
assert.match(ludo, /width: mine \? 44/, 'peça que pode mover tem alvo de 44px');
assert.match(ludo, /pointer-events-none/, 'peça parada não rouba o toque');
assert.match(ludo, /movableTokens\.map/, 'botões de mover fora do tabuleiro inclinado');
assert.match(ludo, /min-h-11 rounded-full bg-paper\/10 px-4 text-sm font-medium text-paper ring-1 ring-paper\/20/, 'botão de mover com 44px');

// 45) Painel morto removido; volume por participante ligado de verdade.
assert.doesNotMatch(room, /selectedPeer/, 'painel morto do participante removido');
assert.match(room, /peerVolume=\{seatSheet\.peerId \? audioFor\(seatSheet\.peerId\) : undefined\}/, 'folha da cadeira recebe o volume');
assert.match(room, /onPeerVolume=\{setPeerVolume\}/, 'slider ligado no estado de áudio');
assert.match(seat, /type="range"/, 'slider de volume na folha da cadeira');
assert.match(seat, /Só você ouve assim/, 'volume local explicado sem texto interno');
assert.match(room, /el\.volume = volume/, 'volume aplicado no <audio> da cadeira');
assert.match(room, /el\.muted = muted/, 'mudo local aplicado no <audio> da cadeira');
assert.match(room, /prev\[peerId\]\?\.muted/, 'setter de volume sem closure velha');

// 80) Chamada recebida com prazo visível + expiração avisada;
// volume baixo não usa ícone de mudo.
assert.match(app, /CALL_RING_SECONDS = 45/, 'prazo de 45s da chamada');
assert.match(app, /ringingLeft: CALL_RING_SECONDS/, 'contagem começa no prazo cheio');
assert.match(app, /endCall\('ringing-expired'\)/, 'expiração encerra a chamada');
assert.match(app, /expirou — ficou como perdida/, 'expiração é visível para quem recebeu');
assert.match(call, /Atenda em até \{Math\.max\(0, call\.ringingLeft \?\? 45\)\} s/, 'prazo visível na tela de ringing');
assert.match(call, /call\.speaker \? 'volume' : 'volumeLow'/, 'volume baixo usa ícone próprio');
assert.doesNotMatch(call, /volumeOff/, 'tela da chamada não usa ícone de mudo para volume baixo');
const lowBlock = icons.slice(icons.indexOf('volumeLow: ('), icons.indexOf('volumeOff: ('));
assert.match(lowBlock, /M15\.54 8\.46a5 5 0 0 1 0 7\.07/, 'volume baixo tem um arco');
assert.doesNotMatch(lowBlock, /<line/, 'volume baixo não tem o X de mudo');

console.log('checkup lote5 itens 26/27/45/80: ok');

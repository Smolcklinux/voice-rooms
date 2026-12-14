// Regressão PK completo + Cinema sincronizado (2026-12-13).
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const logic = read('src/lib/pkCinema.ts');
const guard = read('src/lib/wireGuard.ts');
const room = read('src/components/RoomView.tsx');
const player = read('src/components/CinemaPlayer.tsx');
const types = read('src/lib/types.ts');

// PK: durações, momento de sorte x2, placar só de presente validado
assert.match(logic, /PK_DURATIONS = \[5, 10, 20, 30\]/, 'durações 5/10/20/30');
assert.match(logic, /pkLuckyActive\(state, gift\.at\) \? base \* 2 : base/, 'momento de sorte dobra');
assert.match(logic, /gift\.toUid === state\.teamA\.uid/, 'pontua para o time do capitão que recebeu');
assert.match(room, /pkAuthorityRef\.current === pkCur\.id/, 'só a autoridade pontua');
assert.match(room, /'pk-state'/, 'estado do PK viaja pelo wire');
assert.match(room, /adminOnly = \[[^\]]*'pk-state'/, 'pk-state só dono/admin');
assert.match(guard, /sanitizePkState/, 'pk-state sanitizado');
assert.match(guard, /scoreA === null/, 'placar absurdo descartado');

// Cinema: estado autoritativo, deriva, fila, nocookie sem script externo
assert.match(types, /interface CinemaState/, 'estado do cinema tipado');
assert.match(room, /adminOnly = \[[^\]]*'cinema-state'/, 'cinema-state só dono/admin');
assert.match(guard, /sanitizeCinemaState/, 'cinema-state sanitizado');
assert.match(player, /youtube-nocookie\.com\/embed/, 'embed nocookie');
assert.match(player, /enablejsapi=1/, 'postMessage habilitado');
assert.match(player, /Math\.abs\(info\.currentTime - expected\) > 2\.5/, 'correção de deriva');
assert.match(logic, /expectedCinemaPosition/, 'posição pelo relógio do controlador');
assert.match(room, /addToCinemaQueue/, 'fila de próximos vídeos');
assert.match(room, /cinemaNext/, 'avança para o próximo');
console.log('pk-cinema: OK');

// Regressão Cinema funcional (2026-12-14)
assert.match(logic, /music\\.\|gaming/, 'link music.youtube.com aceito');
assert.match(logic, /https\?:\\\/\\\/\[\^\\s/, 'link dentro de texto compartilhado');
assert.match(logic, /cinemaAfterEnd/, 'fim do vídeo avança ou pausa no fim');
assert.match(room, /const closeCinema/, 'fechar cinema unificado');
assert.match(room, /if \(!msg\.on\) \{ cinemaRef\.current = null; setCinema\(null\); \}/, 'fechar limpa o vídeo para todos');
assert.match(room, /if \(msg\.state\) setCinemaMode\(true\)/, 'quem entra no meio cai no Cinema');
assert.match(room, /controllerHere/, 'admin assume se o controlador sair');
assert.match(room, /isAppOwner\(profile\.uid\)/, 'UID 1 controla o Cinema em qualquer sala');
assert.match(room, /ytError/, 'link inválido com erro claro na tela');
assert.match(player, /mute=1/, 'entra mutado para o autoplay não travar');
assert.match(player, /Ativar som/, 'botão de ativar som');
assert.match(player, /onError/, 'vídeo não incorporável avisa');
console.log('cinema-funcional: OK');

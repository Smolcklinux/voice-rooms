// Regressão PK completo + Cinema sincronizado (2026-12-13).
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const logic = read('src/lib/pkCinema.ts');
const guard = read('src/lib/wireGuard.ts');
const moderation = read('src/lib/roomModeration.ts');
const room = read('src/components/RoomView.tsx');
const player = read('src/components/CinemaPlayer.tsx');
const types = read('src/lib/types.ts');

// PK: durações, momento de sorte x2, placar só de presente validado
assert.match(logic, /PK_DURATIONS = \[5, 10, 20, 30\]/, 'durações 5/10/20/30');
assert.match(logic, /pkLuckyActive\(state, gift\.at\) \? base \* 2 : base/, 'momento de sorte dobra');
assert.match(logic, /gift\.toUid === state\.teamA\.uid/, 'pontua para o time do capitão que recebeu');
assert.match(room, /pkAuthorityRef\.current === pkCur\.id/, 'só a autoridade pontua');
assert.match(room, /'pk-state'/, 'estado do PK viaja pelo wire');
assert.match(moderation, /ROOM_STATE_ADMIN_ONLY = \[[^\]]*'pk-state'/, 'pk-state só dono/admin (lote 2: lista em roomModeration)');
assert.match(room, /isCustomSenderAuthorized\(msg\.kind, senderUid/, 'tela valida remetente do estado');
assert.match(guard, /sanitizePkState/, 'pk-state sanitizado');
assert.match(guard, /scoreA === null/, 'placar absurdo descartado');

// Cinema: estado autoritativo, deriva, fila, nocookie sem script externo
assert.match(types, /interface CinemaState/, 'estado do cinema tipado');
assert.match(moderation, /ROOM_STATE_ADMIN_ONLY = \[[^\]]*'cinema-state'/, 'cinema-state só dono/admin (lote 2)');
assert.match(guard, /sanitizeCinemaState/, 'cinema-state sanitizado');
assert.match(player, /youtube-nocookie\.com\/embed/, 'embed nocookie');
assert.match(player, /enablejsapi=1/, 'postMessage habilitado');
assert.match(player, /Math\.abs\(info\.currentTime - expected\) > 2\.5/, 'correção de deriva');
assert.match(logic, /expectedCinemaPosition/, 'posição pelo relógio do controlador');
assert.match(room, /queueCinemaVideo/, 'fila de próximos vídeos');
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
assert.match(read('src/components/CinemaCatalogSheet.tsx'), /linkError/, 'link inválido com erro claro na tela');
assert.match(player, /mute=1/, 'entra mutado para o autoplay não travar');
assert.match(player, /Ativar som/, 'botão de ativar som');
assert.match(player, /onError/, 'vídeo não incorporável avisa');
console.log('cinema-funcional: OK');

// Regressão auditoria do Cinema (2026-12-14, revisão local)
// 1. src congelado por videoId: pai re-renderiza ~1x/s e o iframe não
//    pode recarregar; start/autoplay só na montagem/troca de vídeo.
assert.match(player, /const \[frozen, setFrozen\] = useState/, 'src congelado em estado');
assert.match(player, /if \(frozen\.videoId !== state\.videoId\)/, 'src só troca com o videoId');
assert.match(player, /src=\{frozenSrc\}/, 'iframe usa o src congelado');
assert.doesNotMatch(player, /src=\{`https:\/\/www\.youtube-nocookie/, 'src não é recalculado no render');
assert.match(player, /if \(soundRef\.current\) \{\s*\n\s*commandRef\.current\('unMute'\)/, 'som já ativado desmuta no handshake do próximo vídeo');
assert.doesNotMatch(player, /raw\.muted === soundRef\.current/, 'vídeo novo mutado não apaga a escolha de som');
// 2. room-admins retransmitido por dono/UID 1, só com lista conhecida;
//    receptor continua descartando quem não é dono/UID 1 (hostOnly).
assert.match(moderation, /ROOM_STATE_HOST_ONLY = \[[^\]]*'room-admins'/, 'room-admins só dono/UID 1 no receptor (lote 2)');
assert.match(room, /roomAdminsKnown/, 'lista conhecida antes de retransmitir');
assert.match(room, /Só o DONO retransmite o estado do dono/, 'só dono retransmite estado do dono (lote 2)');
assert.match(room, /kind: 'room-admins',\s*\n\s*uids: roomAdminsKey/, 'retransmissão periódica da lista de admins');
// 3. Posse perto do fim avança/pausa; comum sem controlador pausa no
//    fim localmente, sem cinema zumbi e sem controle para os outros.
assert.match(room, /info\.playerState === 0 \|\| info\.currentTime >= info\.duration \|\| expected >= info\.duration/, 'posse detecta vídeo acabado');
assert.match(room, /info\.videoId === cine\.videoId/, 'fim só vale com duração deste vídeo');
assert.match(room, /const cinemaTakeover/, 'posse só dono/admin/UID 1 sem o controlador');
assert.match(room, /Só restaram comuns e o filme acabou/, 'comum pausa no fim, sem zumbi');
// 4. Cinema não desce ninguém (lote 3, B4): dono/UID 1/acima da 4
// ficam no palco e audíveis pelo HiddenPeerAudio.
assert.doesNotMatch(room, /Modo Cinema: você desceu para a plateia/, 'Cinema não desce ninguém');
assert.match(room, /HiddenPeerAudio/, 'quem está fora da grade continua audível');
// 5. Convite durante o Cinema só oferece as cadeiras visíveis 1-4;
// fora dele, todas as cadeiras da sala (lote 1: até 15 no total).
// Lote 5 (item 45): convite nasce da folha da cadeira tocada; no Cinema
// só as cadeiras 1-4 são renderizadas, então o limite continua estrutural.
assert.match(room, /cinemaMode \? 5 : seatCount/, 'Cinema renderiza só dono + cadeiras 1-4');
assert.match(room, /engineRef\.current\?\.inviteToSeat\(/, 'convite pela folha da cadeira tocada');
// Menores: erro pula a fila sem loop; scrub não trava no cancel/blur.
assert.match(room, /const cinemaPlayerError/, 'erro do player tratado por quem controla');
assert.match(room, /cinemaErrorHandledRef/, 'erro repetido não queima a fila');
assert.match(room, /onPointerCancel=\{\(\) => setCinemaScrub\(null\)\}/, 'scrub cancelado não pula');
assert.match(room, /onBlur=\{commitCinemaScrub\}/, 'scrub confirma no blur');
console.log('cinema-auditoria: OK');

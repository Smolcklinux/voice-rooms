// Lote 3 da correção total (2026-12-16): áudio/privacidade/DM/story.
// Bugs: B4/B5 (Cinema/cadeiras sem áudio), B7 (chat corrida+TTL),
// B8 (cadeira ocupada silenciosa), B9/V15 (chamada), B10 (2º presente
// grande mesmo id), B12 (convite de admin no PeerJS), S1 (DM sem
// rolagem), S2 (story segurar avança), V35 cliente (PK/Cinema).
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const room = read('src/components/RoomView.tsx');
const dm = read('src/components/Mensagem.tsx');
const momento = read('src/components/Momento.tsx');
const player = read('src/components/CinemaPlayer.tsx');
const pk = read('src/lib/pkCinema.ts');
const voice = read('src/lib/voice-sdk/seats.ts'); // convite de cadeira: SeatStore (PeerJS aposentado)

// ---- B4/B5: quem está no palco fora da grade continua audível ----
// Simulação da seleção: Cinema mostra 1-4; dono(0), UID1 e 5+ fora.
const visibleCinema = Array.from({ length: 5 }, (_, s) => s).filter((s) => s > 0);
assert.deepEqual(visibleCinema, [1, 2, 3, 4]);
const stage = [0, 1, 2, 5, 9].map((seat) => ({ seat, peerId: 'p' + seat }));
const visibleIds = new Set(visibleCinema.map((seat) => stage.find((x) => x.seat === seat)?.peerId).filter(Boolean));
assert.deepEqual(stage.filter((x) => !visibleIds.has(x.peerId)).map((x) => x.seat), [0, 5, 9], 'dono e acima da 4 fora da grade');
// Reduzir para 8: ocupantes 9-10 fora da grade, mas no palco.
const visible8 = new Set(Array.from({ length: 8 }, (_, s) => s));
assert.deepEqual([9, 10].filter((s) => !visible8.has(s)), [9, 10]);
assert.match(room, /function HiddenPeerAudio/, 'áudio oculto de quem está fora da grade');
assert.match(room, /hiddenStagePeers\.map\(\(p\) => \{[\s\S]*?<HiddenPeerAudio/, 'hiddenStagePeers renderiza áudio');
assert.match(room, /Também no palco:/, 'faixa visível de quem está fora da grade');
assert.doesNotMatch(room, /Modo Cinema: você desceu para a plateia/, 'Cinema não desce ninguém');
assert.doesNotMatch(room, /removeFromStage\(p\.meta\.peerId\)/, 'ligar Cinema não desce ocupante');

// ---- B9/V15: Fallou não tem chamada 1 a 1 (Gabriel 2026-12-17) ----
assert.doesNotMatch(room, /lib\/call|registerStageMicCloser/, 'sala sem registro de chamada');

// ---- S1: DM rola para o fim, mensagem nova visível ----
assert.match(dm, /data-testid="dm-thread-scroll"/, 'main da conversa com ref de rolagem');
assert.match(dm, /stickToBottomRef/, 'gruda no fim só se já estava no fim');
assert.match(dm, /scrollToBottom\(false\)/, 'abre/desce para a última mensagem');
assert.match(dm, /dm-new-messages-btn/, 'botão de mensagens novas ao ler histórico');
assert.match(dm, /setUnseenBelow\(\(n\) => n \+ 1\)/, 'conta não vistas abaixo');

// ---- S2: segurar story pausa, soltar não avança ----
const heldClick = (heldMs) => heldMs >= 250 ? 'engole' : 'navega';
assert.equal(heldClick(3000), 'engole', 'segurar 3s e soltar não avança');
assert.equal(heldClick(80), 'navega', 'toque curto navega');
assert.match(momento, /if \(heldMs >= 250\) return;/, 'limiar toque x segurar no código');
assert.doesNotMatch(momento, /storyVideoRef/, 'story só foto, sem vídeo');

// ---- B7: chat corrida na entrada + TTL 15min reaplicado ----
assert.match(room, /if \(room\.dbId && db\.isSupabaseConfigured\(\)\) \{\n      \/\/ Corrida na entrada/, 'envio pela nuvem mesmo com histórico carregando');
assert.doesNotMatch(room, /if \(sbChat !== null && room\.dbId\)/, 'não manda pelo wire em sala do banco');
assert.match(room, /const mergeChat = \(incoming: ChatMessage\[\]\)/, 'histórico e realtime fundem por id');
assert.match(room, /if \(!historyLoaded\) loadHistory\(\);/, 'polling continua até o histórico carregar');
assert.match(room, /chatNow - m\.at < 15 \* 60 \* 1000/, 'TTL reaplicado na tela com sala aberta');
const ttl = (msgs, now) => msgs.filter((m) => now - m.at < 15 * 60 * 1000);
assert.equal(ttl([{ at: 0 }, { at: 14 * 60 * 1000 }], 15 * 60 * 1000).length, 1, 'mensagem de 15min some');

// ---- B8: subir em cadeira ocupada tem erro visível ----
assert.match(room, /Esta cadeira acabou de ser ocupada por/, 'ocupada avisa na hora');
assert.doesNotMatch(room, /Você já está subindo no palco/, 'segundo toque silencioso (Gabriel 2026-12-17)');

// ---- B10: segundo presente grande do mesmo id não perde a cena ----
let queue = [];
const enqueue = (g) => { queue = [...queue.slice(-9), g]; };
enqueue('video-A'); enqueue('video-A'); enqueue('video-B');
assert.deepEqual(queue, ['video-A', 'video-A', 'video-B'], 'mesmo giftId enfileira de novo');
assert.match(room, /bigGiftQueueRef = useRef<BigGift\[\]>\(\[\]\)/, 'fila é lista, não um só');
assert.doesNotMatch(room, /playing\.event\.giftId !== event\.giftId/, 'mesmo presente não é descartado');
assert.match(room, /key: now \+ Math\.random\(\)/, 'chave única por cena');
assert.match(room, /!room\.isPrivate && !room\.hasPassword/, 'balão não anuncia sala privada/com senha (S3)');

// ---- B12: convite de cadeira de admin/UID 1 responde certo ----
assert.match(voice, /msg\.type === 'seat-invite-accepted'[\s\S]*?if \(!msg\.senderUid \|\| msg\.senderUid !== msg\.uid\) return;/, 'aceite só do próprio convidado (identidade do token)');
assert.match(voice, /senderHasKnownAuthority/, 'sinal com poder exige autoridade conhecida');

// ---- V35 cliente: PK/Cinema autoridade = remetente ----
assert.match(pk, /export function pkStateFromSender/, 'pk amarrado ao remetente');
assert.match(pk, /state\.authorityUid !== senderUid\) return null/, 'authorityUid forjado cai');
assert.match(pk, /PK_MAX_PLAUSIBLE_SCORE/, 'placar impossível cai');
assert.match(pk, /export function cinemaStateFromSender/, 'cinema amarrado ao remetente');
assert.match(room, /cinemaStateFromSender\(msg\.state, senderUid\)/, 'recepção confere controlador');
assert.match(room, /pkStateFromSender\(msg\.state, senderUid\)/, 'recepção confere autoridade do PK');
assert.match(player, /playerState !== 3/, 'sem seek brigando com buffering');
assert.match(player, /cinemaSoundChoice/, 'som lembrado ao remontar');
assert.match(player, /Vídeo do Cinema indisponível/, 'videoId inválido não vira iframe');

console.log('lote3-audio-dm-story: OK');

// ---- Integração validador Lote 4 (S4/S5/S6/S11) + patches Lote 5/1 ----
assert.match(dm, /addEventListener\('fallou:dm-delete-failed'/, 'S5 tela escuta exclusão recusada');
assert.match(dm, /ok = await deleteAllMyDMs\(profile\.uid\);[\s\S]*?if \(!ok\) return;/, 'S5 excluir todas não fecha sem nuvem');
assert.match(dm, /ok = await deleteDmWith\(profile\.uid, thread\.contact\.uid\);[\s\S]*?if \(!ok\) return;/, 'S5 excluir uma não fecha sem nuvem');
assert.match(dm, /readAt: m\.readAt \?\? existing\.readAt/, 'S4 merge preserva readAt');
assert.doesNotMatch(dm, /aria-label="Enviado"><Icon name="check" size=\{13\} \/><span className="-ml-2">/, 'S4 sent é um check só');
assert.match(dm, /followerUids\.has\(c\.uid\)/, 'S14 amigos só mútuos');
assert.match(momento, /listMomentsResult\(profile\.uid\)/, 'S11 consome cloudOk');
assert.match(momento, /Sem conexão para carregar/, 'S11 vazio x rede honesto');
assert.match(momento, /Nada foi publicado — sua foto continua aqui/, 'S6 toast único, nada publicado');
assert.doesNotMatch(momento, /post publicado só com texto/, 'S6 sem toast contraditório');
assert.match(momento, /const duration = 6000;/, 'story só foto dura 6s');
assert.match(momento, /Anterior no primeiro story reinicia/, 'S12 anterior no 1º reinicia');
assert.match(momento, /\[\.\.\.all\.map\(\(p\) => p\.uid\), \.\.\.\(storyList \?\? \[\]\)\.map/, 'S13 pet/moldura também nos stories');
assert.match(momento, /sendingComment/, 'S24 trava de comentário');
assert.match(room, /recipientUids: recipients\.map\(\(r\) => r\.meta\.uid\)/, 'B11 combo guarda UID');
assert.match(room, /hasPassword: room\.hasPassword/, 'lote1 SDK sabe da senha');
assert.doesNotMatch(momento, /storyMuted/, 'story só foto, sem som');
console.log('lote3-integracoes-lote4-5-1: OK');

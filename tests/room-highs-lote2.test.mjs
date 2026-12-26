// Lote 2 — altos de moderação/cadeiras/estado da sala (2026-12-14).
// Regras puras importadas de verdade (roomModeration) + regressão de
// fonte nos motores/SDK/tela, no mesmo padrão dos lotes anteriores.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const room = read('src/components/RoomView.tsx');
const app = read('src/App.tsx');
const sdk = read('src/lib/voice-sdk/index.ts');
const seats = read('src/lib/voice-sdk/seats.ts');
const lk = read('src/lib/voice-sdk/engine-livekit.ts');
const peerEngine = read('src/lib/voice-sdk/engine-peerjs.ts');
const voice = read('src/lib/voice.ts');
const guard = read('src/lib/wireGuard.ts');
const db = read('src/lib/db.ts');
const types = read('src/lib/types.ts');

const mod = await import('../src/lib/roomModeration.ts');
const {
  canModerateRoom,
  canModerateTarget,
  canInviteToSeat,
  inviteAuthorityOk,
  isRoomStateSenderAuthorized,
  activeBlacklist,
  isBlacklisted,
  mergeBlacklist,
  applyRoomMute,
  mergeMutedUids,
  seatRaceLoser,
  resolveSeatChoice,
  fallbackRetryDelay,
  FALLBACK_RETRY_DELAYS_MS,
  KICK_COOLDOWN_MS,
} = mod;

const HOST = '10000001';
const ADMIN = '10000002';
const COMMON = '10000003';
const OTHER = '10000004';
const auth = { hostUid: HOST, adminUids: [ADMIN], adminsKnown: true };

/* ---------- 1) admin expulsa/desce de verdade nos dois motores ---------- */

// Regra: admin modera comum; comum não modera ninguém.
assert.equal(canModerateRoom(ADMIN, auth), true);
assert.equal(canModerateRoom(COMMON, auth), false);
assert.equal(canModerateTarget(ADMIN, COMMON, auth), true);
assert.equal(canModerateTarget(COMMON, OTHER, auth), false);
// LiveKit: ordem de admin não é mais ignorada (antes só host/UID 1).
assert.match(lk, /senderCanModerate\(senderUid\)/, 'LiveKit aceita ordem de admin');
assert.doesNotMatch(lk, /if \(!fromHost && senderUid !== '1'\) break;\s*\n\s*\/\/ Imunidade/, 'LiveKit sem trava só-host no mute');
assert.match(lk, /case 'kick': \{\s*\n\s*if \(!this\.senderCanModerate\(senderUid\)\) break;/, 'kick de admin vale no LiveKit');
assert.match(lk, /case 'stage-remove': \{\s*\n\s*if \(!this\.senderCanModerate\(senderUid\)\) break;/, 'descer de admin vale no LiveKit');
// PeerJS: idem no recebimento e no envio (antes removeFromStage era só host).
assert.match(voice, /senderCanModerate\(fromId\)/, 'PeerJS aceita ordem de admin');
assert.match(voice, /removeFromStage\(peerId: string\): void \{\s*\n\s*if \(!this\.iCanModerate/, 'admin desce no PeerJS (envio)');
assert.match(voice, /sendSeatInvite\(peerId: string, seat: number \| null, fromName: string\): void \{\s*\n\s*if \(!this\.iCanModerate\) return;/, 'admin convida no PeerJS');
assert.doesNotMatch(voice, /if \(fromId !== this\.hostId && this\.peers\.get\(fromId\)\?\.meta\.uid !== '1'\) break;/, 'PeerJS sem trava só-host');
// Trancar cadeira ocupada desce o ocupante (SDK + tela), exceto protegido.
assert.match(sdk, /Trancar cadeira ocupada desce o ocupante/, 'lockSeat desce ocupante no SDK');
assert.match(room, /Trancar cadeira ocupada desce o ocupante de verdade/, 'lock na tela desce ocupante');
assert.match(room, /canModerateUid\(occupant\.meta\.uid\)/, 'ocupante protegido não desce pelo lock');

/* ---------- 2) dono da sala protegido; UID 1 intocável ---------- */

assert.equal(canModerateTarget(ADMIN, HOST, auth), false, 'admin não modera o dono');
assert.equal(canModerateTarget('1', HOST, auth), true, 'só UID 1 acima do dono');
assert.equal(canModerateTarget(HOST, ADMIN, auth), true, 'dono modera admin');
assert.equal(canModerateTarget(HOST, COMMON, auth), true, 'dono modera comum');
assert.equal(canModerateTarget(HOST, '1', auth), false, 'dono não modera UID 1');
assert.equal(canModerateTarget(ADMIN, '1', auth), false, 'admin não modera UID 1');
assert.equal(canModerateTarget('1', '1', auth), false, 'UID 1 não é alvo de moderação');
assert.equal(canModerateTarget(ADMIN, ADMIN, auth), false, 'ninguém se modera por esta via');
// Todas as camadas conferem o alvo protegido.
assert.match(sdk, /canModerateTarget\(this\.opts\.profile\.uid, uid, this\.authority\(\)\)/, 'SDK confere alvo');
assert.match(lk, /canModerateTarget\(senderUid, this\.profile\.uid, this\.authority\(\)\)/, 'LiveKit confere alvo no recebimento');
assert.match(voice, /senderCanModerateTarget\(fromId, this\.profile\.uid\)/, 'PeerJS confere alvo no recebimento');
assert.match(guard, /hostProtected/, 'wireGuard protege o dono em mute/blacklist');
assert.match(room, /canModerateUid\(p\.meta\.uid\)/, 'tela esconde ação contra protegido');
assert.match(room, /Admin não bane o dono da sala; ninguém bane o UID 1/, 'banir protege dono/UID 1');
assert.match(seats, /Dono da sala protegido: admin não limpa\/move a cadeira do dono/, 'banco: admin não limpa cadeira do dono');

/* ---------- 3) mute do dono/admin não fura ---------- */

assert.deepEqual(applyRoomMute([], COMMON, true), [COMMON]);
assert.deepEqual(applyRoomMute([COMMON], COMMON, false), []);
assert.deepEqual(applyRoomMute([], '1', true), [], 'UID 1 nunca entra na lista de mutados');
assert.deepEqual(mergeMutedUids([COMMON], [], false), [COMMON], 'lista velha de admin não desmuta');
assert.deepEqual(mergeMutedUids([COMMON], [], true), [], 'lista do dono é a verdade (desmute propaga)');
assert.deepEqual(mergeMutedUids([], ['1', OTHER], true), [OTHER], 'UID 1 fora da lista recebida');
// Persistência + força nos motores/SDK/tela.
assert.match(room, /fallou\.roomMuted\.\$\{room\.code\}/, 'mutados persistem no aparelho');
assert.match(room, /Mute do dono\/admin não fura: se eu estou mutado/, 'tela desliga mic de mutado');
assert.match(room, /Mutar todos no palco \(dono\/admin\/UID 1\)/, 'mutar todos entra na lista da sala');
assert.match(room, /kind: 'room-mutes', uids: next/, 'mutar todos transmite a lista');
assert.match(sdk, /selfForceMuted/, 'SDK conhece o mute forçado');
assert.match(sdk, /if \(on && this\.selfForceMuted\)/, 'SDK não desmuta quem está mutado');
assert.match(lk, /setForceMuted/, 'LiveKit com mute forçado');
assert.match(lk, /if \(on && this\.forceMuted\) on = false;/, 'LiveKit setMic não fura');
assert.match(voice, /if \(on && this\.forceMuted\) on = false;/, 'PeerJS setMic não fura');
assert.match(voice, /micOn = !this\.forceMuted/, 'subir de novo nasce mutado no PeerJS');
assert.match(room, /Você foi mutado\. Só o dono ou admin da sala pode te desmutar\./, 'usuário não se desmuta');

/* ---------- 4) lista negra: barra na entrada, desbanir propaga ---------- */

const now = Date.now();
const banList = [{ uid: COMMON, name: 'Comum', until: now + 3600_000 }];
assert.equal(isBlacklisted(banList, COMMON, now), true);
assert.equal(isBlacklisted(banList, '1', now), false, 'UID 1 nunca banido');
assert.equal(isBlacklisted([{ uid: COMMON, name: 'x', until: now - 1 }], COMMON, now), false, 'banimento vencido libera');
assert.deepEqual(activeBlacklist([{ uid: '1', name: 'x', until: now + 1000 }], now), [], 'UID 1 fora da lista');
assert.equal(mergeBlacklist(banList, [], false, now).length, 1, 'lista velha de admin não desbane');
assert.equal(mergeBlacklist(banList, [], true, now).length, 0, 'lista do dono desbane (propaga)');
assert.match(app, /Lista negra da sala barra na entrada/, 'app barra banido na porta');
assert.match(room, /Lista negra barra na entrada \(e expulsão recente também\)/, 'sala barra banido sem conectar motor');
assert.match(room, /kind: 'room-unban', uid \}/, 'desbanir propaga para os outros aparelhos');
assert.match(room, /onClick=\{\(\) => void unbanFromRoom\(b\.uid, b\.name\)\}/, 'botão Desbanir usa a propagação (porte 101: gate oficial async)');
assert.match(types, /kind: 'room-unban'/, 'tipo room-unban existe');
assert.match(guard, /case 'room-unban'/, 'wireGuard valida room-unban');
assert.match(room, /Lista negra barra a volta/, 'banido que volta é expulso de novo');

/* ---------- 5) expulso sai de verdade ---------- */

assert.match(sdk, /Expulso sai de verdade: motor desconecta/, 'SDK desconecta o expulso');
assert.match(sdk, /try \{ media\?\.leave\(\); \}/, 'motor do expulso desconecta');
assert.match(room, /fallou\.kickCooldown\.\$\{room\.code\}/, 'expulso espera para voltar');
assert.equal(KICK_COOLDOWN_MS, 5 * 60_000);
assert.match(sdk, /clearSeatOf\(uid\)/, 'expulsar/descer limpa a cadeira para todos');
assert.match(seats, /type: 'seat-cleared'|msg\.type === 'seat-cleared'/, 'sinal de cadeira limpa no SeatStore');
assert.match(lk, /seat: -2/, 'LiveKit transmite cadeira limpa');
assert.match(voice, /seat: -2/, 'PeerJS transmite cadeira limpa');

/* ---------- 6) estado da sala chega a quem entra depois ---------- */

assert.equal(isRoomStateSenderAuthorized('stage-mode', ADMIN, auth), true, 'admin manda só-convidados');
assert.equal(isRoomStateSenderAuthorized('room-mutes', ADMIN, auth), true);
assert.equal(isRoomStateSenderAuthorized('room-blacklist', ADMIN, auth), true);
assert.equal(isRoomStateSenderAuthorized('locked-seats', ADMIN, auth), true);
assert.equal(isRoomStateSenderAuthorized('seat-count', ADMIN, auth), false, 'nº de cadeiras só do dono');
assert.equal(isRoomStateSenderAuthorized('seat-theme', ADMIN, auth), false, 'tema só do dono');
assert.equal(isRoomStateSenderAuthorized('room-admins', ADMIN, auth), false, 'admin não se nomeia');
assert.equal(isRoomStateSenderAuthorized('seat-count', HOST, auth), true);
assert.equal(isRoomStateSenderAuthorized('stage-mode', COMMON, auth), false, 'comum não manda estado');
assert.equal(isRoomStateSenderAuthorized('room-mutes', '1', auth), true, 'UID 1 manda estado');
assert.match(guard, /isCustomSenderAuthorized/, 'wireGuard valida remetente do estado');
assert.match(guard, /case 'room-mutes'/, 'wireGuard valida lista de mutados');
assert.match(room, /Estado da SALA chega a quem entra depois/, 'retransmissão do estado completo');
assert.match(room, /window\.setInterval\(send, 8000\)/, 'retransmissão periódica de 8s');
for (const kind of ['room-admins', 'seat-count', 'seat-theme', 'stage-mode', 'locked-seats', 'room-mutes', 'room-blacklist']) {
  assert.match(room, new RegExp(`kind: '${kind}'`), `retransmite ${kind}`);
}
assert.match(room, /admin recém-chegado com lista vazia\/velha não apaga nada/, 'admin só retransmite estado conhecido');

/* ---------- 7) cadeira do dono e convite conferido no aceite ---------- */

assert.equal(canInviteToSeat(ADMIN, 0, auth), false, 'admin não convida para a cadeira do dono');
assert.equal(canInviteToSeat(HOST, 0, auth), true, 'dono convida para a própria cadeira');
assert.equal(canInviteToSeat('1', 0, auth), true, 'UID 1 convida para a cadeira do dono');
assert.equal(canInviteToSeat(ADMIN, 3, auth), true, 'admin convida para cadeira comum');
assert.equal(canInviteToSeat(COMMON, 3, auth), false, 'comum não convida');
assert.equal(inviteAuthorityOk(ADMIN, 0, auth), false, 'aceite barra convite de admin para cadeira do dono');
assert.equal(inviteAuthorityOk(COMMON, 3, auth), false, 'aceite barra convite de comum forjado');
assert.equal(inviteAuthorityOk(ADMIN, 3, auth), true);
assert.equal(inviteAuthorityOk(HOST, 0, auth), true);
assert.match(seats, /conferido no aceite/, 'aceite confere poder/validade/cadeira');
assert.match(seats, /inviteAuthorityOk\(inv\.fromUid, inv\.seat, this\.authority\(\), this\.opts\.profile\.uid\)/, 'SeatStore confere quem convidou (porte 101: alvo na conferência)');
assert.match(sdk, /A cadeira do dono só o dono da sala pode oferecer/, 'SDK barra oferta da cadeira do dono por admin');
assert.match(room, /canInviteToThisSeat=\{seatSheet\.seat !== 0 \|\| isRoomOwner \|\| isAppOwner\(profile\.uid\)\}/, 'tela não oferece cadeira do dono para admin (porte 101: dono oficial oferece)');
// Cadeira convidada trancada vale; ocupada/inválida move com aviso.
assert.deepEqual(
  resolveSeatChoice({ wanted: 3, occupied: [], locked: [3], seatCount: 8, explicitInvite: true }),
  { seat: 3, moved: false },
  'convite explícito abre cadeira trancada',
);
assert.deepEqual(
  resolveSeatChoice({ wanted: 3, occupied: [3], locked: [], seatCount: 8, explicitInvite: true }),
  { seat: 1, moved: true },
  'cadeira ocupada cai para outra livre',
);
assert.deepEqual(
  resolveSeatChoice({ wanted: 14, occupied: [], locked: [], seatCount: 8, explicitInvite: true }),
  { seat: 1, moved: true },
  'cadeira fora do tamanho da sala não vale',
);
assert.deepEqual(
  resolveSeatChoice({ wanted: null, occupied: [1, 2, 3], locked: [], seatCount: 4 }),
  { seat: null, moved: false },
  'palco cheio não inventa cadeira',
);

/* ---------- 8) corrida de troca de sala e de cadeira ---------- */

assert.equal(seatRaceLoser(COMMON, OTHER, 3, HOST), OTHER, 'perde o UID maior (determinístico)');
assert.equal(seatRaceLoser('1', OTHER, 3, HOST), OTHER, 'UID 1 nunca perde cadeira');
assert.equal(seatRaceLoser(HOST, OTHER, 0, HOST), OTHER, 'dono nunca perde a própria cadeira');
assert.match(sdk, /resolveSeatRace\(\)/, 'corrida da mesma cadeira é resolvida');
assert.match(sdk, /Alguém sentou na sua cadeira ao mesmo tempo/, 'quem perde é avisado e movido');
assert.match(sdk, /seatClaimInFlight/, 'toque duplo não reivindica duas vezes');
assert.match(sdk, /gen !== this\.generation/, 'sair durante a conexão invalida a entrada');
assert.match(sdk, /Saiu durante a conexão: desconecta o motor/, 'motor fantasma é desconectado');
assert.match(seats, /Saiu durante a conexão: nada de canal\/estado fantasma/, 'SeatStore não vaza canal');
assert.match(seats, /seatClaimIsNewer/, 'limpeza velha não apaga presença nova (cadeira)');
assert.match(db, /roomPresenceJoins/, 'limpeza velha não apaga presença nova (banco)');
assert.match(sdk, /await lastLeave/, 'troca de sala espera a saída anterior (preservado)');

/* ---------- 9) fallback PeerJS avisa e volta com backoff ---------- */

assert.deepEqual(FALLBACK_RETRY_DELAYS_MS, [20_000, 60_000, 180_000]);
assert.equal(fallbackRetryDelay(0), 20_000);
assert.equal(fallbackRetryDelay(2), 180_000);
assert.equal(fallbackRetryDelay(3), null, 'teto de tentativas: sem loop');
assert.match(sdk, /scheduleFallbackRetry/, 'volta ao LiveKit programada');
// Gabriel 2026-12-17: reconexão/troca silenciosa, erro só real final.
assert.doesNotMatch(sdk, /Tentando voltar ao modo de voz principal|Voltei ao modo|A conexão principal de voz caiu/, 'troca de motor silenciosa');
assert.doesNotMatch(sdk, /Continuo no modo compatível|modo de voz principal não está configurado/, 'sem notificação de modo (Gabriel 2026-12-17)');
assert.doesNotMatch(sdk, /cai em silêncio para o PeerJS \(é o/, 'sem fallback silencioso no SDK');

/* ---------- preservados: lote 1 e regras do Gabriel ---------- */

assert.match(room, /giftSendingRef = useRef\(false\)/, 'trava de presente do lote 1 preservada');
assert.match(seats, /SEAT_REPAIR_MAX_ATTEMPTS = 6/, 'reparo com teto do lote 1 preservado');
assert.match(guard, /const total = boundedInt\(m\.total, 1, 1000\);/, 'saco da sorte do lote 1 preservado');
assert.match(room, /if \(comboTap && gift\.video\) return false;/, 'combo só sem vídeo');
assert.match(sdk, /this\.locked\.has\(seat\) && !this\.canBypassStageGate/, 'cadeira trancada barra comum');

console.log('room-highs-lote2: OK');

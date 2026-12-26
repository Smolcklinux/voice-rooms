// PeerJS aposentado: nenhum caminho de voz sem token assinado.
// Roda contra esta árvore (padrão) ou outra via FALLOU_TREE.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const tree = process.env.FALLOU_TREE ?? join(here, '..');
const read = (p) => readFileSync(join(tree, p), 'utf8');

const index = read('src/lib/voice-sdk/index.ts');
const types = read('src/lib/voice-sdk/types.ts');
const voice = read('src/lib/voice.ts');
const quota = read('src/lib/voice-sdk/quota.ts');
const tokens = read('src/lib/voice-sdk/tokens.ts');
const pkg = JSON.parse(read('package.json'));

// Sem PeerJS em código (só nota histórica de aposentadoria em comentário).
for (const [name, src] of Object.entries({ index, types, voice, quota, tokens })) {
  assert.ok(!src.includes("from 'peerjs'"), `${name}: import peerjs`);
  assert.ok(!src.includes('0.peerjs.com'), `${name}: nuvem pública PeerJS`);
  assert.ok(!src.includes('PeerJSEngine'), `${name}: motor PeerJS`);
  assert.ok(!src.includes('VITE_PEER_'), `${name}: config PeerServer`);
}
assert.ok(!('peerjs' in pkg.dependencies), 'package.json ainda tem peerjs');

// F1 (fiscal 24/12): varredura inteira — CSP (vercel.json) e toda a
// árvore src/, não só os 5 arquivos acima (foi assim que o CSP com
// 0.peerjs.com escapou). Comentário histórico citando PeerJS e os
// labels voice.peerjs-* do monitoramento 099 são permitidos; host,
// import, motor e config de PeerServer, não.
const vercel = read('vercel.json');
assert.ok(!vercel.includes('peerjs'), 'vercel.json/CSP ainda libera PeerJS');
const walk = (dir) => readdirSync(join(tree, dir), { withFileTypes: true })
  .flatMap((e) => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]);
for (const file of walk('src').filter((f) => /\.(ts|tsx)$/.test(f))) {
  const src = read(file);
  assert.ok(!src.includes('0.peerjs.com'), `${file}: nuvem pública PeerJS`);
  assert.ok(!/from\s+['"]peerjs['"]/.test(src), `${file}: import peerjs`);
  assert.ok(!src.includes('PeerJSEngine'), `${file}: motor PeerJS`);
  assert.ok(!src.includes('VITE_PEER_'), `${file}: config PeerServer`);
}
assert.ok(!existsSync(join(tree, 'src/lib/voice-sdk/engine-peerjs.ts')),
  'engine-peerjs.ts deveria ter sido apagado');

// Um motor só, identidade do token.
assert.match(types, /export type EngineKind = 'livekit';/);
assert.match(index, /engine: EngineKind = 'livekit';/);
assert.ok(!index.includes("'peerjs'"), 'index ainda conhece engine peerjs');

// voice.ts virou só tipos: sem motor, sem identidade autodeclarada.
assert.match(voice, /export interface PeerState/);
assert.match(voice, /export interface RoomSnapshot/);
assert.ok(!voice.includes('hostPeerId') && !voice.includes('makePeerId'),
  'voice.ts ainda gera peerId forjável');
assert.ok(!voice.includes('class VoiceEngine'), 'voice.ts ainda tem motor');

// Falha transitória/queda reconecta no LiveKit com teto; terminal não.
assert.match(index, /scheduleLiveKitRetry/);
assert.match(index, /fallbackRetryDelay\(this\.reconnectAttempt\)/);
assert.match(index, /Não consegui ligar a voz desta sala\. Confira sua internet/);
assert.match(index, /result === 'not-configured'/);
assert.match(index, /A voz caiu — reconectando automaticamente/);
assert.ok(!index.includes('modo compatível. Quem estiver'),
  'aviso de sala dividida deveria ter sumido');

// Cota local não barra entrada (só aviso de 80%).
assert.ok(!index.includes('quotaExhausted'), 'cota local ainda barra a voz');
assert.ok(!quota.includes('export function quotaExhausted'),
  'quotaExhausted deveria ter sido removido');
assert.match(quota, /NÃO\s*\n \* barra a entrada/);
assert.match(index, /quotaShouldWarn\(\)/);

// Token continua sendo a única porta (endpoint do servidor).
assert.match(tokens, /\/api\/livekit-token/);

// Lotes recentes preservados no porte (não regredir):
const engine = read('src/lib/voice-sdk/engine-livekit.ts');
assert.match(engine, /verifyGiftEventOnServer/, 'prova de presente no LiveKit');
assert.match(engine, /roomCode: this\.roomCode/, 'prova amarrada à sala');
assert.match(engine, /async setMic\(on: boolean\): Promise<boolean>/, 'mic honesto (não mente)');
assert.match(engine, /captureVoiceError/, 'monitoramento 099 no motor');
assert.match(index, /isLegacyDefaultLockedSeats/, 'cadeira 103: legado [2..7] não religa');
assert.match(index, /pruneStaleSeat/, 'fantasma de cadeira podado');
assert.match(index, /lastMirrorRefused/, 'espelho de cadeira recusado avisa');
assert.match(index, /sendReaction\(emoji: string, animId\?: string\)/, 'emojis animados com animId');
assert.match(types, /setMic\(on: boolean\): Promise<boolean>/, 'contrato setMic honesto');
assert.ok(!read('package-lock.json').includes('"node_modules/peerjs"'), 'peerjs fora do lockfile');

// F2: mute próprio sobrevive à reconexão (guardado no SDK, motor
// nasce desligado). F3: subida durante backoff fica pendente sem
// limpar cadeira/culpar mic. F4: reparo com teto + erro honesto na
// reconexão (not-configured e queda durante a troca).
assert.match(index, /private selfMuted = false;/, 'F2: SDK guarda mute próprio');
assert.match(index, /lk\.setSelfMuted\(this\.selfMuted\)/, 'F2: motor novo nasce com mute guardado');
assert.match(engine, /this\.forceMuted \|\| this\.startMuted \|\| this\.selfMuted/, 'F2+sala: mic nasce desligado se mutado/forçado/subida nova');
assert.match(index, /private pendingSeatClimb = false;/, 'F3: subida pendente no backoff');
assert.match(index, /voiceReconnectPending/, 'F3: distingue backoff de falha de mic');
assert.ok(!/switchingEngine && waited < 25_000/.test(index), 'F3: sem espera que queima tentativa');
assert.match(tokens, /withTimeout\(currentSession\(true\), 3000\)/, 'F4: sessão do reparo com teto');
assert.match(tokens, /link_my_auth_id[\s\S]{0,200}3000/, 'F4: RPC de vínculo com teto');
assert.ok((index.match(/A voz não está configurada no servidor agora/g) ?? []).length >= 2,
  'F4: not-configured avisa na entrada e na reconexão');
assert.match(index, /disconnectDuringSwitch/, 'F4: queda durante a troca não é ignorada');

// R1 (fiscal 24/12, resíduo do F4): timeout da PRIMEIRA sessão é
// falha transitória ('network', entra no backoff) — nunca seguir
// sem accessToken para o servidor responder 401 session_required
// terminal. O timeout do RPC seguir para o token continua certo.
assert.ok(!tokens.includes('if (session === null) return { session: {} };'),
  'R1: timeout da sessão não pode seguir sem accessToken');
assert.match(tokens,
  /if \(session === null\) \{[\s\S]{0,300}blocked: \{ ok: false, reason: 'network', code: 'session_timeout' \}/,
  'R1: timeout da primeira sessão = network transitório');
assert.match(tokens, /catch \{ \/\* timeout\/falha: servidor repara\/confere no token \*\//,
  'R1: timeout do RPC de vínculo segue para o token (sessão vai junto)');

// R2 (fiscal 24/12, resíduo do F3): queda dupla durante a conclusão
// da subida pendente — enterStageOrRollback e enterStageAfterGrant
// tratam disconnectDuringSwitch como pendente (cadeira fica, sem
// aviso de microfone), mesmo com this.media ainda não nulo.
const sliceFn = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to));
const rollback = sliceFn(index, 'private async enterStageOrRollback', 'async requestSeat');
const afterGrant = sliceFn(index, 'private async enterStageAfterGrant', 'private seatRecoveryAt');
for (const [name, fn] of [['enterStageOrRollback', rollback], ['enterStageAfterGrant', afterGrant]]) {
  assert.ok(fn.length > 0, `R2: ${name} localizada`);
  assert.match(fn, /if \(this\.disconnectDuringSwitch[^)]*\) \{ this\.pendingSeatClimb = true; return; \}|if \(this\.disconnectDuringSwitch[^)]*\) \{\s*\n\s*this\.pendingSeatClimb = true;/,
    `R2: ${name} trata queda dupla como subida pendente`);
  // A guarda de pendente vem ANTES de qualquer aviso de microfone
  // e de limpar a cadeira no caminho de falha.
  const guardAt = fn.lastIndexOf('disconnectDuringSwitch');
  const noticeAt = fn.indexOf('Não consegui acessar o microfone');
  const leaveAt = fn.indexOf('leaveSeat');
  assert.ok(guardAt !== -1 && (noticeAt === -1 || guardAt < noticeAt),
    `R2: ${name} confere queda dupla antes de culpar o microfone`);
  assert.ok(leaveAt === -1 || guardAt < leaveAt,
    `R2: ${name} confere queda dupla antes de limpar a cadeira`);
}

// Porte 26/12 sobre 8d1753e: lotes novos preservados na fusão —
// salas oficiais 101, mic mutado ao subir, cadeira (re-espelho
// sempre + snapshot 2 passadas), Cinema (ytimg/youtube-search),
// 12 functions. Nada disso pode regredir para o porte de 24/12.
assert.match(index, /lk\.setOfficialRoom\(Boolean\(this\.opts\.official\)\)/, '101: oficial no motor LiveKit');
assert.match(index, /lk\.setRevokedUids\(this\.revokedUids\)/, '101: revogados no motor');
assert.match(index, /hostUid: this\.opts\.official \? undefined/, '101: oficial sem hostUid');
assert.match(index, /canBypassStageGate/, '101: staff oficial não fura palco');
assert.match(engine, /setOfficialRoom/, '101: motor conhece oficial');
assert.match(engine, /isOfficialOwnerUid/, '101: dono oficial UID 1-3 no motor');
assert.match(types, /setStartMuted\?/, 'sala: contrato mic mutado ao subir');
assert.match(types, /setSelfMuted\?/, 'F2: contrato mute próprio');
assert.match(index, /wasSpeaking/, 'F2+sala: quem estava falando volta falando (startMuted não cala reconexão)');
assert.match(index, /setStartMuted\?\.\(!ownerDirect && !wasSpeaking\)/, 'sala: subida nova nasce mutada, dono direto fala');
assert.match(engine, /if \(on\) this\.startMuted = false;/, 'sala: abrir mic na mão vence nasce-mutado');
assert.match(index, /await this\.seats\.retryMirror\(\)\.catch\(\(\) => false\);\s*\n\s*if \(this\.destroyed \|\| this\.seats\.mySeat === null\) return;/,
  'cadeira: re-espelho antes de cada tentativa (sem depender de lastMirrorRefused)');
assert.match(index, /2ª passada: linha null no SeatStore NÃO rebaixa/, 'cadeira: snapshot não rebaixa quem publica áudio');
assert.match(vercel, /i\.ytimg\.com/, 'Cinema: thumb YouTube no CSP preservada');
assert.match(vercel, /\/api\/youtube-search/, 'Cinema/P1: rewrite youtube-search preservado');
assert.match(vercel, /rooms\?action=youtube-search/, '12 functions: youtube consolidado em rooms');

console.log('peerjs-aposentado: ok');

// Correção cadeira/voz (2026-12-25): sentado na tela sem publicar /
// plateia para os outros. Quatro causas, quatro travas:
// 1) mirrorMySeat legado era UPDATE: 0 linhas sem erro quando a linha
//    de presença não existia -> upsert + select de confirmação.
// 2) joinRoom upsert gravava seat=null por cima da cadeira recém-tomada
//    -> presença não toca seat/is_speaker.
// 3) enterStageOrRollback só re-espelhava se lastMirrorRefused
//    -> re-espelha antes de CADA tentativa (grant e recuperação idem).
// 4) merge do snapshot rebaixava peer com mic publicado quando a linha
//    do SeatStore estava null/atrasada -> áudio publicado manda.
// Regras Gabriel preservadas: só cadeira fala, pular de cadeira,
// trancada barra comum, dono/admin remove (desce) e expulsa (kick/ban).
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => readFileSync(p, 'utf8');
const seats = read('src/lib/voice-sdk/seats.ts');
const sdk = read('src/lib/voice-sdk/index.ts');
const db = read('src/lib/db.ts');
const room = read('src/components/RoomView.tsx');
const lk = read('src/lib/voice-sdk/engine-livekit.ts');

// 1) Espelho legado: upsert+select confirma a cadeira gravada.
const legacy = seats.slice(
  seats.indexOf('private async legacyMirrorMySeat'),
  seats.indexOf('private async repairMySeatRow'),
);
assert.match(legacy, /\.upsert\(\{ \.\.\.base, last_seen_at: new Date\(\)\.toISOString\(\) \}, \{ onConflict: 'room_id,uid' \}\)\s*\.select\('seat'\)/, 'upsert+select com frescor');
assert.match(legacy, /\.upsert\(base, \{ onConflict: 'room_id,uid' \}\)\s*\.select\('seat'\)/, 'fallback sem last_seen_at também confirma');
assert.match(legacy, /rows\?\.length === 1 && rows\[0\]\.seat === seat/, 'confirmação exige a cadeira exata (0 linhas/trigger = falha)');
assert.doesNotMatch(legacy, /\.update\(/, 'nada de update silencioso no espelho legado');
const mirror = seats.slice(
  seats.indexOf('private async mirrorMySeat'),
  seats.indexOf('private async legacyMirrorMySeat'),
);
assert.match(mirror, /failed = !\(await this\.legacyMirrorMySeat\(seat\)\)/, 'falha de confirmação entra na retentativa');
assert.match(mirror, /delays = \[700, 1800, 4000\]/, 'retentativa silenciosa mantida');
assert.match(seats, /await this\.legacyMirrorMySeat\(seat\);/, 'reparo também recria linha sumida');

// 2) joinRoom não sobrescreve cadeira.
const join = db.slice(db.indexOf('export async function joinRoom'), db.indexOf('export async function leaveRoom'));
assert.doesNotMatch(join, /seat: null/, 'join não apaga seat');
assert.doesNotMatch(join, /is_speaker: (true|false|isSpeaker)/, 'join não grava is_speaker');
assert.match(join, /upsert\(\s*\{ room_id: roomId, uid: Number\(uid\), display_name: displayName, joined_at:/, 'presença só nome/joined_at');
assert.match(room, /db\.joinRoom\(roomId, profile\.uid, profile\.name\)/, 'caller sem isSpeaker');

// 3) Re-espelho em cada tentativa, sem depender de recusa anterior.
const enter = sdk.slice(
  sdk.indexOf('private async enterStageOrRollback'),
  sdk.indexOf('async requestSeat'),
);
assert.match(enter, /await this\.seats\.retryMirror\(\)\.catch\(\(\) => false\);/, 're-espelha na tentativa');
assert.doesNotMatch(enter, /if \(this\.seats\.lastMirrorRefused\) await/, 'sem gate de recusa anterior');
assert.ok(
  enter.indexOf('retryMirror') < enter.indexOf('this.media.enterStage()'),
  'espelho antes de publicar',
);
const grant = sdk.slice(
  sdk.indexOf('private async enterStageAfterGrant'),
  sdk.indexOf('private seatRecoveryAt'),
);
assert.match(grant, /await this\.enterStageOrRollback\(\);/, 'aprovação usa o mesmo caminho com re-espelho');
const guard = sdk.slice(sdk.indexOf('private guardMySeat'), sdk.indexOf('private syncSeatsFromEngine'));
assert.match(guard, /retryMirror\(\)[\s\S]*enterStage\(\)/, 'recuperação re-espelha antes de republicar');

// 4) Merge: mic publicado não rebaixa por linha null.
assert.match(lk, /const onStage = micPub !== undefined;/, 'LiveKit onStage = mic publicado (mesmo mutado)');
const emit = sdk.slice(sdk.indexOf('private emit()'));
assert.doesNotMatch(emit, /copy\.meta\.onStage = false;/, 'merge nunca força plateia');
assert.match(emit, /if \(!copy\.meta\.onStage\) \{\s*copy\.meta\.seat = 100;/, 'plateia só sem áudio publicado');
assert.match(emit, /firstFreeSeat\(\[\.\.\.taken\], \[\.\.\.this\.locked\], this\.maxSeat\)/, 'exibição pula cadeira trancada/ocupada');
assert.match(emit, /isRoomOwner && !taken\.has\(0\)/, 'dono publicado sem linha vai para a cadeira 0');

// Regras Gabriel.
// Só cadeira fala: plateia tocando mic é avisada, não publica.
assert.match(room, /if \(onStage\) toggleMic\(\);\s*else showToast\('Suba no palco para falar/, 'só sentado fala');
// Pular de cadeira: quem já está no palco troca direto, sem descer.
const take = sdk.slice(sdk.indexOf('async takeSeat'), sdk.indexOf('approveSeat(uid'));
assert.match(take, /const wasOnStage = this\.seats\.mySeat !== null;/, 'pulo detecta quem já está sentado');
assert.match(take, /if \(!wasOnStage\) await this\.enterStageOrRollback\(\);/, 'pulo não republica nem desce');
// Trancada barra comum (tela + SDK); dono/admin/UID 1 moderam.
assert.match(take, /if \(this\.locked\.has\(seat\) && !this\.canBypassStageGate\)/, 'SDK barra trancada para comum (canBypassStageGate, mais estrito que canModerate)');
assert.match(room, /lockedSeats\.includes\(seat\) && !canRoomConfig && !isAppOwner\(profile\.uid\)/, 'tela barra trancada para comum');
// Dono/admin remove (desce) e expulsa: SDK + tela + ban.
assert.match(sdk, /removeFromStage\(peerId: string\): void \{\s*if \(!this\.canModeratePeer\(peerId\)\) return;/, 'remover do palco com moderação conferida');
assert.match(sdk, /hostKick\(peerId: string\): void \{\s*if \(!this\.canModeratePeer\(peerId\)\) return;/, 'expulsar com moderação conferida');
assert.match(sdk, /clearSeatOf\(uid, true\)/, 'expulsão limpa cadeira como expel');
assert.match(room, /engineRef\.current\.removeFromStage\(peerId\)/, 'tela desce ocupante');
assert.match(room, /engineRef\.current\?\.hostKick\(peerId\)/, 'ban expulsa na hora');

console.log('cadeira-voz-fix: OK');

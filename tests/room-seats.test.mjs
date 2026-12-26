// Regressão 2026-12-14: cadeira trancada, convite e troca de sala.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => readFileSync(p, 'utf8');
const room = read('src/components/RoomView.tsx');
const sdk = read('src/lib/voice-sdk/index.ts');
const seats = read('src/lib/voice-sdk/seats.ts');
const guard = read('src/lib/wireGuard.ts');
const types = read('src/lib/types.ts');
const moderation = read('src/lib/roomModeration.ts');

// Bug 1: cadeado é estado compartilhado da sala, só dono/admin manda.
assert.match(types, /kind: 'locked-seats'/);
assert.match(guard, /case 'locked-seats'/);
assert.match(moderation, /ROOM_STATE_ADMIN_ONLY = \[[^\]]*'locked-seats'/, 'locked-seats é adminOnly (lote 2: roomModeration)');
assert.match(room, /isCustomSenderAuthorized\(msg\.kind, senderUid/, 'tela valida remetente do estado');
assert.match(room, /kind: 'locked-seats', seats:/, 'trancar transmite para a sala');
assert.match(sdk, /setLockedSeats\(seats: number\[\]\)/);
assert.match(sdk, /this\.locked\.has\(seat\) && !this\.canBypassStageGate/, 'comum não sobe em trancada; dono/admin/UID 1 sim (porte 101: staff oficial modera mas não fura cadeado)');

// Bug 2: convite chega (admin convida, cadeira até Nº15, modal por cima).
assert.match(seats, /canInvite\?\.\(\)/, 'admin da sala pode convidar');
assert.doesNotMatch(read('src/lib/voice-sdk/engine-livekit.ts'), /msg\.seat > 7/);
assert.doesNotMatch(read('src/lib/voice.ts'), /msg\.seat > 7/);
assert.match(room, /z-\[90\][^>]*Convite para a cadeira|aria-label="Convite para a cadeira"/);
assert.match(seats, /pruneExpiredInvites/, 'convite expira');
assert.match(seats, /Cadeira convidada vale mesmo trancada/, 'aceitar sobe na cadeira convidada');

// Bug 3: troca de sala limpa estado e não vaza presença.
assert.match(seats, /pruneToPresent/, 'assento fantasma podado');
assert.match(sdk, /await lastLeave/, 'sala nova espera a saída da anterior');
assert.match(seats, /seatByUid\.clear\(\)/, 'sair limpa assentos locais');

// Regressão 2026-12-14: receber presente em vídeo não derruba da cadeira.
// Snapshot transitório do motor (mic some durante o vídeo) nunca limpa
// cadeira; sentado recupera a mídia na mesma cadeira; limpeza externa
// de cadeira alheia tem carência e é cancelada pelo reparo do dono.
assert.match(sdk, /guardMySeat\(snap\)/, 'guarda da cadeira roda a cada snapshot');
assert.match(sdk, /snapshot NUNCA derruba/, 'snapshot não limpa cadeira');
assert.doesNotMatch(sdk, /setMySeat\(self\.meta\.onStage \? self\.meta\.seat : null\)/, 'PeerJS não espelha descida transitória');
assert.doesNotMatch(sdk, /setSeatRemote\(p\.meta\.uid, p\.meta\.onStage \? p\.meta\.seat : null\)/, 'terceiro não zera cadeira alheia por snapshot');
assert.match(seats, /pendingSeatClears/, 'limpeza externa tem carência');
assert.match(seats, /Carência contra queda fantasma/, 'carência documentada');
const overlay = read('src/components/GiftOverlay.tsx');
assert.match(overlay, /stopPropagation/, 'toque no vídeo não vaza para a sala');
assert.match(overlay, /removeAttribute\('src'\)/, 'fechar solta decodificador/foco de áudio');

console.log('room-seats: OK');

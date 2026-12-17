// Senha de sala de 4 dígitos (Gabriel, 2026-12-16): dono comum define,
// usuário comum só entra com a senha, dono e UID 1 entram direto.
// Atualização para TODOS — UID 1 direto é imunidade, não limitação.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const app = read('../src/App.tsx');
const festa = read('../src/components/Festa.tsx');
const edit = read('../src/components/RoomEdit.tsx');
const gate = read('../src/components/RoomPasswordGate.tsx');
const db = read('../src/lib/db.ts');
const sql = read('../supabase/migrations/057_senha_sala_4_digitos.sql');
const token = read('../api/livekit-token.ts');

// Regra pura (mesma de roomPassword.ts).
const isValid = (pin) => /^\d{4}$/.test(pin);
const needs = (room, uid) =>
  !!room.hasPassword && uid !== '1' && !(uid && room.hostUid && uid === room.hostUid);

const roomComum = { hasPassword: true, hostUid: '10000010' };
assert.equal(needs(roomComum, '10000011'), true, 'usuário comum digita a senha');
assert.equal(needs(roomComum, '10000010'), false, 'dono comum entra direto');
assert.equal(needs(roomComum, '1'), false, 'UID 1 entra direto (imunidade)');
assert.equal(needs({ hasPassword: false, hostUid: '10000010' }, '10000011'), false, 'sem senha entra direto');
assert.equal(isValid('1234'), true);
assert.equal(isValid('123'), false);
assert.equal(isValid('12a4'), false);
assert.equal(isValid('12345'), false);

// Todos os caminhos passam pelo portão central do App.
assert.match(app, /needsRoomPassword\(room, profile\?\.uid\)/);
assert.match(app, /<RoomPasswordGate/);
assert.match(app, /canOpenRoomFromBalloon\(room, profile\?\.uid\)/, 'balão fail-closed: privada/com senha de outro não abre nem pede senha (lote 1)');
{
  const { canOpenRoomFromBalloon, isRoomAnnounceable, needsRoomPassword } =
    await import('../src/lib/roomPassword.ts');
  const fechada = { isPrivate: true, hasPassword: true, hostUid: '10000010' };
  assert.equal(canOpenRoomFromBalloon(fechada, '10000011'), false, 'outro não entra pelo balão em sala fechada');
  assert.equal(canOpenRoomFromBalloon(fechada, '10000010'), true, 'dono entra direto pelo balão');
  assert.equal(canOpenRoomFromBalloon(fechada, '1'), true, 'UID 1 entra direto pelo balão (imunidade)');
  assert.equal(canOpenRoomFromBalloon({ isPrivate: false, hasPassword: false, hostUid: '10000010' }, '10000011'), true, 'pública sem senha abre pelo balão');
  assert.equal(isRoomAnnounceable(fechada), false, 'sala fechada nem é anunciada');
  assert.equal(needsRoomPassword(fechada, '10000011'), true, 'pelos caminhos normais, senha continua pedida');
}

// Janela desenhada: 4 casas, teclado numérico, foco, erro, 44px.
assert.match(gate, /inputMode="numeric"/);
assert.match(gate, /room-pin-shake/);
assert.match(gate, /Conferindo/);
assert.match(gate, /min-h-11/);
assert.match(gate, /Senha incorreta/);
assert.doesNotMatch(gate, /[\u{1F300}-\u{1FAFF}]/u, 'sem emoji na janela');

// Dono define na criação e na edição; cadeado na lista.
assert.match(festa, /Senha da sala \(opcional, 4 dígitos\)/);
assert.match(festa, /room\.isPrivate \|\| room\.hasPassword/);
assert.match(edit, /Ativar senha/);
assert.match(edit, /Remover/);

// Segurança: hash no servidor, bandeira sem hash, RPCs, rate limit.
assert.match(sql, /crypt\(p_pin, gen_salt\('bf', 8\)\)/);
assert.match(sql, /has_password boolean/);
assert.match(sql, /enable row level security/);
assert.match(sql, /owner <> me/, 'só o dono define');
assert.match(sql, /interval '5 minutes'/, 'trava após erros');
assert.doesNotMatch(db, /pin_hash/, 'hash nunca chega ao cliente');
assert.match(db, /room_password_verify/);
assert.match(db, /'missing'/, 'fallback honesto sem a 057');

// Token de voz amarrado ao passe da senha.
assert.match(token, /room_password_grants/);
assert.match(token, /'password_required', 'Sala protegida por senha\.'/,
  'token sem passe é recusado com código próprio');

console.log('senha-sala-4-digitos: ok');

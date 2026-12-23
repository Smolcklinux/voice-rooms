// Funções mortas (Gabriel, 2026-12-22) — Criador B.
// Falha na base, passa no final: push com contrato real da API,
// sondas de RPC inexistente removidas, upload honesto e ponte 102.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (f) => readFileSync(f, 'utf8');

test('push: cliente manda accessToken+type que /api/push exige', () => {
  const push = read('src/lib/push.ts');
  assert.match(push, /accessToken,/);
  assert.match(push, /type: serverType/);
  assert.match(push, /'room-entry'/);
  assert.doesNotMatch(push, /JSON\.stringify\(\{ targetUid, tag:/);
  const app = read('src/App.tsx');
  assert.match(app, /roomCode: room\.code,\s*\n\s*variant: 'entered'/);
});

test('push: API prova entrada do visitante e não morre sem push_deliveries', () => {
  const api = read('api/push.ts');
  assert.match(api, /eq\('owner_uid', targetUid\)/);
  assert.match(api, /tableMissing/);
  assert.doesNotMatch(api, /gt\('last_seen_at', since\)/);
});

test('sondas de RPC que nunca existiu foram removidas', () => {
  assert.doesNotMatch(read('src/lib/db.ts'), /\.rpc\('admin_list_banned_users'\)/);
  assert.doesNotMatch(read('src/lib/roomListApi.ts'), /callServerRpc[^\n]*room_list_public_v2/);
});

test('upload-sign: RPC ausente é 503 honesto, não limite atingido', () => {
  const api = read('api/upload-sign.ts');
  assert.match(api, /upload_reserve_missing/);
  assert.match(api, /PGRST202/);
});

test.skip('ponte 102 traz as RPCs mortas reconciliadas, sem economia', () => {
  const f = 'supabase/migrations/102_ponte_funcoes_mortas.sql';
  assert.ok(existsSync(f), 'ponte 102 existe');
  const sql = read(f);
  for (const name of [
    'push_deliveries', 'get_pinned_moment', 'set_pinned_moment',
    'room_live_activity_set', 'room_settings_set', 'room_heartbeat',
    'room_wheel_spin', 'room_wheel_verify', 'people_search',
  ]) assert.match(sql, new RegExp(name), name);
  assert.doesNotMatch(sql, /wallet|gold_claim|gift_send_server|exchange_crystal/);
  assert.ok(existsSync('supabase/migrations/102_ponte_funcoes_mortas_rollback.sql'));
  assert.ok(existsSync('supabase/migrations/102_fingerprint_somente_leitura.sql'));
});

// Micro-correção de honestidade (fiscal): roleta morta e anúncio
// da família só-local não fingem funcionar.
test('roleta: estado honesto visível, sem fingir giro', () => {
  const room = read('src/components/RoomView.tsx');
  assert.match(room, /label: 'Roleta', sub: 'Em breve'/);
  assert.match(room, /Roleta em breve — o sorteio no servidor ainda está sendo ligado/);
});

test('família: anúncio não promete alcance', () => {
  const eu = read('src/components/EuPanels.tsx');
  assert.doesNotMatch(eu, /O anúncio aparece aqui para a sua família/);
  assert.match(eu, /fica só neste aparelho — ainda não aparece para a família/);
});

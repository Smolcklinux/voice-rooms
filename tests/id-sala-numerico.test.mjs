import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const types = read('src/lib/types.ts');
const db = read('src/lib/db.ts');
const festa = read('src/components/Festa.tsx');
const panel = read('src/components/AdminPanel.tsx');
const app = read('src/App.tsx');
const mig = read('supabase/migrations/074_id_sala_numerico_banir_sala.sql');
const migRollback = read('supabase/migrations/074_id_sala_numerico_banir_sala_rollback.sql');
const livekit = read('api/livekit-token.ts');

// Fatia de uma função da migração (do create or replace até a
// próxima função/commit), para conferir o corpo certo.
function fnSlice(sql, name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `074 redefine ${name}`);
  const rest = sql.slice(start + 1);
  const next = rest.search(/\ncreate or replace function |\ncommit;/);
  return next >= 0 ? sql.slice(start, start + 1 + next) : sql.slice(start);
}

test('ID novo da sala é só números, 6 dígitos, separado do UID', () => {
  assert.match(types, /100000 \+ n/);
  assert.match(types, /isNumericRoomId/);
  assert.doesNotMatch(types, /ABCDEFGHJKMNPQRSTUVWXYZ23456789/);
});

test('busca por ID numérico e código antigo continua achando', () => {
  assert.match(festa, /inputMode=/);
  assert.match(festa, /placeholder="ID da sala"/);
  assert.match(db, /legacy_code/);
  assert.match(livekit, /legacy_code/);
});

test('reset de ID só pelo painel UID 1-3, com confirmação', () => {
  assert.match(panel, /Resetar ID da sala \(só números\)/);
  assert.match(panel, /window\.confirm\(`Resetar o ID da sala/);
  assert.match(panel, /o usuário não troca o próprio ID/);
  assert.match(mig, /falou_verified_actor_uid\(3\)/);
  assert.match(mig, /legacy_code = case/);
});

test('074 redefine room_get_by_code/room_join resolvendo legacy_code pós-063', () => {
  // A coluna nasce antes das redefinições na mesma transação.
  assert.ok(
    mig.indexOf('add column if not exists legacy_code')
      < mig.indexOf('create or replace function public.room_get_by_code('),
  );
  for (const name of ['room_get_by_code', 'room_join']) {
    const fn = fnSlice(mig, name);
    // Código atual primeiro, legacy só se ele não achar nada —
    // nunca `code = x or legacy_code = x` (linha arbitrária em
    // colisão entre legacy de uma sala e código atual de outra).
    const byCode = fn.indexOf("where code = upper(trim(coalesce(p_code, '')))");
    const byLegacy = fn.indexOf("where legacy_code = upper(trim(coalesce(p_code, '')))");
    assert.ok(byCode >= 0, `${name}: busca pelo código atual`);
    assert.ok(byLegacy > byCode, `${name}: legacy_code como segunda busca`);
    assert.match(fn, /if not found then\s+select \* into r from public\.rooms\s+where legacy_code/);
    assert.doesNotMatch(fn, /or legacy_code =/);
    // Mesmo contrato/grants da 063: security definer, só autenticado.
    assert.match(fn, /security definer/);
    assert.match(fn, new RegExp(`revoke all on function public\\.${name}\\(text\\) from public, anon;`));
    assert.match(fn, new RegExp(`grant execute on function public\\.${name}\\(text\\) to authenticated;`));
    // Retorno canoniza para o código ATUAL, não o legacy digitado.
    assert.match(fn, /r\.code/);
  }
  // Privacidade da 063 preservada na busca pelo código antigo:
  // privada alheia nem confirma que existe, convite pelo r.code.
  const get = fnSlice(mig, 'room_get_by_code');
  assert.match(get, /not r\.is_public and r\.owner_uid <> me and me <> 1/);
  assert.match(get, /falou_room_invited\(me, r\.code\)/);
  assert.match(get, /public\.falou_room_can_enter\(me, r\.id\)/);
  assert.match(get, /falou_is_complete\(me\)/);
  // Entrada pelo código antigo passa pela mesma conferência
  // completa (ban/lista negra/convite/passe) e devolve o r.code.
  const join = fnSlice(mig, 'room_join');
  assert.match(join, /if not public\.falou_room_can_enter\(me, r\.id\) then/);
  assert.match(join, /return query select r\.id, r\.code, my_seat;/);
  assert.match(join, /insert into public\.room_members/);
  // Rollback mantém legacy_code E as funções que o resolvem.
  assert.doesNotMatch(migRollback, /drop column if exists legacy_code/);
  assert.doesNotMatch(migRollback, /drop function if exists public\.room_(get_by_code|join)/);
});

test('banir só a sala não bane o usuário', () => {
  assert.match(panel, /Banir só a sala \(7 dias\)/);
  assert.match(panel, /Desbanir a sala/);
  assert.match(mig, /admin_ban_room/);
  assert.match(mig, /room_members_block_banned/);
  assert.match(app, /Esta sala está suspensa/);
  assert.match(livekit, /room_banned/);
});

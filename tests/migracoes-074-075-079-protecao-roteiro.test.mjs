import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const mig = (name) => read(`supabase/migrations/${name}`);

const M074 = mig('074_id_sala_numerico_banir_sala.sql');
const M075 = mig('075_apagar_dm_oficial_so_clear_uid1.sql');
const M079 = mig('079_sala_atividade_ao_vivo.sql');
const R074 = mig('074_id_sala_numerico_banir_sala_rollback.sql');
const R075 = mig('075_apagar_dm_oficial_so_clear_uid1_rollback.sql');
const R079 = mig('079_sala_atividade_ao_vivo_rollback.sql');
const M076 = mig('076_capa_template_anuncio_sala.sql');

// set local fora de transação é só warning no Postgres e não vale:
// begin; tem que vir antes, commit; tem que ser a última instrução.
function assertTransactional(sql, label) {
  const begins = [...sql.matchAll(/^begin;$/gm)];
  const commits = [...sql.matchAll(/^commit;$/gm)];
  assert.equal(begins.length, 1, `${label}: exatamente um begin;`);
  assert.equal(commits.length, 1, `${label}: exatamente um commit;`);
  assert.ok(begins[0].index < commits[0].index, `${label}: begin antes do commit`);
  for (const m of sql.matchAll(/^set local /gm)) {
    assert.ok(
      m.index > begins[0].index && m.index < commits[0].index,
      `${label}: set local dentro da transação`,
    );
  }
  const afterCommit = sql.slice(commits[0].index + 'commit;'.length);
  assert.doesNotMatch(
    afterCommit.replace(/^--.*$/gm, ''),
    /\S/,
    `${label}: só comentário depois do commit;`,
  );
  const beforeBegin = sql.slice(0, begins[0].index);
  assert.doesNotMatch(
    beforeBegin.replace(/^--.*$/gm, ''),
    /\S/,
    `${label}: só comentário antes do begin;`,
  );
}

test('074/075/079 e rollbacks: begin/commit com set local válido', () => {
  assertTransactional(M074, '074');
  assertTransactional(M075, '075');
  assertTransactional(M079, '079');
  assertTransactional(R074, 'rollback 074');
  assertTransactional(R075, 'rollback 075');
  assertTransactional(R079, 'rollback 079');
});

test('toda migração 061-079 é transacional (set local só dentro)', () => {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const files = readdirSync(dir)
    .filter((f) => /^0(6[1-9]|7[0-9])_.*\.sql$/.test(f) && !f.includes('rollback'))
    .sort();
  assert.equal(files.length, 19, '061 a 079 são 19 migrações');
  for (const f of files) assertTransactional(mig(f), f);
});

function assertProtectTrigger(sql, fn, columns) {
  assert.match(sql, new RegExp(`create or replace function public\\.${fn}\\(\\)`));
  assert.match(sql, /if current_user in \('postgres', 'service_role'\) then\s+return NEW;/);
  for (const col of columns) {
    assert.match(sql, new RegExp(`NEW\\.${col} := null;`), `${fn}: INSERT zera ${col}`);
    assert.match(sql, new RegExp(`NEW\\.${col} := OLD\\.${col};`), `${fn}: UPDATE restaura ${col}`);
  }
  assert.match(sql, /if TG_OP = 'INSERT' then/);
  assert.match(
    sql,
    new RegExp(
      `drop trigger if exists ${fn} on public\\.rooms;\\s+create trigger ${fn}\\s+before insert or update on public\\.rooms\\s+for each row execute function public\\.${fn}\\(\\);`,
    ),
  );
}

test('074: dono não desbane a sala nem forja legacy_code (insert zera)', () => {
  assertProtectTrigger(M074, 'falou_protect_room_moderation', [
    'legacy_code',
    'banned_until',
    'ban_reason',
    'banned_by',
  ]);
  // Quem grava de verdade continua sendo RPC SECURITY DEFINER do painel.
  for (const rpc of ['admin_new_room_code', 'admin_ban_room', 'admin_unban_room']) {
    assert.match(M074, new RegExp(`function public\\.${rpc}\\([\\s\\S]*?security definer`));
  }
});

test('079: dono não forja live_activity direto (insert zera, só RPC grava)', () => {
  assertProtectTrigger(M079, 'falou_protect_room_live_activity', [
    'live_activity',
    'live_activity_at',
    'live_activity_by',
  ]);
  assert.match(M079, /function public\.room_live_activity_set\([\s\S]*?security definer/);
  assert.match(M079, /falou_room_is_admin\(room_row\.id, actor\)/);
});

test('076 redefine falou_protect_room sem apagar as proteções 074/079', () => {
  assert.match(M076, /create or replace function public\.falou_protect_room\(\)/);
  assert.doesNotMatch(M076, /falou_protect_room_moderation|falou_protect_room_live_activity/);
  assert.doesNotMatch(M076, /drop trigger/);
});

test('rollbacks derrubam trigger/função antes das colunas e não estão truncados', () => {
  assert.ok(
    R074.indexOf('drop trigger if exists falou_protect_room_moderation')
      < R074.indexOf('drop column if exists banned_until'),
  );
  assert.match(R074, /drop function if exists public\.falou_protect_room_moderation\(\);/);
  assert.ok(
    R079.indexOf('drop trigger if exists falou_protect_room_live_activity')
      < R079.indexOf('drop column if exists live_activity'),
  );
  assert.match(R079, /drop function if exists public\.falou_protect_room_live_activity\(\);/);
  // Rollback 074 terminava no meio de admin_delete_room: corpo completo.
  assert.match(R074, /create or replace function public\.admin_delete_room\(p_owner_uid bigint\)[\s\S]*?delete from public\.rooms where owner_uid = p_owner_uid;[\s\S]*?grant execute on function public\.admin_delete_room\(bigint\)\s+to authenticated;/);
  for (const [label, sql] of [['074', M074], ['075', M075], ['079', M079],
    ['rollback 074', R074], ['rollback 075', R075], ['rollback 079', R079]]) {
    assert.equal((sql.match(/\$\$/g) || []).length % 2, 0, `${label}: $$ pares`);
  }
});

test('roteiro em docs: ordem cliente entre 061 e 062, cadeia até 079', () => {
  const doc = read('docs/roteiro-publicacao-cliente-migracoes-061-079.md');
  const steps = [
    'Migração 061',
    'Publicar o cliente novo',
    'Migração 062',
    'Migração 063',
    'Migração 064',
    'Migração 065',
    'Migração 066',
    'Migração 067',
    'Migração 068',
    'Migração 069',
    'Migração 070',
    'Migração 071',
    'Migração 072',
    'Migração 073',
    'Migração 074',
    'Migração 075',
    'Migração 076',
    'Migração 077',
    'Migração 078',
    'Migração 079',
  ];
  let last = -1;
  for (const step of steps) {
    const i = doc.indexOf(`| ${step}`);
    assert.ok(i > last, `roteiro: ${step} na ordem`);
    last = i;
  }
  // Travas que o roteiro não pode perder.
  assert.match(doc, /inventário de contas antigas não vinculadas/i);
  assert.match(doc, /preço-base da bolha/i);
  assert.match(doc, /reset completo é etapa separada/i);
  assert.match(doc, /upload_sign_reserve/);
  assert.match(doc, /nunca aplicar migração junto do\s+rollback/i);
  // Janela 065–073: presente multi debitado sem prova por
  // destinatário, cena fechada — o roteiro tem que avisar.
  assert.match(doc, /janela\s+065–073/);
  assert.match(doc, /multi-destinatário/);
  assert.match(doc, /event_ids/);
  assert.match(doc, /presente pago, sem cena/i);
  assert.match(doc, /Não deixar a cadeia parada entre a 065\s+e a 073/);
});

// Painel: resetar ID da sala, inclusive a do UID 1 pelo próprio
// dono (Gabriel, 2026-12-19: "não aparece para mim resetar a sala
// do ID 1"). A tela travava alvo UID 1 sempre; agora decide pela
// matriz roomPanelRules + capacidades do servidor (086/074) +
// estado real da sala, com o motivo escrito quando indisponível.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { roomPanelDecision, isNumericRoomCode } = await import(
  '../src/lib/roomPanelRules.ts'
);

const ready = {
  numericIdReady: true,
  roomBanReady: true,
  targetRoomBanned: false,
  targetRoomExists: true,
};

// UID 1 reseta a própria sala (servidor com a ponte 086).
assert.equal(
  roomPanelDecision('reset-id', { meUid: '1', targetUid: '1', ...ready }).allowed,
  true,
  'UID 1 reseta o ID da própria sala',
);
// UID 2/3 nunca resetam a sala do UID 1 nem a um do outro.
for (const me of ['2', '3']) {
  assert.equal(
    roomPanelDecision('reset-id', { meUid: me, targetUid: '1', ...ready }).allowed,
    false,
    `UID ${me} não reseta a sala do UID 1`,
  );
  assert.equal(
    roomPanelDecision('reset-id', { meUid: me, targetUid: me === '2' ? '3' : '2', ...ready }).allowed,
    false,
    `UID ${me} não reseta a sala do outro Super Admin`,
  );
  // Comum: painel completo reseta.
  assert.equal(
    roomPanelDecision('reset-id', { meUid: me, targetUid: '100000', ...ready }).allowed,
    true,
    `UID ${me} reseta a sala de usuário comum`,
  );
}
// UID 1 reseta 2/3 e comum.
for (const target of ['2', '3', '100000']) {
  assert.equal(
    roomPanelDecision('reset-id', { meUid: '1', targetUid: target, ...ready }).allowed,
    true,
  );
}
// Sem a ponte 086: ninguém reseta (geraria letras) e o motivo
// aparece escrito — inclusive para o próprio UID 1.
{
  const d = roomPanelDecision('reset-id', {
    meUid: '1', targetUid: '1', ...ready, numericIdReady: false,
  });
  assert.equal(d.allowed, false);
  assert.match(d.reason, /ponte 086/);
}
// Conferindo o servidor: desabilitado com explicação, sem fantasma.
{
  const d = roomPanelDecision('reset-id', {
    meUid: '1', targetUid: '1', ...ready, numericIdReady: null,
  });
  assert.equal(d.allowed, false);
  assert.match(d.reason, /Conferindo o servidor/);
}
// Apagar/banir/desbanir a sala do UID 1: ninguém, nem ele.
for (const action of ['delete-room', 'ban-room', 'unban-room']) {
  assert.equal(
    roomPanelDecision(action, { meUid: '1', targetUid: '1', ...ready }).allowed,
    false,
    `${action} na sala do UID 1 é sempre recusado`,
  );
}
// ID novo válido: só números, 6 dígitos.
assert.equal(isNumericRoomCode('123456'), true);
assert.equal(isNumericRoomCode('V2KZNM'), false);
assert.equal(isNumericRoomCode('12345'), false);

// Fiação da tela: sem trava cega de alvo UID 1, com atalho da
// própria sala, estado real e motivo escrito por botão.
const panel = readFileSync(
  new URL('../src/components/AdminPanel.tsx', import.meta.url),
  'utf8',
);
assert.ok(
  !panel.includes("disabled={!target || target.uid === '1' || acting}"),
  'painel não trava mais o alvo UID 1 em todos os botões da sala',
);
assert.match(panel, /roomPanelDecision\('reset-id', ctx\)/);
assert.match(panel, /getRoomPanelCapabilities\(\)/);
assert.match(panel, /getAdminTargetRoomState\(target\.uid\)/);
assert.match(panel, /Minha sala \(UID 1\)/);
assert.match(panel, /ID atual/);
assert.match(panel, /Resetar ID da sala \(só números\)/);

// Servidor (086, ainda não aplicada): matriz e preservação.
const sql086 = readFileSync(
  new URL('../supabase/migrations/086_ponte_id_sala_numerico_uid1.sql', import.meta.url),
  'utf8',
);
assert.match(sql086, /NÃO APLICADA/);
assert.match(sql086, /p_owner_uid = 1[\s\S]*?actor <> 1/);
assert.match(sql086, /falou_next_room_numeric_id/);
assert.match(sql086, /legacy_code = v_legacy/);
assert.match(sql086, /update public\.profiles set room_code = v_code/);
assert.match(sql086, /A sala do dono nunca é apagada pelo painel/);

// Rollback da 086 existe e é contenção: UID 1 recusado, comum
// continua numérico, legacy nunca apagado, sem gerador de letras.
const rollback086 = readFileSync(
  new URL(
    '../supabase/migrations/086_ponte_id_sala_numerico_uid1_rollback.sql',
    import.meta.url,
  ),
  'utf8',
);
assert.match(rollback086, /falou_admin_new_room_code_impl\(p_owner_uid, false\)/);
assert.ok(!/drop column[^;]*legacy_code/i.test(rollback086));
assert.ok(!/ABCDEFGHJKLMNPQRSTUVWXYZ/.test(rollback086));

console.log('painel-reset-sala-uid1: ok');

// Auditoria 086 x pós-087 (2026-12-19): pré-condição forte,
// anti-squat do legacy, dono postgres imposto, btrim da 087.
assert.match(sql086, /falou_bridge_087_state/);
assert.match(sql086, /Overload legado/);
assert.match(sql086, /Anti-squat/);
assert.match(sql086, /dono diferente de postgres/);
assert.match(sql086, /lower\(btrim\(coalesce\(u\.email/);

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const panel = read('src/components/AdminPanel.tsx');
const db = read('src/lib/db.ts');
const sql = read('supabase/migrations/083_painel_diagnostico_vinculo_conta.sql');
const rollback = read('supabase/migrations/083_painel_diagnostico_vinculo_conta_rollback.sql');

// UI: aba real em Pessoas + atalho em Hoje, sem botão fantasma.
assert.match(panel, /id: 'link', label: 'Vínculo'/);
assert.match(panel, /data-testid="pn-today-link"/);
assert.match(panel, /data-testid="pn-link-diagnose"/);
assert.match(panel, /data-testid="pn-link-repair"/);
assert.match(panel, /sem deletar nem resetar/);
assert.match(panel, /linkConfirmUid !== target\.uid/);
assert.match(panel, /me\.uid !== '1'[\s\S]*reparo é só do UID 1/);

// Cliente falha fechado sem servidor e nunca expõe e-mail/auth_id inteiros.
assert.match(db, /admin_account_link_diagnosis/);
assert.match(db, /admin_repair_account_link/);
assert.match(db, /p_confirm_uid: Number\(input\.confirmUid\)/);
assert.match(db, /ainda não está ativo no servidor\. Nada foi alterado/);
assert.doesNotMatch(db, /profile_email: text|auth_id: string/);

// Servidor: diagnóstico 1-3, reparo só dono confirmado pela constante.
assert.match(sql, /falou_verified_actor_uid\(3\)/);
assert.match(sql, /v_actor_uid is distinct from 1 or v_session_email <> v_owner_email/);
assert.match(sql, /p_confirm_uid is distinct from p_uid/);
assert.match(sql, /falou_mask_email/);
assert.match(sql, /right\(v_profile\.auth_id::text, 6\)/);
assert.match(sql, /if v_actor_uid <> 1 then[\s\S]*v_state - 'auth_id_holder_uid'/);

// Prova e conflitos: confirmado único; diferente/duplicado/preso não repara.
assert.match(sql, /email_confirmed_at is not null/);
assert.match(sql, /auth_confirmed_count = 1/);
assert.match(sql, /linked_email_mismatch/);
assert.match(sql, /auth_id_held_elsewhere/);
assert.match(sql, /duplicate_profile_email/);
assert.match(sql, /unconfirmed_auth_email/);
assert.match(sql, /missing_auth_user_for_email/);
assert.match(sql, /fill_email_from_linked_auth/);
assert.match(sql, /repair_owner_link/);

// Nunca deleta/reseta/troca UID: UPDATE só vínculo/e-mail.
assert.doesNotMatch(sql, /delete\s+from\s+public\.profiles/i);
assert.doesNotMatch(sql, /truncate/i);
assert.match(sql, /update public\.profiles\s+set auth_id = v_candidate_id, email = v_candidate_email/);
assert.match(sql, /update public\.profiles set email = v_linked_email/);
assert.doesNotMatch(sql, /set uid\s*=/i);

// Auditoria garantida pela 083 e rollback só derruba funções.
assert.match(sql, /create table if not exists public\.admin_audit_log/);
assert.match(sql, /perform public\.falou_admin_audit/);
assert.match(rollback, /drop function if exists public\.admin_repair_account_link\(bigint, text, bigint\)/);
assert.doesNotMatch(rollback, /delete|truncate|drop table/i);

console.log('painel-diagnostico-vinculo-conta OK');

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Gabriel 2026-12-17 noite: aviso "não consegui vincular a sessão"
// também na conta dele, depois da 080 e com Confirm email desligado
// para a equipe de teste usar e-mail inventado.
// Causas: (1) 080 exige e-mail confirmado — conta nova de teste nasce
// sem confirmação e recusava sempre; (2) auth_id único (019) preso em
// outro perfil duplicado estourava duplicate key; (3) UID 1 com
// e-mail gravado diferente do dono não tinha correção; (4) cliente
// mostrava genérico mandando sair/entrar em loop e aviso velho
// reaparecia mesmo após vínculo certo.
const m082 = readFileSync(
  'supabase/migrations/082_relink_sessao_confirm_off_teste.sql',
  'utf8',
);
const rollback = readFileSync(
  'supabase/migrations/082_relink_sessao_confirm_off_teste_rollback.sql',
  'utf8',
);
const auth = readFileSync('src/lib/auth.ts', 'utf8');

// Servidor: idempotente, dono força UID 1, duplicado solta.
assert.match(m082, /v_profile_auth_id is not distinct from v_auth/);
assert.match(m082, /p_uid = 1 and v_confirmed_email = v_owner_email/);
assert.match(m082, /update public\.profiles set auth_id = null where uid = v_holder_uid/);
assert.match(m082, /Sessão já vinculada a outro perfil/);
assert.match(m082, /Vínculo de sessão não gravou no perfil/);

// Confirm OFF: só conta comum nova, sem vínculo, mesmo e-mail,
// recente — perfil antigo/equipe nunca é tomado sem confirmação.
assert.match(m082, /p_uid <= 50/);
assert.match(m082, /v_profile_auth_id is not null/);
assert.match(m082, /v_profile_email <> v_session_email/);
assert.match(m082, /interval '7 days'/);
assert.match(m082, /E-mail da sessão não confirmado/);
// E-mail vazio comum continua recusado (anti-sequestro).
assert.match(m082, /v_profile_email = '' or v_profile_email <> v_confirmed_email/);
assert.doesNotMatch(m082, /grant execute on function public\.link_my_auth_id\(bigint\) to anon/);
assert.match(rollback, /E-mail da sessão não confirmado/);

// Cliente: causa real na tela, sem loop sair/entrar, aviso velho some.
assert.doesNotMatch(auth, /Saia e entre de novo; se continuar, avise o suporte/);
assert.match(auth, /ainda não tem o e-mail confirmado, então não vinculei/);
assert.match(auth, /não confere com o e-mail cadastrado na conta/);
assert.match(auth, /já está vinculada a outro perfil/);
assert.match(auth, /profiles_auth_id\|duplicate key/);
assert.match(auth, /clearStaleLinkNotice\(\)/);
assert.match(auth, /sessão aberta neste aparelho é de outro e-mail/);

console.log('sessao vinculo 082 ok');

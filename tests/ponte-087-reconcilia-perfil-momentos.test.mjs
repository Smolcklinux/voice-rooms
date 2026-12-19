// Ponte 087 — reconciliação perfil + Momentos com a produção real
// (2026-12-18). A produção divergiu do repo e mudou durante a
// conferência (16:45–16:54); a sequência foi pausada por segurança.
// Estado relatado: link_my_auth_id boolean, register_profile
// ausente, profiles insert/select true (brecha), moments
// media_url/caption/kind 'momento' sem snapshot, triggers
// snapshot/protect novos, clamp sem coins, gender capitalizado,
// last_seen, Lago com Auth sem perfil (UID 100000 dele, sequência
// já em 100001). A 087 supersede a 085 — NÃO aplicar a 085.
//
// Cobertura estática + comportamental (módulos puros executados):
// cadastro novo/Lago/ocupado/UID 1/staff/sessão expirada/e-mail
// divergente/retry, clamp sem coins, policies/grants sem
// insert/select true nem truncate, Momentos dual
// payload/leitura/autor/foto removida/story no prazo/delete com
// hierarquia e classificação de erro de schema. Contratos finais
// pós-validador: link só com data===true, moment_authors com
// p_post_ids, frases exatas classificadas, PROFILE_COLUMNS sem
// panel/ban/photo by/reason nem age crua, detalhe sensível só por
// my_cloud_profile/panel_profile_details/my_ban_status, XP por
// sync_my_xp, sala por bind_my_room_code, profiles fora da
// publication do Realtime, gates de desocultar/clamp, grants das
// RPCs novas, rollback que aborta sem a 087, concorrência com
// unique retry e pós-condições. Gates finais pós-validador2 (74):
// staff existente register próprio permitido/novo recusado, revoke
// de column grants legados + pós-condição exaustiva, actor 1 só
// dono, profiles_public só authenticated, foto avatar/capa não
// vídeo e Momento tipo/mídia coerente, 8 classificações exatas e
// UI/cliente autor não restaura moderação de staff. Gates finais
// pós-validador77: foto estrita em TODO avatar/capa do cliente,
// dispatch por tipo na criação/leitura/espelho do Momento (áudio
// sem fallback, vídeo/foto/voz não se disfarçam), classificação
// de vídeo/exige-mídia, link da 086 com holder-staff igual à 087
// e roteiro com a cadeia 061–079 bloqueada pós-087, nascimento
// com marker imutável (furar em 2 passos limpando campo e
// trocando a data não pode), squat de p_requested_uid só para
// Auth pré-aplicação (Lago; Auth novo pós-087 aloca da
// sequência) e hidden_by do dono = 1 (ator verificado manda,
// não o perfil comum vinculado à sessão do dono). Desencontro
// real fica vermelho exato na lista final — não enfraquecer para
// passar. Nada aqui aplica SQL nem publica cliente: é conferência
// local pré-aprovação.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  classifyMomentCloudError,
  isPendingMoment,
  isPermanentMomentFailureKind,
  momentCloudFailureMessage,
  newMomentClientId,
} from '../src/lib/momentSync.ts';
import {
  classifyRegistrationSyncError,
  decideRegistrationUid,
  decideServerUidChange,
  normalizeGender,
  registrationMissingFields,
} from '../src/lib/registrationDecision.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const sql = read('supabase/migrations/087_reconcilia_perfil_momentos_producao.sql');
const rollback = read('supabase/migrations/087_reconcilia_perfil_momentos_producao_rollback.sql');
const db = read('src/lib/db.ts');
const auth = read('src/lib/auth.ts');
const social = read('src/lib/social.ts');
const realtimeWatch = read('src/lib/realtimeWatch.ts');
const app = read('src/App.tsx');
const adminPanel = read('src/components/AdminPanel.tsx');
const roteiro = read('docs/roteiro-publicacao-cliente-migracoes-061-079.md');
const sql086 = read('supabase/migrations/086_ponte_id_sala_numerico_uid1.sql');
const code086 = sql086.split('\n')
  .filter((l) => !l.trimStart().startsWith('--')).join('\n');
// Todo o cliente, para o gate de foto estrita não olhar só db.ts:
// avatar/capa com gate geral em qualquer tela é o mesmo furo.
const srcAll = (() => {
  const root = new URL('../src/', import.meta.url).pathname;
  const files = readdirSync(root, { recursive: true })
    .filter((f) => /\.(ts|tsx)$/.test(String(f)));
  return files.map((f) => ({
    file: String(f),
    text: readFileSync(join(root, String(f)), 'utf8'),
  }));
})();
const sqlFlat = sql.replace(/^\s*--\s?/gm, ' ').replace(/\s+/g, ' ');

// SQL sem comentários de linha inteira: policy/grant se confere no
// código, não no cabeçalho que descreve a brecha antiga.
const code = sql.split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n');
const rollbackCode = rollback.split('\n')
  .filter((l) => !l.trimStart().startsWith('--')).join('\n');

/** Corpo de uma função do SQL (da criação até o fechamento $$;). */
function fnBody(name, source = code) {
  const start = source.search(new RegExp(
    `create (or replace )?function public\\.${name}\\(`,
  ));
  assert.ok(start >= 0, `função ${name} presente na 087`);
  const end = source.indexOf('\n$$;', start);
  assert.ok(end > start, `função ${name} fecha com $$;`);
  return source.slice(start, end);
}
const register = fnBody('register_profile');
const link = fnBody('link_my_auth_id');
const clamp = fnBody('falou_clamp_profile');
const guard = fnBody('falou_moment_guard');
const snapshot = fnBody('falou_moment_snapshot');
const canInsert = fnBody('falou_can_insert_moment');
const deleteOwn = fnBody('delete_own_moment');
const setHidden = fnBody('admin_set_moment_hidden');

/* ---------- cabeçalho honesto: supersede, dump, sequência ---------- */
assert.match(sqlFlat, /SUPERSEDE a ponte 085/);
assert.match(sqlFlat, /NÃO APLICADA/);
assert.match(sqlFlat, /NÃO aplicar a 085 antes nem depois da 087/);
assert.match(sqlFlat, /DUMP READ-ONLY REVISADO/);
assert.match(sqlFlat, /pg_policies/);
assert.match(sqlFlat, /role_table_grants/);
assert.match(sqlFlat, /column_privileges/);
assert.match(sqlFlat, /pg_sequences/);
assert.match(sqlFlat, /select last_value, is_called from public\.user_uid_seq/);
assert.match(sqlFlat, /last_value=100000, is_called=true/);
assert.match(sqlFlat, /total 858, nenhum para public/);
assert.match(sqlFlat, /profiles_public existe com 32 colunas/);
assert.match(sqlFlat, /sem moment_likes\. No fingerprint fresco v5: moment_comments, moment_likes e moments_posts dentro, profiles fora/);
assert.match(sqlFlat, /profile_uid_collision\(p_uid bigint\) returns boolean/);
assert.match(sqlFlat, /admin_set_moment_hidden\(p_moment_id uuid/);
assert.match(sqlFlat, /delete_own_moment\(p_moment_id uuid\)/);
assert.match(sqlFlat, /GATE DE BACKUP LÓGICO \(BLOQUEANTE, sem Pro\)/);
assert.match(sqlFlat, /diretório 700 e arquivo 600, cifrado/);
assert.match(sqlFlat, /Restore TESTADO em Postgres\/PGlite local/);
assert.match(sqlFlat, /NÃO restaura auth\.users\/senhas/);
assert.match(sqlFlat, /publication completa do Realtime \+ replica identity/);
assert.match(sqlFlat, /Gabriel aprovou dump \+ backup \+ publicar a 087 na versão v6/);
assert.match(sqlFlat, /mesma sessão/);
assert.match(sqlFlat, /Lago \(Auth/);
assert.match(sqlFlat, /UID 1 só dono confirmado/);
assert.match(sqlFlat, /conta nova pós-087 aloca da sequência \(100001\+\)/);
assert.match(sqlFlat,
  /cadeia 061–079 NÃO entra como cadeia|CADEIA 061–079 PÓS-087: BLOQUEADA/);
assert.match(roteiro, /supersede a 085 — \*\*não aplicar a 085\*\*/);

/* ---------- pré-condições falham fechado (divergência = aborta) ---------- */
assert.match(code, /register_profile divergente da 087/);
assert.match(code, /Cadeia 061 parece começada/);
assert.match(code, /link_my_auth_id com assinatura divergente da 087/);
assert.match(code, /RPC divergente da 087/);
assert.match(code, /Tipo incompatível com a 087/);
assert.match(code, /profiles\.uid duplicado/);
assert.match(code, /profiles\.auth_id duplicado/);
assert.match(code, /profiles\.email duplicado \(lower\)/);
assert.match(code, /uid <= 0 or uid between 51 and 99999/);
assert.match(code, /Trigger vigente cita coins\/is_staff/);
assert.match(code, /set local lock_timeout/);
assert.match(code, /^begin;/m);
assert.match(code, /^commit;/m);

/* ---------- register: assinatura cliente x SQL ---------- */
const registerParams = [
  'p_display_name', 'p_birth_date', 'p_gender', 'p_country',
  'p_avatar_url', 'p_pet_id', 'p_bio', 'p_terms_version',
  'p_interests', 'p_language', 'p_vibe', 'p_avatar_color',
  'p_hide_age', 'p_requested_uid',
];
for (const p of registerParams) {
  assert.match(register, new RegExp(`${p} [a-z\\[\\]]+ default null`),
    `register_profile tem ${p} com default`);
  assert.match(db, new RegExp(`${p}:`), `cliente manda ${p} ao register`);
}
assert.match(register, /returns table \(uid bigint, complete boolean, missing text\[\]\)/);
assert.match(register, /security definer\s+set search_path = public, auth/);
assert.match(db, /p_requested_uid: uidNum/, 'cliente pede o UID que já tem (Lago 100000)');
assert.match(db, /p_gender: normalizedGender \?\? null/, 'gender sempre lowercase na escrita');
assert.match(code, /revoke all on function public\.register_profile\([\s\S]*?from public, anon;/);
assert.match(code, /grant execute on function public\.register_profile\([\s\S]*?to authenticated;/);
assert.doesNotMatch(code, /grant execute on function public\.register_profile\([^;]*\bto anon\b/);

/* ---------- register: sessão/e-mail/UID 1/staff ---------- */
assert.match(register, /if v_auth is null then\s+raise exception 'Sessão verificada necessária/);
assert.match(register, /Sessão sem e-mail real: cadastro recusado/);
assert.match(register, /pg_advisory_xact_lock/, 'retry/corrida entre aparelhos serializado');
assert.match(register, /Sessão e e-mail apontam para perfis diferentes/,
  'auth e e-mail em linhas diferentes: conflito, sem merge silencioso');
assert.match(register, /E-mail da sessão não confere com o perfil/,
  'e-mail divergente recusado');
assert.match(register, /Este e-mail já está vinculado a outra sessão/);
assert.match(register, /if prof\.uid = 1 and not v_is_owner/);
assert.match(register, /O UID 1 só é do dono confirmado/);
assert.match(register, /if v_is_owner and prof\.uid <> 1/,
  'dono nunca grava como comum');
assert.match(register, /if p_requested_uid = 1 and not v_is_owner/);
assert.match(register, /p_requested_uid between 2 and 50[\s\S]*?staff novo é impossível/,
  'staff novo impossível pelo cadastro');
// Não confirmado: só estreito, recente (7 dias) e comum.
assert.match(register, /v_auth_created_at < now\(\) - interval '7 days'/);
assert.match(register, /prof\.uid <= 50/);
assert.match(register, /E-mail da sessão não confirmado/);
assert.match(register, /v_session_email = 'gabrieln0661@gmail\.com'/,
  'e-mail do dono sem confirmação nunca cadastra');
// Dono confirmado: UID 1 se livre; ocupado = erro honesto.
assert.match(register, /if exists \(select 1 from public\.profiles( p)? where (p\.)?uid = 1\) then\s+raise exception 'O UID 1 já existe ligado a outro e-mail/);
assert.match(register, /v_uid := 1;/);

/* ---------- register: Lago preservado, ocupado/futuro aloca ---------- */
assert.match(code, /create sequence if not exists public\.user_uid_seq\s+start with 100000/,
  'sequência comum nasce em 100000 e nunca volta atrás');
// Setval só PARA FRENTE (sequência legada abaixo do piso/atrás do
// maior comum): piso greatest(99999, max comum) e só quando o
// próximo valor ficaria <= piso. Rebobinar/restart continua proibido.
assert.doesNotMatch(code, /alter sequence[^;]*restart/i,
  '087 não rebobina a sequência (100000 do Lago já foi chamado)');
assert.match(register, /v_seq_floor := greatest\(99999, coalesce\(\s+\(select max\(p\.uid\) from public\.profiles p\s+where p\.uid >= 100000\), 99999\)\);/);
assert.match(register, /if \(case when v_seq_called then v_seq_last \+ 1\s+else v_seq_last end\) <= v_seq_floor then\s+perform setval\('public\.user_uid_seq', v_seq_floor, true\);/,
  'setval só avança até o piso, nunca volta atrás');
assert.equal((code.match(/setval\(/g) ?? []).length, 1,
  'um único setval na 087, o de avanço com piso');
assert.match(register, /elsif p_requested_uid >= 100000\s+and not exists \(select 1 from public\.profiles( p)?\s+where (p\.)?uid = p_requested_uid\)/,
  'pedido comum livre pode ser honrado');
assert.ok(
  /p_requested_uid <= v_seq_last/.test(register)
    || /v_seq_last >= p_requested_uid/.test(register),
  'só pedido já chamado da sequência (Lago last_value=100000); futuro não vira squat');
assert.match(register, /v_uid := nextval\('public\.user_uid_seq'\)/,
  'ocupado/futuro/sem pedido aloca da sequência');
assert.match(register, /exit when v_uid >= 100000\s+and not exists/,
  'alocação pula UID ocupado e nunca entrega faixa morta/staff');
// Nascimento/mérito/ban/panel zerados; existente preserva.
assert.match(register, /0, 1, v_uid between 1 and 50/,
  'xp 0, level 1, is_admin só da faixa do UID');
const registerUpdate = register.slice(register.indexOf('update public.profiles p set'));
for (const preserved of ['xp', 'level', 'banned_at', 'panel_revoked_at', 'created_at']) {
  assert.doesNotMatch(registerUpdate, new RegExp(`\\b${preserved} =`),
    `retry/existente preserva ${preserved} (fora do SET)`);
}
assert.match(register, /v_uid := prof\.uid;/, 'existente mantém o UID (retry idempotente)');
assert.match(register, /auth_id = v_auth,\s+email = v_session_email/,
  'relink com prova na mesma linha');
assert.match(register, /photo_removed_avatar_url/,
  'foto removida não ressuscita pelo register');
assert.match(register, /O gênero é escolhido no cadastro e não pode ser alterado/);
assert.match(register, /A data de nascimento não pode ser alterada depois do cadastro/);
assert.match(register, /return query select v_uid,/);

/* ---------- cliente: decisão de UID (comportamental) ---------- */
const OWNER = 'gabrieln0661@gmail.com';
assert.deepEqual(
  decideServerUidChange({ email: 'lago@exemplo.com', requestedUid: '100000', serverUid: '100000' }),
  { adopt: true }, 'Lago: servidor devolve o 100000 pedido, adota');
assert.deepEqual(
  decideServerUidChange({ email: 'novo@exemplo.com', requestedUid: '100000', serverUid: '100001' }),
  { adopt: true }, 'ocupado: servidor alocou 100001, cliente corrige a conta local');
assert.equal(
  decideServerUidChange({ email: 'novo@exemplo.com', requestedUid: '100000', serverUid: '1' }).adopt,
  false, 'comum nunca é promovido a UID 1');
assert.equal(
  decideServerUidChange({ email: OWNER, requestedUid: '1', serverUid: '100001' }).adopt,
  false, 'dono nunca é rebaixado para comum');
assert.equal(
  decideServerUidChange({ email: 'novo@exemplo.com', requestedUid: '100000', serverUid: '51' }).adopt,
  false, 'faixa morta 51–99999 nunca é adotada');
assert.equal(
  decideRegistrationUid({ verifiedEmail: OWNER, allocatedUid: '100001' }).uid,
  '1', 'dono verificado é sempre UID 1, alocação divergente ignorada');
assert.equal(
  decideRegistrationUid({ verifiedEmail: 'lago@exemplo.com', localUid: '100000' }).ok,
  true, 'Lago comum com UID 100000 local é válido');
assert.equal(
  decideRegistrationUid({ verifiedEmail: 'x@exemplo.com', cloudUid: '1' }).ok,
  false, 'comum com UID 1 na nuvem é inconsistência visível');
assert.equal(
  decideRegistrationUid({ verifiedEmail: 'x@exemplo.com' }).ok,
  false, 'sem UID do servidor não inventa UID local');
// Fiação do cliente: recusa do register presente nunca cai para
// insert direto; rede não duplica; ausência comprovada é o único
// fallback pré-087.
assert.match(db, /presente recusando \(sessão, e-mail divergente, check, schema,/);
assert.match(db, /failed to fetch\|network\|timeout[\s\S]*?register_profile sem resposta/,
  'rede no register: sem resposta, sem insert direto duplicando');
assert.match(db, /Assinatura antiga \(13 parâmetros, sem p_requested_uid\)/,
  'register de schema velho é erro de schema, não fallback');
assert.match(db, /if \(isRpcKnownPresent\('register_profile'\)\) return null;/,
  'sem sessão provada e register presente: não queima UID pela sequência');
assert.match(db, /sessão divergente e register ainda não sondado/i,
  'sessão de outro e-mail não aloca para o e-mail informado');
assert.match(code, /revoke all on function public\.next_user_uid\(\)\s+from public, anon, authenticated;/,
  'next_user_uid fechado ao cliente depois da 087');

/* ---------- classificação do cadastro (comportamental) ---------- */
for (const [msg, codeErr, trecho] of [
  ['Could not find the function public.register_profile in the schema cache', 'PGRST202', /ponte 087/],
  ['column profiles.registration_complete does not exist', '42703', /ponte 087/],
  ['Could not find the p_requested_uid column', 'PGRST204', /não crie outra conta/],
  ['JWT expired', '401', /sessão ainda não está verificada/],
  ['Sessão verificada necessária: entre na sua conta', '42501', /sessão ainda não está verificada/],
  ['E-mail da sessão não confere com o perfil.', '42501', /diferente do e-mail da sessão/],
  ['UID ocupado por outra conta', '23505', /já está ocupado por outra conta/],
  ['violates check constraint profiles_gender_087_check', '23514', /regra do servidor recusou um dado/],
  ['UID reservado para administradores', '42501', /reservado/],
  ['O gênero é escolhido no cadastro e não pode ser alterado.', '42501', /não pode ser alterado/],
]) {
  const shown = classifyRegistrationSyncError(msg, codeErr);
  assert.ok(shown && trecho.test(shown), `cadastro classifica "${msg}" -> ${shown}`);
  assert.doesNotMatch(shown, /sem conexão|Confira a internet/i,
    'recusa de regra/schema nunca vira "sem internet"');
}
assert.equal(classifyRegistrationSyncError('Failed to fetch'), null,
  'rede continua rede (quem chama usa a mensagem de conexão)');

/* ---------- sessão expirada / e-mail divergente no cliente ---------- */
assert.match(auth, /refreshSession\(\)/, 'sessão vencida ganha uma tentativa de refresh');
assert.match(auth, /let linkProven = false;/);
assert.match(auth, /linkProven = linked\.ok;/, 'só link OK prova vínculo');
assert.match(auth, /if \(sb && !linkProven && !failure\)/,
  'sem prova: aviso fica e a fila de pendentes não dispara');
assert.match(auth, /ainda não provou o vínculo da conta/);
assert.match(auth, /sessão aberta neste aparelho é de outro e-mail/,
  'sessão de outro e-mail tem causa própria na tela');
// link_my_auth_id devolve BOOLEAN (produção/087): false sem erro
// NÃO é vínculo. O cliente precisa conferir data === true, como já
// faz em delete/hide — sucesso só com true confirmado.
assert.match(link, /returns boolean/);
assert.doesNotMatch(link, /return false;/,
  'link da 087 recusa com exceção, nunca false cego');
assert.match(auth, /const \{ data, error \} = await sb\.rpc\('link_my_auth_id'/,
  'cliente lê o boolean do link, não só o error');
assert.match(auth, /data !== true/,
  'link false (sem erro) é falha de vínculo, não sucesso');

/* ---------- link: semântica SQL ---------- */
assert.match(link, /if v_auth is null then\s+raise exception 'Sessão verificada necessária/);
assert.match(link, /Perfil não encontrado/);
assert.match(link, /E-mail da sessão não confere com o perfil/,
  'auth_id já igual com e-mail divergente não é sucesso cego');
assert.match(link, /E-mail da sessão não confirmado/,
  'não confirmado fora da regra estreita recusa');
assert.match(link, /v_profile_created_at >= now\(\) - interval '7 days'/,
  'não confirmado só comum recente (7 dias)');
assert.match(link, /Sessão já vinculada a outro perfil/,
  'sessão presa em perfil de outro e-mail é trava');
assert.match(link, /update public\.profiles set auth_id = null where uid = v_holder_uid/,
  'duplicado do mesmo e-mail é solto antes de gravar');
assert.match(link, /Vínculo de sessão não gravou no perfil/,
  'confere a gravação antes de devolver true');
assert.match(code, /grant execute on function public\.link_my_auth_id\(bigint\)\s+to authenticated;/);
assert.match(db, /rpc\.data === true/, 'delete/hide só confirmam com boolean true');

/* ---------- clamp sem coins + gender/last_seen ---------- */
assert.doesNotMatch(clamp, /\bcoins\b/, 'clamp da 087 não cita coins (produção não tem a coluna)');
assert.doesNotMatch(clamp, /\bis_staff\b/, 'clamp não cita is_staff');
assert.doesNotMatch(code, /add column if not exists (coins|is_staff)\b/,
  '087 não inventa coins/is_staff');
assert.match(clamp, /left\([\s\S]*?, 20\)/, 'nome cortado em 20');
assert.match(clamp, /left\(btrim\(coalesce\(NEW\.bio, ''\)\), 140\)/, 'bio cortada em 140');
assert.match(clamp, /NEW\.xp := least\(greatest\(coalesce\(NEW\.xp, 0\), 0\), 100000000\)/);
assert.match(clamp, /NEW\.level := least\(greatest\(coalesce\(NEW\.level, 1\), 1\), 1000\)/);
assert.match(clamp, /NEW\.is_admin := NEW\.uid between 1 and 50;/,
  'is_admin é a faixa 1–50, nunca parâmetro do cliente');
assert.match(clamp, /if NEW\.uid <> 1 then[\s\S]*?frame-oficial[\s\S]*?NEW\.display_tag := null;/,
  'moldura oficial/tag só do UID 1');
assert.match(clamp, /NEW\.gender := public\.falou_gender_norm\(OLD\.gender\)/,
  'gender escolhido não muda por escrita direta');
assert.ok(
  [
    // Marker persistente (ever-complete/birth_locked) manda, não
    // o registration_complete recalculável — gate 9 abaixo.
    /(OLD\.(birth_locked_at|birth_date_locked_at|birth_locked|registration_completed_at|ever_complete)[\s\S]{0,240}?NEW\.birth_date := OLD\.birth_date)/,
    /OLD\.registration_complete[\s\S]{0,240}?NEW\.birth_date := OLD\.birth_date/,
    // Alternativa mais estrita: nascimento gravado nunca muda.
    /OLD\.birth_date is not null[\s\S]{0,240}?NEW\.birth_date := OLD\.birth_date/,
  ].some((p) => p.test(clamp)),
  'nascimento travado é imutável no clamp (marker/completo/gravado)');
assert.match(clamp, /NEW\.age < 18 or NEW\.age > 100/, 'idade fora de 18–100 não completa');
assert.match(clamp, /ord <= 12/, 'interesses no máximo 12');
assert.match(clamp, /NEW\.last_seen := NEW\.last_seen_at;/);
assert.match(clamp, /NEW\.last_seen_at := NEW\.last_seen;/,
  'last_seen <-> last_seen_at sincronizados nos dois sentidos');
assert.match(clamp, /NEW\.registration_complete :=\s+NEW\.uid = 1/);
assert.match(code, /p\.proname ilike '%clamp%'/,
  'clamp legado com outro nome passa a executar o corpo da 087');
assert.match(code, /set gender = public\.falou_gender_norm\(p\.gender\)/,
  'backfill normaliza gender capitalizado sem apagar dado');
// Gender: check aceita os dois formatos, norm devolve lowercase,
// cliente lê capitalizado e escreve lowercase.
assert.match(code, /profiles_gender_087_check check \([\s\S]*?'masculino', 'feminino', 'outro', 'prefiro-nao-dizer',\s+'Masculino', 'Feminino', 'Outro', 'Prefiro não dizer'/);
const genderNorm = fnBody('falou_gender_norm');
assert.match(genderNorm, /when 'prefiro não dizer' then 'prefiro-nao-dizer'/);
for (const [raw, expected] of [
  ['Masculino', 'masculino'], ['Feminino', 'feminino'],
  ['Outro', 'outro'], ['Prefiro não dizer', 'prefiro-nao-dizer'],
  ['masculino', 'masculino'], ['prefiro-nao-dizer', 'prefiro-nao-dizer'],
  ['Prefiro Não Dizer', 'prefiro-nao-dizer'],
]) {
  assert.equal(normalizeGender(raw), expected, `gender "${raw}" lê como ${expected}`);
}
assert.equal(normalizeGender('qualquer'), undefined);
assert.equal(normalizeGender(null), undefined);
assert.deepEqual(
  registrationMissingFields(
    { name: 'Lago', gender: 'Masculino', birthDate: '2000-01-01', country: 'Brasil', avatarUrl: 'https://res.cloudinary.com/dz6aer3tp/image/upload/foto.jpg' },
    { ageFromBirthDate: () => 25, isValidCountry: () => true },
  ),
  [], 'cadastro com gender capitalizado da produção está completo');
assert.match(db, /last_seen_at:last_seen/, 'leitura de presença usa alias last_seen');
assert.match(db, /\.update\(\{ last_seen: now \}\)/, 'presença grava em last_seen (produção/087)');
assert.match(db, /registration_complete/, 'completude do servidor é lida');

/* ---------- policies/grants: brecha fechada ---------- */
// Toda policy antiga das tabelas sai (permissiva antiga é OR).
assert.match(code, /from pg_policies[\s\S]*?tablename in \('profiles', 'moments_posts',/);
assert.match(code, /execute format\('drop policy %I on public\.%I'/);
for (const t of ['profiles', 'moments_posts', 'moment_comments', 'moment_likes', 'story_views']) {
  assert.match(code, new RegExp(`alter table public\\.${t} enable row level security;`));
  assert.match(code, new RegExp(`revoke all on public\\.${t} from public, anon, authenticated;`),
    `${t}: grant de tabela revogado antes de devolver o mínimo`);
}
// Nenhuma policy true, nenhum grant de truncate/insert/delete aberto.
assert.doesNotMatch(code, /using\s*\(\s*true\s*\)|with check\s*\(\s*true\s*\)/i,
  'nenhuma policy insert/select true sobrevive');
assert.doesNotMatch(code, /grant[^;]*\btruncate\b/i, 'truncate nunca é concedido');
assert.doesNotMatch(code, /grant insert[^;]*on public\.profiles/i,
  'profiles sem insert direto (cadastro só por register)');
assert.doesNotMatch(code, /grant delete[^;]*on public\.(profiles|moments_posts)/i,
  'profiles/moments sem delete direto');
assert.doesNotMatch(code, /grant update[^;]*on public\.moments_posts/i,
  'moments sem update direto (ocultar só por RPC)');
assert.match(code, /create policy "profiles insert" on public\.profiles\s+for insert to anon, authenticated\s+with check \(false\);/);
assert.match(code, /create policy "profiles delete" on public\.profiles\s+for delete to anon, authenticated\s+using \(false\);/);
assert.match(code, /create policy "profiles select" on public\.profiles\s+for select to authenticated\s+using \(\s+registration_complete\s+or auth_id = auth\.uid\(\)\s+or public\.falou_is_verified_staff\(50\)\);/,
  'select de perfil: completo, próprio ou staff verificada');
assert.match(code, /create policy "profiles select anon" on public\.profiles\s+for select to anon\s+using \(registration_complete\);/);
assert.match(code, /create policy "profiles update" on public\.profiles\s+for update to authenticated\s+using \(auth_id is not null and auth_id = auth\.uid\(\)\)/,
  'update só do próprio perfil vinculado');
assert.match(code, /create policy "moments_posts insert" on public\.moments_posts\s+for insert to authenticated\s+with check \(public\.falou_can_insert_moment\(uid\)\);/,
  'insert de Momento só autor provado');
assert.match(code, /create policy "moments_posts update" on public\.moments_posts\s+for update to anon, authenticated\s+using \(false\) with check \(false\);/);
assert.match(code, /create policy "moments_posts delete" on public\.moments_posts\s+for delete to anon, authenticated\s+using \(false\);/);
assert.match(code, /create policy "moments_posts select" on public\.moments_posts[\s\S]*?hidden_at is null[\s\S]*?expires_at > now\(\)/,
  'select de Momentos esconde oculto e story expirado de terceiros');
// Grants de coluna: e-mail/nascimento/auth/coins fora do select.
const profilesSelectGrant = code.match(
  /grant select \(([\s\S]*?)\) on public\.profiles to authenticated;/,
)?.[1] ?? '';
assert.ok(profilesSelectGrant, 'grant select de colunas seguras em profiles');
for (const forbidden of [
  'email', 'birth_date', 'auth_id', 'coins', 'peer_id', 'room_code',
  'age', 'ban_reason', 'banned_by', 'ban_protocol',
  'panel_revoked_by', 'panel_revoked_reason', 'photo_removed_by',
  'photo_removed_avatar_url', 'photo_removed_cover_photos',
  'terms_version', 'room_fx', 'notif_prefs',
]) {
  assert.ok(!new RegExp(`\\b${forbidden}\\b`).test(profilesSelectGrant),
    `select autenticado não expõe ${forbidden}`);
}
// Base segura continua legível: é dela que painel/ban/foto partem
// antes de buscar quem/motivo pelas RPCs de detalhe.
for (const safe of [
  'banned_at', 'banned_until', 'photo_removed_at',
  'panel_revoked_at', 'registration_complete', 'hide_age',
]) {
  assert.ok(new RegExp(`\\b${safe}\\b`).test(profilesSelectGrant),
    `select autenticado mantém a base segura ${safe}`);
}
// Update direto também fechado no que é mérito/identidade/sala:
// xp/level só sync_my_xp, room_code só bind_my_room_code.
const profilesUpdateGrant = code.match(
  /grant update \(([\s\S]*?)\) on public\.profiles to authenticated;/,
)?.[1] ?? '';
assert.ok(profilesUpdateGrant, 'grant update de colunas seguras em profiles');
for (const forbidden of [
  'uid', 'email', 'auth_id', 'xp', 'level', 'is_admin', 'room_code',
  'peer_id', 'registration_complete', 'display_tag', 'coins',
  'banned_at', 'banned_until', 'ban_reason', 'banned_by',
  'ban_protocol', 'panel_revoked_at', 'panel_revoked_by',
  'panel_revoked_reason', 'photo_removed_at', 'photo_removed_by',
  'photo_removed_avatar_url', 'photo_removed_cover_photos',
  'created_at', 'fallou_star_until',
]) {
  assert.ok(!new RegExp(`\\b${forbidden}\\b`).test(profilesUpdateGrant),
    `update direto não grava ${forbidden}`);
}
const anonGrant = code.match(
  /grant select \(([^)]*)\)\s+on public\.profiles to anon;/,
)?.[1] ?? '';
assert.match(anonGrant, /uid, display_name, avatar_color, avatar_url, pet_id/);
assert.doesNotMatch(anonGrant, /email|birth_date|auth_id|gender|country/);
const momentsInsertGrant = code.match(
  /grant insert \(([\s\S]*?)\) on public\.moments_posts to authenticated;/,
)?.[1] ?? '';
for (const col of ['id', 'uid', 'body', 'caption', 'image_url', 'media_url', 'kind', 'media_type', 'expires_at']) {
  assert.ok(new RegExp(`\\b${col}\\b`).test(momentsInsertGrant),
    `insert dual concede ${col}`);
}
for (const col of ['hidden_at', 'hidden_by', 'likes_count', 'music_url', 'created_at']) {
  assert.ok(!new RegExp(`\\b${col}\\b`).test(momentsInsertGrant),
    `insert não concede ${col} (servidor zera)`);
}
// Pós-condições da própria 087 abortam se a brecha sobreviver.
assert.match(code, /has_table_privilege\('authenticated', 'public\.profiles', 'truncate'\)/);
assert.match(code, /has_column_privilege\(\s+'authenticated', 'public\.profiles', 'email', 'select'\)/);
assert.match(code, /qual = 'true' or with_check = 'true'/);
assert.match(code, /Policy true sobreviveu à 087/);
// Rollback fail-closed: não reabre a brecha nem apaga dado.
assert.doesNotMatch(rollbackCode, /create policy/i, 'rollback não cria policy');
assert.doesNotMatch(rollbackCode, /using\s*\(\s*true\s*\)|with check\s*\(\s*true\s*\)/i);
assert.match(rollbackCode, /revoke insert, delete, truncate on public\.profiles/);
assert.match(rollbackCode, /revoke update, delete, truncate on public\.moments_posts/);
assert.match(rollback, /contenção fail-closed/);
assert.match(rollback, /profiles_public gravável/);
assert.match(rollback, /select last_value, is_called from public\.user_uid_seq/);
assert.match(rollback, /Cadastro temporariamente indisponível/);
assert.doesNotMatch(rollbackCode, /delete from public\.(profiles|moments_posts)/i,
  'rollback não apaga perfil/post');
// Rollback sem a 087 aborta ANTES de instalar qualquer recusa:
// register ausente, rollback já aplicado, RPC de compatibilidade
// ausente ou assinatura divergente são abortos, não sobrescrita.
assert.match(rollbackCode, /if v_reg_args is null then\s+raise exception\s+'087 não aplicada \(register_profile ausente\): rollback abortado, nada foi instalado\.'/,
  'sem 087, rollback aborta sem instalar nada');
assert.match(rollbackCode, /v_reg_def like '%ponte 087 revertida%'[\s\S]*?Rollback da 087 já aplicado/,
  'rollback repetido aborta');
assert.match(rollbackCode,
  /to_regprocedure\('public\.my_ban_status\(\)'\) is null[\s\S]*?to_regprocedure\('public\.sync_my_xp\(integer\)'\) is null[\s\S]*?to_regprocedure\('public\.panel_profile_details\(bigint\[\]\)'\)[\s\S]*?to_regprocedure\('public\.bind_my_room_code\(text\)'\) is null[\s\S]*?087 incompleta\/divergente \(RPC de compatibilidade ausente\): rollback abortado/,
  '087 incompleta/divergente aborta o rollback');
assert.match(rollbackCode, /register_profile divergente \(%\): rollback da 087 não sobrescreve outra migração/,
  'register de outra migração não é sobrescrito');
assert.match(rollbackCode,
  /link_my_auth_id (ausente\/)?divergente: rollback da 087 abortado/);
assert.ok(
  rollbackCode.indexOf('087 não aplicada') <
    rollbackCode.indexOf('create or replace function public.register_profile'),
  'a conferência de abortar vem antes de qualquer create');
assert.match(rollbackCode, /^begin;/m);
assert.match(rollbackCode, /^commit;/m);
// Recusas do rollback mantêm assinatura e grant só authenticated:
// cliente recebe erro de regra, nunca fallback de insert direto.
assert.match(rollbackCode,
  /create or replace function public\.link_my_auth_id\(p_uid bigint\)\s+returns boolean[\s\S]*?Vínculo de sessão temporariamente indisponível no servidor \(ponte 087 revertida\)/);
assert.doesNotMatch(rollbackCode, /grant execute[^;]*\bto anon\b/,
  'rollback não concede execute a anon');
assert.doesNotMatch(rollbackCode, /alter publication[^;]*add table public\.profiles/,
  'rollback não devolve profiles ao Realtime');

/* ---------- Momentos SQL: dual, autor, foto, story, prazo ---------- */
assert.match(code, /moments_kind_087_check check \(\s+kind is null or kind in \('momento', 'moment', 'story'\)\)/,
  'kind aceita momento/moment/story');
assert.match(code, /moments_media_087_check/);
assert.match(guard, /NEW\.body := left\(coalesce\(nullif\(NEW\.body, ''\), NEW\.caption, ''\), 500\);\s+NEW\.caption := NEW\.body;/,
  'body/caption sincronizados nos dois sentidos');
assert.match(guard, /NEW\.media_url := NEW\.image_url;/,
  'image_url/media_url sincronizados');
assert.match(guard, /when 'momento' then 'moment'/, "kind 'momento' normaliza para 'moment'");
assert.match(guard, /NEW\.media := NEW\.media_type;/, 'media/media_type sincronizados');
assert.match(guard, /NEW\.hidden_at := null;[\s\S]*?NEW\.likes_count := 0;[\s\S]*?NEW\.music_url := null;/,
  'hidden/likes/music zerados no insert');
assert.match(canInsert, /public\.falou_my_uid\(\) = p_uid/,
  'autor provado pela sessão, não declarado');
assert.match(canInsert, /registration_complete or p_uid = 1\s+or public\.falou_verified_actor_uid\(50\) = p_uid/,
  'completo, UID 1 ou staff verificada como si mesma');
assert.match(canInsert, /banned_at is null/, 'banido vigente não posta');
assert.match(guard, /if NEW\.uid = 1 and not public\.falou_is_verified_owner\(\)/,
  'post do UID 1 só com sessão do dono');
assert.match(guard, /NEW\.display_name := v_snap\.display_name;\s+NEW\.avatar_color := v_snap\.avatar_color;\s+NEW\.avatar_url := v_snap\.avatar_url;/,
  'snapshot é do servidor: nome/cor/foto do cliente ignorados');
assert.match(snapshot, /photo_removed_at is not null[\s\S]*?then null/,
  'foto removida não volta no snapshot');
assert.match(snapshot, /avatar_url = p\.photo_removed_avatar_url/);
// URL fora da allowlist cai na frase do tipo: cada helper de
// foto/vídeo/áudio chama falou_media_url_ok antes da coerência.
assert.match(guard, /NEW\.media_type = 'image'\s+and not public\.falou_story_photo_ok\(NEW\.image_url\)/);
assert.match(guard, /NEW\.media_type = 'video'\s+and not public\.falou_video_url_ok\(NEW\.image_url\)/);
assert.match(guard, /NEW\.media_type = 'audio'\s+and not public\.falou_audio_url_ok\(NEW\.image_url\)/);
assert.match(guard, /Story é só foto/);
assert.match(guard, /NEW\.media_type is distinct from 'image'/);
assert.match(guard, /falou_story_photo_ok\(NEW\.image_url\)/);
assert.match(guard, /elsif NEW\.expires_at <= now\(\) then\s+raise exception 'Story expirado/,
  'story expirado recusado, retry não ressuscita');
assert.match(guard, /elsif NEW\.expires_at > now\(\) \+ interval '24 hours' then\s+NEW\.expires_at := now\(\) \+ interval '24 hours';/,
  'prazo da intenção preservado com teto now()+24h');
assert.match(guard, /else\s+NEW\.expires_at := null;/, 'Momento não tem prazo');
assert.match(code, /'falou_protect_moment_insert', 'falou_protect_moment_post'/,
  'protect legado executa o mesmo guard');
assert.match(code, /p\.proname ilike '%photo_snapshot%'/,
  'photo_snapshot_guard legado reparado com o mesmo corpo');
assert.match(code, /create trigger falou_moment_guard_insert\s+before insert/);
assert.match(code, /create trigger falou_moment_guard_update\s+before update/);
assert.match(code, /create trigger falou_photo_snapshot_guard\s+before insert or update/);
assert.doesNotMatch(code, /delete from public\.moments_posts\s+where[^;]*kind/i,
  'backfill de aliases não apaga post');

/* ---------- Momentos cliente: payload/leitura dual ---------- */
assert.match(db, /body: text,\s+caption: text,\s+image_url: mediaUrl( \?\? null)?,\s+media_url: mediaUrl( \?\? null)?,\s+kind: 'momento',/,
  'payload do Momento é dual com kind momento');
assert.match(db, /body: '', image_url: storyImageUrl,\s+caption: '', media_url: storyImageUrl,\s+kind: 'story',/,
  'payload do story é dual, sem texto');
assert.match(db, /expires_at: new Date\(opts\?\.expiresAt \?\? Date\.now\(\) \+ 24 \* 60 \* 60 \* 1000\)/,
  'prazo do story nasce na intenção (retry não estende)');
assert.match(db, /const MOMENT_COLUMNS =\s+'id,uid,display_name,avatar_color,avatar_url,body,caption,image_url,media_url,kind,media_type,expires_at,hidden_at,hidden_by,hidden_reason,created_at';/,
  'select dual explícito, nunca *');
assert.match(db, /MOMENT_COLUMNS_PRE087 =\s+'id,uid,media_url,caption,kind,media_type,expires_at,hidden_at,created_at'/,
  'variante pré-087 lê media_url/caption/kind momento');
assert.match(db, /function momentRowText\(r: DbMomentRow\)[^{]*\{\s*return r\.body \|\| r\.caption \|\| '';/);
assert.match(db, /function momentRowMedia\(r: DbMomentRow\)[^{]*\{\s*return r\.image_url \|\| r\.media_url \|\| null;/);
assert.match(db, /kind\.is\.null,kind\.eq\.momento,kind\.eq\.moment/,
  'feed aceita momento/moment/null e exclui story antes do limite');
assert.match(db, /media_url\.not\.is\.null,image_url\.not\.is\.null/,
  'stories vivos leem mídia dual');
assert.match(db, /safeStoryPhotoUrl\(momentRowMedia\(r\)\)/,
  'leitura de story aplica gate de foto sobre a mídia dual');
assert.match(db, /avatar_url: await momentAvatarUrl\(author\)/,
  'foto removida respeitada já no payload');
// Candidatos de insert: dual -> legado -> moderno, só schema/kind.
assert.match(db, /function momentInsertCandidates\(/);
assert.match(db, /\['id', 'uid', 'media_url', 'caption', 'kind', 'media_type', 'expires_at'\]/);
assert.match(db, /if \(modern\.kind === 'momento'\) modern\.kind = 'moment';/);
assert.match(db, /return c\.kind === 'story' && Boolean\(c\.expires_at\)/,
  'story sem kind/prazo/mídia nunca vira Momento eterno');
assert.match(db, /if \(!columnMissing\(error\) && !kindCheck\) break;/,
  'só coluna ausente/check de kind tenta outro formato; regra/sessão é final');
assert.match(db, /error\?\.code === '23505'[\s\S]*?String\(found\.uid\) !== authorUid/,
  'retry com UUID adota só linha do mesmo UID');
assert.match(db, /found\.hidden_at\) return \{ ok: false, kind: 'hidden'/,
  'oculto pela staff não ressuscita no retry');
// Autor: RPC moment_authors do SQL recebe p_post_ids uuid[]; o
// cliente precisa chamar com esse nome e IDs de post — chamar com
// p_uids/p_author_uids é PGRST202 e o autor cai no fallback.
assert.match(code, /create function public\.moment_authors\(p_post_ids uuid\[\]\)/);
assert.match(db, /sb\.rpc\('moment_authors', \{ p_post_ids:/,
  'cliente chama moment_authors com p_post_ids (assinatura da 087)');
assert.match(db, /author\.photoRemoved\) post\.authorAvatarUrl = undefined;/,
  'foto removida limpa o snapshot exibido');

/* ---------- delete/hierarquia ---------- */
assert.match(deleteOwn, /if v_author = 1 and not public\.falou_is_verified_owner\(\)/,
  'Momento do UID 1 só ele mesmo apaga');
assert.match(deleteOwn, /coalesce\(v_me, 0\) <> v_author and v_staff is null/,
  'só autor ou staff UID 1–3 apaga');
assert.match(deleteOwn, /falou_verified_actor_uid\(3\)/);
assert.match(deleteOwn, /if not found then\s+return true;/,
  'delete idempotente: post já sumido devolve true');
assert.match(deleteOwn, /delete from public\.moment_comments where post_id = p_post_id;[\s\S]*?delete from public\.moment_likes[\s\S]*?delete from public\.story_views[\s\S]*?delete from public\.moments_posts/,
  'comentários/curtidas/views saem junto');
assert.match(setHidden, /if v_author = 1 then[\s\S]*?falou_is_verified_owner\(\)/,
  'ocultar/restaurar do UID 1 só ele mesmo');
assert.match(setHidden, /v_staff > 3 and v_author <= 50/,
  'staff limitada (4–50) não mexe em post de staff');
assert.match(guard, /v_actor > 3 and OLD\.uid <= 50/,
  'guard de update espelha a hierarquia do ocultar');
assert.match(guard, /NEW\.body := OLD\.body;[\s\S]*?NEW\.kind := OLD\.kind;/,
  'update direto congela conteúdo; só hidden muda pela hierarquia');
// Cliente autor/hierarquia: gate final coletado abaixo (autor
// NÃO restaura moderação de staff; actor===author incondicional
// era o comportamento antigo e não volta).
assert.match(db, /sb\.rpc\('delete_own_moment', \{ p_post_id: postId \}\)/);
assert.doesNotMatch(db, /from\('moments_posts'\)[\s\S]{0,80}?\.delete\(\)/,
  'sem DELETE direto em moments_posts no cliente');
assert.match(db, /sb\.rpc\('admin_set_moment_hidden', \{/);

/* ---------- classificação de schema/regra (comportamental) ---------- */
for (const codeErr of ['PGRST204', '42703', 'PGRST202', '42883']) {
  const failure = classifyMomentCloudError({ code: codeErr, message: 'schema cache' });
  assert.equal(failure.kind, 'server-rule', `${codeErr} (schema) é regra permanente da fila`);
  assert.equal(isPermanentMomentFailureKind(failure.kind), true,
    `${codeErr} não entra em loop de retry automático`);
}
assert.equal(
  classifyMomentCloudError({ code: '23514', message: 'violates check constraint moments_kind_087_check' }).kind,
  'server-rule', 'check de kind momento/moment é server-rule com Tentar enviar manual');
assert.equal(
  classifyMomentCloudError({ code: '23514', message: 'media_type inválido' }).kind,
  'invalid-media', 'check de mídia continua invalid-media');
assert.equal(classifyMomentCloudError({ code: '23502', message: 'null value' }).kind, 'server-rule');
assert.equal(classifyMomentCloudError({ code: '42501', message: 'UID inválido.' }).kind, 'invalid-uid');
assert.equal(
  classifyMomentCloudError({ code: '42501', message: 'new row violates row-level security policy' }).kind,
  'rls-session', 'RLS é sessão/vínculo, não schema nem internet');
assert.equal(classifyMomentCloudError({ message: 'Failed to fetch' }).kind, 'network');
assert.equal(isPermanentMomentFailureKind('network'), false);
assert.equal(isPermanentMomentFailureKind('rls-session'), false);
const schemaToast = momentCloudFailureMessage('server-rule', 'Momento');
assert.match(schemaToast, /Tentar enviar/);
assert.match(schemaToast, /Não publique de novo/);
assert.doesNotMatch(schemaToast, /Confira a internet e publique/);

/* ---------- pendente + retry (Lago, outra conta, prazo) ---------- */
const now = 1_800_000_000_000;
const pendenteLago = {
  id: 'local-lago', uid: '100000', kind: 'moment', mediaType: 'image',
  imageUrl: 'https://res.cloudinary.com/dz6aer3tp/image/upload/foto.jpg',
  text: '', at: now - 1000, cloudSaved: false, clientId: newMomentClientId(),
};
assert.equal(isPendingMoment(pendenteLago, '100000', { now }), true,
  'pendente do Lago entra na fila dele');
assert.equal(isPendingMoment(pendenteLago, '100001', { now }), false,
  'pendente do Lago não reenvia na conta de outro');
assert.equal(
  isPendingMoment({ ...pendenteLago, kind: 'story', expiresAt: now - 1 }, '100000', { now }),
  false, 'story pendente expirado não reenvia nem estende prazo');
assert.equal(
  isPendingMoment(pendenteLago, '100000', { now, tombstones: new Set(['local-lago']) }),
  false, 'apagado não ressuscita no retry');
assert.match(social, /export function retryPendingMoments\(/);
assert.match(social, /pendingRetryInFlight\.get\(author\.uid\)/,
  'lock único de retry por conta');
assert.match(social, /isPermanentMomentFailureKind\(sent\.kind\)/,
  'falha permanente/schema não trava a cabeça da fila');
assert.match(auth, /retryPendingMoments\(\{\s+uid: next\.uid,/,
  'perfil confirmado + vínculo provado destravam a fila');

/* ---------- PROFILE_COLUMNS: sem by/reason, sem age crua ---------- */
// As três variantes (087, pré-087, legada) só pedem coluna do
// grant seguro: quem/motivo de panel/ban/photo e age crua saíram
// da lista pública e vêm das RPCs de detalhe/idade pronta.
const profileColumnVariants = [...db.matchAll(
  /const (PROFILE_COLUMNS(?:_REAL_PRE087|_PRE087|_LEGACY)?) =\s*'([^']*)';/g,
)];
assert.equal(profileColumnVariants.length, 4,
  'PROFILE_COLUMNS + REAL_PRE087 + PRE087 + LEGACY presentes');
for (const [, name, cols] of profileColumnVariants) {
  for (const forbidden of [
    'panel_revoked_by', 'panel_revoked_reason', 'ban_reason',
    'banned_by', 'ban_protocol', 'photo_removed_by', 'email',
    'birth_date', 'auth_id', 'room_code', 'peer_id', 'coins',
  ]) {
    assert.ok(!new RegExp(`(^|,)${forbidden}(,|$)`).test(cols),
      `${name} sem ${forbidden}`);
  }
  assert.doesNotMatch(cols, /(^|,)age(,|$)/, `${name} sem age crua`);
  for (const safe of [
    'uid', 'display_name', 'avatar_url', 'banned_at',
    'banned_until', 'photo_removed_at', 'panel_revoked_at',
  ]) {
    assert.ok(new RegExp(`(^|,)${safe}(,|$)`).test(cols),
      `${name} mantém a base segura ${safe}`);
  }
}
const profileColumns087 = profileColumnVariants
  .find(([, name]) => name === 'PROFILE_COLUMNS')[2];
assert.match(profileColumns087, /(^|,)last_seen_at(,|$)/,
  'variante 087 lê presença real last_seen_at direto');
assert.doesNotMatch(profileColumns087, /last_seen_at:last_seen/,
  'variante 087 não depende do alias antigo');
const profileColumnsReal = profileColumnVariants
  .find(([, name]) => name === 'PROFILE_COLUMNS_REAL_PRE087')[2];
assert.match(profileColumnsReal, /(^|,)last_seen_at(,|$)/,
  'variante real pré-087 lê last_seen_at direto');
assert.doesNotMatch(profileColumnsReal, /registration_complete/,
  'variante real pré-087 sem registration_complete');
assert.match(profileColumns087, /(^|,)registration_complete(,|$)/,
  'variante 087 lê registration_complete do servidor');
// Idade: age_years da view -> profile_public_age -> age do
// próprio my_cloud_profile; nunca row.age de terceiro.
assert.match(db, /\.from\('profiles_public'\)\s*\.select\('uid,age_years,hide_age'\)/);
assert.match(db, /if \(row\.hide_age === true\) continue;/);
const getProfileSlice = db.slice(
  db.indexOf('export async function getProfileOnCloud'),
  db.indexOf('export async function getProfilesOnCloud'),
);
assert.ok(getProfileSlice.length > 0, 'getProfileOnCloud presente');
assert.ok(
  getProfileSlice.indexOf('publicAgeYears') <
    getProfileSlice.indexOf('profile_public_age') &&
  getProfileSlice.indexOf('profile_public_age') <
    getProfileSlice.indexOf('myCloudProfileDetail'),
  'ordem da idade: age_years -> profile_public_age -> próprio');
assert.match(getProfileSlice,
  /sessionActorUid\(\) === String\(uid\)[\s\S]*?mine\.value\.age/,
  'age do my_cloud_profile só no próprio perfil');
assert.doesNotMatch(getProfileSlice, /typeof row\.age\b/,
  'sem reserva em age crua de terceiro');

/* ---------- RPCs novas da 087: assinatura, gate, grant, cliente ---------- */
const myCloud = fnBody('my_cloud_profile');
const panelDetails = fnBody('panel_profile_details');
const myBan = fnBody('my_ban_status');
const syncXp = fnBody('sync_my_xp');
const bindRoom = fnBody('bind_my_room_code');
const momentAuthors = fnBody('moment_authors');
const bySessionEmail = fnBody('profile_by_session_email');
const uidCollision = fnBody('profile_uid_collision');
// Grant exato de cada RPC nova: revoke de public/anon, execute só
// authenticated, nunca anon. Assinatura errada aqui é PGRST202 no
// cliente (foi o caso moment_authors p_post_ids).
for (const sig of [
  'my_cloud_profile\\(\\)',
  'panel_profile_details\\(bigint\\[\\]\\)',
  'my_ban_status\\(\\)',
  'sync_my_xp\\(integer\\)',
  'bind_my_room_code\\(text\\)',
  'moment_authors\\(uuid\\[\\]\\)',
  'profile_by_session_email\\(\\)',
  'profile_uid_collision\\(bigint, text\\)',
  'delete_own_moment\\(uuid\\)',
  'delete_own_moment_comment\\(uuid\\)',
  'admin_set_moment_hidden\\(uuid, boolean, text\\)',
]) {
  assert.match(code, new RegExp(
    `revoke all on function public\\.${sig}[\\s\\S]{0,80}?from public, anon;`),
  `${sig}: revoke de public/anon`);
  assert.match(code, new RegExp(
    `grant execute on function public\\.${sig}[\\s\\S]{0,80}?to authenticated;`),
  `${sig}: execute só authenticated`);
  assert.doesNotMatch(code, new RegExp(
    `grant execute on function public\\.${sig}[^;]*\\bto anon\\b`),
  `${sig}: anon nunca executa`);
}
// my_cloud_profile: só o próprio (auth_id ou e-mail confirmado
// igual sem vínculo divergente), com detalhe sensível do próprio.
assert.match(myCloud, /security definer\s+set search_path = public, auth/);
assert.match(myCloud, /if auth\.uid\(\) is null then\s+return;/);
assert.match(myCloud, /p\.auth_id = auth\.uid\(\)/);
assert.match(myCloud, /falou_confirmed_auth_email\(\) is not null[\s\S]*?p\.auth_id is null or p\.auth_id = auth\.uid\(\)/);
for (const field of [
  'room_code text', 'auth_linked boolean', 'age integer',
  'photo_removed_by bigint', 'ban_reason text', 'banned_by bigint',
  'ban_protocol text', 'panel_revoked_by bigint',
  'panel_revoked_reason text', 'registration_complete boolean',
  'missing text\\[\\]',
]) {
  assert.match(myCloud, new RegExp(field), `my_cloud_profile devolve ${field}`);
}
assert.match(myCloud, /prof\.auth_id is not null, prof\.registration_complete/);
assert.match(db, /sb\.rpc\('my_cloud_profile'\)/,
  'cliente lê o próprio detalhe por my_cloud_profile');
assert.match(auth, /sb\.rpc\('my_cloud_profile'\)[\s\S]*?'auth_linked' in row[\s\S]*?linked = row\.auth_linked === true;/,
  'auth: vínculo conferido por auth_linked, não por select de auth_id');
// panel_profile_details: só staff verificada; 1–3 vê by/reason
// completos, 4–50 só photo_removed_by (resto null no SQL).
assert.match(panelDetails, /create function public\.panel_profile_details\(p_uids bigint\[\]\)/);
assert.match(panelDetails, /v_actor bigint := public\.falou_verified_actor_uid\(50\)/);
assert.match(panelDetails, /if v_actor is null then\s+raise exception 'Sessão de equipe verificada necessária\.'/);
for (const field of [
  'panel_revoked_by', 'panel_revoked_reason', 'ban_reason',
  'banned_by', 'ban_protocol',
]) {
  assert.match(panelDetails,
    new RegExp(`case when v_actor <= 3 then p\\.${field} end`),
    `panel_profile_details: ${field} só para ator 1–3`);
}
assert.match(panelDetails, /p\.photo_removed_by\s+from public\.profiles p/,
  'photo_removed_by é o único detalhe da staff limitada');
assert.match(panelDetails, /p\.uid = any \(coalesce\(p_uids\[1:200\], '\{\}'::bigint\[\]\)\)/,
  'panel_profile_details limita a lista a 200 UIDs');
assert.match(db, /sb\.rpc\('panel_profile_details', \{ p_uids: ids \}\)/,
  'cliente chama panel_profile_details com p_uids');
// my_ban_status: só o próprio vinculado; UID 1 e ban vencido
// devolvem nulls, sem motivo velho.
assert.match(myBan, /returns table \(ban_reason text, ban_protocol text, banned_by bigint\)/);
assert.match(myBan, /where p\.auth_id = auth\.uid\(\)/);
assert.match(myBan, /if prof\.uid = 1 or prof\.banned_at is null[\s\S]*?prof\.banned_until <= now\(\)\) then\s+return query select null::text, null::text, null::bigint;/);
assert.match(db, /sb\.rpc\('my_ban_status'\)/,
  'cliente lê o próprio ban por my_ban_status, sem parâmetro');
// sync_my_xp: só o próprio, monotônico, teto e salto máximo.
assert.match(syncXp, /create function public\.sync_my_xp\(p_xp integer\)/);
assert.match(syncXp, /returns table \(uid bigint, xp integer, level integer\)/);
assert.match(syncXp, /where p\.auth_id = auth\.uid\(\)[\s\S]*?for update;/,
  'sync_my_xp trava a linha do próprio perfil');
assert.match(syncXp, /v_new := greatest\(v_old,[\s\S]*?100000000\)[\s\S]*?v_old \+ 10000\)\)/,
  'XP monotônico, teto 100M, salto máximo 10000 por chamada');
assert.match(syncXp, /level = public\.falou_level_from_xp\(v_new\)/);
assert.match(syncXp, /Perfil vinculado não encontrado para sincronizar XP/);
assert.match(db, /sb\.rpc\('sync_my_xp', \{ p_xp: xp \}\)/,
  'cliente chama sync_my_xp com p_xp');
assert.match(db, /actor && actor !== String\(uid\)[\s\S]*?uid divergente da sessão/,
  'XP de outro UID não cola na sessão aberta');
assert.match(db, /Number\(row\.uid\) !== Number\(uid\)[\s\S]*?sync_my_xp sem confirmação/,
  'resposta vazia/divergente do sync_my_xp não é sucesso');
assert.match(db, /if \(row\.xp >= xp\) return true;/,
  'cliente adota o XP gravado e repete até alcançar o local');
assert.match(db, /isRpcKnownPresent\('sync_my_xp'\)[\s\S]*?return false;/,
  'progresso parcial confirmado não finge sucesso nem cai p/ update direto');
// bind_my_room_code: só o próprio, 6 dígitos, sem roubar código.
assert.match(bindRoom, /create function public\.bind_my_room_code\(p_room_code text\)\s+returns text/);
assert.match(bindRoom, /v_code !~ '\^\[0-9\]\{6\}\$' or v_code = '000000'/,
  'ID da sala são 6 dígitos, nunca 000000');
assert.match(bindRoom, /where auth_id = auth\.uid\(\)[\s\S]*?for update;/);
assert.match(bindRoom, /pg_advisory_xact_lock\(\s+hashtext\('fallou-room-code-' \|\| v_code\)\)/,
  'mesmo código em sessões diferentes é serializado');
assert.match(bindRoom, /p\.room_code = v_code and p\.uid <> v_me[\s\S]*?ID de sala já vinculado a outro perfil/);
assert.match(bindRoom, /code = \$1 or legacy_code = \$1[\s\S]*?ID de sala já pertence à sala de outra pessoa/,
  'código/legacy de sala alheia não é roubado');
assert.match(bindRoom, /update public\.profiles set room_code = v_code where uid = v_me;\s+return v_code;/);
assert.match(db, /sb\.rpc\('bind_my_room_code', \{ p_room_code: code \}\)/,
  'cliente chama bind_my_room_code com p_room_code');
assert.match(db, /já vinculado a outro perfil\|já pertence à sala de outra pessoa/,
  'cliente classifica as frases exatas de colisão do bind');
assert.match(db, /return \{ taken: true \};/,
  'colisão de código sorteia outro, sem criar sala com código alheio');
// moment_authors: p_post_ids, sessão provada, só post visível.
assert.match(momentAuthors, /returns table \(\s+post_id uuid, uid bigint, display_name text,\s+avatar_color text, avatar_url text\s+\)/);
assert.match(momentAuthors, /v_me is null[\s\S]*?falou_verified_actor_uid\(50\) is null[\s\S]*?Sessão verificada necessária/);
assert.match(momentAuthors, /m\.id = any \(coalesce\(p_post_ids\[1:200\], '\{\}'::uuid\[\]\)\)/,
  'moment_authors limita a 200 posts');
assert.match(momentAuthors, /m\.hidden_at is null[\s\S]*?m\.expires_at > now\(\)/,
  'autor de post oculto/story expirado não vaza a terceiro');
assert.match(db, /const ids = \[\.\.\.new Set\(postIds\.filter\(\(id\) => isMomentClientId\(id\)\)\)\];/,
  'só UUID de post da nuvem entra no p_post_ids');
assert.match(db, /typeof raw\?\.post_id === 'string'/,
  'cliente mapeia autor por post_id');
assert.match(db, /String\(author\.uid\) !== String\(post\.uid\)\) continue;/,
  'autor de outro UID não cola neste post');
assert.doesNotMatch(db, /rpc\('moment_authors', \{ p_(uids|author)/,
  'moment_authors nunca é chamado com p_uids/p_author');
// profile_by_session_email / profile_uid_collision sem oráculo.
assert.match(bySessionEmail, /falou_confirmed_auth_email\(\) is not null/);
assert.match(uidCollision, /if auth\.uid\(\) is null then\s+return true;/,
  'colisão sem sessão responde genérico');
assert.match(uidCollision, /p_email divergente da sessão não vira oráculo|lower\(btrim\(p_email\)\) <> v_email/);

/* ---- painel/ban/photo/room/auth: detalhe só pelas RPCs ---- */
function clientSlice(startMarker, endMarker) {
  const start = db.indexOf(startMarker);
  assert.ok(start >= 0, `cliente tem ${startMarker}`);
  const end = db.indexOf(endMarker, start);
  assert.ok(end > start, `cliente fecha ${startMarker}`);
  return db.slice(start, end);
}
// Foto removida: base segura + quem removeu por RPC; select
// direto de photo_removed_by só no pré-087 comprovado.
const photoSlice = clientSlice(
  'export async function getPhotoRemovalStatus',
  'export async function removeUserPhotosOnCloud',
);
assert.match(photoSlice, /\.select\('avatar_url,cover_photos,photo_removed_at'\)/,
  'foto: base segura sem photo_removed_by');
assert.match(photoSlice, /sessionActorUid\(\) === String\(uid\)[\s\S]*?myCloudProfileDetail\(\)/,
  'foto do próprio: quem removeu vem de my_cloud_profile');
assert.match(photoSlice, /panelProfileDetails\(\[Number\(uid\)\]\)/,
  'foto de terceiro: quem removeu vem de panel_profile_details');
assert.match(photoSlice, /mine\.status === 'missing'[\s\S]*?\.select\('photo_removed_by'\)/,
  'foto: select direto só com RPC ausente comprovada');
assert.match(photoSlice, /details\.status === 'missing'[\s\S]*?\.select\('photo_removed_by'\)/,
  'foto de terceiro: select direto só com panel ausente comprovado');
// Painel: base panel_revoked_at + quem/motivo por RPC.
const panelSlice = clientSlice(
  'export async function getAdminPanelState',
  'export async function resolveAdminPanelAccess',
);
assert.match(panelSlice, /\.select\('panel_revoked_at'\)/,
  'painel: base segura sem by/reason');
assert.match(panelSlice, /myCloudProfileDetail\(\)[\s\S]*?panel_revoked_by/);
assert.match(panelSlice, /panelProfileDetails\(\[Number\(clean\)\]\)/);
assert.match(panelSlice, /if \(detailMissingProven\) \{[\s\S]*?\.select\('panel_revoked_by,panel_revoked_reason'\)/,
  'painel: select direto só no pré-087 comprovado');
// Ban: base banned_at/until + motivo/quem/protocolo por RPC.
const banSlice = clientSlice(
  'export async function getBanStatusResult',
  'export async function getBanStatus(',
);
assert.match(banSlice, /\.select\('banned_at,banned_until'\)/,
  'ban: base segura sem motivo/quem/protocolo');
assert.match(banSlice, /sb\.rpc\('my_ban_status'\)/,
  'ban do próprio vem de my_ban_status');
assert.match(banSlice, /myCloudProfileDetail\(\)/,
  'ban do próprio ainda não vinculado cai no my_cloud_profile');
assert.match(banSlice, /panelProfileDetails\(\[Number\(uid\)\]\)/,
  'ban de terceiro vem de panel_profile_details');
assert.match(banSlice, /if \(detailMissingProven\) \{[\s\S]*?\.select\('ban_reason,banned_by,ban_protocol'\)/,
  'ban: select direto só no pré-087 comprovado');
// Lista de banidos: RPC de staff ou base segura + panel details.
const bannedListSlice = clientSlice(
  'export async function listBannedUsers',
  'export interface AdminGrant',
);
assert.match(bannedListSlice, /panelProfileDetails\(baseRows\.map\(\(r\) => r\.uid\)\)/);
assert.match(bannedListSlice, /details\.status === 'missing'[\s\S]*?\.select\('uid,ban_reason,banned_by,ban_protocol'\)/,
  'lista de banidos: direto só com as duas RPCs ausentes');
// Sala: room_code do próprio por my_cloud_profile, vínculo por
// bind_my_room_code; direto só no pré-087 comprovado.
const roomSlice = clientSlice(
  'async function readMyRoomCode',
  'export async function createRoom',
);
assert.match(roomSlice, /myCloudProfileDetail\(\)[\s\S]*?'room_code' in mine\.value/);
assert.match(roomSlice, /if \(mine\.status === 'refused'\) return null;/,
  'room_code recusado não inventa código novo por cima');
assert.match(roomSlice, /sb\.rpc\('bind_my_room_code', \{ p_room_code: code \}\)/);
assert.match(roomSlice, /Pré-087 comprovado \(bind_my_room_code ausente\)[\s\S]*?\.update\(\{ room_code: code \}\)/,
  'update direto de room_code só com bind ausente comprovado');
// Auth: relogin forçado por auth_linked; direto só sem o campo.
const reloginSlice = auth.slice(
  auth.indexOf('export async function needsForcedRelogin'),
  auth.indexOf('export async function verifyPassword'),
);
assert.ok(reloginSlice.length > 0, 'needsForcedRelogin presente');
assert.match(reloginSlice, /sb\.rpc\('my_cloud_profile'\)/);
assert.match(reloginSlice, /if \(linked === null\) \{[\s\S]*?\.select\('auth_id'\)/,
  'select direto de auth_id só no pré-087 comprovado');
assert.match(reloginSlice, /else if \(!isRpcMissingError\(rpc\.error\)\) \{\s+return false;/,
  'recusa do my_cloud_profile não cai para select direto');

/* ---------- Realtime: profiles fora da publication ---------- */
// Sai cedo (antes de escrita/backfill), não volta no fim, e a
// pós-condição aborta se voltar. moments/comments ficam dentro.
const earlyDrop = code.indexOf("'profiles', 'story_views', 'moment_likes'");
assert.ok(earlyDrop > 0, '087 tira profiles/story_views/likes cedo');
assert.ok(earlyDrop < code.indexOf('create or replace function public.falou_clamp_profile'),
  'profiles sai do Realtime antes do clamp/backfill');
assert.match(code, /alter publication supabase_realtime drop table public\.%I/);
assert.match(code, /'profiles', 'story_views', 'moment_likes',\s+'moments_posts', 'moment_comments'/,
  'saída cedo cobre escopo inteiro');
assert.match(code, /story_views\/moment_likes no Realtime após a 087/);
assert.match(code, /puballtables/);
assert.match(code, /relreplident = 'f'/);
assert.doesNotMatch(code, /add table public\.(profiles|story_views|moment_likes)/,
  '087 nunca devolve profiles à publication');
assert.match(code, /foreach t in array array\['moments_posts', 'moment_comments'\][\s\S]*?add table public\.%I/,
  'moments_posts/moment_comments voltam ao Realtime no fim');
assert.match(code, /profiles continua no Realtime após a 087 \(linha sensível vazaria\)/);
assert.match(code, /moments_posts\/moment_comments fora do Realtime após a 087/);
// Cliente não assina profiles: só admin_grants, payload mínimo;
// ban/foto pelo polling de 15 s do App.
const watchCode = realtimeWatch.slice(
  realtimeWatch.indexOf('export function subscribePanelEvents'));
assert.match(watchCode, /table: 'admin_grants'/);
assert.doesNotMatch(watchCode, /table: 'profiles'/,
  'cliente não assina profiles no Realtime');
assert.match(watchCode,
  /select: \['id', 'to_uid', 'kind', 'amount', 'item_id', 'created_at'\]/,
  'payload mínimo de admin_grants');
assert.doesNotMatch(watchCode, /ban_reason|banned_by|panel_revoked/,
  'payload do Realtime sem detalhe sensível');
assert.match(app, /subscribePanelEvents\(profile\.uid/);
assert.match(app, /\}, 15_000\);/, 'polling curto de 15 s cobre ban/foto');

/* ---------- gates SQL: autor não desoculta staff ---------- */
// Guard de update E RPC de ocultar espelham a regra: autor só
// restaura o que ele mesmo ocultou (hidden_by = autor ou null);
// moderação de staff só staff na hierarquia desoculta, e
// ocultação de ator 1–3 só ator 1–3 desfaz.
assert.match(guard, /elsif NEW\.hidden_at is null and OLD\.hidden_at is not null then/);
assert.match(guard, /v_actor = OLD\.uid\s+and \(OLD\.hidden_by is null or OLD\.hidden_by = OLD\.uid\)/,
  'guard: autor só desoculta o que ele mesmo ocultou');
assert.match(guard, /v_actor > 3 and OLD\.hidden_by between 1 and 3[\s\S]*?Restaurar Momento ocultado pela equipe só a equipe na hierarquia/,
  'guard: ocultação de 1–3 só ator 1–3 desfaz');
assert.match(guard, /NEW\.hidden_at := OLD\.hidden_at;\s+NEW\.hidden_by := OLD\.hidden_by;\s+NEW\.hidden_reason := OLD\.hidden_reason;/,
  'guard: ocultar por cima preserva a moderação (idempotente)');
assert.match(setHidden, /elsif not p_hidden and v_hidden_at is not null\s+and v_hidden_by is not null and v_hidden_by <> v_author then/,
  'RPC: restaurar moderação alheia não é caminho do autor');
assert.match(setHidden, /v_staff > 3 and v_hidden_by between 1 and 3[\s\S]*?Restaurar Momento ocultado pela equipe só a equipe na hierarquia/,
  'RPC: ocultação de 1–3 só ator 1–3 desfaz');
assert.match(setHidden, /if p_hidden and v_hidden_at is not null then\s+return true;/,
  'RPC: ocultar já oculto é idempotente sem reescrever quem ocultou');
assert.match(setHidden, /for update;/, 'RPC de ocultar trava a linha do post');
assert.match(db, /if \(!rpc\.error\) return rpc\.data === true;/,
  'ocultar/restaurar só confirma com boolean true');
assert.match(db, /p_reason: hidden \? \(reason\?\.slice\(0, 300\) \?\? null\) : null/,
  'motivo de ocultar cortado em 300, restaurar sem motivo');

/* ---------- clamp: foto URL, lápide e nome reservado ---------- */
// Nome reservado só do UID 1: direto de outro UID volta ao nome
// anterior válido ou nasce Convidado; register recusa com erro.
assert.match(clamp, /if NEW\.uid <> 1 and public\.falou_reserved_name\(NEW\.display_name\) then/);
assert.match(clamp, /not public\.falou_reserved_name\(OLD\.display_name\)[\s\S]*?else 'Convidado' end;/);
const reservedName = fnBody('falou_reserved_name');
assert.match(reservedName, /fallouoficial/);
assert.match(reservedName, /administrador/);
assert.match(register, /Esse nome é reservado ao Fallou Oficial/);
// Foto/capa direta só URL segura e fora da lápide de remoção.
assert.match(clamp, /not public\.falou_safe_image_url\(NEW\.avatar_url\)[\s\S]*?NEW\.avatar_url = NEW\.photo_removed_avatar_url[\s\S]*?NEW\.avatar_url = any \(coalesce\(\s+NEW\.photo_removed_cover_photos/,
  'clamp: avatar inválido ou da lápide não grava');
assert.match(clamp, /public\.falou_safe_image_url\(OLD\.avatar_url\)[\s\S]*?then OLD\.avatar_url\s+else null end;/,
  'clamp: avatar recusado volta ao anterior válido ou null');
assert.match(clamp, /where ord <= 12\s+and public\.falou_safe_image_url\(u\)\s+and not coalesce\(u = NEW\.photo_removed_avatar_url, false\)/,
  'clamp: capa filtrada item a item, máx. 12, fora da lápide');
const safeImage = fnBody('falou_safe_image_url');
// safe_image = media_url_ok puro aceitava video/upload como foto
// de avatar/capa: gate final coletado abaixo exige não-vídeo.
const mediaUrlOk = fnBody('falou_media_url_ok');
assert.match(mediaUrlOk, /res\\\.cloudinary\\\.com\/dz6aer3tp\//,
  'URL de mídia só do Cloudinary do Fallou ou Google');
assert.match(mediaUrlOk, /googleusercontent/);
assert.match(mediaUrlOk, /length\(p_url\) > 500/);
// Snapshot de Momento respeita a mesma lápide no insert/update.
assert.match(snapshot, /photo_removed_at is not null[\s\S]*?then null/);
assert.match(guard, /v_snap\.avatar_url is null then\s+NEW\.avatar_url := null;/,
  'lápide apaga snapshot mesmo no update congelado');

/* ---------- concorrência: unique retry do register ---------- */
assert.match(register, /hashtext\('fallou-register-087-' \|\| v_session_email\)/,
  'register serializa por e-mail da sessão');
assert.match(register, /hashtext\('fallou-register-uid-' \|\| p_requested_uid::text\)/,
  'register serializa pelo UID pedido');
assert.match(register, /limit 1\s+for update;/,
  'perfil existente é travado na leitura');
assert.match(register, /v_attempt := 0;\s+loop\s+v_attempt := v_attempt \+ 1;\s+begin\s+insert into public\.profiles/);
assert.match(register, /exception when unique_violation then/);
assert.match(register, /if v_attempt >= 2 then\s+raise exception 'Cadastro concorrente: tente de novo, nenhum dado foi apagado\.'/,
  'segunda colisão vira recusa clara, sem erro cru');
assert.match(register, /p\.auth_id = v_auth[\s\S]*?= v_session_email\) then\s+raise exception 'Conta já cadastrada nesta sessão: reabra o aplicativo para entrar\.'/,
  'quem nasceu foi a própria sessão: retry cai no existente');
assert.match(register, /exception when unique_violation then[\s\S]*?loop\s+v_uid := nextval\('public\.user_uid_seq'\);\s+exit when v_uid >= 100000\s+and not exists/,
  'UID tomado na corrida realoca da sequência e tenta de novo');

/* ---------- pós-condições da 087 (aborta tudo se divergir) ---------- */
const postConditions = sql.slice(sql.indexOf('-- ============ J.'));
assert.ok(postConditions.length > 0, 'seção J de pós-condições presente');
for (const phrase of [
  'falou_valid_uid fora do piso 100000 após a 087',
  'register_profile da 087 não nasceu',
  'link_my_auth_id não ficou único (bigint) após a 087',
  'next_user_uid continua executável pelo cliente',
  'profiles continua aberta além das colunas seguras',
  'moments_posts continua aberta além do insert/select',
  'Policy moments_posts insert sem autor provado',
  'Policy true sobreviveu à 087 (brecha aberta)',
  'Coluna sensível de profiles legível por select direto após a 087',
  'xp/level/room_code/peer_id graváveis por update direto após a 087',
  'Anon/truncate/update/delete direto aberto após a 087',
  'Policy true em comments/likes/views sobreviveu à 087',
  'comments/likes/views sem policy canônica após a 087',
  'profiles_public divergente após a 087',
  'user_uid_seq acessível ao cliente após a 087',
  'RPC de compatibilidade ausente ou com grant errado após a 087',
  'profiles continua no Realtime após a 087',
  'moments_posts/moment_comments fora do Realtime após a 087',
]) {
  assert.ok(postConditions.includes(phrase),
    `pós-condição presente: ${phrase}`);
}
assert.match(postConditions, /has_column_privilege\(\s+'authenticated', 'public\.profiles', 'xp', 'update'\)/);
assert.match(postConditions, /has_column_privilege\(\s+'authenticated', 'public\.profiles', 'room_code', 'update'\)/);
for (const col of [
  'ban_reason', 'banned_by', 'panel_revoked_by',
  'panel_revoked_reason', 'photo_removed_by', 'room_code',
]) {
  assert.ok(postConditions.includes(`('${col}')`),
    `pós-condição confere select fechado de ${col}`);
}
assert.match(postConditions, /has_function_privilege\(\s+'anon', 'public\.sync_my_xp\(integer\)', 'execute'\)/);
assert.match(postConditions, /has_function_privilege\(\s+'anon', 'public\.bind_my_room_code\(text\)', 'execute'\)/);
assert.match(postConditions, /has_sequence_privilege\(\s+'authenticated', 'public\.user_uid_seq', 'usage'\)/);
assert.ok(code.trimEnd().endsWith('commit;'),
  '087 termina em commit: pós-condição que falha aborta tudo');

/* ---------- gates finais (validador2): coletados, vermelho exato ---------- */
// Cada gate é uma condição forte sobre SQL/cliente atuais; o que
// divergir entra na lista final junto das classificações, sem
// esconder os demais desencontros atrás do primeiro assert.
const finalGateMismatches = [];
const gate = (ok, label) => { if (!ok) finalGateMismatches.push(label); };
const anyOf = (text, patterns) => patterns.some((p) => p.test(text));

// 1) Staff existente: register do PRÓPRIO perfil permitido (cliente
// manda p_requested_uid = UID atual); staff NOVO continua recusado
// (pedido de outro UID de equipe, sem perfil próprio, não nasce;
// alocação comum segue >= 100000 e não confirmado segue barrado
// para prof.uid <= 50, conferidos acima).
gate(
  anyOf(register, [
    /p_requested_uid between 2 and 50\s+and not \(\s*v_found\s+and prof\.uid = p_requested_uid\s*\)/,
    /p_requested_uid between 2 and 50\s+and \(not v_found or prof\.uid (<>|is distinct from) p_requested_uid\)/,
  ]) && !/if p_requested_uid between 2 and 50 then\s+raise/.test(register),
  'staff existente: register próprio (v_found e prof.uid = p_requested_uid) ' +
    'permitido, pedido de staff novo/divergente recusado — hoje o raise ' +
    'de p_requested_uid 2–50 é incondicional',
);
gate(
  decideServerUidChange({ email: 'staff@exemplo.com', requestedUid: '2', serverUid: '2' }).adopt === true
    && decideRegistrationUid({ verifiedEmail: 'staff@exemplo.com', cloudUid: '2' }).ok === true,
  'staff existente no cliente: servidor devolvendo o próprio UID 2 é adotado',
);

// 2) Column grants legados: revoke all de TABELA não revoga grant
// de COLUNA (select(email) legado sobreviveria). Precisa revoke
// dinâmico de toda column privilege das 5 tabelas para
// public/anon/authenticated ANTES de devolver o mínimo, e
// pós-condição exaustiva (toda coluna x privilégio x papel fora
// da allowlist aborta), não só a lista de colunas sensíveis.
const grantTables = [
  'profiles', 'moments_posts', 'moment_comments',
  'moment_likes', 'story_views',
];
const columnGrantIdx = (() => {
  // Formas aceitas: loop por column_privileges/attacl ou loop por
  // pg_attribute revogando select/insert/update/references de
  // TODA coluna (mais forte: não depende de enxergar o grant).
  const a = code.indexOf('column_privileges');
  const b = code.indexOf('attacl');
  const c = code.indexOf("'revoke select (%I), insert (%I), update (%I), '");
  const found = [a, b, c].filter((i) => i >= 0);
  return found.length ? Math.min(...found) : -1;
})();
const firstProfilesGrant = code.indexOf('grant select (');
const revokeBlock = columnGrantIdx >= 0
  ? code.slice(Math.max(0, columnGrantIdx - 2500), columnGrantIdx + 2500)
  : '';
gate(
  columnGrantIdx >= 0
    && columnGrantIdx < firstProfilesGrant
    && grantTables.every((t) => revokeBlock.includes(`'${t}'`))
    && /\banon\b/.test(revokeBlock) && /\bauthenticated\b/.test(revokeBlock)
    && /\bpublic\b/i.test(revokeBlock)
    && /revoke (select \(%I\), insert \(%I\), update \(%I\)|%I \(%I\))/.test(revokeBlock)
    && /references \(%I\)/.test(revokeBlock),
  'revoke column grants legados: loop dinâmico (column_privileges/attacl) ' +
    'das 5 tabelas p/ public/anon/authenticated antes dos grants mínimos — ' +
    'hoje só há revoke all de tabela, que não tira grant de coluna',
);
const postCode = postConditions.split('\n')
  .filter((l) => !l.trimStart().startsWith('--')).join('\n');
gate(
  /column_privileges|attacl|aclexplode/.test(postCode)
    && grantTables.every((t) => postCode.includes(`'${t}'`))
    && /'anon'/.test(postCode) && /'authenticated'/.test(postCode)
    && /'select'/.test(postCode) && /'insert'/.test(postCode)
    && /'update'/.test(postCode) && /'references'/.test(postCode),
  'pós-condição exaustiva de column grants: toda coluna/privilégio ' +
    '(select/insert/update/references) de anon/authenticated/public nas ' +
    '5 tabelas fora da allowlist aborta — hoje só colunas sensíveis nomeadas',
);

// 3) Actor 1 só dono: falou_verified_actor_uid devolve 1 apenas
// pelo e-mail confirmado do dono; linha UID 1 vinculada a outra
// sessão/e-mail confirmado igual ao gravado NÃO vira actor 1
// (nem com painel revogado ignorado para uid = 1).
const verifiedActor = fnBody('falou_verified_actor_uid');
gate(
  anyOf(verifiedActor, [
      /v_email = 'gabrieln0661@gmail\.com' and p_max_uid >= 1[\s\S]*?return 1;/,
      /p_max_uid < 1[\s\S]*?return null;[\s\S]*?v_email = 'gabrieln0661@gmail\.com'[\s\S]*?return 1;/,
    ])
    && anyOf(verifiedActor, [
      /p\.uid between 2 and p_max_uid/,
      /p\.uid > 1 and p\.uid <= p_max_uid/,
      /p\.uid <> 1[\s\S]*?p\.uid between 1 and p_max_uid/,
    ])
    && !/p\.uid = 1 or p\.panel_revoked_at is null/.test(verifiedActor),
  'actor 1 só dono: select de staff exclui uid 1 (2..p_max_uid) e sem ' +
    'exceção de panel_revoked p/ uid 1 — hoje between 1 and p_max_uid ' +
    'promove sessão vinculada à linha UID 1 a actor 1',
);

// 4) profiles_public só authenticated: anon não lê a view (idade/
// perfil completo é de quem entrou), rollback não reabre, e a
// pós-condição aborta se anon tiver select ou authenticated não.
const publicViewBlock = postCode.slice(
  postCode.indexOf('profiles_public'),
  postCode.indexOf("raise exception 'profiles_public divergente"),
);
gate(
  /revoke all on public\.profiles_public\s+from (public, anon(, authenticated)?|anon, public(, authenticated)?);/.test(code)
    && /grant select on public\.profiles_public to authenticated;/.test(code)
    && !/grant[^;]*on public\.profiles_public[^;]*\banon\b/.test(code)
    && !/grant[^;]*on public\.profiles_public[^;]*\banon\b/.test(rollbackCode),
  'profiles_public authenticated only: revoke de public/anon e grant ' +
    'select só authenticated — hoje grant é anon, authenticated',
);
gate(
  publicViewBlock.includes('profiles_public')
    && !/not has_table_privilege\(\s*'anon', 'public\.profiles_public'/.test(publicViewBlock)
    && /has_table_privilege\(\s*'anon', 'public\.profiles_public', 'select'\)/.test(publicViewBlock)
    && /not has_table_privilege\(\s*'authenticated', 'public\.profiles_public', 'select'\)/.test(publicViewBlock),
  'pós profiles_public: aborta se anon tiver select ou authenticated ' +
    'não tiver — hoje a pós exige anon com select',
);

// 5) Foto avatar/capa não é vídeo; Momento tipo/mídia coerente.
// SQL: falou_safe_image_url (avatar/capa/register/snapshot) barra
// video/upload e extensão de vídeo/áudio, não só allowlist geral.
gate(
  /falou_story_photo_ok\(p_url\)/.test(safeImage)
    || (/video/.test(safeImage) && /mp4/.test(safeImage)
      && /falou_media_url_ok\(p_url\)/.test(safeImage)),
  'foto SQL: falou_safe_image_url rejeita vídeo (story_photo_ok ou ' +
    'rejeição explícita video/mp4) — hoje é só falou_media_url_ok, ' +
    'que aceita video/upload .mp4 como avatar/capa',
);
gate(
  /falou_safe_image_url\(p\.avatar_url\)/.test(snapshot),
  'snapshot de Momento usa o gate de foto no avatar',
);
// Cliente comportamental (wireGuard bundle): ou safeImageUrl já
// rejeita vídeo, ou avatar/capa usam gate de foto dedicado e
// nenhum avatar passa por safeImageUrl cru.
let wire = null;
let wireError = '';
{
  const root = new URL('..', import.meta.url).pathname;
  const tmp = mkdtempSync(join(tmpdir(), 'ponte087-'));
  try {
    const entry = join(tmp, 'entry.ts');
    writeFileSync(entry,
      `export * from '${root}src/lib/wireGuard.ts';\n`);
    execFileSync(join(root, 'node_modules/.bin/esbuild'), [
      entry, '--bundle', '--platform=node', '--format=esm',
      '--define:import.meta.env={}', `--outfile=${join(tmp, 'bundle.mjs')}`,
      '--log-level=error',
    ], { cwd: root });
    wire = await import(pathToFileURL(join(tmp, 'bundle.mjs')).href);
  } catch (e) {
    wireError = String(e?.message ?? e);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
const videoAvatar = 'https://res.cloudinary.com/dz6aer3tp/video/upload/v1/fallou/clip.mp4';
const imageMp4 = 'https://res.cloudinary.com/dz6aer3tp/image/upload/v1/fallou/clip.mp4';
const photoJpg = 'https://res.cloudinary.com/dz6aer3tp/image/upload/v1/fallou/foto.jpg';
const voiceMp3 = 'https://res.cloudinary.com/dz6aer3tp/video/upload/v1/fallou/voz.mp3';
const voiceWebm = 'https://res.cloudinary.com/dz6aer3tp/video/upload/v1/fallou/voz.webm';
const videoWebm = 'https://res.cloudinary.com/dz6aer3tp/video/upload/v1/fallou/clip.webm';
const photoGif = 'https://res.cloudinary.com/dz6aer3tp/image/upload/v1/fallou/foto.gif';
gate(
  Boolean(wire)
    && wire.safeStoryPhotoUrl(videoAvatar) === undefined
    && wire.safeStoryPhotoUrl(imageMp4) === undefined
    && wire.safeStoryPhotoUrl(voiceMp3) === undefined
    && wire.safeStoryPhotoUrl(photoGif) === undefined
    && Boolean(wire.safeStoryPhotoUrl(photoJpg)),
  `gate de foto do cliente rejeita vídeo/voz/gif e aceita foto (${wireError || 'bundle ok'})`,
);
// Foto estrita em TODO avatar/capa do cliente (validador77): ou
// safeImageUrl em si é foto estrita (rejeita video/upload, .mp4
// em image/upload, voz e gif; aceita foto), ou existe gate de
// foto dedicado comportamentalmente estrito E nenhum avatar/capa
// de src/ inteiro passa por safeImageUrl geral.
const strictSafeImage = Boolean(wire)
  && wire.safeImageUrl(videoAvatar) === undefined
  && wire.safeImageUrl(imageMp4) === undefined
  && wire.safeImageUrl(voiceMp3) === undefined
  && wire.safeImageUrl(photoGif) === undefined
  && Boolean(wire.safeImageUrl(photoJpg));
const dedicatedPhoto = wire?.safePhotoUrl ?? wire?.safeAvatarUrl ?? null;
const strictDedicatedPhoto = typeof dedicatedPhoto === 'function'
  && dedicatedPhoto(videoAvatar) === undefined
  && dedicatedPhoto(imageMp4) === undefined
  && dedicatedPhoto(voiceMp3) === undefined
  && dedicatedPhoto(photoGif) === undefined
  && Boolean(dedicatedPhoto(photoJpg));
const avatarCoverGeneralGate = srcAll.flatMap(({ file, text }) =>
  text.split('\n')
    .filter((l) => /safeImageUrl\(/.test(l) && /avatar|cover/i.test(l))
    .map((l) => `${file}: ${l.trim().slice(0, 80)}`));
gate(
  strictSafeImage
    || (strictDedicatedPhoto && avatarCoverGeneralGate.length === 0),
  'foto estrita cliente: safeImageUrl rejeita vídeo/voz/gif ou ' +
    'gate de foto dedicado estrito cobre todo avatar/capa de src/ ' +
    `— hoje safeImageUrl aceita video/upload .mp4 e há ` +
    `${avatarCoverGeneralGate.length} usos avatar/capa com ele ` +
    `(${avatarCoverGeneralGate.slice(0, 4).join(' | ')})`,
);
// Momento SQL: image=foto, audio=voz, text=sem mídia (já acima) e
// video=vídeo de verdade (video/upload + extensão/conversão de
// vídeo; foto image/upload e áudio .mp3 disfarçados recusados),
// com frase classificada invalid-media no cliente.
const videoHelper = code.includes('function public.falou_video_url_ok(')
  ? fnBody('falou_video_url_ok') : '';
const mediaOkHelper = code.includes('function public.falou_moment_media_ok(')
  ? fnBody('falou_moment_media_ok') : '';
const videoPhrase = guard.match(
  /'([Vv]ídeo do Momento[^']*)'/,
)?.[1] ?? null;
const videoPhraseKind = videoPhrase
  ? classifyMomentCloudError({ code: '42501', message: videoPhrase }).kind
  : null;
gate(
  // Direto no guard ou via dispatch falou_moment_media_ok com
  // image=foto/video=vídeo/audio=voz/text sem mídia.
  ((/NEW\.media_type = 'video'/.test(guard)
      && /falou_video_url_ok\(NEW\.image_url\)/.test(guard))
    || (/falou_moment_media_ok\(\s*NEW\.media_type, NEW\.image_url\)/.test(guard)
      && /when 'image' then public\.falou_(photo|story_photo)_url_ok\(p_url\)|when 'image' then public\.falou_story_photo_ok\(p_url\)/.test(mediaOkHelper)
      && /when 'video' then public\.falou_video_url_ok\(p_url\)/.test(mediaOkHelper)
      && /when 'audio' then public\.falou_audio_url_ok\(p_url\)/.test(mediaOkHelper)
      && /when 'text' then p_url is null/.test(mediaOkHelper)))
    && /video\\?\/upload/.test(videoHelper) && /mp4/.test(videoHelper)
    && Boolean(videoPhrase)
    && videoPhraseKind === 'invalid-media',
  'Momento video coerente no SQL: media_type=video exige ' +
    'video/upload de vídeo e frase classificada invalid-media — ' +
    `frase=${videoPhrase} classifica=${videoPhraseKind}`,
);
// Momento cliente: tipo manda no gate (image=foto estrita,
// video=vídeo, audio=voz sem fallback p/ imagem, text=sem
// mídia) na criação (db E social), no espelho local e na leitura
// da nuvem — não safeImageUrl geral p/ tudo. Helper de dispatch
// único (safeMomentMediaUrl e afins) vale se a definição dele
// despachar pelos três gates e text virar null.
const createMomentSlice = db.slice(
  db.indexOf('export async function createMomentOnCloud'),
  db.indexOf('export async function findMomentOnCloudMatch'),
);
const socialCreateSlice = social.slice(
  social.indexOf('export async function createMoment('),
  social.indexOf('const STORIES_KEY'),
);
const storedMomentSlice = social.slice(
  social.indexOf('function sanitizeStoredMoment'),
  social.indexOf('export function loadMomentsLocal'),
);
const readMomentSlice = db.slice(
  db.indexOf('function toMomentPost'),
  db.indexOf('/* ---------------- autor do Momento'),
);
const dispatchHelperDef = srcAll
  .map(({ text }) => text)
  .join('\n')
  .match(
    /function safe(?:Moment)?Media(?:Url)?(?:ForType)?\([\s\S]{0,1200}?\n\}/,
  )?.[0] ?? '';
const dispatchHelperOk = /safe(StoryPhoto|Photo|Avatar)Url/.test(dispatchHelperDef)
  && /safeVideoUrl/.test(dispatchHelperDef)
  && /safe(Moment)?AudioUrl/.test(dispatchHelperDef)
  && /(case 'text'|default:)[\s\S]{0,80}?return (null|undefined)/.test(dispatchHelperDef)
  && !/safe(Moment)?AudioUrl\([^)]*\)\s*\?\?/.test(dispatchHelperDef);
function typeDispatchOk(slice) {
  if (!slice) return false;
  if (/safe(Moment)?AudioUrl\([^)]*\)\s*\?\?\s*safe(Image|StoryPhoto|Photo)Url/.test(slice)) {
    return false;
  }
  if (/safe(?:Moment)?Media(?:Url)?(?:ForType)?\s*\(/.test(slice)) {
    return dispatchHelperOk;
  }
  const photoGate = strictSafeImage
    ? /safe(StoryPhoto|Photo|Avatar|Image)Url/
    : /safe(StoryPhoto|Photo|Avatar)Url/;
  return photoGate.test(slice)
    && /safeVideoUrl/.test(slice)
    && /safe(Moment)?AudioUrl/.test(slice)
    && /mediaType === 'video'|mediaType === "video"|'video':|case 'video'/.test(slice)
    && /mediaType === 'audio'|mediaType === "audio"|'audio':|case 'audio'/.test(slice)
    && /mediaType === 'text'|mediaType === "text"|'text':|case 'text'/.test(slice);
}
gate(
  typeDispatchOk(createMomentSlice)
    && typeDispatchOk(socialCreateSlice)
    && typeDispatchOk(storedMomentSlice)
    && typeDispatchOk(readMomentSlice),
  'Momento cliente dispatch por tipo: criação db+social, espelho ' +
    'local e leitura despacham image=foto/video=vídeo/audio=voz ' +
    '(sem fallback safeImageUrl) e text sem mídia — hoje criação/' +
    'espelho/leitura passam por safeImageUrl geral (audio com ' +
    'fallback inclusive), então image+mp4, video+jpg e audio+mp4 ' +
    'nascem/exibem incoerentes e só o servidor recusa',
);
// Gates comportamentais de vídeo/voz do cliente, espelhando o
// SQL: vídeo é video/upload com formato de vídeo (foto/voz
// disfarçadas caem); voz do Momento é video/upload com formato
// de áudio (mp4/jpg caem — DM pode ter gate próprio, Momento não).
gate(
  typeof wire?.safeVideoUrl === 'function'
    && Boolean(wire.safeVideoUrl(videoAvatar))
    && Boolean(wire.safeVideoUrl(videoWebm))
    && wire.safeVideoUrl(photoJpg) === undefined
    && wire.safeVideoUrl(voiceMp3) === undefined
    && wire.safeVideoUrl(imageMp4) === undefined,
  'gate de vídeo do cliente: safeVideoUrl aceita video/upload ' +
    'mp4/webm e rejeita foto/voz/image-upload-mp4 — hoje não ' +
    'existe gate de vídeo no cliente',
);
const momentAudioFn = wire?.safeMomentAudioUrl ?? null;
gate(
  (typeof momentAudioFn === 'function'
      && Boolean(momentAudioFn(voiceMp3))
      && Boolean(momentAudioFn(voiceWebm))
      && momentAudioFn(videoAvatar) === undefined
      && momentAudioFn(photoJpg) === undefined)
    || (typeof wire?.safeAudioUrl === 'function'
      && Boolean(wire.safeAudioUrl(voiceMp3))
      && Boolean(wire.safeAudioUrl(voiceWebm))
      && wire.safeAudioUrl(videoAvatar) === undefined
      && wire.safeAudioUrl(photoJpg) === undefined),
  'gate de voz do Momento no cliente: aceita voz mp3/webm em ' +
    'video/upload e rejeita mp4/foto — hoje safeAudioUrl aceita ' +
    'qualquer video/upload (mp4 de vídeo vira "áudio")',
);

// 6) UI/cliente autor não restaura staff: canSetMomentHidden lê
// hidden_by, recebe hidden, autor só restaura o que ele ocultou
// (hidden_by nulo/dele, conhecido), UID 1 só ele, limitada não
// mexe em autor <= 50 nem desfaz ocultação de 1–3; painel /pn
// bloqueia si mesmo e restaura só via restoreMomentOnCloud.
const canHideSlice = db.slice(
  db.indexOf('async function canSetMomentHidden'),
  db.indexOf('async function setMomentHiddenOnCloud'),
);
gate(
  /hidden: boolean/.test(canHideSlice)
    && /\.select\('uid,hidden_at,hidden_by'\)/.test(canHideSlice)
    && /!hidden && actor === author && hiddenByKnown\s+&& \(row\.hidden_by == null \|\| hiddenBy === author\)/.test(canHideSlice)
    && /if \(author === 1\) return actor === 1;/.test(canHideSlice)
    && /access === 'limited'[\s\S]*?if \(author <= 50\) return false;[\s\S]*?hiddenBy >= 1 && hiddenBy <= 3/.test(canHideSlice)
    && /canSetMomentHidden\(postId, byUid, hidden\)/.test(db),
  'UI autor não restaura staff: canSetMomentHidden(hidden_by) só ' +
    'libera autor no que ele mesmo ocultou, hierarquia no resto',
);
gate(
  /restoreMomentOnCloud\(post\.id, me\.uid\)/.test(adminPanel)
    && /t\.uid === '1' \|\| t\.uid === me\.uid/.test(adminPanel),
  'painel: restaurar só via restoreMomentOnCloud e nunca em si mesmo/UID 1',
);

// 7) Link da 086 com holder-staff igual à 087: sessão gravada em
// perfil de equipe (1–50) NUNCA é solta por link de outro perfil
// — nem com e-mail do holder vazio/igual. A 086 pode ser aplicada
// antes da 087 (frente de sala), então ela não pode reabrir o
// furo que a 087 fechou; a frase é a mesma e já tem causa no auth.
const link086 = fnBody('link_my_auth_id', code086);
const holderStaffGuard = (body) => {
  const guardIdx = body.search(
    /if v_holder_uid between 1 and 50 then\s+raise exception 'Sessão vinculada a perfil de equipe: vínculo precisa de diagnóstico do painel\.'/,
  );
  const releaseIdx = body.indexOf(
    'update public.profiles set auth_id = null where uid = v_holder_uid',
  );
  return guardIdx >= 0 && releaseIdx > guardIdx;
};
gate(
  holderStaffGuard(link) && holderStaffGuard(link086),
  '086 link holder-staff igual 087: holder 1–50 recusa com ' +
    '"Sessão vinculada a perfil de equipe" antes de soltar ' +
    'auth_id — hoje a 086 solta holder staff com e-mail vazio/' +
    'igual, desvinculando equipe sem prova',
);

// 8) Roteiro com a cadeia bloqueada pós-087: a tabela de ordem
// 061–079 não pode seguir executável (começando pela 061 / 086
// "antes da cadeia") depois que a premissa 0 diz que a cadeia não
// roda como cadeia. Exige bloqueio explícito valendo para a
// ordem inteira + roteiro reconciliado novo com aprovação de
// Gabriel, sem instrução contraditória de começar a cadeia.
gate(
  /(cadeia 061–079[^\n]{0,80}BLOQUEAD|BLOQUEAD[^\n]{0,80}cadeia 061–079)/i.test(roteiro)
    && /(NÃO EXECUTAR|não é executável|nenhum passo antigo[^\n]{0,80}executável)/i.test(roteiro)
    && /(tabela de ordem|ordem antiga)/i.test(roteiro)
    && /(roteiro novo[\s\S]{0,80}?reconciliado|reescrita reconciliada)/i.test(roteiro)
    && /(aprovação[^\n]{0,40}Gabriel|reconciliado[^\n]{0,80}aprovado)/i.test(roteiro)
    && !/seguem pendentes como cadeia, na ordem abaixo,\s*\n?\s*começando pela 061/.test(roteiro)
    && !/aplicada ANTES do cliente novo da frente de sala e antes\s*\n?\s*da cadeia/.test(roteiro),
  'roteiro cadeia bloqueada: bloqueio explícito da cadeia ' +
    '061–079 pós-087 valendo p/ a ordem/tabela, só com roteiro ' +
    'reconciliado novo aprovado por Gabriel e sem instrução de ' +
    'começar pela 061/086 antes da cadeia — hoje a premissa 0 ' +
    'bloqueia mas o estado e a tabela seguem mandando rodar',
);

// 9) Nascimento com marker imutável (2 passos): registration_
// complete é recalculado pelo clamp, então limpar foto/pet
// (passo 1: incompleto) e trocar birth_date (passo 2) furava a
// trava que só olhava OLD.registration_complete — no register e
// no update direto. Exige marker persistente gravado quando o
// cadastro completa (ou nascimento gravado imutável, mais
// estrito), marker fora do grant de update do cliente, marker
// que nunca limpa no clamp, backfill de quem já está completo e
// register recusando troca com marker presente.
const birthMarkerCols = [
  'birth_locked_at', 'birth_date_locked_at', 'birth_locked',
  'registration_completed_at', 'ever_complete',
];
const birthMarker = birthMarkerCols.find((c) => code.includes(c)) ?? null;
const birthGravadoImutavel =
  /OLD\.birth_date is not null[\s\S]{0,240}?NEW\.birth_date := OLD\.birth_date/.test(clamp)
  && /prof\.birth_date is not null[\s\S]{0,240}?p_birth_date is distinct from prof\.birth_date[\s\S]{0,160}?data de nascimento não pode ser alterada/.test(register);
gate(
  birthGravadoImutavel
    || (Boolean(birthMarker)
      && new RegExp(`add column if not exists ${birthMarker}\\b`).test(code)
      // Backfill: quem já completou nasce com marker na 087.
      && new RegExp(
        `set ${birthMarker} =[^;]*where[^;]*registration_complete|${birthMarker} = coalesce\\([^)]*registration_complete`,
      ).test(code)
      // Clamp carimba ao completar e nunca limpa o marker.
      && new RegExp(
        `NEW\\.${birthMarker} := (coalesce\\(OLD\\.${birthMarker}|OLD\\.${birthMarker};)`,
      ).test(clamp)
      && new RegExp(
        `OLD\\.${birthMarker} is not null[\\s\\S]{0,240}?NEW\\.birth_date := OLD\\.birth_date`,
      ).test(clamp)
      // Register recusa troca com marker, não só se completo agora.
      && new RegExp(
        `prof\\.${birthMarker} is not null[\\s\\S]{0,240}?p_birth_date is distinct from prof\\.birth_date[\\s\\S]{0,160}?data de nascimento não pode ser alterada`,
      ).test(register)
      // Cliente não grava/limpa o marker por update direto.
      && !new RegExp(`\\b${birthMarker}\\b`).test(profilesUpdateGrant)),
  'birth marker imutável 2 passos: marker persistente ao ' +
    'completar (backfill + clamp carimba/nunca limpa + register ' +
    'recusa + fora do update do cliente) ou nascimento gravado ' +
    'imutável — hoje a trava é só OLD.registration_complete, ' +
    'recalculável limpando um campo obrigatório',
);

// 10) Squat de p_requested_uid só Auth pré-aplicação (Lago):
// pedido livre já chamado da sequência só é honrado para conta
// Auth criada ANTES da aplicação da 087 (corte persistido na
// aplicação ou corte fixo anterior a ela); Auth novo pós-087
// pedindo UID livre antigo NÃO ocupa o número — aloca da
// sequência (e o cliente adota o alocado, já conferido acima).
const squatCutoffPersistido =
  /(087_applied_at|applied_at_087|ponte_087_aplicada_em|bridge_087_state)/.test(code)
  && /insert into public\.\w*(087|applied|aplicada)\w*[^;]*now\(\)[^;]*on conflict[^;]*do nothing/i.test(code);
const squatCutoffFixo =
  /v_auth_created_at\s*(<|<=)\s*(timestamptz\s*)?'20\d\d-\d\d-\d\d/.test(register);
gate(
  (squatCutoffPersistido || squatCutoffFixo)
    && /v_auth_created_at is not null[\s\S]{0,400}?v_uid := p_requested_uid/.test(register)
    && /if v_uid is null then[\s\S]{0,1200}?v_uid := nextval\('public\.user_uid_seq'\)/.test(register),
  'squat requested só Auth pré-aplicação/Lago: honrar ' +
    'p_requested_uid livre exige v_auth_created_at anterior ao ' +
    'corte da aplicação da 087 (persistido ou fixo), senão ' +
    'aloca da sequência — hoje qualquer Auth novo ocupa UID ' +
    'livre já chamado (inclusive o 100000 do Lago) para sempre',
);

// 11) hidden_by do dono = 1: quem oculta é o ator verificado
// (dono pelo e-mail confirmado = 1, staff = seu UID), não o
// perfil comum que por acaso está vinculado à sessão do dono —
// senão hidden_by nasce comum e staff limitada desfaz moderação
// do dono. Vale na RPC e no guard de update direto; autor comum
// ocultando o próprio segue hidden_by = autor.
gate(
  /v_actor := coalesce\(public\.falou_verified_actor_uid\(50\), v_me\);[\s\S]{0,400}?hidden_by = coalesce\(v_actor, 1\)/.test(setHidden)
    || /hidden_by = coalesce\(v_staff, v_me\)/.test(setHidden)
    || /hidden_by = case when public\.falou_is_verified_owner\(\) then 1/.test(setHidden)
    || (/v_staff := 1/.test(setHidden)
      && /hidden_by = coalesce\(v_staff, v_me/.test(setHidden)),
  'hidden_by dono na RPC: ator verificado (v_staff/dono=1) ' +
    'manda sobre v_me — hoje coalesce(v_me, v_staff, 1) grava o ' +
    'perfil comum vinculado à sessão do dono como quem ocultou',
);
gate(
  /NEW\.hidden_by := coalesce\(\s*public\.falou_verified_actor_uid\(50\),\s*public\.falou_my_uid\(\)/.test(guard)
    || /NEW\.hidden_by := case when public\.falou_is_verified_owner\(\) then 1/.test(guard),
  'hidden_by dono no guard: verified_actor (dono=1) antes de ' +
    'my_uid — hoje coalesce(my_uid, verified_actor, ...) grava ' +
    'o perfil comum da sessão do dono e a limitada desfaz',
);

/* ---------- classificação: frases exatas do SQL ---------- */
// Cada frase que register/rollback emitem precisa cair na causa
// certa na tela — genérico de sessão manda sair/entrar em loop
// por dado corrigível, e frase de ocupado não pode virar
// "e-mail diferente". Divergências são coletadas e reportadas
// todas de uma vez (não enfraquecer para passar).
const exactRegistrationPhrases = [
  ['Sessão verificada necessária: entre na sua conta para se cadastrar.', /sessão ainda não está verificada/],
  ['Sessão sem e-mail real: cadastro recusado.', /e-mail confirmado/],
  ['Sessão e e-mail apontam para perfis diferentes: vínculo precisa de diagnóstico do painel.', /diferente do e-mail da sessão/],
  ['Este e-mail já está vinculado a outra sessão.', /diferente do e-mail da sessão/],
  ['E-mail da sessão não confere com o perfil.', /diferente do e-mail da sessão/],
  ['O UID 1 só é do dono confirmado.', /reservado/],
  ['A conta do dono só grava como UID 1: perfil comum do dono precisa de diagnóstico do painel, nada foi criado.', /reservado/],
  ['E-mail da sessão não confirmado.', /e-mail confirmado/],
  ['UID de equipe não nasce pelo cadastro: staff novo é impossível por aqui.', /reservado/],
  ['Nome precisa de pelo menos 2 letras.', /pelo menos 2 letras/],
  ['Esse nome é reservado ao Fallou Oficial.', /reservado ao Fallou Oficial/],
  ['O Fallou é só para maiores de 18 anos.', /maiores de 18 anos/],
  ['Gênero inválido.', /gênero válido/],
  ['País inválido: escolha um país da lista.', /País inválido/],
  ['Foto inválida: envie a foto pelo aplicativo.', /Foto inválida/],
  ['Pet inválido.', /Pet inválido/],
  ['Versão dos termos inválida: aceite os termos atuais.', /termos atuais/],
  ['Idioma inválido.', /Idioma inválido/],
  ['Vibe inválida.', /Vibe inválida/],
  ['Interesses demais ou longos demais.', /Interesses demais/],
  ['O gênero é escolhido no cadastro e não pode ser alterado.', /gênero já foi escolhido/],
  ['A data de nascimento não pode ser alterada depois do cadastro.', /data de nascimento já foi registrada/],
  ['O UID 1 já existe ligado a outro e-mail: nada foi criado como usuário comum; diagnóstico do painel.', /já está ocupado/],
  ['Cadastro concorrente: tente de novo, nenhum dado foi apagado.', /concorrente|tente de novo/],
  ['Conta já cadastrada nesta sessão: reabra o aplicativo para entrar.', /já cadastrada|reabra/],
  ['Cadastro temporariamente indisponível no servidor (ponte 087 revertida). Nenhum dado foi apagado; tente de novo mais tarde.', /temporariamente indisponível|tente de novo mais tarde/],
];
const registrationMismatches = [];
for (const [phrase, expected] of exactRegistrationPhrases) {
  assert.ok(sql.includes(phrase) || rollback.includes(phrase),
    `frase exata existe no SQL/rollback: ${phrase}`);
  const shown = classifyRegistrationSyncError(phrase, '42501');
  if (!shown || !expected.test(shown) || /sem conexão|Confira a internet/i.test(shown)) {
    registrationMismatches.push(`"${phrase}" => ${shown}`);
  }
}
// (assert final junto com link/Momentos, para reportar tudo)
// Link: frases exatas têm causa própria no auth (não o genérico).
const exactLinkPatterns = [
  ['E-mail da sessão não confirmado.', /não confirmado\/i/],
  ['E-mail da sessão não confere com o perfil.', /não confere com o perfil\/i/],
  ['Sessão já vinculada a outro perfil.', /já vinculada a outro perfil/],
  ['Vínculo de sessão não gravou no perfil.', /vínculo de sessão não gravou/],
  ['Sessão verificada necessária.', /sessão verificada necessária/],
  ['Sessão sem e-mail.', /sessão sem e-mail/],
  ['Perfil não encontrado.', /perfil não encontrado\/i/],
  ['Sessão vinculada a perfil de equipe: vínculo precisa de diagnóstico do painel.', /vinculada a perfil de equipe/],
  ['Vínculo de sessão temporariamente indisponível no servidor (ponte 087 revertida). Nenhum dado foi apagado.', /temporariamente indisponível/],
];
const linkMismatches = [];
for (const [phrase, pattern] of exactLinkPatterns) {
  assert.ok(sql.includes(phrase) || rollback.includes(phrase),
    `frase exata do link existe no SQL/rollback: ${phrase}`);
  if (!pattern.test(auth)) {
    linkMismatches.push(`"${phrase}" sem causa própria no auth (cai no genérico link-failed)`);
  }
}
// (assert final junto com register/Momentos)
// Momentos: frases exatas do guard caem na causa certa da fila.
const exactMomentPhrases = [
  ['kind inválido.', 'server-rule'],
  ['media_type inválido.', 'invalid-media'],
  ['UID inválido.', 'invalid-uid'],
  ['Post do dono exige a sessão verificada do dono.', 'rls-session'],
  ['Só o autor vinculado com cadastro completo (ou staff verificada) publica Momento.', 'rls-session'],
  ['Perfil do autor não encontrado.', 'server-rule'],
  ['Momento com mídia exige a mídia.', 'invalid-media'],
  ['Story é só foto.', 'invalid-media'],
  ['Story expirado: o prazo da intenção já passou.', 'server-rule'],
  ['Foto do Momento inválida: vídeo/voz usa o tipo próprio.', 'invalid-media'],
  ['Vídeo do Momento inválido: URL de mídia de vídeo é Cloudinary video/upload com extensão de vídeo.', 'invalid-media'],
  ['Áudio do Momento inválido: voz é Cloudinary video/upload com extensão de áudio.', 'invalid-media'],
  ['URL de mídia não permitida.', 'invalid-media'],
];
const momentMismatches = [];
for (const [phrase, kind] of exactMomentPhrases) {
  assert.ok(sql.includes(phrase), `frase exata do guard existe no SQL: ${phrase}`);
  const failure = classifyMomentCloudError({ code: '42501', message: phrase });
  if (failure.kind !== kind) {
    momentMismatches.push(`"${phrase}" => ${failure.kind} (esperado ${kind})`);
  }
  assert.equal(isPermanentMomentFailureKind(failure.kind) ||
    failure.kind === 'rls-session', true,
  `frase do guard não vira retry de rede: ${phrase}`);
}
// As mesmas frases de mídia sob check constraint (23514) também
// são invalid-media, não server-rule genérico de formato.
for (const phrase of [
  'Momento com mídia exige a mídia.',
  'Vídeo do Momento inválido: URL de mídia de vídeo é Cloudinary video/upload com extensão de vídeo.',
  'Foto do Momento inválida: vídeo/voz usa o tipo próprio.',
  'Áudio do Momento inválido: voz é Cloudinary video/upload com extensão de áudio.',
  'URL de mídia não permitida.',
  'Story é só foto.',
]) {
  const failure = classifyMomentCloudError({ code: '23514', message: phrase });
  if (failure.kind !== 'invalid-media') {
    momentMismatches.push(
      `"${phrase}" (23514) => ${failure.kind} (esperado invalid-media)`);
  }
}
assert.deepEqual(
  {
    gatesFinais: finalGateMismatches,
    register: registrationMismatches,
    link: linkMismatches,
    momentos: momentMismatches,
  },
  { gatesFinais: [], register: [], link: [], momentos: [] },
  'gates finais (staff próprio, column grants, actor 1, ' +
    'profiles_public, foto estrita/dispatch tipo, UI autor, ' +
    '086 holder-staff, roteiro bloqueado, birth marker, squat ' +
    'pré-aplicação, hidden_by dono) e frases exatas ' +
    '(register/rollback, link, guard de Momentos) na causa certa ' +
    '— divergência aqui é desencontro real cliente x SQL, não ' +
    'enfraquecer o teste para passar',
);

/* ---------- reconciliação dump real 18:04-18:14 (v3->v4) ---------- */
// Assinaturas legadas exatas aceitas, drop explícito, função única.
assert.match(code, /'profile_uid_collision', 'p_uid bigint'/);
assert.match(code, /'admin_set_moment_hidden',\s+'p_moment_id uuid, p_hidden boolean, p_reason text'/);
assert.match(code, /'delete_own_moment', 'p_moment_id uuid'/);
assert.match(code, /'delete_own_moment_comment', 'p_comment_id uuid'/);
assert.match(code, /drop function if exists\s+public\.profile_uid_collision\(bigint\);/);
assert.match(code, /p\.proname = 'admin_set_moment_hidden'[\s\S]*?'p_moment_id uuid, p_hidden boolean, p_reason text',\s+'p_post_id uuid, p_hidden boolean, p_reason text'\)[\s\S]*?execute 'drop function ' \|\| r\.sig;/);
assert.match(code, /p\.proname = 'delete_own_moment'[\s\S]*?'p_moment_id uuid', 'p_post_id uuid'\)[\s\S]*?execute 'drop function ' \|\| r\.sig;/);
assert.match(sqlFlat, /função única sem overload\/oráculo/);
assert.doesNotMatch(code, /admin_set_moment_hidden\(p_post_id uuid, p_hidden boolean\)/,
  'overload de 2 args não é aceito nem criado');
// Inventário fail-closed + my_cloud_profile função, não relação.
assert.match(code, /Inventário 087: função sobre o escopo fora da allowlist/);
assert.match(code, /Inventário 087: view sobre o escopo fora da allowlist/);
assert.match(code, /my_cloud_profile/);
assert.match(code, /c\.relname = 'my_cloud_profile'/);
assert.match(code, /dependente/i);
// profiles_public gravável revogada e recriada só leitura.
assert.match(code, /revoke all on public\.profiles_public/);
assert.match(code, /profiles_public continua gravável após a 087/);
assert.match(code, /grant select on public\.profiles_public to authenticated;/);
// Triggers legados dropados, sem duplicar guard/clamp.
assert.match(code, /Trigger legado duplicado sobreviveu à 087/);
assert.doesNotMatch(code, /create trigger falou_protect_moment_insert/);
assert.doesNotMatch(code, /create trigger falou_protect_moment_post/);
// Cliente: real primeiro, fallback PGRST202 só mesma função,
// colisão só canônica sem oráculo, UID alocado validado.
assert.match(db, /MOMENT_COLUMNS_REAL/);
assert.ok(db.indexOf('MOMENT_COLUMNS_REAL') < db.indexOf('MOMENT_COLUMNS_PRE087'),
  'Momentos: variante real body/image_url antes da legada');
assert.match(db, /rpcSignatureMissing/);
assert.match(db, /PGRST202/);
assert.match(db, /p_moment_id/);
assert.doesNotMatch(db, /'set_moment_hidden'|'hide_moment'|'restore_moment'|'delete_moment'/,
  'sem alias de função desconhecido no cliente');
assert.match(db, /profile_uid_collision/);
assert.doesNotMatch(db, /rpc\('profile_uid_collision', \{ p_uid: [^}]*\}\)/,
  'colisão legada de 1 arg (oráculo) nunca chamada');
assert.match(db, />= 100000|>=100000/);
// Roteiro v6: dump fresco, backup a refazer, aprovação registrada.
assert.match(roteiro, /087 v6|versão v6/);
assert.match(roteiro, /gate de conferência da \*\*v3 ficou vermelho\*\*/);
assert.match(roteiro, /Backup lógico bloqueante sem Pro — REFAZER para a/);
assert.match(roteiro, /aprovação da v4 \*\*não\*\* cobre a v5/);
assert.match(roteiro, /backup lógico/i);
assert.match(roteiro, /last_value, is_called|last_value.*is_called/);
assert.match(roteiro, /858/);
assert.match(roteiro, /profiles_public/);
// Simulação PGlite existe e cobre os dois estados.
const sim = read('tests/ponte-087-simulacao-postgres.mjs');
assert.match(sim, /body.*image_url|image_url.*body/);
assert.match(sim, /media_url.*caption|caption.*media_url/);
assert.match(sim, /100000/);
assert.match(sim, /rollback/i);

/* ---------- v4: gate vermelho da v3 reconciliado ---------- */
// Header honesto: backup a refazer, v3 vermelha, aprovação nova.
assert.match(sqlFlat, /gate de conferência da v3 ficou VERMELHO/);
assert.match(sqlFlat, /BACKUP: o backup verde anterior à v4 NÃO cobre/);
assert.match(sqlFlat, /a da v3 NÃO cobre a v4/);
assert.match(sqlFlat, /aprovação da v5 NÃO cobre a v6, a da v4 NÃO cobre a v5/);
assert.match(sqlFlat, /Gabriel aprovou dump \+ backup \+ publicar/);
assert.match(rollback, /087 v6/);
// next_user_uid invoker só corpo exato; divergente aborta.
assert.match(code, /p\.proname = 'next_user_uid'[\s\S]*?select nextval\(''public\.user_uid_seq''\)/);
assert.match(code, /next_user_uid não ficou security definer de corpo exato/);
// Legadas exatas pré+pós, destino de execute fechado.
for (const nome of ['falou_account_link_state', 'falou_frame_allowed',
  'falou_promotion_panel_guard', 'falou_session_owner_uid',
  'falou_session_uid', 'delete_my_account']) {
  assert.ok(code.split(nome).length >= 4,
    `legada ${nome} na pré, no destino e na pós-condição`);
}
assert.match(code, /Legada do snapshot divergente da 087 v6/);
assert.match(code, /Legada divergente após a 087 v6/);
assert.match(code, /Execute de legada fora do destino fechado após a 087 v6/);
assert.match(code, /'falou_frame_allowed',\s+'p_uid bigint, p_frame text, p_pet_id text'/);
assert.doesNotMatch(code, /falou_frame_allowed\([^)]*p_extra/,
  'frame_allowed de 5 args não é aceito nem criado');
assert.match(code, /falou_promotion_panel_guard fora de uid_promotions/);
// frame_allowed fechado p/ todos; mérito via wrapper self-only.
assert.match(code, /falou_frame_allowed_self/);
assert.match(code, /p_uid = public\.falou_my_uid\(\)/);
assert.match(code, /'public\.falou_frame_allowed\(bigint,text,text\)',\s+'public\.falou_frame_allowed\(bigint,text,text,bigint\)',\s+'public\.falou_frame_allowed\(bigint,text,integer\)',\s+'public\.falou_frame_allowed\(bigint,text,integer,integer\)'/);
assert.match(code, /execute 'revoke all on function ' \|\| v_sig\s+\|\| ' from public, anon, authenticated'/);
// delete_my_account: revoke public/anon, grant authenticated.
assert.match(code, /revoke all on function public\.delete_my_account\(bigint\) '[\s\S]*?from public, anon/);
assert.match(code, /grant execute on function '[\s\S]*?public\.delete_my_account\(bigint\) to authenticated/);
// Clamp: isenção estreita proname exato/profiles/dono conhecido.
assert.match(sqlFlat, /Isenção ESTREITA v4: só o clamp exato falou_clamp_profile/);
assert.match(code, /not \(p\.proname = 'falou_clamp_profile'\s+and c\.relname = 'profiles'/);
// Cliente: delete_my_account exige data===true e classifica
// 42501/permission denied/PGRST202 sem apagar local em falha.
const account = read('src/lib/account.ts');
assert.match(account, /const \{ data, error \} = await sb\.rpc\('delete_my_account'/);
assert.match(account, /if \(data !== true\)/);
assert.match(account, /permission denied/i);
assert.match(account, /42501/);
assert.match(account, /PGRST202/);
assert.ok(account.indexOf('data !== true') <
  account.indexOf('wipeLocalAccountData(uid);\n  return { ok: true, cloud: \'deleted\' }'),
  'wipe local só depois do data===true');
// Comentários obsoletos de next_user_uid atualizados.
assert.doesNotMatch(auth, /aloca via rpc\s+\*\s+next_user_uid/);
assert.match(auth, /next_user_uid vira/);
// Simulação cobre snapshot v4 juntas/isoladas e abortos novos.
assert.match(sim, /SNAPSHOT_V4/);
assert.match(sim, /clamp não-clamp citando coins/);
assert.match(sim, /next_user_uid invoker corpo divergente/);
assert.match(sim, /frame_allowed 4 args divergente/);
assert.match(sim, /delete_my_account overload divergente/);

/* ---------- v5: fingerprint fresco 2026-12-19 ---------- */
// Header honesto: v4 abortaria, colunas sem nome = gate, backup novo.
assert.match(sqlFlat, /FINGERPRINT FRESCO 2026-12-19/);
assert.match(sqlFlat, /a v4 abortaria limpa na pré-condição legada/);
assert.match(sqlFlat, /NOMES\/TIPOS das extras NÃO fornecidos/);
assert.match(sqlFlat, /backup verde anterior à v4 NÃO cobre mais o estado/);
// Frame integer exato pré+inventário+pós, secdef livre só nele.
assert.ok(code.split("'p_uid bigint, p_frame text, p_level integer'").length >= 4,
  'frame integer 3 args na pré, no inventário e na pós');
assert.match(code, /'boolean', null\)/);
assert.match(code, /ok\.secdef is null or ok\.secdef = p\.prosecdef/);
assert.doesNotMatch(code, /p_level text|p_xp text/,
  'frame tipo errado não é aceito nem criado');
assert.ok(code.split("'p_xp bigint', 'boolean', true").length >= 3,
  'frame text+bigint secdef v6 na pré e na pós');
assert.ok(code.split("|| 'p_xp bigint')").length >= 3,
  'frame/wrapper text+bigint v6 no inventário');
// Inventário de colunas aborta listando nome/tipo.
assert.match(code, /Inventário 087 v6: coluna desconhecida nas tabelas de Momentos/);
assert.match(code, /\('moment_likes', 'reaction'\)/);
assert.match(code, /\('story_views', 'viewed_at'\)/);
// Pós-condição: link só authenticated, next sem public, sequência
// sem anon/authenticated/public em usage/select/update.
assert.match(code, /link_my_auth_id fora do destino fechado após a 087 v6/);
assert.match(code, /has_function_privilege\(\s+'public', 'public\.next_user_uid\(\)', 'execute'\)/);
assert.match(code, /has_sequence_privilege\(\s+'public', 'public\.user_uid_seq', 'update'\)/);
assert.match(code, /has_sequence_privilege\(\s+'anon', 'public\.user_uid_seq', 'select'\)/);
// Simulação cobre fresco v5 + abortos novos.
assert.match(sim, /FRESH_V5/);
assert.match(sim, /frame_allowed integer 5 args divergente/);
assert.match(sim, /frame_allowed p_xp text divergente/);
assert.match(sim, /coluna desconhecida em moment_comments/);
assert.match(sim, /contagens frescas 15\/13\/6\/6 sem nome abortam/);

/* ---------- v6: dump fresco 2026-12-19 12:30–12:38 UTC ---------- */
assert.match(sqlFlat, /DUMP FRESCO v6 2026-12-19 12:30–12:38 UTC/);
assert.match(sqlFlat, /moments_posts 14/);
assert.match(sqlFlat, /moment_comments 6/);
assert.match(sqlFlat, /Policies do escopo 13/);
assert.match(sqlFlat, /tabela 162, coluna 1738/);
assert.match(sqlFlat, /Triggers 14/);
assert.match(sqlFlat, /Realtime 13 tabelas COM profiles/);
assert.match(sqlFlat, /display_name NOT NULL default 'Convidado'/);
assert.match(sqlFlat, /body NOT NULL sem default/);
assert.match(code, /select nextval\(''user_uid_seq''\)/);
assert.match(code, /Chamador de falou_frame_allowed fora do conhecido na 087 v6/);
assert.match(code, /falou_clean_tags divergente da 087 v6/);
assert.match(code, /grant select \(post_id, uid, created_at\)\s+on public\.moment_likes to authenticated/);
assert.match(code, /grant insert \(post_id, uid\)\s+on public\.story_views to authenticated/);
assert.doesNotMatch(code, /grant select, insert, delete on public\.moment_likes/);
assert.doesNotMatch(code, /grant select, insert on public\.story_views/);
// Cliente: comentários com select explícito, sem select('*').
assert.match(db, /from\('moment_comments'\)\s+\.select\('id,post_id,uid,display_name,body,created_at'\)/);
assert.doesNotMatch(db, /from\('moment_comments'\)[\s\S]{0,200}\.select\('\*'\)/);
const exportData = read('src/lib/exportData.ts');
assert.match(exportData, /moment_comments', columns: 'id,post_id,uid,display_name,body,created_at'/);
assert.match(exportData, /moment_likes', columns: 'post_id,uid,created_at'/);
// Simulação cobre fresco v6 exato + abortos v6.
assert.match(sim, /FRESH_V6/);
assert.match(sim, /fresco v6: estado exato do dump/);
assert.match(sim, /frame text\/bigint invoker divergente/);
assert.match(sim, /chamador de frame desconhecido/);
assert.match(sim, /moment_likes\.id NOT NULL sem default/);
assert.match(sim, /story_views\.viewed_at NOT NULL sem default/);
assert.match(roteiro, /Dump fresco v6/);
assert.match(roteiro, /grants tabela 162\/coluna 1738/);

console.log('ponte-087-reconcilia-perfil-momentos ok');

-- Fallou — migração 086 (PONTE pré-cadeia: ID numérico da sala,
-- inclusive a do UID 1 pelo próprio dono + vínculo sem retorno cego)
-- NÃO APLICADA. Aguardando conferência read-only em produção e
-- aprovação expressa de Gabriel. Não aplicar junto com o rollback.
--
-- Por que esta ponte existe (relato Gabriel, 2026-12-18):
-- a sala dele aparece na Festa com código antigo de letras+números
-- e o painel, ao selecionar o UID 1, só habilitava "Desbanir a
-- sala" (trava do cliente). No servidor pré-cadeia (até 060 +
-- 080/082/083, cadeia 061–079 pendente) o admin_new_room_code
-- vigente ainda é o da 033: gera letras+números, atualiza só
-- rooms.code (profiles.room_code divergia) e aceita UID 1–3 pela
-- sessão transitória (falou_my_uid), sem legacy_code. Banir/
-- desbanir sala (074) ainda não existem: o botão era fantasma.
-- Liberar o botão sem esta ponte geraria outro código com letras
-- e quebraria o vínculo rooms.code x profiles.room_code.
--
-- O que esta ponte faz — e só isso:
--   1. rooms.legacy_code (+ índice único parcial + trigger que
--      protege a coluna de escrita direta do dono), sem depender
--      das colunas banned_* da 074 existirem ou não.
--   2. admin_new_room_code (mesma assinatura) gera ID numérico de
--      6 dígitos conferindo rooms.code, profiles.room_code,
--      rooms.legacy_code e o estado chaveado por código; atualiza
--      a MESMA linha da sala (id/configuração/privacidade/senha
--      preservados), guarda o código antigo com letras em
--      legacy_code (resets seguintes preservam esse legacy),
--      migra o estado por código (senha/passes/tentativas,
--      convites, sacos vivos) e sincroniza profiles.room_code,
--      tudo numa transação com pós-condição relida.
--   3. Matriz de autorização (sessão verificada sempre):
--      alvo UID 1 só o próprio UID 1 com dono confirmado
--      (falou_is_verified_owner); alvo UID 2/3 só o UID 1; alvo
--      comum UID 1–3. Sem sessão verificada recusa — a sessão
--      transitória (falou_my_uid) não basta mais para isto.
--   4. Sala do UID 1 inexistente: recria PRIVADA (fail-closed),
--      com ID numérico e legacy = código antigo alfanumérico de
--      profiles.room_code, se houver. Alvo sem sala fora do
--      UID 1: erro honesto, nunca cria sala alheia.
--   5. admin_delete_room com a mesma hierarquia (alvo 1 ninguém;
--      alvo 2/3 só UID 1; comum UID 1–3), limpando o estado por
--      código e profiles.room_code — apagar apaga; o ID NÃO fica
--      vinculado à conta (texto do painel diz isso).
--   6. link_my_auth_id sem o retorno antecipado cego da 082:
--      auth_id já igual a esta sessão NÃO devolve sucesso sem
--      conferir o e-mail (era um caminho para "vinculado" com
--      e-mail divergente e token de voz recusando depois).
--      As demais regras da 082 ficam idênticas, INCLUSIVE a
--      proteção holder-staff da 087: sessão gravada em perfil de
--      equipe (holder UID 1–50) nunca é solta por link de outro
--      perfil, nem com e-mail vazio no holder. Por isso a ordem
--      canônica 087→086 não regride o vínculo: esta ponte troca o
--      link pela mesma semântica protegida e não toca register/
--      clamp/grants/policies de profiles nem o estado da 087.
--
-- O que ela NÃO faz: não cria banimento de sala (074), não mexe
-- em policy de leitura (063/064), não converte sala nenhuma
-- sozinha (reset é ação do painel, sala por sala), não apaga
-- dado e não substitui a cadeia 061–079 — 063/066/074 no repo já
-- foram corrigidas para não regredir esta ponte quando rodarem
-- (legacy pode existir antes da 063; ver roteiro 061–079).
--
-- Sequência exata (nesta ordem, sem pular):
--   1. Conferência READ-ONLY em produção: definição vigente de
--      admin_new_room_code/admin_delete_room/link_my_auth_id,
--      existência de rooms.legacy_code e das colunas banned_*,
--      sala e profiles.room_code do UID 1, estado das migrações
--      (até 060 + 080/082/083; 085 é o piso de UID, independente
--      desta ponte — pode vir antes ou depois dela).
--   2. Aplicar esta ponte 086, só com aprovação de Gabriel.
--   3. Só depois publicar o cliente/API novos (painel com a
--      matriz, preflight de vínculo e token com reparo): cliente
--      novo antes da ponte mantém o reset do UID 1 desabilitado
--      com explicação, porque o servidor antigo geraria letras.
--   4. Gabriel (UID 1, sessão Google confirmada) reseta o ID da
--      própria sala no painel e confere: ID novo só números,
--      código antigo continua achando a sala, voz entra.
--   5. Cadeia 061–079 pós-087 BLOQUEADA/histórica até reescrita
--      reconciliada (a 061 criaria overload de register_profile
--      sobre a da 087); nenhum passo antigo do roteiro é
--      executável depois da 087. Ordem canônica: 087 primeiro
--      (perfil/Momentos), esta 086 depois, em janela separada.
--
-- Idempotente e transacional. Rollback:
-- 086_ponte_id_sala_numerico_uid1_rollback.sql — fail-closed:
-- nunca volta a gerar letras, nunca apaga legacy_code com dado;
-- o reset do UID 1 volta a ser recusado e o de usuários comuns
-- continua numérico com o estado migrado.

begin;
set local check_function_bodies = off;

-- Pré-condições: base pré-cadeia presente. Se algo faltar, parar
-- e investigar em vez de aplicar pela metade.
do $$
declare
  v_dup boolean;
begin
  if to_regclass('public.rooms') is null
     or to_regclass('public.profiles') is null then
    raise exception '086 exige public.rooms e public.profiles.';
  end if;
  if to_regprocedure('public.falou_verified_actor_uid(bigint)') is null
     or to_regprocedure('public.falou_is_verified_owner()') is null
     or to_regprocedure('public.falou_confirmed_auth_email()') is null then
    raise exception '086 exige falou_verified_actor_uid/falou_is_verified_owner/falou_confirmed_auth_email (025/038) antes.';
  end if;
  -- Ordem canonica 087 -> 086: sem o estado da ponte 087, parar.
  -- Rodar sobre a base pre-087 deixaria ator 2/3 mais fraco.
  if to_regclass('public.falou_bridge_087_state') is null then
    raise exception '086 exige a ponte 087 aplicada antes (falou_bridge_087_state ausente). Nada foi feito.';
  end if;
  -- Overload legado das RPCs trocadas geraria ambiguidade no
  -- PostgREST: mais de uma assinatura = parar e investigar.
  if exists (
    select 1 from pg_proc pr
      join pg_namespace n on n.oid = pr.pronamespace
     where n.nspname = 'public'
       and pr.proname in ('admin_new_room_code', 'admin_delete_room',
                          'link_my_auth_id', 'admin_room_state')
     group by pr.proname having count(*) > 1
  ) then
    raise exception 'Overload legado em RPC da sala/vinculo: investigar antes da ponte 086.';
  end if;
  -- Duplicados antes dos índices únicos: parar e investigar em
  -- vez de a criação do índice falhar sem dizer onde.
  if exists (
    select 1 from public.profiles
     where room_code is not null
     group by room_code having count(*) > 1
  ) then
    raise exception 'Existem profiles.room_code duplicados: investigar antes da ponte 086.';
  end if;
  -- Dinâmico: legacy_code pode ainda não existir neste ponto.
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'rooms'
       and column_name = 'legacy_code'
  ) then
    execute $dup$
      select exists (
        select 1 from public.rooms
         where legacy_code is not null
         group by legacy_code having count(*) > 1
      )
    $dup$ into v_dup;
    if v_dup then
      raise exception 'Existem rooms.legacy_code duplicados: investigar antes da ponte 086.';
    end if;
  end if;
end;
$$;

-- profiles.room_code (037) garantido aqui também: a ponte não
-- pode depender de a 037 ter entrado para sincronizar o ID.
alter table public.profiles
  add column if not exists room_code text;
create unique index if not exists profiles_room_code_key
  on public.profiles (room_code) where room_code is not null;

-- Código antigo (letras+números) continua achando a sala na
-- transição. Nasce aqui, antes da 063/074 — as duas já sabem
-- resolver legacy_code (código atual primeiro, legacy depois).
alter table public.rooms
  add column if not exists legacy_code text;
create unique index if not exists rooms_legacy_code_key
  on public.rooms (legacy_code) where legacy_code is not null;

-- legacy_code só muda pelo painel (RPC SECURITY DEFINER, cujo
-- current_user é o dono da função) ou SQL Editor/service_role.
-- Trigger PRÓPRIO (não o falou_protect_room_moderation da 074):
-- vale antes e depois das colunas banned_* existirem, e a 074
-- não apaga esta proteção ao redefinir a dela. INSERT direto do
-- dono nasce sem legacy; UPDATE direto restaura o valor antigo
-- (não forja nem apaga o código antigo pela API).
-- Anti-squat INSERT+UPDATE via helper security definer; INSERT aceita legacy só igual ao profiles.room_code do dono.
create or replace function public.falou_room_legacy_taken(p_code text, p_owner bigint)
returns boolean language sql security definer set search_path = public as $$
  select exists (select 1 from public.rooms r where r.owner_uid <> p_owner
    and r.legacy_code is not null
    and upper(trim(r.legacy_code)) = upper(trim(coalesce(p_code,''))));
$$;
revoke all on function public.falou_room_legacy_taken(text,bigint) from public, anon, authenticated;

-- SECURITY DEFINER obrigatorio: trigger invoker chamando helper
-- revogado e lendo profiles.room_code sem grant quebraria TODO
-- insert/update direto do cliente com permission denied. Como
-- secdef muda current_user para o dono, o bypass NAO pode ser
-- current_user: e session_user de manutencao (SQL Editor) ou a
-- flag local que so a impl do reset liga (cliente REST nao seta
-- GUC arbitrario). Escrita direta: anti-squat + legacy restaurado.
create or replace function public.falou_protect_room_legacy_code()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_profile_code text;
begin
  if session_user in ('postgres', 'service_role', 'supabase_admin')
     or coalesce(current_setting('fallou.room_code_reset', true), '') = 'on'
  then return NEW; end if;
  if public.falou_room_legacy_taken(NEW.code, NEW.owner_uid) then
    raise exception 'Este ID de sala esta aposentado (codigo antigo de outra sala).' using errcode='42501';
  end if;
  if TG_OP = 'INSERT' then
    select upper(trim(coalesce(room_code,''))) into v_profile_code
      from public.profiles where uid = NEW.owner_uid;
    if NEW.legacy_code is null
       or upper(trim(NEW.legacy_code)) <> v_profile_code
       or public.falou_room_legacy_taken(NEW.legacy_code, NEW.owner_uid) then
      NEW.legacy_code := null;
    else
      NEW.legacy_code := upper(trim(NEW.legacy_code));
    end if;
  else
    NEW.legacy_code := OLD.legacy_code;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_room_legacy_code on public.rooms;
create trigger falou_protect_room_legacy_code
  before insert or update on public.rooms
  for each row execute function public.falou_protect_room_legacy_code();
revoke all on function public.falou_protect_room_legacy_code()
  from public, anon, authenticated;

-- Gerador do ID numérico (6 dígitos, sorteado: sala privada não
-- vira adivinhável em sequência). Confere rooms.code,
-- profiles.room_code, rooms.legacy_code e o estado chaveado por
-- código que já existir — código novo nunca nasce colidindo com
-- senha/passe/convite/saco órfão de sala apagada.
create or replace function public.falou_next_room_numeric_id()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v text;
  t text;
  taken boolean;
begin
  loop
    v := (100000 + floor(random() * 900000)::int)::text;
    taken := exists (select 1 from public.rooms where code = v)
      or exists (select 1 from public.rooms where legacy_code = v)
      or exists (select 1 from public.profiles where room_code = v);
    if not taken then
      foreach t in array array[
        'room_passwords', 'room_password_grants',
        'room_password_attempts', 'room_password_room_attempts',
        'room_invites', 'lucky_bags', 'gift_bags'
      ] loop
        if to_regclass('public.' || t) is not null
           and exists (
             select 1 from information_schema.columns
              where table_schema = 'public' and table_name = t
                and column_name = 'room_code'
           ) then
          execute format(
            'select exists (select 1 from public.%I where room_code = $1)', t
          ) into taken using v;
          exit when taken;
        end if;
      end loop;
    end if;
    exit when not taken;
  end loop;
  return v;
end;
$$;
revoke all on function public.falou_next_room_numeric_id()
  from public, anon, authenticated;

-- Migra o estado chaveado por código antigo -> novo, só nas
-- tabelas/colunas que existirem (pré-063 não há
-- room_password_room_attempts; saco é lucky_bags da 055 e só
-- migra vivo: não expirado e não reembolsado). Senha, passes e
-- tentativas acompanham a sala: reset de ID não derruba quem
-- já tinha passe nem apaga a senha do dono.
create or replace function public.falou_migrate_room_code_state(
  p_old_code text, p_new_code text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  t text;
  cond text;
begin
  if p_old_code is null or p_old_code = '' or p_old_code = p_new_code then
    return;
  end if;
  foreach t in array array[
    'room_passwords', 'room_password_grants',
    'room_password_attempts', 'room_password_room_attempts',
    'room_invites'
  ] loop
    if to_regclass('public.' || t) is not null
       and exists (
         select 1 from information_schema.columns
          where table_schema = 'public' and table_name = t
            and column_name = 'room_code'
       ) then
      execute format(
        'update public.%I set room_code = $1 where room_code = $2', t
      ) using p_new_code, p_old_code;
    end if;
  end loop;
  -- Saco da sorte vivo acompanha a sala; expirado/reembolsado é
  -- histórico e fica no código antigo (não ressuscita no novo).
  foreach t in array array['lucky_bags', 'gift_bags'] loop
    if to_regclass('public.' || t) is not null
       and exists (
         select 1 from information_schema.columns
          where table_schema = 'public' and table_name = t
            and column_name = 'room_code'
       ) then
      cond := '';
      if exists (
        select 1 from information_schema.columns
         where table_schema = 'public' and table_name = t
           and column_name = 'expires_at'
      ) then
        cond := cond || ' and expires_at > now()';
      end if;
      if exists (
        select 1 from information_schema.columns
         where table_schema = 'public' and table_name = t
           and column_name = 'refunded'
      ) then
        cond := cond || ' and refunded is not true';
      end if;
      execute format(
        'update public.%I set room_code = $1 where room_code = $2' || cond, t
      ) using p_new_code, p_old_code;
    end if;
  end loop;
end;
$$;
revoke all on function public.falou_migrate_room_code_state(text, text)
  from public, anon, authenticated;

-- Auditoria na mesma transação, só se a tabela existir com o
-- schema esperado (069/083). Ausente ou diferente: segue sem
-- falhar — a ponte não pode quebrar por falta do Registro.
create or replace function public.falou_room_code_audit(
  p_actor bigint, p_action text, p_target bigint, p_summary text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if to_regclass('public.admin_audit_log') is null then
    return;
  end if;
  if (
    select count(*) from information_schema.columns
     where table_schema = 'public'
       and table_name = 'admin_audit_log'
       and column_name in ('actor_uid', 'action', 'target_uid', 'summary')
  ) < 4 then
    return;
  end if;
  insert into public.admin_audit_log (actor_uid, action, target_uid, summary)
  values (p_actor, p_action, p_target, left(p_summary, 300));
end;
$$;
revoke all on function public.falou_room_code_audit(bigint, text, bigint, text)
  from public, anon, authenticated;

-- Núcleo do reset de ID (086; 066/074 reaplicam idêntico para a
-- cadeia não regredir a ponte). p_allow_uid1=false é o modo
-- fail-closed do rollback da 086: alvo UID 1 recusado, comum
-- continua numérico. Nenhum caminho gera letras.
create or replace function public.falou_admin_new_room_code_impl(
  p_owner_uid bigint, p_allow_uid1 boolean
)
returns text
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor bigint := public.falou_verified_actor_uid(3);
  v_profile public.profiles%rowtype;
  v_room public.rooms%rowtype;
  v_room_found boolean := false;
  v_profile_code text;
  v_legacy text;
  v_code text;
  v_check_room text;
  v_check_legacy text;
  v_check_profile text;
  v_recreated boolean := false;
begin
  if actor is null then
    raise exception 'Sessão verificada necessária: só o painel (UID 1-3) com sessão confirmada reseta o ID da sala.'
      using errcode = '42501';
  end if;
  if p_owner_uid is null or p_owner_uid <= 0
     or p_owner_uid between 51 and 99999 then
    raise exception 'UID alvo inválido para resetar o ID da sala.';
  end if;
  -- Matriz: alvo 1 só ele mesmo, dono confirmado; alvo 2/3 só o
  -- UID 1; alvo comum UID 1-3. UID 2/3 nunca resetam a sala do
  -- dono nem a um do outro.
  if p_owner_uid = 1 then
    if not p_allow_uid1 then
      raise exception 'Reset do ID da sala do UID 1 indisponível neste servidor (ponte 086 revertida). Nada foi feito.'
        using errcode = '42501';
    end if;
    -- F1: dono é o e-mail CONFIRMADO da sessão, direto — nunca
    -- falou_is_verified_owner() sozinho, que também aceita o
    -- e-mail gravado na linha UID 1 (se outra pessoa estiver
    -- gravada lá, ela resetaria a sala do dono).
    if actor <> 1
       or public.falou_confirmed_auth_email() is distinct from
          'gabrieln0661@gmail.com' then
      raise exception 'Só o próprio UID 1, com a sessão confirmada do dono, reseta o ID da própria sala.'
        using errcode = '42501';
    end if;
  elsif p_owner_uid <= 3 and actor <> 1 then
    raise exception 'UID 2 e 3 não resetam o ID da sala de UID 2 e 3; só o UID 1.'
      using errcode = '42501';
  end if;

  select * into v_profile from public.profiles
   where uid = p_owner_uid for update;
  if not found then
    raise exception 'Perfil não encontrado: sem perfil na nuvem não há sala para resetar. Confira o vínculo da conta.';
  end if;
  v_profile_code := nullif(upper(trim(coalesce(v_profile.room_code, ''))), '');

  select * into v_room from public.rooms
   where owner_uid = p_owner_uid for update;
  v_room_found := found;

  if not v_room_found and p_owner_uid <> 1 then
    raise exception 'Este usuário não tem sala.';
  end if;

  -- Legacy: o código antigo com letras continua achando a sala.
  -- Reset seguinte (código já numérico) preserva o legacy de
  -- letras que já existe. Candidato ocupado por OUTRA sala
  -- (code ou legacy) não é roubado: fica o legacy atual/nulo.
  v_legacy := null;
  if v_room_found and v_room.legacy_code is not null
     and v_room.legacy_code !~ '^[0-9]{6}$' then
    v_legacy := upper(trim(v_room.legacy_code));
  elsif v_room_found and v_room.code !~ '^[0-9]{6}$' then
    v_legacy := upper(trim(v_room.code));
  elsif v_profile_code is not null
        and v_profile_code ~ '^[A-Z0-9]{6}$'
        and v_profile_code !~ '^[0-9]{6}$' then
    v_legacy := v_profile_code;
  end if;
  if v_legacy is not null and exists (
    select 1 from public.rooms r
     where r.owner_uid <> p_owner_uid
       and (r.code = v_legacy or r.legacy_code = v_legacy)
  ) then
    v_legacy := case
      when v_room_found then v_room.legacy_code else null end;
  end if;

  v_code := public.falou_next_room_numeric_id();

  -- Liga o bypass do trigger de legacy so nesta transacao: o
  -- update/insert abaixo e a unica escrita autorizada de
  -- code/legacy_code fora de manutencao.
  perform set_config('fallou.room_code_reset', 'on', true);

  if v_room_found then
    -- Mesma linha: id, título, tema, privacidade, senha
    -- (has_password), cadeiras e banimento de sala (se a 074 já
    -- tiver entrado) ficam exatamente como estão.
    update public.rooms
       set code = v_code, legacy_code = v_legacy
     where owner_uid = p_owner_uid;
    perform public.falou_migrate_room_code_state(v_room.code, v_code);
    -- Divergência antiga rooms.code x profiles.room_code: o
    -- estado preso no código do perfil também acompanha, desde
    -- que esse código não seja a sala atual de outra pessoa.
    if v_profile_code is not null
       and v_profile_code <> upper(trim(v_room.code))
       and not exists (
         select 1 from public.rooms r
          where r.owner_uid <> p_owner_uid and r.code = v_profile_code
       ) then
      perform public.falou_migrate_room_code_state(v_profile_code, v_code);
    end if;
  else
    -- Só o UID 1 chega aqui sem sala: recria privada
    -- (fail-closed — Gabriel abre depois se quiser), ID
    -- numérico, legacy do código antigo do perfil.
    insert into public.rooms (
      owner_uid, code, legacy_code, title, theme, language,
      vibe, is_public
    ) values (
      1, v_code, v_legacy, 'Minha sala', 'Bate-papo',
      coalesce(nullif(trim(coalesce(v_profile.language, '')), ''), 'Português'),
      coalesce(nullif(trim(coalesce(v_profile.vibe, '')), ''), 'Descontraída'),
      false
    );
    v_recreated := true;
    if v_profile_code is not null and not exists (
      select 1 from public.rooms r
       where r.owner_uid <> p_owner_uid and r.code = v_profile_code
    ) then
      perform public.falou_migrate_room_code_state(v_profile_code, v_code);
    end if;
  end if;

  update public.profiles set room_code = v_code
   where uid = p_owner_uid;

  -- Pós-condição relida na mesma transação: divergência entre
  -- rooms.code e profiles.room_code aborta tudo, nunca sucesso
  -- pela metade.
  select code, legacy_code into v_check_room, v_check_legacy
    from public.rooms
   where owner_uid = p_owner_uid;
  select room_code into v_check_profile from public.profiles
   where uid = p_owner_uid;
  if v_check_room is distinct from v_code
     or v_check_legacy is distinct from v_legacy
     or v_check_profile is distinct from v_code
     or v_code !~ '^[0-9]{6}$' then
    raise exception 'Reset do ID da sala não conferiu (sala/perfil divergentes). Nada foi feito.';
  end if;

  perform public.falou_room_code_audit(
    actor, 'room_id_reset', p_owner_uid,
    case when v_recreated
      then 'Sala do UID 1 recriada privada com ID numérico ' || v_code
           || coalesce(' (código antigo ' || v_legacy || ' em legacy)', '')
      else 'ID da sala resetado para ' || v_code
           || coalesce(' (código antigo ' || v_legacy || ' em legacy)', '')
    end
  );
  return v_code;
end;
$$;
revoke all on function public.falou_admin_new_room_code_impl(bigint, boolean)
  from public, anon, authenticated;

create or replace function public.admin_new_room_code(p_owner_uid bigint)
returns text
language sql
security definer
set search_path = public, auth
as $$
  select public.falou_admin_new_room_code_impl(p_owner_uid, true);
$$;
revoke all on function public.admin_new_room_code(bigint)
  from public, anon;
grant execute on function public.admin_new_room_code(bigint)
  to authenticated;

-- Apagar a sala pelo painel, mesma hierarquia do reset de ID
-- (alvo 1 ninguém; alvo 2/3 só UID 1; comum UID 1-3) e sessão
-- verificada. Apagar apaga: estado por código limpo e
-- profiles.room_code zerado — recriar depois gera ID numérico
-- novo no cliente, sem ressuscitar senha/passe/convite velho.
create or replace function public.admin_delete_room(p_owner_uid bigint)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor bigint := public.falou_verified_actor_uid(3);
  old_code text;
  v_profile_code text;
  t text;
begin
  if actor is null then
    raise exception 'Sessão verificada necessária: só o painel (UID 1-3) com sessão confirmada apaga sala.'
      using errcode = '42501';
  end if;
  if p_owner_uid = 1 then
    raise exception 'A sala do dono nunca é apagada pelo painel.'
      using errcode = '42501';
  end if;
  if p_owner_uid <= 3 and actor <> 1 then
    raise exception 'UID 2 e 3 não apagam a sala de UID 2 e 3; só o UID 1.'
      using errcode = '42501';
  end if;
  select code into old_code from public.rooms
   where owner_uid = p_owner_uid for update;
  if old_code is null then
    raise exception 'Este usuário não tem sala.';
  end if;
  select nullif(upper(trim(coalesce(room_code, ''))), '')
    into v_profile_code
    from public.profiles where uid = p_owner_uid;
  foreach t in array array[
    'room_password_grants', 'room_password_attempts',
    'room_password_room_attempts', 'room_passwords',
    'room_invites'
  ] loop
    if to_regclass('public.' || t) is not null
       and exists (
         select 1 from information_schema.columns
          where table_schema = 'public' and table_name = t
            and column_name = 'room_code'
       ) then
      execute format(
        'delete from public.%I where room_code = $1', t
      ) using old_code;
    end if;
  end loop;
  -- Estado preso num profiles.room_code divergente também sai,
  -- desde que não seja o código atual de outra sala. Sacos
  -- (lucky_bags/gift_bags) NÃO são apagados: saco vivo tem
  -- dinheiro dentro e o gerador nunca sorteia o código dele;
  -- ele fica órfão no código aposentado até expirar/reembolsar.
  if v_profile_code is not null and v_profile_code <> old_code
     and not exists (
       select 1 from public.rooms r
        where r.owner_uid <> p_owner_uid and r.code = v_profile_code
     ) then
    foreach t in array array[
      'room_password_grants', 'room_password_attempts',
      'room_password_room_attempts', 'room_passwords',
      'room_invites'
    ] loop
      if to_regclass('public.' || t) is not null
         and exists (
           select 1 from information_schema.columns
            where table_schema = 'public' and table_name = t
              and column_name = 'room_code'
         ) then
        execute format(
          'delete from public.%I where room_code = $1', t
        ) using v_profile_code;
      end if;
    end loop;
  end if;
  delete from public.rooms where owner_uid = p_owner_uid;
  update public.profiles set room_code = null
   where uid = p_owner_uid;
  perform public.falou_room_code_audit(
    actor, 'room_delete', p_owner_uid,
    'Sala apagada pelo painel (ID antigo ' || old_code || ' aposentado)'
  );
end;
$$;
revoke all on function public.admin_delete_room(bigint)
  from public, anon;
grant execute on function public.admin_delete_room(bigint)
  to authenticated;

-- Estado da sala do alvo para o painel (código/legacy/privacidade/
-- senha/suspensão), sem depender de leitura direta da linha —
-- sala privada pós-064 não é legível pelo painel e o botão não
-- pode decidir no escuro. Mesma hierarquia do reset: alvo 1 só
-- o dono confirmado direto; alvo 2/3 só UID 1; comum UID 1-3.
-- Colunas que ainda não existem (has_password/banned_*) voltam
-- null no JSON, nunca inventadas.
create or replace function public.admin_room_state(p_owner_uid bigint)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor bigint := public.falou_verified_actor_uid(3);
  v_row jsonb;
  v_banned_until timestamptz;
begin
  if actor is null then
    raise exception 'Sessão verificada necessária: só o painel (UID 1-3) com sessão confirmada vê o estado da sala.'
      using errcode = '42501';
  end if;
  if p_owner_uid = 1 and (
    actor <> 1
    or public.falou_confirmed_auth_email() is distinct from
       'gabrieln0661@gmail.com'
  ) then
    raise exception 'Só o próprio UID 1, com a sessão confirmada do dono, vê o estado da própria sala.'
      using errcode = '42501';
  end if;
  if p_owner_uid between 2 and 3 and actor <> 1 then
    raise exception 'UID 2 e 3 não veem o estado da sala de UID 2 e 3; só o UID 1.'
      using errcode = '42501';
  end if;
  select to_jsonb(r) into v_row
    from public.rooms r where r.owner_uid = p_owner_uid;
  if v_row is null then
    return jsonb_build_object('exists', false, 'banned', false);
  end if;
  v_banned_until := nullif(v_row ->> 'banned_until', '')::timestamptz;
  return jsonb_build_object(
    'exists', true,
    'code', v_row ->> 'code',
    'legacy_code', v_row ->> 'legacy_code',
    'is_public', (v_row ->> 'is_public')::boolean,
    'has_password', case when v_row ? 'has_password'
      then (v_row ->> 'has_password')::boolean else null end,
    'banned', case when v_row ? 'banned_until'
      then coalesce(v_banned_until > now(), false) else null end,
    'banned_until', v_row ->> 'banned_until',
    'ban_reason', v_row ->> 'ban_reason'
  );
end;
$$;
revoke all on function public.admin_room_state(bigint)
  from public, anon;
grant execute on function public.admin_room_state(bigint)
  to authenticated;

-- Vínculo de sessão sem retorno cego (corrige a 082 sem editar
-- migração aplicada): auth_id já igual a esta sessão só é
-- sucesso depois de conferir o e-mail. Dono confirmado força a
-- linha UID 1; e-mail confirmado igual vincula e solta duplicado
-- do mesmo e-mail; conta comum nova sem confirmação (Confirm
-- email desligado no teste) segue a regra estreita da 082.
-- Conflito (outro e-mail, duplicado, antigo sem prova) recusa
-- com o motivo — parar e usar o diagnóstico do painel (083).
create or replace function public.link_my_auth_id(p_uid bigint)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_auth uuid := auth.uid();
  v_session_email text;
  v_confirmed_email text;
  v_auth_created_at timestamptz;
  v_profile_email text;
  v_profile_auth_id uuid;
  v_profile_created_at timestamptz;
  v_holder_uid bigint;
  v_holder_email text;
  v_owner_email constant text := 'gabrieln0661@gmail.com';
begin
  if v_auth is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;

  select lower(btrim(coalesce(u.email, ''))), u.created_at
    into v_session_email, v_auth_created_at
    from auth.users u
   where u.id = v_auth;
  if v_session_email is null or v_session_email = '' then
    raise exception 'Sessão sem e-mail.' using errcode = '42501';
  end if;
  v_confirmed_email := public.falou_confirmed_auth_email();

  select lower(btrim(coalesce(email, ''))), auth_id, created_at
    into v_profile_email, v_profile_auth_id, v_profile_created_at
    from public.profiles
   where uid = p_uid
   for update;
  if not found then
    raise exception 'Perfil não encontrado.';
  end if;

  -- Já é esta sessão: sucesso SÓ com o e-mail conferido. Era o
  -- retorno antecipado da 082 que deixava "vinculado" com
  -- e-mail divergente — e o token de voz recusava depois sem
  -- o vínculo nunca se reparar saindo e entrando.
  if v_profile_auth_id is not distinct from v_auth then
    if p_uid = 1 and v_confirmed_email = v_owner_email then
      if v_profile_email is distinct from v_owner_email then
        update public.profiles set email = v_owner_email
         where uid = p_uid;
      end if;
      return true;
    end if;
    if v_confirmed_email is not null and v_confirmed_email <> '' then
      if v_profile_email = v_confirmed_email then
        return true;
      end if;
      if v_profile_email = '' and p_uid <> 1 then
        -- Sessão já ligada a este perfil e e-mail confirmado:
        -- preencher o vazio é o mesmo reparo do diagnóstico
        -- 083 (fill_email_from_linked_auth), sem tomar conta.
        -- UID 1 com e-mail vazio só o dono confirmado preenche
        -- (ramo acima); sessão de outra pessoa não grava o
        -- e-mail dela na linha do dono.
        update public.profiles set email = v_confirmed_email
         where uid = p_uid;
        return true;
      end if;
      raise exception 'E-mail da sessão não confere com o perfil.'
        using errcode = '42501';
    end if;
    -- Sem confirmação (teste): já ligado só vale conta comum
    -- recente do mesmo e-mail, igual à regra de vincular.
    if p_uid > 50
       and v_profile_email = v_session_email
       and v_profile_created_at is not null
       and v_profile_created_at >= now() - interval '7 days'
       and v_auth_created_at is not null
       and v_auth_created_at >= now() - interval '7 days' then
      return true;
    end if;
    raise exception 'E-mail da sessão não confirmado.'
      using errcode = '42501';
  end if;

  if v_confirmed_email is not null and v_confirmed_email <> '' then
    -- Dono confirmado manda na linha UID 1, mesmo com e-mail
    -- errado gravado por reset/recriação.
    if p_uid = 1 and v_confirmed_email = v_owner_email then
      v_profile_email := v_owner_email;
    elsif v_profile_email = '' or v_profile_email <> v_confirmed_email then
      raise exception 'E-mail da sessão não confere com o perfil.'
        using errcode = '42501';
    end if;
  else
    -- Confirm email desligado (fase de teste): conta nova comum,
    -- mesmo e-mail, ainda sem vínculo e recente. Staff/UID 1 e
    -- perfil antigo sem vínculo nunca entram por aqui.
    if p_uid <= 50
       or v_profile_auth_id is not null
       or v_profile_email = ''
       or v_profile_email <> v_session_email
       or v_profile_created_at is null
       or v_profile_created_at < now() - interval '7 days'
       or v_auth_created_at is null
       or v_auth_created_at < now() - interval '7 days' then
      raise exception 'E-mail da sessão não confirmado.'
        using errcode = '42501';
    end if;
  end if;

  -- auth_id único (019): se esta sessão já estiver gravada em
  -- outro perfil duplicado do mesmo e-mail (ou sem e-mail),
  -- solta de lá antes de gravar aqui.
  select uid, lower(btrim(coalesce(email, '')))
    into v_holder_uid, v_holder_email
    from public.profiles
   where auth_id = v_auth and uid <> p_uid
   for update;
  if found then
    -- Proteção holder-staff (mesma da 087): holder de equipe
    -- NUNCA é solto por link de outro perfil — com e-mail vazio
    -- então, nem pensar: seria desvincular staff sem prova
    -- nenhuma. Diagnóstico do painel resolve. Sem isto, aplicar
    -- a 086 depois da 087 regrediria o vínculo.
    if v_holder_uid between 1 and 50 then
      raise exception 'Sessão vinculada a perfil de equipe: vínculo precisa de diagnóstico do painel.'
        using errcode = '42501';
    end if;
    if v_holder_email = '' or v_holder_email = v_session_email then
      update public.profiles set auth_id = null where uid = v_holder_uid;
    else
      raise exception 'Sessão já vinculada a outro perfil.'
        using errcode = '42501';
    end if;
  end if;

  update public.profiles
     set auth_id = v_auth,
         email = coalesce(nullif(v_confirmed_email, ''), v_session_email)
   where uid = p_uid;

  -- Gravação conferida: trigger que reverta auth_id em
  -- silêncio vira erro visível, nunca sucesso falso.
  select auth_id into v_profile_auth_id
    from public.profiles where uid = p_uid;
  if v_profile_auth_id is distinct from v_auth then
    raise exception 'Vínculo de sessão não gravou no perfil.'
      using errcode = '42501';
  end if;
  return true;
end;
$$;
revoke all on function public.link_my_auth_id(bigint) from public;
revoke all on function public.link_my_auth_id(bigint) from anon;
grant execute on function public.link_my_auth_id(bigint) to authenticated;
comment on function public.link_my_auth_id(bigint) is
  'Migração 086: relinca profiles.auth_id pelo e-mail confirmado igual (UID 1 do dono força), solta duplicado comum do mesmo e-mail (holder staff 1–50 nunca é solto, mesma proteção da 087), conta comum nova sem confirmação só na regra estreita do teste, e auth_id já igual só é sucesso com o e-mail conferido (sem o retorno cego da 082).';

-- Pos-condicao de dono: create or replace preserva o dono
-- existente. Se alguma RPC pertencer a outro dono (ex.:
-- supabase_admin), current_user dentro dela nao e postgres e
-- os triggers de protecao reverteriam o reset em silencio.
-- Abortar a transacao inteira com o motivo, nunca aplicar pela
-- metade deixando Gabriel sem reset sem explicacao.
do $$
declare
  v_bad text;
begin
  select string_agg(pr.proname || ' (dono ' || pg_get_userbyid(pr.proowner) || ')', ', ')
    into v_bad
    from pg_proc pr
    join pg_namespace n on n.oid = pr.pronamespace
   where n.nspname = 'public'
     and pr.proname in ('admin_new_room_code', 'admin_delete_room',
                        'admin_room_state', 'link_my_auth_id',
                        'falou_admin_new_room_code_impl',
                        'falou_next_room_numeric_id',
                        'falou_migrate_room_code_state',
                        'falou_room_code_audit',
                        'falou_protect_room_legacy_code',
                        'falou_room_legacy_taken')
     and (pg_get_userbyid(pr.proowner) <> 'postgres' or not pr.prosecdef);
  if v_bad is not null then
    raise exception '086 abortada: funcao com dono diferente de postgres ou sem security definer: %. Nada foi aplicado; conferir dono no dump e reaplicar como postgres.', v_bad;
  end if;
end;
$$;

commit;

-- Conferência manual pós-aplicação (somente leitura):
-- select proname, pg_get_userbyid(proowner) as dono, prosecdef
--   from pg_proc
--  where proname in ('admin_new_room_code','admin_delete_room',
--                    'admin_room_state','link_my_auth_id',
--                    'falou_admin_new_room_code_impl');
--   -> dono = postgres (quem aplica no SQL Editor) e
--      prosecdef = true em todas; outro dono quebra os triggers
--      de proteção de code/legacy_code.
-- select code, legacy_code, is_public from public.rooms
--  where owner_uid = 1;
-- select uid, room_code from public.profiles where uid = 1;
--   -> depois do reset pelo painel: code = room_code, só
--      números; legacy_code = código antigo com letras.

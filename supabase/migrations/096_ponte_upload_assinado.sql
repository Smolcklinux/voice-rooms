-- Fallou — 096 ponte upload assinado (SQL pronto p/ janela; NÃO
-- aplicar sem fingerprint fresco + backup cifrado c/ restore +
-- presets signed Cloudinary + envs Vercel + cliente/API juntos).
-- Contrato reconciliado com lote upload-final (cliente/API):
-- RPC upload_sign_reserve(p_purpose,p_format) ->
-- (public_id,folder,allowed_formats); purposes reais do cliente:
-- avatar, cover(capa), room(sala), story(só foto), moment(foto/
-- vídeo/áudio), dm/chat(só áudio), frame(arte loja, só UID 1).
-- Sem dependência de 094(carteira)/095(anúncio): tolera presentes
-- ou ausentes; gold_claims(090) presente é tolerado e intocado.
-- Extrai só a parte de upload da 066 (061-079 não aplicada) com:
-- matriz purpose x formato; allowed_formats = só o declarado;
-- advisory lock por identidade (cota sem corrida); ban em tudo;
-- cadastro: sessão confirmada sem perfil/incompleto só avatar,
-- pasta fallou/registration/<auth_id>/avatar, cotas próprias;
-- completo: pasta fallou/<uid>/<purpose>, public_id UUID servidor,
-- 30 arquivos/dia, 5 vídeos/dia, 10/10min (UID 1 isento de cota,
-- intocável); frame só UID 1 verificado, fallou/1/frame, fora da
-- cota comum e sem contar na cota dos outros purposes.
-- Fingerprint: 096_fingerprint_somente_leitura.sql (antes, mesma
-- sessão). Contenção: 096_ponte_upload_assinado_rollback.sql.

begin;

-- Pré-condições fail-closed: variante desconhecida aborta nomeando.
do $$
declare
  faltando text := '';
  col text;
begin
  if to_regprocedure('public.falou_my_uid()') is null then
    faltando := faltando || ' falou_my_uid()';
  end if;
  if to_regprocedure('public.falou_confirmed_auth_email()') is null then
    faltando := faltando || ' falou_confirmed_auth_email()';
  end if;
  if to_regprocedure('public.falou_is_complete(bigint)') is null then
    faltando := faltando || ' falou_is_complete(bigint)';
  end if;
  if to_regprocedure('public.falou_today_sp()') is null then
    faltando := faltando || ' falou_today_sp()';
  end if;
  if to_regprocedure('public.falou_verified_actor_uid(bigint)') is null then
    faltando := faltando || ' falou_verified_actor_uid(bigint)';
  end if;
  if to_regclass('public.profiles') is null then
    faltando := faltando || ' tabela profiles';
  else
    foreach col in array array['uid','email','banned_at',
        'banned_until','registration_complete'] loop
      if not exists (select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'profiles'
          and column_name = col) then
        faltando := faltando || ' profiles.' || col;
      end if;
    end loop;
  end if;
  -- Tabelas de upload pré-existentes (066 parcial?) só na forma
  -- conhecida; coluna faltante conhecida é completada abaixo,
  -- tipo divergente aborta.
  if to_regclass('public.upload_signatures') is not null then
    foreach col in array array['purpose','format','public_id',
        'created_at'] loop
      if not exists (select 1 from information_schema.columns
        where table_schema = 'public'
          and table_name = 'upload_signatures'
          and column_name = col) then
        faltando := faltando || ' upload_signatures.' || col;
      end if;
    end loop;
  end if;
  if to_regclass('public.rate_limit_events') is not null then
    foreach col in array array['uid','bucket','created_at'] loop
      if not exists (select 1 from information_schema.columns
        where table_schema = 'public'
          and table_name = 'rate_limit_events'
          and column_name = col) then
        faltando := faltando || ' rate_limit_events.' || col;
      end if;
    end loop;
  end if;
  if faltando <> '' then
    raise exception '096 abortada: variante desconhecida, faltando:% (reconciliar fingerprint).', faltando;
  end if;
end;
$$;

create table if not exists public.rate_limit_events (
  uid bigint not null,
  bucket text not null,
  created_at timestamptz not null default now()
);
create index if not exists rate_limit_events_idx
  on public.rate_limit_events (uid, bucket, created_at desc);
alter table public.rate_limit_events enable row level security;
revoke all on table public.rate_limit_events
  from public, anon, authenticated;

create or replace function public.falou_rate_limit(
  p_uid bigint, p_bucket text, p_max integer, p_window interval
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  if p_uid is null or p_uid = 1 then
    return;
  end if;
  perform pg_advisory_xact_lock(
    hashtext('fallou-rate-' || p_bucket || '-' || p_uid::text));
  select count(*) into n from public.rate_limit_events e
   where e.uid = p_uid and e.bucket = p_bucket
     and e.created_at > now() - p_window;
  if n >= p_max then
    raise exception 'Muitas ações em pouco tempo. Tente de novo daqui a pouco.'
      using errcode = '42501';
  end if;
  insert into public.rate_limit_events (uid, bucket)
  values (p_uid, p_bucket);
  if random() < 0.01 then
    delete from public.rate_limit_events
     where created_at <= now() - interval '2 days';
  end if;
end;
$$;
revoke all on function public.falou_rate_limit(bigint, text, integer, interval)
  from public, anon, authenticated;

create table if not exists public.upload_signatures (
  id uuid primary key default gen_random_uuid(),
  uid bigint references public.profiles (uid)
    on delete cascade on update cascade,
  auth_id uuid,
  purpose text not null,
  format text not null,
  public_id text not null unique,
  created_at timestamptz not null default now(),
  check (uid is not null or auth_id is not null)
);
alter table public.upload_signatures
  add column if not exists auth_id uuid;
alter table public.upload_signatures
  alter column uid drop not null;
create unique index if not exists upload_signatures_public_id_uidx
  on public.upload_signatures (public_id);
create index if not exists upload_signatures_uid_idx
  on public.upload_signatures (uid, created_at desc);
create index if not exists upload_signatures_auth_idx
  on public.upload_signatures (auth_id, created_at desc);
alter table public.upload_signatures enable row level security;
revoke all on table public.upload_signatures
  from public, anon, authenticated;
-- Sem políticas: só a RPC security definer abaixo acessa.

create or replace function public.upload_sign_reserve(
  p_purpose text, p_format text
)
returns table (public_id text, folder text, allowed_formats text)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  my_auth uuid := auth.uid();
  my_email text := lower(public.falou_confirmed_auth_email());
  purpose text := lower(trim(coalesce(p_purpose, '')));
  fmt text := lower(trim(coalesce(p_format, '')));
  is_video boolean;
  complete boolean := me is not null and public.falou_is_complete(me);
  profile_email text;
  banned boolean := false;
  today_count integer;
  recent_count integer;
  v_public_id text;
  v_folder text;
begin
  if my_auth is null or my_email is null then
    raise exception 'Sessão verificada necessária: confirme seu e-mail.'
      using errcode = '42501';
  end if;
  -- Serializa reservas da mesma identidade (cota sem corrida).
  perform pg_advisory_xact_lock(
    hashtext('fallou-upload-' || my_auth::text));
  if me is not null then
    select p.email,
           (p.banned_at is not null
            and (p.banned_until is null or p.banned_until > now()))
      into profile_email, banned
      from public.profiles p where p.uid = me;
    if coalesce(profile_email, '') <> ''
       and lower(profile_email) <> my_email then
      raise exception 'E-mail da sessão não bate com o do perfil.'
        using errcode = '42501';
    end if;
    if me <> 1 and coalesce(banned, false) then
      raise exception 'Conta suspensa.' using errcode = '42501';
    end if;
  end if;
  -- Matriz purpose x formato (espelho da API; defesa em profundidade).
  if not (
    (purpose = 'avatar' and fmt in ('jpg','jpeg','png','webp'))
    or (purpose in ('cover','room','story')
        and fmt in ('jpg','jpeg','png','webp','gif'))
    or (purpose = 'moment' and fmt in
        ('jpg','jpeg','png','webp','gif','mp4','webm','mov',
         'mp3','m4a','ogg','wav'))
    or (purpose in ('dm','chat')
        and fmt in ('mp3','m4a','ogg','wav','webm'))
    or (purpose = 'frame' and fmt in ('png','webp','gif'))
  ) then
    raise exception 'Finalidade ou formato de upload inválido.';
  end if;
  is_video := fmt in ('mp4','webm','mov')
              and purpose = 'moment';
  -- Arte oficial da loja: só o dono, com sessão verificada. UID 2/3,
  -- staff e comum nunca reservam 'frame'.
  if purpose = 'frame'
     and public.falou_verified_actor_uid(1) is distinct from 1 then
    raise exception 'Só o UID 1 envia arte da loja.'
      using errcode = '42501';
  end if;

  if not complete then
    -- Foto obrigatória do cadastro: só avatar, só imagem, cota e
    -- pasta próprias da sessão. Nada mais abre antes do completo.
    if purpose <> 'avatar' then
      raise exception 'Complete seu cadastro para enviar arquivo.'
        using errcode = '42501';
    end if;
    select count(*) into recent_count
      from public.upload_signatures u
     where u.auth_id = my_auth
       and u.purpose = 'avatar'
       and u.created_at > now() - interval '10 minutes';
    if recent_count >= 5 then
      raise exception 'Muitas tentativas de foto. Tente de novo daqui a pouco.'
        using errcode = '42501';
    end if;
    select count(*) into today_count
      from public.upload_signatures u
     where u.auth_id = my_auth
       and u.purpose = 'avatar'
       and (u.created_at at time zone 'America/Sao_Paulo')::date
           = public.falou_today_sp();
    if today_count >= 10 then
      raise exception 'Limite de fotos de cadastro de hoje atingido.'
        using errcode = '42501';
    end if;
    v_folder := 'fallou/registration/' || my_auth::text || '/avatar';
    v_public_id := 'avatar-' || replace(gen_random_uuid()::text, '-', '');
    insert into public.upload_signatures
      (uid, auth_id, purpose, format, public_id)
    values (me, my_auth, purpose, fmt, v_folder || '/' || v_public_id);
    return query select v_public_id, v_folder, fmt;
    return;
  end if;

  perform public.falou_rate_limit(me, 'upload', 10, interval '10 minutes');
  if me <> 1 then
    select count(*) into today_count
      from public.upload_signatures u
     where u.uid = me
       and u.purpose <> 'frame'
       and (u.created_at at time zone 'America/Sao_Paulo')::date
           = public.falou_today_sp()
       and ((is_video and u.purpose = 'moment'
             and u.format in ('mp4','webm','mov'))
         or (not is_video and not (u.purpose = 'moment'
             and u.format in ('mp4','webm','mov'))));
    if is_video and today_count >= 5 then
      raise exception 'Limite de vídeos de hoje atingido.'
        using errcode = '42501';
    end if;
    if not is_video and purpose <> 'frame' and today_count >= 30 then
      raise exception 'Limite de arquivos de hoje atingido.'
        using errcode = '42501';
    end if;
  end if;
  v_folder := 'fallou/' || me::text || '/' || purpose;
  v_public_id := purpose || '-' || replace(gen_random_uuid()::text, '-', '');
  insert into public.upload_signatures
    (uid, auth_id, purpose, format, public_id)
  values (me, my_auth, purpose, fmt, v_folder || '/' || v_public_id);
  -- Só o formato declarado: assinatura não troca de tipo.
  return query select v_public_id, v_folder, fmt;
end;
$$;
revoke all on function public.upload_sign_reserve(text, text)
  from public, anon;
grant execute on function public.upload_sign_reserve(text, text)
  to authenticated;

-- Pós-checks internos fail-closed (abortam a transação inteira).
do $$
begin
  if has_function_privilege('anon',
       'public.upload_sign_reserve(text,text)', 'execute') then
    raise exception '096 abortada: anon executa upload_sign_reserve.';
  end if;
  if not has_function_privilege('authenticated',
       'public.upload_sign_reserve(text,text)', 'execute') then
    raise exception '096 abortada: authenticated sem execute.';
  end if;
  if has_table_privilege('anon', 'public.upload_signatures', 'select')
     or has_table_privilege('authenticated',
          'public.upload_signatures', 'select') then
    raise exception '096 abortada: tabela de reservas legível.';
  end if;
  if not (select relrowsecurity from pg_class
           where oid = 'public.upload_signatures'::regclass)
     or not (select relrowsecurity from pg_class
           where oid = 'public.rate_limit_events'::regclass) then
    raise exception '096 abortada: RLS desligado em tabela de upload.';
  end if;
  if exists (select 1 from pg_policies
              where schemaname = 'public'
                and tablename in ('upload_signatures',
                                  'rate_limit_events')) then
    raise exception '096 abortada: policy inesperada em upload.';
  end if;
end;
$$;

commit;

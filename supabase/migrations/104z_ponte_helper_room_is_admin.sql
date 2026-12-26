-- Fallou — PONTE do helper da 105 (104z: ordena antes da 105),
-- PREPARADA, NAO APLICADA.
-- Gate da janela 105 (2026-12-26): falou_room_is_admin(uuid,bigint)
-- AUSENTE em producao (so existe na cadeia 061-079, nunca aplicada
-- crua). Esta ponte cria SOMENTE esse helper, reconciliado com o
-- schema real pos-101, para a 105_expulsar_cooldown_servidor.sql
-- poder ser aplicada em seguida, na MESMA janela, sem alterar 1
-- byte da 105 (hash/loader dela seguem validos).
--
-- ORDEM NA JANELA (nunca rodar a pasta em ordem alfabetica):
--   1) fingerprint desta ponte + fingerprint 105, frescos;
--   2) backup cifrado fora da VM com restore testado;
--   3) esta ponte (loader hash-locked) -> pos-check;
--   4) 105_expulsar_cooldown_servidor.sql -> pos-check + smoke.
-- Vermelho no pos-check da ponte = parar, nao aplicar a 105.
--
-- Semantica reconciliada (base: 063, endurecida):
--   * UID 1 = admin de qualquer sala (intocavel, dono da plataforma);
--   * dono da sala (rooms.owner_uid = p_uid, p_uid > 0) = admin;
--   * admin nomeado (room_admins) = admin SO em sala comum e SO se
--     a tabela existir com room_id uuid + uid bigint — a tabela e
--     da cadeia 061-079 e pode nao existir no schema real, por
--     isso a consulta e dinamica (sem a tabela, nao quebra);
--   * sala oficial (101): NINGUEM vira admin pelo helper alem do
--     UID 1 — nem admin nomeado comum (trigger da 101 ja bloqueia
--     a nomeacao; linha antiga pre-101 tambem nao ganha poder),
--     nem dono anomalo com owner_uid <> 0; o corte e no codigo,
--     nao so no invariante owner_uid = 0 da 101;
--     donos UID 1-3 da oficial entram pelo
--     falou_verified_actor_uid(3) que a propria 105 ja confere;
--   * p_uid null/<=0 ou p_room_id null = false (a 063 devolvia
--     null, que em "if not helper" nao barrava; aqui fecha).
-- Helper INTERNO: security definer, sem EXECUTE para
-- public/anon/authenticated (recebe p_uid arbitrario = oraculo se
-- executavel; so funcao security definer do servidor chama).
--
-- Fail-closed: aborta sem criar nada se o helper ja existir (com
-- qualquer assinatura — reconciliar a definicao vigente, nao
-- sobrescrever), se rooms nao tiver id uuid + owner_uid bigint +
-- is_official boolean (pos-101), ou se room_admins existir com
-- colunas divergentes. Reexecutar apos sucesso aborta de proposito:
-- conferir pelo fingerprint, nao reaplicar no escuro.
begin;

do $ponte$
declare
  v_room_admins boolean := to_regclass('public.room_admins') is not null;
begin
  if exists (select 1 from pg_proc p
              join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public'
               and p.proname = 'falou_room_is_admin') then
    raise exception 'ponte 105: falou_room_is_admin ja existe; reconciliar a definicao vigente, nada criado';
  end if;

  if to_regclass('public.rooms') is null
     or (select count(*) from information_schema.columns
          where table_schema = 'public' and table_name = 'rooms'
            and ((column_name = 'id' and udt_name = 'uuid')
              or (column_name = 'owner_uid' and udt_name = 'int8')
              or (column_name = 'is_official' and udt_name = 'bool'
                  and is_nullable = 'NO'))) <> 3 then
    raise exception 'ponte 105: rooms sem id uuid/owner_uid bigint/is_official boolean NOT NULL (schema pos-101 esperado); nada criado';
  end if;

  if v_room_admins
     and (select count(*) from information_schema.columns
           where table_schema = 'public' and table_name = 'room_admins'
             and ((column_name = 'room_id' and udt_name = 'uuid')
               or (column_name = 'uid' and udt_name = 'int8'))) <> 2 then
    raise exception 'ponte 105: room_admins existe com colunas divergentes (esperado room_id uuid + uid bigint); nada criado';
  end if;
end
$ponte$;

create function public.falou_room_is_admin(
  p_room_id uuid, p_uid bigint
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_oficial boolean;
  v_nomeado boolean := false;
begin
  if p_room_id is null or p_uid is null or p_uid <= 0 then
    return false;
  end if;
  if p_uid = 1 then
    return true;
  end if;

  select r.is_official into v_oficial
    from public.rooms r
   where r.id = p_room_id;
  if not found then
    return false;
  end if;
  if v_oficial then
    -- Oficial: so UID 1 (ja retornou acima). Dono UID 2/3 entra
    -- pelo falou_verified_actor_uid(3) da 105, nao por aqui.
    return false;
  end if;

  if exists (select 1 from public.rooms r
              where r.id = p_room_id and r.owner_uid = p_uid) then
    return true;
  end if;

  -- Admin nomeado: so sala comum, so se a tabela da cadeia
  -- 061-079 existir no schema real (consulta dinamica de
  -- proposito; tabela ausente = sem nomeado, sem erro).
  if to_regclass('public.room_admins') is not null then
    execute 'select exists (select 1 from public.room_admins a
                             where a.room_id = $1 and a.uid = $2)'
       into v_nomeado
      using p_room_id, p_uid;
    return coalesce(v_nomeado, false);
  end if;

  return false;
end
$fn$;

revoke all on function public.falou_room_is_admin(uuid, bigint)
  from public, anon, authenticated;

comment on function public.falou_room_is_admin(uuid, bigint) is
  'Ponte 105 (2026-12-26): UID 1, dono da sala ou admin nomeado em sala comum (room_admins se existir). Interno, sem execute para anon/authenticated.';

commit;

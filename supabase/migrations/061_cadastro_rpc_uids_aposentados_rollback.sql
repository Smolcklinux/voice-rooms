-- Rollback da 061 (cadastro por RPC / UIDs aposentados).
-- ORDEM REVERSA OBRIGATÓRIA dos rollbacks do Lote 6:
--   066 -> 065 -> 064 -> 063 -> 062 -> 061 -> 060
-- Não pular nem inverter: cada rollback pressupõe que os
-- posteriores já saíram (política/função/coluna dependente
-- quebra o rollback fora de ordem). Voltar o cliente/API
-- correspondente ANTES de cada passo.
-- Este passo: DEPOIS dos rollbacks 066–062 e ANTES do da 060.
-- Com 062+ aplicada, dropar registration_complete/
-- falou_is_complete quebra política e view dependentes.
-- ORDEM: voltar o cliente para o cadastro antigo ANTES, senão o
-- cadastro novo quebra (a RPC some). HONESTO sobre o que fica:
-- - Perfis criados/completados pela RPC FICAM (dado de usuário).
-- - retired_uids e a trava de reuso FICAM de propósito: apagar a
--   tabela reabriria herança de carteira por UID reusado (V04).
--   Para remover mesmo assim, é decisão manual do Gabriel no SQL
--   Editor, fora deste rollback.
-- - delete_my_account e promote_user_to_admin_uid melhorados FICAM
--   (apagar/promover completo não é regressão; voltar às versões da
--   049/031 reabriria a herança de economia).
-- - Saem: FKs de economia, trigger de campos, register_profile,
--   my_registration_status, registration_complete e ajudantes.
--   Sem a coluna, rascunho/completo deixa de existir no banco.
begin;

set local check_function_bodies = off;

drop function if exists public.register_profile(
  text, date, text, text, text, text, text, text, text[], text, text,
  text, boolean);
drop function if exists public.my_registration_status();

drop trigger if exists falou_validate_profile_fields on public.profiles;
drop function if exists public.falou_validate_profile_fields();

do $$
declare
  spec record;
begin
  for spec in
    select * from (values
      ('wallets', 'uid'), ('wallet_ledger', 'uid'),
      ('owned_items', 'uid'), ('welcome_claims', 'uid'),
      ('welcome_dismissals', 'uid'), ('gold_claims', 'uid'),
      ('checkin_state', 'uid'), ('lucky_progress', 'uid'),
      ('lucky_state', 'uid'), ('megaphone_sends', 'uid'),
      ('invite_codes', 'uid'), ('invite_chests', 'uid'),
      ('story_views', 'uid'), ('lucky_bags', 'from_uid'),
      ('lucky_bag_claims', 'uid'), ('invites', 'inviter_uid'),
      ('invites', 'invitee_uid'), ('admin_grants', 'to_uid')
    ) as v(tbl, col)
  loop
    execute format('alter table public.%I drop constraint if exists %I',
      spec.tbl, spec.tbl || '_' || spec.col || '_profile_fk');
  end loop;
end;
$$;

alter table public.profiles drop column if exists registration_complete;

drop function if exists public.falou_is_complete(bigint);
drop function if exists public.falou_profile_missing(public.profiles);
drop function if exists public.falou_country_name(text);
drop function if exists public.falou_safe_image_url(text);
drop function if exists public.falou_reserved_name(text);
drop function if exists public.falou_name_skeleton(text);

-- Clamp de volta à versão da 025 (idade 13–100) — só para o rollback
-- ser fiel ao estado anterior; a trava 18+ sai junto, dito aqui.
create or replace function public.falou_clamp_profile()
returns trigger
language plpgsql
as $$
begin
  NEW.display_name := left(coalesce(nullif(trim(NEW.display_name), ''), 'Convidado'), 20);
  NEW.bio := nullif(left(coalesce(NEW.bio, ''), 160), '');
  NEW.coins := least(greatest(coalesce(NEW.coins, 0), 0), 10000000);
  NEW.xp := least(greatest(coalesce(NEW.xp, 0), 0), 100000000);
  NEW.level := least(greatest(coalesce(NEW.level, 1), 1), 1000);
  if NEW.age is not null and (NEW.age < 13 or NEW.age > 100) then
    NEW.age := null;
  end if;
  if NEW.avatar_color is not null
     and NEW.avatar_color !~ '^#[0-9A-Fa-f]{6}$' then
    NEW.avatar_color := '#7C5CFF';
  end if;
  return NEW;
end;
$$;

commit;

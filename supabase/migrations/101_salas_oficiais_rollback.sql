-- Rollback da 101 (salas oficiais, variante schema real). ATENÇÃO:
-- apaga tickets, horários, escala, auditoria e as 3 salas da
-- plataforma (101/102/103) e DERRUBA seat_count/announcement criadas
-- pela 101 (exportar valores de sala comum antes se já houver uso;
-- cliente volta junto, senão ele só perde anúncio/cadeiras no
-- fallback). Exportar support_tickets/official_room_audit_log antes
-- se houver uso. Não mexe em sala/perfil/denúncia de usuário além
-- das colunas acima. Restaura rooms_owner_uid_key UNIQUE(owner_uid)
-- com nome/forma reais; se falhar (duplicado), revisar — não forçar.
-- Policies restritivas e RPCs room_* criadas pela 101 saem junto;
-- policies permissivas 093/103 ficam intactas.
begin;
set local check_function_bodies = off;

drop function if exists public.room_leave(text);
drop function if exists public.room_seat_leave(text);
drop function if exists public.room_seat_take(text,int);
drop function if exists public.room_join(text);
drop function if exists public.room_get_by_code(text);
drop function if exists public.room_list_public(int);
drop function if exists public.official_audit_list(int);
drop function if exists public.support_ticket_set_status(uuid,text,bigint);
drop function if exists public.support_ticket_reply(uuid,text,boolean);
drop function if exists public.support_tickets_staff_list(text,int,int);
drop function if exists public.support_tickets_mine();
drop function if exists public.support_ticket_create(text,text,text,bigint,uuid);
drop function if exists public.falou_support_ticket_json(uuid,boolean);
drop function if exists public.official_staff_unassign(uuid,bigint);
drop function if exists public.official_staff_assign(uuid,bigint,text);
drop function if exists public.official_slot_delete(uuid);
drop function if exists public.official_slot_upsert(uuid,text,int,time,time,text,boolean);
drop function if exists public.official_room_live_state(text);
drop function if exists public.official_room_owner_action(text,text,bigint,jsonb);
drop function if exists public.official_room_settings_set(text,boolean,text);
drop function if exists public.official_room_admin_upsert(text,text,bigint);
drop function if exists public.official_room_command(text);
drop function if exists public.official_rooms_admin_list();
drop function if exists public.official_rooms_list();

-- Policies restritivas primeiro (referenciam is_official/helper).
do $$
declare t text; cmd text;
begin
  foreach t in array array['rooms','room_members','messages'] loop
    if to_regclass('public.' || t) is not null then
      foreach cmd in array array['select','insert','update','delete'] loop
        execute format('drop policy if exists %I on public.%I',
                       'official closed ' || cmd || ' 101', t);
      end loop;
    end if;
  end loop;
end $$;
drop function if exists public.falou_room_actor_or_unverified(public.rooms);
drop function if exists public.falou_room_public_json(uuid);
drop function if exists public.falou_official_room_visible(uuid);
drop function if exists public.falou_official_owner_self();

drop trigger if exists falou_protect_official_rooms_row on public.official_rooms;
drop trigger if exists falou_protect_official_room on public.rooms;
drop trigger if exists falou_protect_official_display_name on public.profiles;
drop trigger if exists falou_block_official_rooms_delete on public.official_rooms;
drop trigger if exists falou_block_audit_mutation on public.official_room_audit_log;
do $$
declare t text;
begin
  if to_regclass('public.room_members') is not null then
    execute 'drop trigger if exists falou_official_seat_zero on public.room_members';
  end if;
  foreach t in array array['room_mutes','room_blacklist',
                           'room_admins','room_seat_locks'] loop
    if to_regclass('public.' || t) is not null then
      execute format(
        'drop trigger if exists falou_official_moderation_guard on public.%I', t);
    end if;
  end loop;
end $$;

drop table if exists public.official_room_named_admins;
drop table if exists public.official_room_moderation_state;
drop table if exists public.official_room_live_state;
drop table if exists public.support_ticket_messages;
drop table if exists public.support_tickets;
drop table if exists public.official_room_staff_assignments;
drop table if exists public.official_room_schedule_slots;
drop table if exists public.official_room_audit_log;
drop table if exists public.official_rooms;

-- Presença/chat das oficiais saem junto (FK pode ser restrict neste
-- fingerprint; em produção room_members/messages são cascade).
do $$
declare t text;
begin
  foreach t in array array['room_members','messages','room_admins',
                           'room_blacklist','room_mutes','room_invites'] loop
    if to_regclass('public.' || t) is not null
       and exists (select 1 from information_schema.columns
                    where table_schema='public' and table_name=t
                      and column_name='room_id') then
      execute format(
        'delete from public.%I where room_id in (select id from public.rooms where is_official and owner_uid = 0)', t);
    end if;
  end loop;
end $$;

-- Remove só as salas da plataforma criadas pela 101.
delete from public.rooms where is_official and owner_uid = 0;

alter table public.rooms drop constraint if exists rooms_official_shape;
alter table public.rooms drop constraint if exists rooms_announcement_tamanho;
alter table public.rooms drop constraint if exists rooms_seat_count_valores;
drop index if exists public.rooms_official_kind_key;
drop index if exists public.rooms_owner_uid_user_key;
-- Restaura 1 sala por usuário (falha se houver duplicado: revisar).
alter table public.rooms
  add constraint rooms_owner_uid_key unique (owner_uid);
alter table public.rooms
  drop column if exists is_official,
  drop column if exists official_is_open,
  drop column if exists official_kind,
  drop column if exists announcement,
  drop column if exists seat_count;

drop function if exists public.falou_official_seat_zero();
drop function if exists public.falou_official_moderation_guard();
drop function if exists public.falou_official_sync_stage_invite(uuid,boolean);
drop function if exists public.falou_official_audit(bigint,text,text,text,jsonb);
drop function if exists public.falou_official_actor_any();
drop function if exists public.falou_official_actor(bigint);
drop function if exists public.falou_block_official_delete();
drop function if exists public.falou_protect_official_display_name();
drop function if exists public.falou_protect_official_rooms_row();
drop function if exists public.falou_protect_official_room();
drop function if exists public.falou_official_name_reserved(text);
drop function if exists public.falou_official_normalize_name(text);

commit;

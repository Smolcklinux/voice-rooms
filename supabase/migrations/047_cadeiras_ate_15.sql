-- Fallou Chat Voice — migração 047 (cadeiras 8+ zeradas pelo banco)
-- Rode DEPOIS da 046. NÃO aplicar junto com o rollback.
-- AGUARDANDO APROVAÇÃO DO GABRIEL — preparada, NÃO aplicada.
--
-- CAUSA: a migração 025 criou a trava falou_clamp_room_member com
-- assento válido só de 0 a 7 (sala antiga de 8 cadeiras). A sala
-- cresceu (opções de 4/8/12/15 cadeiras) e quem sentava na cadeira
-- de índice 8 em diante era zerado pelo banco (seat = null,
-- is_speaker = false) a cada escrita — caía da cadeira para os
-- outros e o reparo do cliente brigava com o banco.
--
-- ÍNDICE MÁXIMO CORRETO (uso real do app, conferido no código):
-- - índice 0 = cadeira do dono da sala;
-- - índices 1..14 = demais cadeiras;
-- - sala de até 15 cadeiras NO TOTAL (opções 4/8/12/15), logo o
--   índice máximo é 14 — mesmo limite de firstFreeSeat (1..14),
--   cadeado de cadeira (0..14), convite para cadeira (0..14) e
--   stageSeats do SDK (0..14). Índice 15+ não é cadeira: é plateia
--   renumerada na tela e continua sendo zerado aqui.
--
-- O QUE MUDA: só o teto do seat nesta função (7 -> 14). Todo o resto
-- da trava da 025 fica igual (uid/room_id imutáveis no UPDATE, UID
-- válido, nome cortado em 20). Linhas já zeradas não têm como
-- recuperar a cadeira antiga; quem estiver sentado na 8+ volta a
-- gravar no próximo reparo/escrita do cliente.
--
-- COMO VERIFICAR (depois de aplicar)
-- select pg_get_functiondef(oid) from pg_proc
--  where proname = 'falou_clamp_room_member';
--   -> a função contém "NEW.seat > 14" (e não mais "> 7").
-- Numa sala de 12/15 cadeiras, sentar na cadeira 8..14 e conferir:
-- select uid, seat, is_speaker from public.room_members
--  where seat >= 8;
--   -> seat gravado, is_speaker = true, sem cair para os outros.
--
-- ROLLBACK: 047_cadeiras_ate_15_rollback.sql (volta ao teto 0..7 da
-- 025 — cadeira 8+ volta a ser zerada pelo banco).

create or replace function public.falou_clamp_room_member()
returns trigger
language plpgsql
as $$
begin
  if TG_OP = 'UPDATE'
     and current_user not in ('postgres', 'service_role') then
    -- Renomear a linha (uid/room_id) apagava a presença do dono da sala
    -- contornando a imunidade da 023. Identidade da linha é imutável.
    NEW.uid := OLD.uid;
    NEW.room_id := OLD.room_id;
  end if;
  if not public.falou_valid_uid(NEW.uid) then
    raise exception 'UID inválido.' using errcode = '42501';
  end if;
  NEW.display_name := left(coalesce(NEW.display_name, 'Convidado'), 20);
  -- Sala de até 15 cadeiras: dono no índice 0, demais em 1..14.
  if NEW.seat is not null and (NEW.seat < 0 or NEW.seat > 14) then
    NEW.seat := null;
    NEW.is_speaker := false;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_clamp_room_member on public.room_members;
create trigger falou_clamp_room_member
  before insert or update on public.room_members
  for each row execute function public.falou_clamp_room_member();

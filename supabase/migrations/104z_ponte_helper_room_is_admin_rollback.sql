-- Rollback da PONTE do helper da 105: remove somente
-- falou_room_is_admin(uuid, bigint).
-- ORDEM: se a 105 ja foi aplicada, rodar ANTES o rollback da 105
-- (105_expulsar_cooldown_servidor_rollback.sql); sem o helper,
-- room_kick_set quebra em toda chamada. Se so a ponte entrou,
-- este rollback sozinho volta ao estado anterior.
-- Nao apaga room_admins nem nenhum dado.
begin;
do $rollback$
begin
  if to_regprocedure('public.room_kick_set(text,bigint,integer)')
       is not null then
    raise exception 'rollback ponte 105: room_kick_set ainda existe (105 aplicada); rodar o rollback da 105 antes, nada removido';
  end if;
  if to_regprocedure('public.falou_room_is_admin(uuid,bigint)')
       is null then
    raise exception 'rollback ponte 105: helper ja ausente; nada removido, conferir pelo fingerprint';
  end if;
end
$rollback$;
drop function public.falou_room_is_admin(uuid, bigint);
commit;

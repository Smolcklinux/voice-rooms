-- Fallou — rollback de CONTENÇÃO da ponte 093 (sala privada PIN).
-- NÃO aplicar junto com a 093. Revoga as RPCs do PIN e da festa:
-- sala trancada passa a abrir só para dono e UID 1 (cliente e API
-- de voz continuam exigindo passe de quem não é dono/UID 1), até
-- reaplicar a 093 corrigida. Não apaga hash, passe, tentativa nem
-- auditoria; NÃO restaura a conferência de 4 dígitos da 057
-- (rebaixar a segurança não é rollback). Reaplicar a 093 reativa.

begin;
set local statement_timeout = '60s';

revoke all on function public.room_password_verify(text, text)
  from public, anon, authenticated;
revoke all on function public.room_password_set(text, text)
  from public, anon, authenticated;
revoke all on function public.admin_room_pin_clear(text, text)
  from public, anon, authenticated;
revoke all on function public.profile_party_status(bigint)
  from public, anon, authenticated;
revoke all on function public.room_entry_info(text)
  from public, anon, authenticated;

-- Passes vigentes caem na contenção: ninguém reentra com passe
-- emitido antes do incidente que motivou o rollback.
-- Policies de sala privada/chat e ajudantes falou_pin_can_*
-- PERMANECEM fechados na contenção (reabrir leitura seria
-- rebaixar a privacidade); dono/UID 1/seguidor/convidado sem PIN
-- seguem lendo o que já podiam, passe novo é que não emite.
delete from public.room_password_grants;

commit;

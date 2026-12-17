-- Fallou Chat Voice — migração 068 (piso do UID comum: 100000)
-- Rode DEPOIS da cadeia 060→067 E DEPOIS de o cliente novo publicar
-- (piso 100000 + SESSION_VERSION 5), no SQL Editor do Supabase.
-- NÃO aplicar junto com o rollback. Idempotente e transacional.
-- Aprovado por Gabriel em 2026-12-16 (reset completo na ordem segura:
-- 1 cliente, 2 esta migração, 3 reset, 4 usuário novo = 100000).
--
-- O que muda (só o piso; nenhum dado é apagado aqui):
-- 1. public.falou_valid_uid: comum passa a ser uid >= 100000
--    (antes >= 10000000). Equipe continua 1–50; 51–99999 segue
--    inválido; UID 0 segue só a identidade Fallou Oficial.
-- 2. public.register_profile (061): o laço que aloca UID comum
--    aceita a partir de 100000. Sem isto, depois do reset a
--    sequência em 99999 queimaria IDs até 10000000 no primeiro
--    cadastro. O caminho do dono não muda: Gabriel verificado
--    pelo Google volta como UID 1, fora da sequência.
-- 3. public.user_uid_seq: START passa a 100000 (valor de um
--    restart futuro). O valor ATUAL não é mexido aqui de
--    propósito: quem se cadastrar entre esta migração e o reset
--    ainda sai do contador antigo (>= 10000000, válido no piso
--    novo) e é apagado pelo reset em seguida. Quem reposiciona
--    o contador é o reset.sql, com setval(..., 99999, true),
--    para o primeiro UID comum pós-reset ser exatamente 100000.
--    NÃO subir o MINVALUE da sequência para 100000: o setval do
--    reset.sql (99999) falharia abaixo do mínimo.
--
-- Se a register_profile não existir (cadeia 060→067 não aplicada)
-- ou o corpo dela não tiver o piso esperado, esta migração ABORTA
-- sem aplicar nada: aplicar a cadeia primeiro e rodar de novo.
-- Rollback: 068_piso_uid_100000_rollback.sql — só antes do reset
-- e antes de existir UID comum abaixo de 10000000 (ele recusa
-- depois disso, em vez de invalidar usuário vivo).

begin;

-- Pré-condição: nenhum perfil na faixa que nunca foi válida
-- (51–99999). Se existir, parar e investigar antes do reset.
do $$
begin
  if exists (select 1 from public.profiles
              where uid between 51 and 99999) then
    raise exception 'Existe perfil com UID entre 51 e 99999: investigar antes da 068/reset.';
  end if;
end;
$$;

-- ============ A. Validação de UID (025) com o piso novo ============
-- UID válido de usuário: 1–50 (equipe) ou >= 100000 (comum).
-- UID 0 é só a identidade Fallou Oficial (DM do dono), nunca usuário.
create or replace function public.falou_valid_uid(p_uid bigint)
returns boolean
language sql
immutable
as $$
  select p_uid is not null
     and ((p_uid between 1 and 50) or p_uid >= 100000);
$$;

-- ============ B. register_profile (061): laço no piso novo ============
-- Recria a função a partir da definição vigente, trocando só o
-- piso do laço — o resto do corpo (dono = UID 1, aposentados,
-- validações) fica byte a byte como a cadeia 060→067 deixou.
do $$
declare
  def text;
begin
  select pg_get_functiondef(p.oid) into def
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname = 'register_profile'
   limit 1;

  if def is null then
    raise exception 'register_profile não existe: aplicar a cadeia 060-067 antes da 068.';
  end if;

  if position('v_uid >= 10000000' in def) > 0 then
    execute replace(def, 'v_uid >= 10000000', 'v_uid >= 100000');
  elsif position('v_uid >= 100000' in def) = 0 then
    raise exception 'register_profile sem o piso esperado (10000000/100000): conferir a definição vigente antes da 068.';
  end if;
  -- Já no piso novo: reaplicação não faz nada (idempotente).
end;
$$;

-- ============ C. Sequência: START novo, valor atual intacto ============
alter sequence public.user_uid_seq start with 100000;

-- ============ D. Conferência dentro da transação ============
do $$
declare
  def text;
  seq_start bigint;
begin
  if public.falou_valid_uid(1) is not true
     or public.falou_valid_uid(50) is not true
     or public.falou_valid_uid(51) is not false
     or public.falou_valid_uid(99999) is not false
     or public.falou_valid_uid(100000) is not true
     or public.falou_valid_uid(10000000) is not true
     or public.falou_valid_uid(0) is not false
     or public.falou_valid_uid(null) is not false then
    raise exception 'falou_valid_uid fora do piso 100000 após a 068.';
  end if;

  select pg_get_functiondef(p.oid) into def
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname = 'register_profile'
   limit 1;
  if def is null or position('v_uid >= 10000000' in def) > 0
     or position('v_uid >= 100000' in def) = 0 then
    raise exception 'register_profile fora do piso 100000 após a 068.';
  end if;

  select start_value into seq_start
    from pg_sequences
   where schemaname = 'public' and sequencename = 'user_uid_seq';
  if seq_start is distinct from 100000 then
    raise exception 'user_uid_seq com START % (esperado 100000) após a 068.', seq_start;
  end if;
end;
$$;

commit;

-- Conferência manual (não queima ID): piso e sequência.
-- select public.falou_valid_uid(99999) as abaixo_do_piso,   -- false
--        public.falou_valid_uid(100000) as primeiro_comum,  -- true
--        public.falou_valid_uid(1) as dono;                 -- true
-- select last_value, is_called from public.user_uid_seq;
-- (o valor atual só volta para 99999 no reset.sql, passo 3)

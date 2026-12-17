-- Rollback da 068 (piso do UID comum volta a 10000000).
-- NÃO aplicar junto com a 068.
--
-- Honesto sobre o limite: este rollback só vale ANTES do reset e
-- antes de existir qualquer UID comum abaixo de 10000000. Depois
-- que o primeiro usuário 100000 existir, voltar o piso invalidaria
-- uma conta viva em triggers/RPCs — por isso ele RECUSA nesse caso,
-- em vez de aplicar pela metade. E rollback nenhum traz de volta
-- dado apagado pelo reset.sql: ele só restaura as regras do piso.
-- O valor atual da sequência também não é reposicionado aqui; se o
-- reset já rodou (contador em 99999) e ninguém se cadastrou ainda,
-- o próximo cadastro comum queima IDs até 10000000 pelo laço
-- restaurado — funciona, mas o reset já aconteceu e não volta.

begin;

do $$
begin
  if exists (select 1 from public.profiles
              where uid between 51 and 9999999) then
    raise exception 'Rollback da 068 recusado: já existe UID comum abaixo de 10000000.';
  end if;
  if to_regclass('public.retired_uids') is not null
     and exists (select 1 from public.retired_uids
                  where uid between 51 and 9999999) then
    raise exception 'Rollback da 068 recusado: já existe UID aposentado abaixo de 10000000.';
  end if;
end;
$$;

-- Validação de UID de volta ao piso antigo (025).
create or replace function public.falou_valid_uid(p_uid bigint)
returns boolean
language sql
immutable
as $$
  select p_uid is not null
     and ((p_uid between 1 and 50) or p_uid >= 10000000);
$$;

-- register_profile: laço de volta ao piso antigo, resto intacto.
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
    raise exception 'register_profile não existe: nada da 068 para desfazer aqui; conferir a cadeia 060-067.';
  end if;

  if position('v_uid >= 10000000' in def) = 0
     and position(E'v_uid >= 100000\n' in def) > 0 then
    -- Troca com a quebra de linha: 'v_uid >= 100000' sozinho é
    -- prefixo de qualquer piso maior e não pode ser trocado cru.
    execute replace(def, E'v_uid >= 100000\n', E'v_uid >= 10000000\n');
  elsif position('v_uid >= 10000000' in def) = 0 then
    raise exception 'register_profile sem o piso esperado (100000/10000000): conferir a definição vigente.';
  end if;
  -- Já no piso antigo: reaplicação não faz nada (idempotente).
end;
$$;

alter sequence public.user_uid_seq start with 10000000;

commit;

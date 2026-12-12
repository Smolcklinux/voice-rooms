-- Fallou Chat Voice — rollback da migração 021 (exclusão de conta)
-- Rode SOMENTE se precisar desfazer a 021. Apaga a função
-- delete_my_account: o botão "Excluir minha conta" volta a avisar que a
-- exclusão ainda não está ativa no servidor e não apaga nada.
-- Contas já excluídas pela função NÃO voltam com este rollback.

drop function if exists public.delete_my_account(bigint);

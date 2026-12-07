-- Fallou Chat Voice — migração 008 (tela "Complete seu cadastro" pós-login Google)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS da migração 007. Sem ele, o app continua funcionando em modo local
-- (as funções de db.ts caem para o localStorage sem quebrar).
-- Coluna nova: profiles.age (idade em anos, 13–100, informada na tela
-- "Complete seu cadastro"; o gênero já existe desde a migração 003).

-- Idade do perfil (anos)
alter table profiles add column if not exists age integer;

comment on column profiles.age is
  'Idade do usuário em anos (tela "Complete seu cadastro" após o login com Google; 13–100).';

# Ponte 092 — reações-pet dos Momentos (só servidor, NÃO aplicada)

## Diagnóstico

O cliente atual (`Momento.tsx`) já chama `moment_reaction_counts(p_post_ids)`
e `set_moment_reaction(p_post_id, p_reaction)` e já escuta
`postgres_changes` em `public.moment_reactions` em canal separado, mas
esses objetos são da migração 067, da cadeia 061–079 que **não** foi
aplicada na produção pós-087/086/089. Resultado: RPC falha, reação fica
só no aparelho com aviso, counts vêm do espelho local. A 092 entrega só
essa fatia, reconciliada à base real — sem aplicar a 067 (que traria
`moment_pin` e trigger de mídia fora do pedido, e RPCs sem trava de
banimento/UID 1 e com Realtime morto por RLS).

## Arquivos

- `092_ponte_momentos_reacoes_pet.sql` — ponte idempotente/transacional,
  fail-closed. Checagem de filtro/colunas/except do Realtime é
  prexcept compatível: predicado montado do catálogo
  (`pg_attribute`) só com `prqual`/`prattrs`/`prexcept` que a versão
  do Postgres tem, executado dinamicamente — sem referência estática
  a coluna ausente.
- `092_fingerprint_producao_somente_leitura.sql` — leitura antes de
  aprovar e de novo na mesma sessão antes de aplicar.
- `092_ponte_momentos_reacoes_pet_rollback.sql` — contenção: revoga
  RPCs/select e tira do Realtime, preserva tabela e reações.
- `092_simulacao_pglite.mjs` — **64 ok, 0 falhas** na fixture da
  produção conhecida (reações ausentes, marcos 089/091 como stubs).

## O que a ponte faz

- Tabela `moment_reactions` (PK `post_id+uid` = uma reação por usuário
  por post; check dos 6 pets; FK para `moments_posts` cascade;
  `created_at`/`updated_at`). Forma prévia da 067 é reconciliada sem
  perder dado; forma desconhecida aborta sem aplicar nada.
- RPCs nas assinaturas exatas do cliente: `set_moment_reaction` devolve
  `boolean` (null remove, outro pet troca via upsert, toggle é do
  cliente); `moment_reaction_counts` devolve
  `(post_id, reaction, total, mine)`, teto de 200 ids, duplicado/null
  tolerados. Quem reagiu em post alheio não vaza por RPC.
- Identidade só do servidor (`falou_moment_reaction_actor`): UID 1 só
  com prova do dono (perfil UID 1 sem prova não reage como dono);
  comum/staff com sessão vinculada (`auth_id = auth.uid()`), cadastro
  completo (ou staff verificada, como o `falou_can_insert_moment` da
  087) e sem banimento vigente. Banido/incompleto/sem sessão: RPC
  recusa com 42501 e o cliente cai no aviso local honesto.
- Post visível para reagir: não oculto, kind conhecido
  (moment/momento/story), story viva. Oculto/expirada/inexistente =
  `false` sem distinguir motivo. Remover a própria reação é sempre
  permitido. Counts nunca incluem post oculto; story expirada só para
  o autor.
- Realtime: tabela entra em `supabase_realtime`, replica identity
  default (sem FULL). Select direto mínimo para o evento existir:
  authenticated lê só a própria reação e as reações aos próprios posts
  (é o payload do "voa + Alguém reagiu ao seu momento"); terceiro não
  lista quem reagiu em post alheio. Escrita direta proibida
  (insert/update/delete só por RPC security definer).
- Grants mínimos: anon/public sem nada; authenticated só execute nas
  RPCs/helper e select nas 5 colunas sob policy. Pré/pós-condições
  abortam em divergência (helper trocado, overload, policy/trigger/
  grant desconhecido, dado prévio fora das regras, UID 1 duplicado).

## Não conflita com 091/089/086/087

Objetos disjuntos: não toca `profiles`/`moments_posts` (só lê), painel/
economia (091), DM oficial (089), salas (086). Pode aplicar antes ou
depois da 091; concorrência na mesma hora cai no `lock_timeout` e
aborta limpo. A simulação confere hash de stubs 089/091 e dos helpers
antes/depois. **Não aplicar a 067 depois** sem reescrita: ela
rebaixaria estas RPCs.

## Decisões e limites honestos

1. **Autor vê quem reagiu ao próprio Momento** (uid+pet+hora), via
   select/Realtime. É o que o cliente já espera para a animação; sem
   isso o evento morre por RLS (falha da 067). Se Gabriel quiser
   anonimato total até para o autor, o cliente precisa mudar junto.
2. **E-mail confirmado não é exigido do usuário comum** — mesma barra
   social de comentar/curtir da 087, e a verificação por e-mail está
   desligada na fase de teste (e-mail temporário). Staff com painel
   revogado continua podendo reagir como usuário comum (reagir não é
   ação de painel); banido, não.
3. **Sem FK para `profiles`** de propósito (não acoplar com reset de
   UID da 091/exclusão de conta): reação de UID aposentado continua no
   total, mas o `mine` não migra sozinho num reset. Limpeza de reação
   em exclusão de conta é decisão futura.
4. Sem rate-limit de troca de reação (mesma superfície de curtir);
   counts de post de autor bloqueado continuam agregados (bloqueio é
   filtro do cliente, como nas curtidas).
5. Simulação PGlite não prova produção nem a entrega real do evento
   pelo Realtime do Supabase: fingerprint conferido, backup com
   restauração testada, aprovação de Gabriel e fumaça com 2 aparelhos
   (reagir/trocar/remover, autor recebe o voo, counts batem) continuam
   sendo o gate de aplicação. Nada foi aplicado nem publicado.

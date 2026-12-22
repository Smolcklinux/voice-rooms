# Momentos — reações-pets honestas (cliente, sem publicar)

Cópia de trabalho a partir de `fallou-ranking-lote/final`. Nenhuma
migração tocada: a 091 (painel) não conflita — isto é só cliente
(`Momento.tsx`, `lib/momentReactions.ts`, `momentos-casa.css`, testes).

## Auditoria do que havia (RPC 067 ausente em produção)

1. **Sucesso falso**: `react` aplicava o otimista, voava o pet e
   gravava no aparelho ANTES do servidor; se a RPC falhava, só vinha
   o toast "guardada só neste aparelho" e a reação continuava ativa
   e contada. No reload, o espelho local ressuscitava contagem 1 +
   `mine` como se o servidor tivesse aceitado. Outro usuário nunca via.
2. **Reload/polling não reconciliava**: RPC respondendo sem linha do
   post (zero reações / minha removida em outro aparelho) mantinha o
   estado velho em memória; o espelho local nunca era limpo.
3. **Realtime fraco**: evento só voava/avisava se o post fosse meu
   (story meu nem entrava), sem checar `eventType` — remoção com
   linha antiga completa voaria e avisaria "alguém reagiu". Contagem
   de outro usuário só mudava no refresh completo. E hoje o canal
   nem entrega: sem a 067 não há tabela/publication; mesmo com ela,
   `moment_reactions` tem RLS sem policy de leitura, então
   `postgres_changes` tende a não entregar para `authenticated`.
4. **Voo**: 52–60px subindo 120px com rotação, sem `key` — mesmo pet
   duas vezes seguidas não reiniciava a animação; reduced-motion
   simplesmente escondia o pet.

## Correção

- Lógica pura em `src/lib/momentReactions.ts` (testável sem rede):
  otimista, reversão só do meu delta, merge de reload, delta de
  realtime, classificação/mensagem de erro.
- Servidor não confirmou ⇒ otimista **reverte** (contagem e `mine`,
  inclusive troca e remoção), toast de erro diz o motivo
  (não liberado no servidor / sessão / recusado / momento local /
  sem nuvem / rede) e nada de "guardada neste aparelho".
- Espelho local virou chave **v2**, só com reação confirmada e nunca
  lido para exibir; a v1 do sucesso falso é abandonada.
- Reload/polling com RPC respondendo substitui o estado (zero e
  remoção inclusive); RPC falhando mantém só o confirmado em
  memória. Post com minha reação pendente não é sobrescrito.
- Uma pendente por momento (botões `disabled` + `aria-busy` + pulso
  discreto): sem corrida de RPCs fora de ordem.
- Outro usuário: delta de realtime entra na hora (INSERT/UPDATE/
  DELETE, eco meu não soma, remoção não voa/avisa, toast só no meu
  momento/story com trava de 4s) + releitura leve das contagens com
  debounce de 600ms. Sem realtime, releitura leve a cada 10s — só
  depois de a RPC responder uma vez, para não martelar servidor
  pré-067. Refresh completo de 20s e por visibilidade continuam.
- Animação fininha: pet oficial existente (44px cartão / 48px story,
  sem vetor novo) sobe 72px com pulso suave em 0,95s, só
  `transform`/`opacity`, um elemento, `key` por voo. Voo só depois
  da confirmação do servidor (ou reação de outro). Reduced-motion:
  sem viagem nem pulso, pet parado com fade.

## Limites honestos / próximo passo de servidor

- Enquanto a 067 não for aplicada (decisão separada, com backup e
  smoke), reagir em produção **vai falhar e reverter** com o aviso
  "ainda não estão liberadas no servidor" — é o comportamento
  correto, não regressão.
- Para realtime de verdade de outro usuário, o servidor precisa
  entregar o evento (publication + leitura permitida sem vazar quem
  reagiu além do necessário, ou broadcast). Até lá vale a releitura
  leve de 10s. Nada disso foi mexido aqui para não conflitar a 091.
- Não verificado em aparelho: conferir no Redmi e com 2 contas
  (reagir/trocar/tirar, erro pré-067, outro usuário aparecendo,
  reduced-motion) antes de publicar. Nada foi publicado.

## Testes

- `node tests/momentos-reacoes-honestas.test.mjs` — novo.
- `momentos-casa`, `momentos-final-88`, `momentos-sincronizacao-085`,
  `planeta-festa-momento-dm` — ok (casa/88 apontados para o novo módulo).
- `npm run build` — ok. `oxlint` nos arquivos mexidos: 0 erros
  (9 avisos pré-existentes no Momento.tsx).

## Atualização 2026-12-22 (ponte 092 preparada, NÃO aplicada)

- Servidor: ponte `092_ponte_momentos_reacoes_pet.sql` publicada no
  GitHub (commit 759dd5c3, 34231 bytes, sha256 1792a63b…c8) com
  fingerprint, rollback e simulação PGlite 64/64. Aplicação só pelo
  loader pg_net hash-locked, após fingerprint fresco + backup cifrado
  com restore testado + aprovação de Gabriel (roteiro em
  `fallou-momentos-reacoes/execucao-092/ROTEIRO-092.md`).
- Cliente: hunks reaplicados sobre a main fresca (merge 3-vias do
  `Momento.tsx`: reações honestas + toasts classificados da main;
  painel/ranking/emojis intactos). Publicar só depois do apply e do
  smoke de servidor; até lá, em produção, reagir continua falhando e
  revertendo com aviso — comportamento correto.

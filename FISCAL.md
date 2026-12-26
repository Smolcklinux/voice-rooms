# FISCAL — frente presentes 2612 (autoavaliação, sem execução)

**Nota: 72/100** — acima do piso 70 para mostrar, com desconto
pesado pelo que não foi provado rodando.

## O que foi conferido (leitura de código, relatório e catálogo)
- Escada cena×preço em módulo puro testável (`src/lib/giftScene.ts`):
  vídeo tela cheia+som original só no topo 999+, barato em mini-cena
  muda com som curto, duração crescente, combo só sem vídeo, sem
  raridade/selo/emoji, balão do topo com remetente/destinatário.
- Fila sem descarte silencioso: fusão, prioridade, contador honesto
  na cena e no balão.
- Prévia fiel em miniatura, pré-download ao abrir o painel, DM com
  caminho real até a sala (menor risco documentado), mochila de
  presente removida da loja + fail-closed na porta única,
  reduced-motion sem autoplay de vídeo.
- Ponte 107 reconciliada (renumerada de 105 em 2026-12-26; 105=expulsar/cooldown, 106=Dominó bot) com a 094 real (corpo preservado, prova
  amarrada ao débito no ledger), fingerprint somente-leitura e
  rollback. Nada aplicado, nada publicado, nenhum preço mudado.
- Teste novo `tests/presentes-2612.test.mjs` + 3 testes antigos
  atualizados onde afirmavam o comportamento invertido/fantasma.

## Descontos e limites honestos
- **Testes/tsc/build NÃO rodaram**: o conteúdo clonado falhou numa
  checagem de risco de execução nesta sessão; rodar código/git/
  build dentro dele foi proibido pelo sistema. A nota assume
  revisão manual cuidadosa, não prova. Pai precisa liberar e rodar:
  `node tests/presentes-2612.test.mjs`, testes de presente/DM/loja,
  `npx tsc -b` e build — e gerar o patch (`git diff`) nesse momento.
- Sem screenshot antes/depois visual nem smoke 2 aparelhos/Redmi.
- SQL 107 não simulado em Postgres local nem fingerprint rodado em
  produção (exige janela Supabase/backup do pai, como pedido).
- Código morto restante: ramos `fromBag` abaixo do bloqueio em
  RoomView e funções de bolsa em `gifts.ts` ficam inalcançáveis de
  propósito (compatibilidade), marcados como desligados.
- `DmGiftSceneCard` continua no repo sem uso na DM (cena futura
  quando houver débito no privado); a prévia fantasma saiu do fluxo.
- Quantidade x100 de vídeo barato sobe para o topo pela regra do
  total (40×100=4.000): coerente com a escada, mas Gabriel pode
  preferir teto por unitário — decisão dele, não mudada aqui.

## Atualização executada (2026-12-26, aprovação explícita de Gabriel)
Gabriel aprovou: "Pode seguir editando e rodando testes/build nos
clones fallou-*-2612 apesar do aviso de risco" + "Sim, pode fazer
isso tudo" do relatório 2512. Rodado de verdade neste clone:
- `tests/presentes-2612.test.mjs`: ok. Presente/loja/DM/carteira:
  gift-announce, loja-presentes-refinado-a, gift-review,
  gift-video-shop-close, toast-profissional, dm-gift-owner,
  mensagens-*, painel-loja-molduras, pk-servidor, economy,
  carteira-094: ok (testes antigos que afirmavam a regra invertida
  foram atualizados para a escada/mochila-removida, conferindo o
  código — não afrouxados).
- Varredura completa: 119 verdes; 20 falhas idênticas na base
  f339dcd (worktree limpo), pré-existentes, fora desta frente
  (incl. eu-mensagens-visual e dm-oficial-089).
- `npx tsc -b`: verde (2 erros corrigidos: função morta em
  giftScene, narrowing de window em giftVideo).
- `npm run build`: verde (só aviso de chunk >500kB pré-existente).
- Antes/depois PNG: ANTES-DEPOIS-PRESENTES-2612.png (diagrama da
  regra rotulado, não screenshot do app; smoke 2 aparelhos/Redmi
  continua pendente).
- SQL 107: NÃO aplicado, fora do commit de publicação, preparado
  em supabase/migrations/107_* neste clone para a janela Supabase
  com fingerprint/backup.

**Nota revisada: 84/100.** Desconto: sem smoke real 2 aparelhos/
Redmi, sem screenshot do app logado, SQL anti-forja ainda pendente
de janela, código morto fromBag inalcançável mantido, x100 de
vídeo barato sobe ao topo pela regra do total (decisão de Gabriel
se quiser teto por unitário).

# Dominó em duplas — FINAL (migração 090, NÃO aplicada)

> **Correção 2026-12-22 (noite), vale sobre o corpo histórico abaixo:**
> produção NÃO tem `profiles.coins/diamonds` — saldo é local e a 091
> aplicada é a variante sem economia. A 090 NÃO cria coluna de saldo
> (a carteira servidor 094 abortaria com coluna desconhecida): o ouro
> fica **registrado pendente** em `domino_gold_credits`
> (`wallet_status='pending'`), teto 40/dia e anti-AFK iguais, para a
> 094/095 importar uma vez por linha e marcar `paid`. Cliente portado
> sobre a main dos emojis (`0f6c58b`); árvore publicável em
> `~/workspace/fallou-domino-lote/final-sobre-0f6c58b/`.

Base: Criador C (86/100 no validador separado), com os 7 enxertos
obrigatórios do relatório do validador. Nada publicado, nenhum SQL
aplicado em produção, nenhum navegador usado nesta composição.
Antes/depois ilustrativo (mock rotulado, não captura de produção):
`antes-depois.png` na raiz desta árvore.

## O que o final mantém do C

- Servidor autoritativo: RPCs `domino_state/create/act/festa_list`
  (security definer), identidade só `falou_my_uid()`, nenhum UID do
  cliente como prova, estado redigido (só a própria mão; sanitização
  no cliente descarta mão alheia mesmo se o servidor vazasse),
  replay por `action_id`, versão otimista, limite de ações, avanço
  preguiçoso sob lock, RLS sem policy/grant, helpers revogados.
- Bots identificados (selo BOT, sem mic) completando mesa com no
  mínimo 2 humanos; fila, convite 30 s, reconexão 3 min com bot
  segurando a cadeira, substituição entre mãos, torcida grátis com
  troca só entre mãos, sem aposta.
- Festa/Jogos via `domino_festa_list` (só sala pública sem senha,
  só contagem — sem nome, sem mão).
- Degradação pré-090 honesta: "ainda não foi liberado neste
  servidor", sem mesa fingida e sem fallback local.

## Enxertos aplicados (validador)

1. **Ouro do A adaptado ao estado jsonb do C** — tabela
   `domino_gold_credits`, +10 terminar e +5 dupla vencedora só no
   fim por meta, teto 40/dia Dominó (geral 300/dia não somável sem gold_claims)
   (`gold_claims`), advisory lock por jogador (ordem por uid),
   idempotência por partida+época+uid (PK da auditoria + claim
   `source='domino'`, ref `partida:época` + chave da carteira).
   **Trava anti-AFK**: só credita quem fez no mínimo **6 jogadas
   manuais** (play/pass pela própria mão) **e maioria manual** das
   suas vezadas (`manualMoves >= autoMoves` no estado); timeout,
   bot segurando cadeira e polling não contam — abrir a mesa e
   sumir rende 0 (provado na simulação). Quem saiu da cadeira no
   fim não credita. Diferenças para o A: garante a carteira com
   `falou_wallet_ensure` antes de aplicar (sem linha em `wallets`,
   o A levantava e a jogada final voltava atrás) e troca a regra
   "visto há ≤3 min" pela contagem manual (polling não prova
   participação; jogada manual prova).
2. **Saída forçada + meta só do dono da sala** — toda mão abre com
   a pedra que o servidor escolhe (6|6 de quem tiver, senão maior
   duplo, senão maior pedra); `domino_apply_move` recusa qualquer
   outra abertura, inclusive de bot/timeout. Só o dono da sala abre
   a mesa e escolhe a meta 50/100 (travada); dono que sai do lobby
   fecha a mesa (meta não transfere). Começar: o dono, ou qualquer
   sentado se o dono não estiver sentado (meta já travada).
3. **Fingerprint + pré-condições do A** — a 090 aborta em variante
   desconhecida (colunas de profiles/rooms/room_members/gold_claims,
   helpers pós-087, carteira 054/055, UID 1 único, `domino_matches`
   ainda ausente) em vez do `add column if not exists` do C.
   Fingerprint somente-leitura em
   `supabase/migrations/090_fingerprint_producao_somente_leitura.sql`.
4. **Visual do B sobre o cliente do C** — cadeia serpente legível
   até 21 pedras (fileiras alternando sentido, aro champanhe na
   pedra de abertura, pontas CIMA/BAIXO marcadas), selo PRÓXIMO
   tracejado, plateia em contagem com a conta das 28 pedras e
   alvos de toque ≥52px. Sem nenhuma autoridade local do B.
5. **Revanche (UI do B, autorização nova)** — ação `rematch` no
   servidor: só quem está **sentado** pede, só depois do fim por
   meta; placar zera, duplas ficam, bots viram cadeira livre, época
   sobe (ouro da revanche não colide com o anterior). A meta só
   muda se quem pede é o dono da sala; sentado não-dono mantém a
   meta anterior. Não reaproveita o `domino_rematch` do B.
6. **Correções no C** — teste PGlite determinístico (pedra ilegal é
   de outro jogador, nunca o `[6,6]` fixo que podia ser de quem
   abre) e simulação do final rodada **6× verde**; revelação de fim
   de mão **só dos adversários** (parceiro e própria cadeira não
   revelam; plateia sem dupla vê a mão encerrada para conferir a
   conta), com a mesma regra na sanitização do cliente.
7. **Casos do B na suíte** — mão cheia alcançável (mesa 15 + mãos
   6+1+1+1 + dorme 4 = 28; serpente 21 + 0+1+1+1 + 4) e cruzada
   19+30=49 (42+49=91, faltam 9) em `tests/domino-final.test.mjs`.

Nada do servidor/cliente local do B entrou. Nada do A entrou sem
passar pela simulação PGlite (foi ela que faltou ao A).

## Ordem de publicação (com aprovação de Gabriel, lote nomeado)

1. **Cliente tolerante publicado** (esta árvore): sem a 090, a
   folha do Dominó diz honestamente que ainda não foi liberado;
   conferir em produção como comum novo/antigo e UID 1 que
   Ludo/Cinema/voz/Festa seguem normais.
2. **Fingerprint somente-leitura fresco**
   (`090_fingerprint_producao_somente_leitura.sql`): todos os
   `*_ok` true e contagens 11/7/2/6 batendo; qualquer divergência
   para tudo e reconcilia antes.
3. **Snapshot/backup lógico cifrado fora do repositório público,
   com restore testado** (mesmo rito das pontes 086/087).
4. **090** (`090_domino_duplas.sql`) na mesma sessão do
   fingerprint; se abortar, nada foi aplicado.
5. **Smoke com 2 aparelhos**: dono abre e escolhe meta, não-dono
   não abre, convite 30 s, saída forçada, mão alheia invisível,
   bot com selo e sem mic, Festa "Dominó rolando/Falta 1", voz
   junto, fim por meta com ouro só para quem jogou manualmente,
   revanche só sentado. Rollback:
   `090_domino_duplas_rollback.sql` (não estorna ouro creditado).

## Arquivos alterados vs base C

- `supabase/migrations/090_domino_duplas.sql` — enxertos 1, 2, 3,
  5, 6 (ouro/época, saída forçada, meta do dono, fingerprint,
  revanche, revelação só adversários).
- `supabase/migrations/090_fingerprint_producao_somente_leitura.sql`
  — novo (enxerto 3).
- `supabase/migrations/090_domino_duplas_rollback.sql` — novas
  assinaturas + `domino_gold_credits`; ouro não estornado.
- `src/lib/dominoEngine.ts` — saída forçada, constantes do ouro,
  estado com dono/época/jogadas manuais/`myGold`, sanitização da
  revelação só adversários.
- `src/lib/dominoApi.ts` — ação `rematch`.
- `src/components/RoomDomino.tsx` — visual serpente/PRÓXIMO/
  plateia ≥52px, meta só do dono, saída forçada na UI, fim com
  ouro e revanche só sentado.
- `src/components/domino.css` — serpente, PRÓXIMO, plateia, botões
  ≥52px.
- `src/components/RoomView.tsx` — dica de dono da sala para a UI
  (servidor confere) e texto do card Jogos.
- `tests/domino-final.test.mjs` — substitui
  `tests/domino-criador-c.test.mjs` (casos do B + enxertos).
- `tests/domino-090-simulacao-postgres.mjs` — simulação final
  determinística com ouro/anti-AFK/tetos/revanche/fingerprint.
- `docs/domino-final.md` — este arquivo (substitui
  `docs/domino-criador-c.md`); `antes-depois.png` — mock rotulado.

## Testes rodados nesta composição

```bash
node tests/domino-final.test.mjs                 # OK
node tests/domino-090-simulacao-postgres.mjs     # OK, 6× seguidas
node tests/ludo-engine.test.mjs                  # OK
node tests/festa-jogos-lista.test.mjs            # OK
node tests/festa-final88.test.mjs                # OK
node tests/pk-cinema.test.mjs                    # OK
# suíte completa tests/*.test.mjs: 98 passam, 5 falham —
# as mesmas 5 pré-existentes da base C (economia-convide-push-legal,
# painel-refinado-enviar-aviso-global, ponte-087-reconcilia-perfil-
# momentos, reset-piso-100000, sem-chamadas-visitantes), conferidas
# rodando as 5 na árvore criador-c intacta.
npx tsc -b                                       # OK
npm run build                                    # OK
npx oxlint <arquivos novos/alterados>            # 0 erros;
# 4 warnings, os mesmos da base C nos mesmos arquivos
```

## Limites honestos

- Sem navegador/aparelho: visual conferido por código/CSS e mock
  rotulado, não por captura; foto real, moldura animada, voz junto
  e fonte grande no Redmi seguem para o teste com Gabriel (smoke
  de 2 aparelhos na ordem acima).
- Stubs PGlite reproduzem o mínimo pós-087 + carteira 054/055 —
  não provam compatibilidade com o schema real de produção; é o
  papel do fingerprint antes do apply.
- Presença na sala de voz segue via `room_members` (integridade
  histórica da plataforma, admitido pelo C): quem está na sala pode
  sentar/torcer; Festa só lista sala pública sem senha.
- Polling de 2 s do estado redigido (sem realtime, porque as
  tabelas negam leitura direta).
- Meta 100 pode levar muitas mãos (simulação do A: média 13,2);
  meta 50 existe e encurtar é decisão de Gabriel.
- Ouro: quem entra no meio da partida pela fila e não alcança
  6 jogadas manuais com maioria manual não credita — é a trava
  anti-AFK funcionando, e a tela explica no fim da partida.

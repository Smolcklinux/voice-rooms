# Presentes 2612 — antes/depois rotulado (comportamento, sem screenshot)

Base: produção `f339dcd`, clone fresco em `~/workspace/fallou-presentes-2612/repo`.
SQL 107 não aplicado (renumerada de 105 em 2026-12-26). Testes/tsc/build rodados e verdes em
2026-12-26 com aprovação explícita de Gabriel (ver FISCAL.md).
ANTES-DEPOIS-PRESENTES-2612.png é diagrama rotulado da regra,
não screenshot do app; smoke 2 aparelhos/Redmi pendente.

| # | Antes (f339dcd) | Depois (este lote, local) |
|---|---|---|
| 1 Escada | Buquê 40 e Pet DJ 60 tomavam tela cheia com som por terem vídeo; Planeta 4.999 caía em cena CSS de 4,6s igual à de 499; balão global anunciava qualquer vídeo | Total decide: voo <99 (mini-cena muda p/ vídeo barato, som curto), palco 99–498 (cartão, sala visível), grande 499–998 (tela cheia), topo 999+ (tela cheia mais longa; vídeo com som original completo só aqui — Alianças/Castelo). Duração CSS cresce com preço (~2,9s em 99 → ~5,0s em 4.999). Balão só 499+. Sem combo em vídeo, sem raridade/selo; remetente/destinatário do vídeo do topo só no balão |
| 2 Prévia loja | Sem vídeo: arte parada flutuando (não era o efeito); vídeo sempre igual | Miniatura fiel: cena animada real (`GiftAnimation preview`) sem vídeo; vídeo mudo na forma da faixa (topo preenche o quadro, barato em cartão menor) + descrição honesta da faixa, quantidade contando |
| 3 Fila | FIFO teto 10, `slice(-9)`: cena paga antiga caía em silêncio; balão teto 5 descartava | Fusão mesma cena (qty/total somam), prioridade por total sem cortar a atual, teto 24 com fusão das menores preservando contagem/total, contador "N presentes juntos · X cristais / N cenas esperando" na cena; balão funde e mostra "+N presentes grandes" |
| 4 Pré-download | Vídeo só aquecia na chegada do evento/seleção | Ao abrir o painel, os 4 vídeos aquecem escalonados em idle, cancelável ao fechar |
| 5 DM presente | Botão abria prévia fantasma "ainda não dá para enviar" | Botão real: procura sala pública da pessoa e "Entrar na sala para presentear" (gate de senha do App vale); sem sala pública, diz isso com caminho; erro tem "Procurar de novo". Sala privada não vaza. Menor risco: nenhum débito novo fora de sala |
| 6 Mochila presente | Aba Mochila na loja; bolsa local editada enviava sem débito servidor | Aba removida; envio `fromBag` bloqueado na porta única (fail-closed, aviso honesto). Mochila de itens do Eu/sala (acessórios do servidor) intacta |
| 7 Reduced-motion | Vídeo de presente tocava sozinho ignorando a preferência | Vídeo nunca autoplay com reduced-motion: arte parada + quem mandou/recebeu + botão "Tocar cena" no topo; mini-cena fica na arte; fecha sozinho em ≤5s sem toque |
| 8 Anti-forja | `gift_event_verify` inexistente em produção; `gift_send_server` (094) sem event_id | Ponte 107 preparada (não aplicada): `gift_key` amarra linha ao débito, `event_ids` por destinatário, verify exige débito correspondente, fingerprint somente-leitura + rollback com o corpo exato da 094 |

Preços: nenhum mudou (exclusivos seguem proposta não confirmada).

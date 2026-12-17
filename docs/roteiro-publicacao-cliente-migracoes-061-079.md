# Roteiro de publicação — cliente + migrações 061–079

Ordem única para tirar o lote 061–079 do papel sem quebrar cadastro,
sala nem economia. Nada aqui foi aplicado/publicado por este roteiro:
ele é o passo a passo para quando Gabriel aprovar. Cada migração roda
inteira, uma por vez, no SQL Editor do Supabase (arquivo completo,
`Run`), parando no primeiro erro — nunca aplicar migração junto do
rollback dela, nunca pular número.

## Premissas (conferir antes de começar)

1. Migrações até a 060 já aplicadas em produção. Se não estiverem,
   parar: este roteiro começa na 061, que exige a 060.
2. Nenhuma das 061–079 aplicada ainda. Se alguma já tiver entrado,
   não reaplicar fora de ordem — conferir o que existe (funções/
   colunas) e retomar do próximo número.
3. Gabriel viu e aprovou o lote (074–079 pedem isso no cabeçalho) e
   aprovou o preço-base da bolha com prazo da 071 (preço permanente
   antigo vira preço de 7 dias). Sem essa aprovação, parar antes da
   071.
4. Inventário de contas antigas não vinculadas conferido com Gabriel
   (a 062 transforma conta não vinculada em somente-leitura até
   vincular). Sem esse inventário, parar antes da 062.
5. Backup/export recente do banco feito e janela combinada: entre
   publicar o cliente e terminar a cadeia, algumas funções novas
   falham fechadas (ver "janela" abaixo). Fazer tudo na mesma sessão,
   sem deixar a cadeia pela metade de um dia para o outro.

## Ordem

| Passo | O quê | Tipo | Por que nesta posição |
|---|---|---|---|
| 1 | Migração 061 (cadastro por RPC, UIDs aposentados) | Aditiva | RPC nova convive com o caminho velho; cliente novo já pode nascer usando `register_profile`. |
| 2 | Publicar o cliente novo (site + API juntos) | — | A 062, a 064 e a 068 são restritivas e exigem o cliente novo no ar (cadastro pela RPC, tela de vincular conta, RPCs de sala, piso 100000 + `SESSION_VERSION` 5). Se o cliente novo já estiver publicado, conferir o bundle em produção e pular este passo — não republicar à toa. |
| 3 | Migração 062 (identidade só da própria sessão) | **Restritiva** | Só depois do passo 2 e do inventário de contas não vinculadas. Inverter quebra cadastro novo e tranca conta antiga sem caminho de vínculo. |
| 4 | Migração 063 (sala: RPCs e moderação persistida) | Aditiva | Cria as RPCs que a 064 vai exigir; cliente já publicado passa a usá-las assim que existem. |
| 5 | Migração 064 (sala: leitura mínima) | **Restritiva** | Só depois do cliente usando `room_join`/`room_chat_send`/cadeira/convite (passos 2+4). Antes disso quebra sala, chat e presença. |
| 6 | Migração 065 (economia com prova) | — | Depois da presença/prova de sala da 063–064; cliente novo já chama `gift_event_verify` e cai no caminho legado só enquanto a RPC não existe. |
| 7 | Migração 066 (privacidade, painel, abuso, upload) | — | Libera `upload_sign_reserve`, do qual a API de upload já depende (ver janela). |
| 8 | Migração 067 (Casa dos Momentos) | Aditiva | Reações/fixado confirmam no servidor; antes dela o cliente guarda só no aparelho com aviso. |
| 9 | Migração 068 (piso UID 100000) | **Restritiva** | Só depois do cliente novo (passo 2). Só muda o piso — **não apaga dado nenhum**. O reset completo é etapa separada, com decisão própria de Gabriel, e não faz parte deste roteiro. |
| 10 | Migração 069 (painel refinado: Enviar) | — | Envio novo do painel falha fechado sem ela; aplicar logo na sequência para fechar a janela. |
| 11 | Migração 070 (aviso global endurecido) | — | Revisão da seção de avisos da 069; mantém o contrato do cliente. |
| 12 | Migração 071 (bolha com prazo) | — | Exige o preço-base aprovado (premissa 3). Cliente novo sem ela recebe erro visível ao comprar/renovar bolha, sem débito. |
| 13 | Migração 072 (saco/roleta com prova) | — | Depende de presença (063) e prova (065). |
| 14 | Migração 073 (PK no servidor + presente por destinatário) | — | Cliente já tem fallback legado enquanto `room_pk_start` não existe; com ela, placar passa a derivar do servidor e o presente para várias pessoas ganha prova por destinatário (`event_ids`) — ver a janela 065–073 abaixo. |
| 15 | Migração 074 (ID de sala numérico + banir só a sala) | — | Colunas `banned_*`/`legacy_code` nascem protegidas por trigger contra o dono (só painel muda). Redefine `room_get_by_code`/`room_join` (063) resolvendo `legacy_code` — código antigo continua achando/entrando na sala pelo servidor, devolvendo o código atual. |
| 16 | Migração 075 (apagar DM; Oficial só `/clear` UID 1) | **Restritiva** | Fecha o delete direto em `direct_messages`. Cliente novo já apaga pela RPC e só usa o delete direto enquanto a RPC não existe — por isso ela vem depois do cliente, nunca antes. |
| 17 | Migração 076 (capa template + anúncio da sala) | — | Relaxa a capa `preset:` e cria `rooms.announcement`. Redefine `falou_protect_room` — as proteções da 074/079 moram em triggers próprios e não são apagadas aqui. |
| 18 | Migração 077 (feedback para o marketing) | — | Fila do painel; número de WhatsApp não vai no cliente nem na migração. |
| 19 | Migração 078 (stories só foto) | — | Cliente já publica story só foto; o servidor passa a recusar vídeo/áudio/texto. |
| 20 | Migração 079 (atividade ao vivo da sala) | — | Colunas `live_activity*` protegidas por trigger contra o dono (só a RPC de dono/admin grava). Sem ela, a aba Jogos usa tema + gente agora. |

## A janela entre o cliente e o fim da cadeia

O cliente novo foi feito para não quebrar com o servidor antigo, mas
nem tudo tem fallback — o que falta falha fechado e sem abrir buraco
(quase sempre sem débito; a exceção é o presente multi na janela
065–073, abaixo). Até cada migração entrar, fica assim:

- Upload de foto/vídeo (inclusive foto de cadastro): a API exige
  `upload_sign_reserve` (066) e responde erro sem ela. É o item mais
  sensível da janela — não deixar a cadeia parada antes da 066.
- Envio novo do painel /pn: falha fechado até a 069.
- Comprar/renovar bolha: erro visível, sem débito, até a 071.
- Presente para várias pessoas (multi-destinatário) na janela
  065–073: com a 065 já aplicada e a 073 ainda não, o
  `gift_send_server` debita e registra o total, mas ainda não devolve
  `event_ids` (prova por destinatário). O cliente novo manda os
  eventos sem prova e, como `gift_event_verify` já existe desde a
  065, cena/PK/balão caem fechados (`unproven`) para os
  destinatários — presente pago, sem cena. Presente para 1 pessoa
  segue provado normalmente. Não deixar a cadeia parada entre a 065
  e a 073; é a 073 que fecha essa janela.
- PK, apagar conversa, feedback, atividade ao vivo da sala: caminho
  legado/local honesto até 073/075/077/079 respectivamente.
- Cadastro, sala, chat e presente: fallback para o caminho atual só
  enquanto a RPC não existe; recusa de regra do servidor novo nunca
  cai para o caminho antigo.

## Conferência depois de cada passo restritivo

Parar e conferir antes de seguir; erro em qualquer item = parar a
cadeia e decidir com Gabriel (rollback só do passo que quebrou, nunca
da cadeia inteira no escuro).

- Depois da 062: conta nova cadastra e completa; conta antiga
  vinculada entra; conta não vinculada só lê e consegue vincular;
  perfil alheio não mostra idade oculta nem código de sala privada.
- Depois da 064: duas contas, uma dentro e uma fora da sala privada/
  com senha — quem está fora não lê chat/presença/presentes; quem
  está dentro entra, senta, fala e recebe em tempo real, sem refresh.
- Depois da 068: cadastro novo continua funcionando e nenhum UID
  comum novo nasce abaixo de 100000 (sem reset, quem entra ainda sai
  do contador antigo — esperado, ver cabeçalho da 068).
- Depois da 075: apagar conversa com pessoa funciona; Fallou Oficial
  não apaga pelo usuário; `/clear` só responde ao UID 1.
- Depois da 074 e da 079: dono não desbane a própria sala nem forja
  `legacy_code`/`live_activity` pela API; painel bane/desbane a sala
  e o sinal de jogo/Cinema aparece na aba Jogos. Sala resetada pelo
  painel: buscar e entrar pelo código ANTIGO (letras) acha a sala e
  devolve o ID numérico novo; privada alheia pelo código antigo
  continua sem confirmar que existe.
- Fim da cadeia (079): fumaça completa como usuário comum e como
  usuário novo — cadastro, sala, presente, Momentos, DM, painel
  (UID 1) — e conferir em produção, não só local.

## Rollback

- Cada migração tem o seu `_rollback.sql` ao lado. Rollback é
  emergência de um passo, não desfazer o lote: vários reabrem o
  buraco que a migração fechou (064 volta leitura pública, 075 volta
  delete direto que alcança o Oficial, 062 volta a identidade
  transitória).
- Rollback da 074 mantém IDs já resetados para números e o
  `legacy_code` (voltar ao código antigo quebraria links
  compartilhados).
- Nunca rodar migração e rollback na mesma sessão "para testar" em
  produção.

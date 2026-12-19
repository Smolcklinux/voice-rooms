# Roteiro de publicação — pontes 087→086; cadeia 061–079 BLOQUEADA

> ## ⛔ CADEIA 061–079 PÓS-087: BLOQUEADA / HISTÓRICA — NÃO EXECUTAR
>
> Depois que a ponte **087** entrar, **nenhum passo antigo deste
> roteiro (premissas 1–5, tabela de ordem 1–20, janela,
> conferências e rollbacks da cadeia) é executável**. Eles ficam
> abaixo só como histórico/insumo para a reescrita reconciliada
> da cadeia com a 087. Rodar a cadeia como está quebraria o
> cadastro: a `register_profile` da **061 tem 13 parâmetros** e a
> da 087 tem os mesmos 13 + `p_requested_uid` com default — a 061
> **criaria um overload** (duas funções) e a chamada do cliente
> com 13 nomes ficaria ambígua no PostgREST, além de policies/
> grants/colunas que a 087 já fechou serem reabertos/regredidos
> por passos escritos para o schema pré-ponte.
>
> **Ordem canônica executável (cada ponte com aprovação própria
> de Gabriel, em janela separada):**
>
> 1. **087** (perfil + Momentos; premissa 0 abaixo) — fecha a
>    brecha, grava o estado privado `falou_bridge_087_state`
>    (`applied_at` da primeira aplicação, preservado em
>    reaplicação/rollback) e o marcador
>    `registration_completed_at`.
> 2. **086** (sala/ID numérico; premissa 0b) — depois da 087 ela
>    **não regride o vínculo**: o `link_my_auth_id` da 086 carrega
>    a mesma proteção holder-staff da 087 (holder UID 1–50 nunca
>    é solto por link de outro perfil) e a 086 não toca
>    register/clamp/grants/policies de `profiles` nem o estado
>    da 087. Se a 086 já tiver entrado antes da 087, não
>    reaplicar por causa do link: a 087 já substitui o link pela
>    mesma semântica protegida.
> 3. **061–079: nada**, até existir roteiro novo reescrito e
>    reconciliado com a 087 (e aprovado). A **085 nunca** entra,
>    antes nem depois da 087.
>
> Nada aqui foi aplicado/publicado por este roteiro. Cada ponte
> roda inteira, uma por vez, no SQL Editor do Supabase (arquivo
> completo, `Run`), parando no primeiro erro —
> nunca aplicar migração junto do rollback dela.

> **Estado real conferido somente leitura em 2026-12-18
> 18:04–18:14 (lacunas fechadas depois, também somente leitura):**
> `profiles` com 51 colunas, presença `last_seen_at`, sem
> `coins`/`avatar`/`is_staff`, 1 perfil (UID 1), duplicados 0,
> policies insert/select `true` e update `auth_id` null/próprio;
> `moments_posts` com 14 colunas `body`/`image_url`/snapshot,
> `kind='moment'`, sem `media`/`caption`, 0 posts, insert de não
> vinculado ou dono, select `true`, update/delete do dono;
> comments/likes/story_views com policies antigas;
> `my_cloud_profile()` função 0-arg ampla; assinaturas legadas
> `profile_uid_collision(p_uid)`,
> `admin_set_moment_hidden(p_moment_id,p_hidden,p_reason)` e
> `delete_own_moment(p_moment_id)` (a 087 anterior abortaria limpa
> na pré-condição); grants de coluna 858 no total, nenhum
> `public`, `profiles_public` com 32 colunas gravável por
> anon/authenticated; Realtime com `profiles` e `story_views`
> dentro, `moment_likes` fora, `moments_posts`/`moment_comments`
> dentro (demais tabelas publicadas fora do escopo não são
> tocadas); 082 e 083 aplicadas fora da cadeia (relato), 081 e
> 084 seguem locais, 085 e 086 não aplicadas; `user_uid_seq`
> única sequência public, start 100000,
> incremento 1, `last_value=100000`, `is_called=true` (Lago já
> chamado, próximo 100001); plano Free sem backup/PITR. As pontes
> **087** (supersede a 085 — **085 nunca entra**) e **086** estão
> escritas, reconciliadas localmente a esse estado e **não
> aplicadas**, cada uma com aprovação própria, na ordem
> **087 → 086**. As 061–079 estão **bloqueadas/históricas
> pós-087** até reescrita reconciliada; a ordem antiga abaixo
> **não é executável**. Nada foi publicado nem aplicado por esta
> reconciliação local.

## Premissas executáveis das pontes (0 = 087, 0b = 086)

> As premissas 1–5 e tudo depois da 0b são o roteiro antigo da
> cadeia: **histórico, não executável pós-087** (ver banner).

0. Ponte **087 v6** (reconciliação perfil + Momentos com a
   produção real acima; supersede a 085 — **não aplicar a 085**)
   na sequência curta da mesma sessão, sem misturar a frente de
   sala 086. O gate de conferência da **v3 ficou vermelho**
   contra o snapshot real (abortaria limpa, sem aplicar nada):
   `next_user_uid()` vigente é invoker, o inventário `falou_*`
   capturou legadas reais (`falou_account_link_state`,
   `falou_frame_allowed` de 3 args, `falou_promotion_panel_guard`
   em `uid_promotions`, `falou_session_owner_uid`,
   `falou_session_uid`, `delete_my_account`) e o clamp vigente
   cita `NEW.coins` sem isenção na v3. A v4 aceita só a forma
   exata de cada uma (corpo/trigger preservados, execute com
   destino fechado, `frame_allowed` preservando o execute de
   authenticated, isenção do clamp só no proname exato em
   `profiles` com dono conhecido) — aprovação da v3 **não**
   cobre a v4. Fingerprint fresco de 2026-12-19 08:43–08:56
   mudou a produção de novo e a **v4 abortaria** na pré-condição
   legada/inventário: `falou_frame_allowed` vigente é
   `(p_uid bigint, p_frame text, p_level integer)` delegando,
   com overload `(…, p_level integer, p_xp integer)`; colunas
   `moments_posts` 15, `moment_comments` 13, `moment_likes` 6,
   `story_views` 6 (**nomes/tipos das extras não fornecidos**);
   execute aberto em link/delete/account/frame/session/next,
   policies do escopo 15, Realtime com likes e sem `profiles`,
   sequência aberta para anon/authenticated. A **v5** aceita só
   as duas assinaturas integer exatas do frame (retorno boolean,
   dono conferido, secdef/invoker livre só nelas porque o
   fingerprint não forneceu e o execute fecha: anon/public
   fora, authenticated efetivo preservado) e **aborta listando
   nome/tipo** de qualquer coluna fora do conjunto conhecido
   nas 4 tabelas — sem os nomes/tipos/NOT NULL/default das
   extras no dump revisado, o gate fica **vermelho por desenho**
   e nada é aplicado. A promessa mudou materialmente de novo:
   exige antes/depois v5 e aprovação nova de Gabriel — a
   aprovação da v4 **não** cobre a v5. Dump fresco v6 de
   2026-12-19 12:30–12:38 UTC (16 blocos) prevalece: colunas
   `profiles` 51, `moments_posts` 14, `moment_comments` 6,
   `moment_likes` 4, `story_views` 3, `profiles_public` 32
   (as extras 15/13/6/6 não se confirmaram); policies 13;
   grants tabela 162/coluna 1738; triggers 14 (comentário
   `falou_protect_moment_comment` sem `_insert`); Realtime 13
   com `profiles`/`moments_posts`/`moment_comments`, sem
   likes/views; canônicas `admin_set_moment_hidden(p_post_id,
   p_hidden, p_reason default)`, `delete_own_moment(p_post_id)`,
   `delete_own_moment_comment(p_comment_id)`,
   `link_my_auth_id(p_uid)`, `profile_uid_collision(p_uid,
   p_email)` execute anon+authenticated, `my_cloud_profile()`
   TABLE 22, `delete_my_account(p_uid)`, `register_profile`
   ausente; `next_user_uid()` invoker execute aberto corpo
   `select nextval('user_uid_seq')` não qualificado;
   `falou_frame_allowed` text 3 args + text/bigint 4 args
   secdef execute fechado (não é o integer da v5). A **v6**
   aceita só isso + estados anteriores da v5, aborta variante,
   fecha frame p/ public/anon/authenticated preservando o
   mérito via wrapper `falou_frame_allowed_self` (só próprio
   UID) + `falou_clean_tags` só authenticated, e converte
   select/insert de likes/story_views p/ grant de coluna.
   Gabriel aprovou dump + backup + publicar a v6
   (antes/depois v6); aprovação da v5 **não** cobre a v6.
   (a) **Dump read-only revisado** do cabeçalho da 087 em produção
   (colunas/constraints/índices/policies/grants de tabela e
   coluna/triggers/inventário de funções secdef executáveis e
   views sobre o escopo/dependentes/`profiles_public` definição e
   dependentes/sequência com `pg_sequences` +
   `select last_value, is_called from public.user_uid_seq` —
   **nunca `nextval` para conferir** —/contagens/duplicados/
   publication completa + replica identity) conferido contra o
   estado real; divergência desconhecida aborta na pré-condição.
   (b) **Backup lógico bloqueante sem Pro — REFAZER para a
   v6**: o backup verde anterior à v4 não cobre o dump fresco
   v6 (frame/colunas/policies/Realtime/execute mudaram).
   Gerar backup novo cifrado fora do repo (diretório 700/
   arquivo 600), manifesto SHA-256 sem dado sensível e
   **restore testado local** sobre o estado vigente do dump
   v6 (nenhum dado/passphrase neste roteiro ou no repo).
   Limites: não
   restaura `auth.users`/senhas/
   sessões/OAuth, mídia, config, roles nem PITR. Sem backup
   válido, a 087 não roda — e backup verde **não** é aprovação.
   (c) Gabriel aprovou dump + backup + publicar a 087 v6 (antes/depois v6); (d) cliente compatível publicado
   antes ou logo depois, na mesma sessão (variantes real primeiro
   `body`/`image_url`/`last_seen_at` sem quebrar
   `media`/`caption`/`last_seen`; hide/delete tentam `p_post_id`
   e só em PGRST202 caem para `p_moment_id` da mesma função;
   `profile_uid_collision` só canônica, sem oráculo legado nem
   select de e-mail; UID alocado validado staff ou >=100000;
   presença `last_seen_at` primeiro; não escreve direto como
   outro UID, não lê motivo/by nem `room_code` por select direto,
   assinatura Realtime de `profiles`/`story_views` fora do
   cliente); (e) aplicar a 087 inteira uma vez (erro = nada
   aplicado); (f) Lago reabre e completa o cadastro — nasce UID
   100000 se livre, vinculado, pendentes reenviam 1 cópia só
   dentro do prazo do story, conta nova comum nasce 100001+;
   (g) Gabriel (UID 1) e conta comum de teste conferem
   perfil/Momento/story, que e-mail/nascimento alheio não lê,
   que ocultar/apagar alheio recusa e que Realtime entrega
   moments/comments sem profiles/story_views/likes.
   Contratos da 087 (conferir na fumaça): assinaturas legadas
   conhecidas dropadas explicitamente antes das canônicas, função
   única sem overload/oráculo, inventário fail-closed de
   helpers/RPCs secdef executáveis/views/triggers sobre o escopo,
   trigger legado de corpo substituído dropado sem duplicar,
   staff existente próprio confirmado completa idempotente e
   staff novo/impostor recusa, ator 1 só pelo e-mail reservado
   confirmado, privilégio de coluna revogado coluna a coluna nas
   5 tabelas + `profiles_public` com pós-condição exaustiva,
   `profiles_public` só select authenticated, foto estrita e
   Momento com `media_type` coerente, nascimento imutável pelo
   marcador `registration_completed_at`, anti-squat de
   `p_requested_uid` pelo `applied_at` privado (Lago preserva
   100000; conta nova pós-087 aloca 100001+), `hidden_by` do ator
   verificado. Depois da 087, **a cadeia 061–079 está
   bloqueada/histórica** até reescrita reconciliada; nenhum passo
   antigo abaixo é executável pós-087.
0b. Ponte 086 (ID numérico da sala, inclusive UID 1 pelo próprio
   dono + `link_my_auth_id` sem retorno cego **e com a proteção
   holder-staff da 087**) é frente separada, **depois da 087**
   (ordem canônica 087→086, janelas separadas): aplicada depois
   da 087 ela não regride o vínculo — o link da 086 nunca solta
   holder de equipe (UID 1–50) por link de outro perfil, igual
   ao da 087 — e não toca register/clamp/grants/policies de
   `profiles` nem o estado/marcador da 087. Antes do cliente
   novo da frente de sala, com aprovação própria de Gabriel e
   conferência read-only (sala e `profiles.room_code` do UID 1,
   definição vigente de `admin_new_room_code`). Com ela, `rooms.legacy_code` já
   pode existir antes da 063 — a 063/066/074 foram corrigidas
   para resolver/preservar legacy e nunca regredir o reset para
   letras nem deixar UID 2/3 resetarem a sala do dono. Sem a
   086, o cliente novo mantém o reset de ID desabilitado com
   explicação (o servidor antigo, 033, geraria letras e
   divergiria `profiles.room_code`) e banir/desbanir sala
   indisponíveis até a 074 — nenhum botão fantasma.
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

## ⛔ HISTÓRICO — ordem antiga da cadeia 061–079 (NÃO EXECUTAR pós-087)

> A tabela e as seções seguintes (janela, conferências,
> rollbacks da cadeia) são o roteiro pré-ponte, mantido só como
> insumo da reescrita reconciliada. **Não rodar nenhum passo
> abaixo depois da 087** — em especial a 061, que criaria
> overload de `register_profile` (13 parâmetros sobre os
> 13 + `p_requested_uid` da 087).

| Passo | O quê | Tipo | Por que nesta posição |
|---|---|---|---|
| 1 | Migração 061 (cadastro por RPC, UIDs aposentados) | Aditiva | RPC nova convive com o caminho velho; cliente novo já pode nascer usando `register_profile`. |
| 2 | Publicar o cliente novo (site + API juntos) | — | A 062, a 064 e a 068 são restritivas e exigem o cliente novo no ar (cadastro pela RPC, tela de vincular conta, RPCs de sala, piso 100000 + `SESSION_VERSION` 5). Se o cliente novo já estiver publicado, conferir o bundle em produção e pular este passo — não republicar à toa. |
| 3 | Migração 062 (identidade só da própria sessão) | **Restritiva** | Só depois do passo 2 e do inventário de contas não vinculadas. Inverter quebra cadastro novo e tranca conta antiga sem caminho de vínculo. |
| 4 | Migração 063 (sala: RPCs e moderação persistida) | Aditiva | Cria as RPCs que a 064 vai exigir; cliente já publicado passa a usá-las assim que existem. `room_get_by_code`/`room_join` resolvem código atual primeiro e `legacy_code` depois (legacy pode ter nascido na ponte 086). |
| 5 | Migração 064 (sala: leitura mínima) | **Restritiva** | Só depois do cliente usando `room_join`/`room_chat_send`/cadeira/convite (passos 2+4). Antes disso quebra sala, chat e presença. |
| 6 | Migração 065 (economia com prova) | — | Depois da presença/prova de sala da 063–064; cliente novo já chama `gift_event_verify` e cai no caminho legado só enquanto a RPC não existe. |
| 7 | Migração 066 (privacidade, painel, abuso, upload) | — | Libera `upload_sign_reserve`, do qual a API de upload já depende (ver janela). `admin_new_room_code`/`admin_delete_room` reaplicam a semântica numérica da ponte 086 (matriz UID 1/2/3, legacy, estado, `profiles.room_code`) — nunca letras. |
| 8 | Migração 067 (Casa dos Momentos) | Aditiva | Reações/fixado confirmam no servidor; antes dela o cliente guarda só no aparelho com aviso. O trigger de insert reaplica o mesmo trecho seguro da ponte 085 (story só foto, URL na allowlist, prazo da intenção preservado) — não regride a ponte. |
| 9 | Migração 068 (piso UID 100000) | **Restritiva** | Só depois do cliente novo (passo 2). Só muda o piso — **não apaga dado nenhum**. O reset completo é etapa separada, com decisão própria de Gabriel, e não faz parte deste roteiro. |
| 10 | Migração 069 (painel refinado: Enviar) | — | Envio novo do painel falha fechado sem ela; aplicar logo na sequência para fechar a janela. |
| 11 | Migração 070 (aviso global endurecido) | — | Revisão da seção de avisos da 069; mantém o contrato do cliente. |
| 12 | Migração 071 (bolha com prazo) | — | Exige o preço-base aprovado (premissa 3). Cliente novo sem ela recebe erro visível ao comprar/renovar bolha, sem débito. |
| 13 | Migração 072 (saco/roleta com prova) | — | Depende de presença (063) e prova (065). |
| 14 | Migração 073 (PK no servidor + presente por destinatário) | — | Cliente já tem fallback legado enquanto `room_pk_start` não existe; com ela, placar passa a derivar do servidor e o presente para várias pessoas ganha prova por destinatário (`event_ids`) — ver a janela 065–073 abaixo. |
| 15 | Migração 074 (ID de sala numérico + banir só a sala) | — | Colunas `banned_*` nascem protegidas por trigger contra o dono (só painel muda); `legacy_code` pode já existir da ponte 086/063 e é preservado. Reset reaplica a semântica da 086 (gerador confere legacy; alvo UID 1 só ele mesmo); banir sala do UID 1 proibido e desbanir alvo UID 1 recusado. Redefine `room_get_by_code`/`room_join` (063) resolvendo `legacy_code` — código antigo continua achando/entrando na sala pelo servidor, devolvendo o código atual. |
| 16 | Migração 075 (apagar DM; Oficial só `/clear` UID 1) | **Restritiva** | Fecha o delete direto em `direct_messages`. Cliente novo já apaga pela RPC e só usa o delete direto enquanto a RPC não existe — por isso ela vem depois do cliente, nunca antes. |
| 17 | Migração 076 (capa template + anúncio da sala) | — | Relaxa a capa `preset:` e cria `rooms.announcement`. Redefine `falou_protect_room` — as proteções da 074/079 moram em triggers próprios e não são apagadas aqui. |
| 18 | Migração 077 (feedback para o marketing) | — | Fila do painel; número de WhatsApp não vai no cliente nem na migração. |
| 19 | Migração 078 (stories só foto) | — | Reaplica o mesmo trecho seguro da ponte 085/067 (story só foto, URL na allowlist, prazo preservado sem estender no retry); ordem final sem regressão. Rollback da 078 não reabre story não-foto. |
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
  compartilhados). Rollbacks da 066/074/086 nunca reabrem o
  gerador de letras nem deixam UID 2/3 resetarem a sala do
  dono; o da 086 é fail-closed para o alvo UID 1 (comum segue
  numérico) e não apaga legacy com dado.
- Rollback da 085: **nunca** (a 085 não entra antes nem depois
  da 087). Com a 087 aplicada, o rollback que vale é o da
  **087**: contenção fail-closed (register/link recusam com a
  mesma assinatura, policies/grants/guards fechados — inclusive
  corrigindo drift de grant de coluna de volta ao canônico e
  `profiles_public` gravável de volta a só select authenticated,
  Realtime com profiles/story_views/moment_likes fora e
  moments/comments dentro, sem backup lógico válido não há
  restauração do antes no Free —, marcador
  `registration_completed_at` e estado
  privado `falou_bridge_087_state` com o `applied_at` original
  preservados, RPCs de leitura/sync do próprio e dados ficam;
  cliente compatível fica, nunca reverter para cliente que
  depende da brecha). Sem a 087 aplicada — ou com
  `link_my_auth_id`/marcador/estado ausentes — o rollback da 087
  **aborta sem instalar nada** (fail-closed) — ordem completa no
  arquivo de rollback da 087. Rollbacks da cadeia 061–079 são
  históricos junto com a cadeia bloqueada: não executar
  pós-087.
- Nunca rodar migração e rollback na mesma sessão "para testar" em
  produção.

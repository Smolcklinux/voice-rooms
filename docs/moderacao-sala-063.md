# Moderação persistente da sala (migração 063)

Admin nomeado, silenciado e lista negra da sala moram no servidor
(`room_admins`, `room_mutes`, `room_blacklist`) e sincronizam entre
aparelhos. Antes viviam só no fio/localStorage de quem agiu: admin
sumia quando o dono reentrava, banido voltava por outro aparelho sem
o dono presente e o mute não segurava o token de voz.

## Contrato cliente ↔ servidor

- A ação vale na hora pelo fio/local (sem aguardar rede) e a RPC é o
  espelho persistido em segundo plano: `room_admin_set`,
  `room_mute_set`, `room_blacklist_set` (`src/lib/db.ts`).
- Pré-063 (função ausente) ou sessão ainda não vinculada: resultado
  `legacy`, vale o comportamento de hoje (fio + localStorage), sem
  erro para a pessoa.
- Servidor novo recusando a regra: resultado `refused` e a tela avisa
  que valeu na sala agora mas não foi salvo no servidor. Nunca finge
  que persistiu.
- Ao entrar e a cada mudança (Realtime das três tabelas, publicação
  criada na própria 063), o cliente relê a moderação
  (`fetchRoomModeration`) e **mescla por união** com o estado do
  fio/local. União nunca substitui: entre 063 e 064 a RLS sem
  política devolve vazio, e vazio não pode apagar admin/mute/
  banimento conhecido. Remoção (desbanir, desmutar, tirar admin)
  propaga pelo fio de quem agiu (`room-unban`, `room-mute`,
  `room-admins`) e pela próxima entrada.
- Leitura é a da RLS da 064: admin/mute para quem lê a sala; lista
  negra só dono/admin e o próprio banido (é assim que banido em
  outro aparelho é barrado ao sincronizar).

## Semântica do silenciar (decisão)

**Silenciar é só o microfone.** A pessoa fica na cadeira, continua
no chat e pode sentar de novo; quem trava a publicação é o token de
voz (sentado e não mutado publica — `api/livekit-token.ts`). Descer,
expulsar e banir são ações separadas, com botões próprios.

Por isso, na 063:

- `room_mute_set` **não desce** ninguém (a versão anterior zerava
  `seat`/`is_speaker`, o que transformava "Silenciar" em
  "descer + silenciar" sem a tela dizer isso);
- `room_seat_take` e `room_chat_send` não barram mutado;
- `p_minutes`: `null` = desmutar, `0` = até desmutar
  (`muted_until null`, o mute da tela), `1..10080` = prazo.

## Lista negra com prazo

A tela bane por prazo ("Banir 24h"), então o servidor guarda o mesmo
prazo (`room_blacklist.banned_until`, `p_hours` no
`room_blacklist_set`; `null`/`0` = até desbanir). Sem isso o
banimento viraria permanente e invisível quando a lista local
expirasse — a pessoa continuaria barrada sem aparecer na lista para
desbanir. Vencido o prazo, `falou_room_can_enter`/`can_read`, o
token de voz e as conferências de presente/PK (065/073) ignoram a
linha. Banimento sem prazo aparece na tela com o teto do fio (31
dias), renovado a cada sincronização.

## UID 1 e dono protegidos

- UID 1 imune em toda camada: cliente nem chama a RPC, servidor
  recusa silenciar/banir o UID 1 e ele nunca entra na lista de
  admins nomeados (já pode tudo; a linha só ocuparia vaga do teto
  de 10). Listas sincronizadas filtram o UID 1.
- Dono da sala: admin não silencia, não bane e não desce o dono —
  só o UID 1 está acima dele. Só dono/UID 1 nomeia admin.

## Ordem de aplicação

Cliente pode publicar antes: sem a 063 ele cai no legado. Aplicar
063 (aditiva) e depois 064 (leitura mínima/RLS) na ordem do roteiro
`docs/roteiro-publicacao-cliente-migracoes-061-079.md`. A 063 ainda
não foi aplicada em produção quando este contrato foi escrito; as
mudanças de semântica acima foram feitas nela antes da aplicação.

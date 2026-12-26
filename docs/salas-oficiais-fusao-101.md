# Salas oficiais — fusão A+B corrigida, migração 101 (2026-12-22; porte 2026-12-23)

**Porte 2026-12-23 (Criador A):** hunks 101 sobre o head
`Smolcklinux/voice-rooms@af6e58f` (já com 095 anúncio, 096 upload
assinado, 098 termos/exclusão, 099 monitoramento, 103 cadeira/PIN,
carteira no servidor, Dominó, Ludo pop-up, emojis novos e imagem),
preservando todos esses lotes — nenhum arquivo existente copiado cru.
SQL é a variante fiscal 2026-12-23 **sem horários/plantão seed**
(agenda nasce vazia; cadastro futuro no painel após Gabriel
confirmar) e **sem o alias `/fotos`** (removido no cliente, no SQL
e nos testes; fechar Jogos é só `/fjogos`). **Nada publicado, nada
aplicado** — gates de aplicação seguem os do fiscal (fingerprint
fresco das RPCs 063/064, backup cifrado com restauração testada,
aprovação do Gabriel vendo antes/depois, SQL + cliente na mesma
sessão, smoke com 2 aparelhos).
Base original: tela do Criador A (Festa) + servidor/painel do
Criador B, com os bloqueadores do fiscal corrigidos um a um.

## As 3 salas

| ID | Sala | Pet | Horários/plantão |
|---|---|---|---|
| 101 | Bem-vindo ao Fallou | Carismático | sem seed — cadastrar no painel após confirmação |
| 102 | Sala de Jogos | Energético | sem seed — cadastrar no painel após confirmação |
| 103 | Suporte Fallou | Astuto | sem seed — cadastrar no painel após confirmação |

## Decisões tomadas nesta fusão (Gabriel confirma na aprovação)

1. **IDs/códigos 101/102/103 reservados** (preferência do fiscal).
   Seguro porque: a 101 **aborta** se 101/102/103 (ou `legacy_code`)
   já for sala de usuário — não rouba sala de ninguém; check no banco
   impede sala comum de usar 101–103 depois; cliente/API abrem
   exceção de formato só para 101–103 (sala de usuário continua
   6 dígitos; painel/reset continua exigindo 6 dígitos).
2. **Sala NÃO fixada, nasce fechada, só abre por comando no chat
   oficial (correção do Gabriel, 2026-12-22).** `/bem-vindos`,
   `/jogos`, `/suporte` abrem (UID 1–3); `/fbemvindos`, `/fjogos`,
   `/fsuporte` fecham (sem alias `/fotos` — removido no porte); `/help` (ADM/dono/staff
   UID 1–50) lista todos, inclusive `/pn` e `/clear`. Comando exato,
   sem argumento, nunca transmitido, idempotente, 20/min por ator,
   auditoria de toda tentativa válida. Fechada não aparece na Festa
   e não entra por código/voz/cadeira para os demais; donos UID 1–3
   inspecionam/configuram e fechar evicta ocupantes menos UID 1–3. Aberta aparece na lista normal, sem seção fixada. Pública,
   sem senha/PIN, 15 cadeiras, forçado por check + trigger; horário
   é só do atendimento. Painel vê todas (fechadas incluídas) via
   `official_rooms_admin_list`; lista pública só abertas.
3. **Dono plataforma no banco, UID 1–3 donos na operação**
   (Gabriel, 2026-12-22): `owner_uid=0` + `official_kind`; UID 1, 2
   e 3 agem como donos — cadeira do dono (0, se livre), moderação,
   abrir/fechar por comando e configurar (descrição, horários,
   escala, tema/só-convidados/admins da sala). Cliente: host
   "Fallou Oficial", sem `hostUid`, fora de "uma sala por usuário",
   selo Dono para UID 1–3. `officialKind` só nasce do servidor
   (`official_rooms_list` ou linha `rooms` com kind/dono 0): sala de
   usuário com código 101 antes da 101 continua visível e dele.
4. **UID 1 intocável; UID 2/3 não agem um no outro**: ninguém
   muta/desce/expulsa/bane/tranca a cadeira de UID 1; UID 2 não
   modera UID 3 nem vice-versa (só UID 1 está acima dos dois);
   staff 4–50 não modera dono. UID 2/3 não edita/desativa/apaga
   horário com outro dono escalado, não escala/desescala outro
   dono e não atribui ticket a outro dono. Descrição é dos três
   donos; identidade (slug/kind/código/título/forma: pública, sem
   senha, 15 cadeiras) é fixa, sem RPC p/ criar oficial nova.
   Anti-imitação vale p/ staff (só UID 1 usa nome oficial).
5. **Anti-imitação inclusive pré-existente**: varredura antes de
   gravar qualquer coisa aborta a migração se já houver sala/perfil
   imitando (inclusive staff), com a lista p/ revisão manual — nada é
   apagado/renomeado pela migração. Normalização com acento, caixa,
   pontuação, homóglifos cirílicos comuns e leetspeak (Sup0rte,
   F@llou). Homóglifo fora do mapa continua possível (limite).
6. **Ticket com `target_uid`**: denúncia exige alvo existente;
   acusado não lista, não lê, não responde, não resolve e não pode
   ser responsável pelo próprio caso (servidor filtra, erro é
   "ticket não encontrado"). Nota interna nunca vai ao autor; autor
   lê e responde; painel lê/responde/nota/atribui/status, fila
   paginada (50/página). Quem vê: staff 1–50 (menos o acusado) —
   Gabriel pode restringir p/ 1–10 ou 1–3 depois; denúncia contra
   UID 1 entra na fila da staff (UID 1 não é acusado invisível p/
   si mesmo se ele abrir a fila — decisão dele).
7. **Ticket sem travar testador**: não exige e-mail confirmado
   (verificação desligada hoje). Exige sessão vinculada (`auth_id`)
   + cadastro completo + sem ban, com anti-flood (5 abertos, 3/hora,
   30 mensagens/hora no ticket). Staff (horário/escala/fila) continua
   ator verificado por e-mail confirmado, sem ban/painel revogado.
8. **Cliente sem fantasma**: seção da Festa, folha, ticket e painel
   só via RPC real; sem 101 no servidor, erro honesto com "tentar de
   novo", sem cartão/protocolo local. Chaves locais do modelo A são
   apagadas ao abrir a seção e no logout.
9. **Dominó real** (090 aplicada; cliente em pop-up sobre a sala):
   na oficial, UID 1–3 entram como donos na dica de UI do Dominó.
   Abertura da mesa depende das RPCs do Dominó reconhecerem o dono
   plataforma (`owner_uid=0`) — conferir no fingerprint da janela;
   sem isso, Dominó na oficial fica fail-closed, sem fingir.
10. **Painel**: aba Salas oficiais no /pn completo (UID 1–3 gerencia
    horário/escala, edita horário existente) e aba Suporte oficial
    no painel limitado (staff 4–50 só atende ticket; horário/escala
    somente leitura p/ eles). Confirmar com Gabriel: regra antiga
    era staff 4–50 só foto/Momentos no painel.

## Entrada e moderação (patches incluídos x fail-closed)

Incluídos nesta cópia:

- Servidor: forma forçada, trigger anti-ban/reset/delete/título,
  cadeira 0 só donos UID 1–3 e fechada só donos (trigger em
  `room_members` se a tabela/coluna existir no fingerprint; senão
  aviso e gate só do cliente).
- Cliente: Festa sem seção fixada (aberta na lista normal, fechada
  filtrada; código só donos); Mensagem executa comando no chat
  oficial sem transmitir; `db.ts` mapeia oficial do servidor
  (pública/sem senha/15, sem hostUid, sem ban de sala);
  `roomModeration`/wireGuard/motores com `official`: donos UID 1–3
  na cadeira 0 e no estado de dono, staff 4–50 modera não-donos,
  UID 1 intocável e UID 2/3 sem agir um no outro (mute/blacklist
  de dono filtrados). RoomView: selo Dono UID 1–3, senta na
  cadeira 0 se livre, configura tema/só-convidados/admins e
  descrição pela folha oficial (sem título/senha/capa).
- API: `api/rooms.ts` e `api/livekit-token.ts` aceitam código
  101–103; dono 0 vira Fallou Oficial sem hostUid; fechada só
  donos; LiveKit isenta dono de blacklist/mute antigos, bloqueia
  2↔3 e staff→dono, e `room-revoke-all` preserva UID 1–3.

Fail-closed documentado (não inventado sem fingerprint de produção):

- `room_list_public`/`room_get_by_code`/`room_join`/`room_seat_take`
  (063/064, fora da cadeia aplicada): definições vigentes em
  produção são desconhecidas aqui, então a 101 **não** os redefine.
  Entrada hoje: lista direta/RPC antiga devolve a linha oficial e o
  cliente reconhece pelo servidor; conferir na sessão de aplicação
  se a RPC vigente devolve `official_kind`/dono 0 e se `room_join`
  aceita dono plataforma — se não, patch dessas RPCs entra na mesma
  sessão, antes do smoke. Sem isso, não publicar.
- Ban/reset de sala pelo painel (RPCs 074/086): trigger da 101 barra
  ban/delete/reset na oficial mesmo se a RPC tentar.
- PeerJS: autoridade remota continua autodeclarada (limite conhecido
  do app); staff oficial no fio só vale com papel conhecido local.
  Fechar de vez é token assinado/aposentar PeerJS (frente própria).
- Presença/contagem na sala oficial vem da lista comum do servidor;
  presença velha pode inflar número até a presença fresca virar fonte.

## Antes/depois (celular e computador)

Imagem dos comandos em `docs/antes-depois/comandos-antes-depois.png`,
imagem dos donos em `docs/antes-depois/donos-uid123-antes-depois.png`
e imagem dos poderes validados no servidor (botão Expulsar novo) em
`docs/antes-depois/donos-uid123-servidor-antes-depois.png`: antes = cadeira 0
staff 1–10, descrição só UID 1 e UID 2/3 podendo agir um no outro;
depois = UID 1–3 donos (cadeira 0, moderação, abrir/fechar,
configurar), UID 1 intocável e UID 2/3 sem agir um no outro.
Mocks fiéis ao comportamento; screenshot real só no smoke com a 101
aplicada em ambiente de teste — não fingido aqui.

## Evidência executada (histórico da fusão; porte reexecutado — ver relatório do porte)

- Simulação antiga `tests/salas-oficiais-101-simulacao-postgres.mjs` (142/142, schema antigo) REMOVIDA do lote schema-real 2026-12-24 — quebrava com o SQL novo; vale a sim PGlite schema-real (50 ok, 0 falhas) fora do repo, no pacote da janela.
  (PGlite, schema mínimo no formato do fingerprint): seed forma/
  horários/plantão, UID 2/3 sem tocar no UID 1, forma forçada sob
  update direto, anti-imitação nova e pré-existente abortando,
  código 101 ocupado abortando sem roubar sala, cadeira 0, ticket
  sem e-mail confirmado, acusado sem ver/responder/resolver, nota
  interna sem vazar, anti-flood/ban/incompleto/sem sessão, auditoria
  append-only, rollback + reaplicação.
- `node --test tests/salas-oficiais-101.test.mjs` — **18/18** cliente.
- Testes vizinhos executados nesta atualização (salas oficiais,
  kebab, Festa/Jogos, cadeira/mute, moderação 063 e cadeiras):
  30/30 no lote combinado.
- Poderes de dono no servidor (Gabriel, 2026-12-22 20:32):
  `official_room_owner_action` é a porta única auditada de
  mutar/desmute/descer/expulsar (cooldown 5 min)/banir/desbanir,
  anúncio (sincroniza `rooms.announcement`), Cinema, jogos
  (Ludo) e configuração (só-convidados/tema/cadeados); cliente
  só executa no fio depois do ok (`officialGate` no RoomView,
  botão Expulsar novo em Gerenciar sala) e sincroniza
  config/mutados/lista negra ao entrar via
  `official_room_live_state`. UID 1 intocável; UID 2/3 não agem
  sobre UID 1–3; mute/blacklist em dono UID 2/3 imune inclusive
  contra UID 1 (só descer/expulsar/remover por ele); staff 4–50
  modera comuns sem configurar; sem admin nomeado oficial.
  API LiveKit audita descer/expulsar/fechar-evict e o token
  respeita mute/ban/cooldown gravados. Fechar continua comando.
- Correção pós-fiscais 58/100 e 64/100: lista legada mantém salas
  comuns; sem admin nomeado oficial em nenhuma camada; hierarquia
  staff única (4–10 alvo ≥11, 11–50 só comum); revogado perde poder
  operacional; tema/só-convidados e descrição com versão no
  servidor; auditoria não vaza denúncia contra dono; presença do
  Planeta não revela oficial fechada. Correção anterior: oficial sempre 15 cadeiras; um só dono
  retransmite estado conhecido; staff não configura pelo fio/UI;
  fechada fora de Festa/Planeta/Momentos/listas; PeerJS sem fallback
  oficial e host previsível sem autoridade; cadeira 0 um ocupante e
  só alvo UID 1–3; staff/par não desce dono; fechar chama
  `official-close-evict` e derruba LiveKit de não-donos preservando
  UID 1–3; API oficial estrita e staff revogado sem poder; descrição
  500 sincronizada com anúncio e auditoria versão/hash/tamanho;
  ticket contra UID 2/3 só UID 1; triggers de moderação oficial. `tsc -b` limpo e `vite build` OK (node_modules emprestado
  do original só durante o build e removido; `dist` removido).

## Fila e publicação (nada disso foi feito)

101 é renumerável (número só no nome do arquivo). No head af6e58f
já estão 090 Dominó, 093 PIN, 094 carteira, 095 anúncio, 096 upload
assinado, 098, 099 e 103 cadeira; 097 (loja) e 100 (push) seguem
fora do repo — se entrarem antes, renumerar SQL/rollback/testes/doc
juntos. Sala 103 (Suporte) ≠ migração 103 (cadeira). Aplicação: fingerprint fresco →
backup cifrado fora do repo com restauração testada → aprovação do
Gabriel vendo antes/depois → aplicar 101 + cliente tolerante →
smoke 2 aparelhos (entrar/voz nas 3, donos UID 1–3 na cadeira 0/moderação/configuração, staff moderando
não-donos, ticket entre aparelhos, acusado sem ver, UID 2/3 sem
tocar no UID 1 nem um no outro) → conferir
produção como usuário comum e novo.

## Decisões que seguem do Gabriel

Horários/plantão reais além do UID 1 (hoje ele aparece nas 3 salas —
uma pessoa só não cumpre as 3 ao mesmo tempo); quem vê denúncia
comum (1–50 / 1–10 / 1–3) e denúncia contra UID 1 (hoje staff
UID 2–50 atende e UID 1 acusado não vê; contra UID 2/3 só UID 1);
plantão público mostra UID/nome (hoje mostra UID + cargo); pet por
sala e capa via Gemini depois; staff 4–50 atendendo ticket pelo
painel; prioridade na fila. Implementação dos donos: cadeira 0 é de
um dono por vez (corrida UID 1 > UID 2 > UID 3; ocupada, outro dono
fica na plateia até liberar), descrição qualquer dono sobrescreve
com versão/conflito auditado, fechar preserva UID 1–3 e derruba os
demais da voz (retry no cliente), staff modera não-donos mas não
configura a sala, dono é imune a mute/blacklist inclusive do UID 1
(UID 1 só desce/expulsa UID 2/3), outro dono senta em cadeira comum
se a 0 estiver ocupada, e revogar painel tira o poder operacional.

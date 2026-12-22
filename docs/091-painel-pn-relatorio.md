# Ponte 091 — painel /pn (NÃO aplicada)

Preparada em 2026-12-22 a partir das migrações locais em
`~/workspace/fallou-apk-inteiro/final/supabase/migrations`, reconciliando
só o painel sobre a base pós-087/086/089. A cadeia 061–079 **não** foi
rodada nem copiada crua; cada trecho foi extraído, adaptado e testado.

## Arquivos

- `091_ponte_painel_pn.sql` (2.126 linhas) — a ponte, transacional
  de verdade (um `begin`, um `commit` no fim, nenhum no meio) e
  idempotente, com precondições fail-closed e pós-condições.
- `091_simulacao_pglite.mjs` — artefato da simulação PGlite dentro
  do lote (base simulada; como rodar no cabeçalho do arquivo).
- `091_fingerprint_producao_somente_leitura.sql` — leitura pura
  (hashes, sem e-mail/mensagem/número), rodar antes de aprovar e de
  novo na mesma sessão da aplicação.
- `091_ponte_painel_pn_rollback.sql` — contenção: revoga as RPCs e
  cancela avisos ativos; mantém dados, bans de sala, auditoria e
  triggers de proteção. Não apaga nada e não reabre a entrega v1.

## Escopo (o que entra)

| Frente | Fonte | Observação |
|---|---|---|
| Anúncios globais | 069 tabela + 070 | Leitura só logado vinculado, sem vazar chave de idempotência; tetos 5 ativos / 10 por hora serializados com advisory lock |
| Auditoria + registro | 069 | `admin_audit_log`, `admin_panel_audit` (une entregas), `admin_panel_record_action` (staff 4–50 só foto/Momento; aceita `room_delete` do painel completo). Ban/desbanir sala audita só no servidor — cliente não grava em dobro |
| Snapshot saldo/posse | 069 | Saldo de cristais só o UID 1 vê; UID 2/3 veem posse/pendências/baú |
| Busca do painel | 081 + helper da 066 | `falou_like_escape` só existia na cadeia; trazido isolado |
| Entrega v2 | 069+081 | Idempotente, motivo obrigatório, banido não recebe; cristais e Oficial/Selo só UID 1; autoenvio só UID 1; alvo 1–3 só UID 1; v1 revogada (se existir) |
| Decisão de denúncia | 069 | Punir via `admin_set_ban` na mesma transação ou descartar, com motivo; UID 1 imune; 2/3 não decidem contra 1–3. Status antigo da 025 (`admin_set_report_status`) apertado na mesma ponte: só UID 1–3 verificado, hierarquia, sem reabrir/redecidir, `decided_by/at` + auditoria; entra no fingerprint. Eu → Moderação decide por `admin_decide_report` quando presente (motivo + prazo na tela), fallback antigo sem a 091 |
| Feedback | 077 | Fila UID 1–3, WhatsApp só UID 1 cadastra; anti-spam 5/hora, 20/dia |
| Banir/desbanir sala | 074 | Só as colunas `banned_*`, trigger de proteção, `admin_room_state`, presença barrada. Legacy/ID numérico/join **não** entram (já são da 086; 063 não aplicada) |
| Reset de UID antigo | 084 | Só dono confirmado, UID ≥ 10.000.000, confirmação digitada, referências migradas, antigo aposentado |

Fora de escopo de propósito: sala privada/PIN, upload, login/sessões,
voz/PeerJS, Dominó (090), leitura de sala (063/064), economia com
prova (065/072/073), mochila (071), capa de sala (076), stories (078),
atividade ao vivo (079), DM oficial (089 intacta).

## Hierarquia aplicada em toda RPC

Sessão verificada sempre (`falou_verified_actor_uid`: e-mail
confirmado + vínculo + sem banimento + painel não revogado; ator 1 só
pelo dono confirmado via `falou_is_verified_owner`). Painel completo
UID 1–3; staff UID 4–50 só registra foto/Momento. Cristais e Moldura
Oficial/Selo Oficial só UID 1. Sala do UID 1 nunca é banida nem
desbanida pelo painel; UID 1 nunca é punido por denúncia. Anúncio
global de UID 2/3 assina como equipe, nunca como Fallou Oficial.

## Correções sobre as fontes (achadas na extração/simulação)

1. **077 lia `p.name`** (coluna inexistente) → `p.display_name`.
2. **077 tinha `author_uid = author_uid` ambíguo** no plpgsql (a RPC
   quebraria em runtime) → variável renomeada `v_author_uid`.
3. **084 quebrava sem `uid_promotions`/`wallet_ledger`** (`to_regclass`
   + `exists` na mesma expressão é planejado junto) → dinâmico.
4. **074/084 comparavam o e-mail do dono fixo no código** →
   `falou_is_verified_owner()` da 087; nenhum e-mail na 091.
5. **069/084 não revogavam acesso direto** às tabelas novas; com os
   default privileges do Supabase, anon/authenticated leriam
   auditoria e UIDs aposentados direto → revoke + RLS sem política em
   toda tabela nova, conferido nas pós-condições.
6. Auditoria no servidor também em ban/unban de sala e
   status/WhatsApp de feedback (antes dependia do cliente); o número
   de WhatsApp nunca entra no Registro.
7. `record_action` exige alvo (summary nulo quebraria o insert);
   snapshot limita 200 UIDs; busca corta consulta em 80; revogação da
   v1 virou condicional.

## Fail-closed

A precondição aborta a transação inteira, antes de qualquer escrita,
se: tabela/coluna base faltar; helper de identidade estiver sem a
semântica pós-087 (e-mail confirmado, piso 100000, vínculo auth_id);
trigger de legacy da 086 ausente; `admin_clear_official` fora da 089;
UID 0 existir ou UID 1 não for único; tabela do escopo já existir com
coluna/política fora do conhecido ou RLS desligada; coluna do escopo
com tipo errado; função do escopo existir sem marcador das fontes
(variante desconhecida não é sobrescrita no escuro); chave de
idempotência duplicada. Reaplicar a própria 091 é aceito. Pós-condição
confere RPCs nascidas, anon sem execute, helpers fechados, tabelas sem
acesso direto/política, triggers de sala e sala do UID 1 não banida —
falha desfaz tudo.

## Simulação (PGlite)

Artefato no lote: `091_simulacao_pglite.mjs` (origem: simulação do
validador, bloqueios virados para a expectativa corrigida). Base
simulada pós-087/086/089 (identidade verificada, legacy, /clear só
UID 1, v1 da 058, status antigo da 025) com UID 1/2/3, staff 4,
comum 100000 e antigo 10000013: **68/68 testes ok** em 2026-12-22 —
fingerprint, aplicar e reaplicar, hierarquia de
entrega/anúncio/feedback/sala/denúncia/registro, Selo Oficial só
UID 1, status antigo recusando staff 4–50/reabertura/redecisão e
auditando, `room_delete` no Registro, ban+unban de sala com 2
auditorias do servidor (sem dupla), idempotência sem duplicar,
saldo só UID 1, presença barrada em sala suspensa, reset migrando
carteira/sala/referências e aposentando o antigo, rollback de
contenção preservando auditoria e o status apertado, reaplicar
reativando, os dois aborts fail-closed (objeto desconhecido; sem
base 086) e a falha no meio da aplicação desfazendo **tudo**
(v2 não nasce, v1 segue executável, nada parcial). Simulação não
prova produção: fingerprint real continua obrigatório.
Cliente: 108/108 testes do lote + build ok (2026-12-22), incluindo
`painel-pn-bloqueios-validador.test.mjs` (os 5 bloqueios).

## Bloqueios do validador corrigidos (2026-12-22, sem publicar/aplicar)

1. Commit intermediário removido: transação única de verdade.
2. `admin_set_report_status` apertada na 091 + fingerprint; Eu →
   Moderação migrado para `admin_decide_report` quando presente
   (motivo obrigatório, punir explícito com prazo — não é mais só
   bloqueio local silencioso; bloqueio local segue após punição
   confirmada). Sem caminho cliente de só-status.
3. Registro aceita `room_delete`; ban/desbanir sala sem auditoria
   dupla (só servidor).
4. Cache "RPC ausente" expira em 60s e reconfere: app aberto
   durante a aplicação da 091 passa a usar a v2 sozinho, sem cair
   na v1 revogada até reabrir.
5. Selo Oficial só o UID 1 envia também no cliente (grade, grupo
   Oficial e `createAdminGrant`), igual ao servidor.

## Riscos e decisões antes de aplicar

1. **Cliente e servidor juntos**: sem a 091 o cliente novo falha
   fechado; com a 091, o envio sem chave de idempotência (v1,
   revogada) para — o cliente do lote já usa v2 com chave e só cai
   para v1 sem chave. Publicar na mesma janela. App já aberto com
   "v2 ausente" em cache reconfere em até 60s (bloqueio 4), sem
   precisar reabrir — mas a janela continua sendo publicar junto.
2. **WhatsApp do feedback sai para UID 2/3** pela RPC da fila (decisão
   da 077: só UID 1 cadastra, painel completo lê para abrir o
   WhatsApp). Se Gabriel quiser número só para ele, é trocar a leitura
   para UID 1 — decisão dele, não mexida aqui.
3. **UID 2/3 anunciam global** (decisão registrada na 070; pendência
   antiga "UID 2/3 anunciam ou não" segue aberta). Trocar `(3)` por
   `(1)` nas três RPCs admin se ele decidir só UID 1.
4. **Sala suspensa ainda aparece/entra por outros caminhos?** A 091
   barra presença nova (`room_members`) e derruba quem está dentro,
   mas listagem, token de voz e API são do cliente/API do lote —
   conferir lá que `banned_until` é respeitado (voz não é SQL).
5. **Reset de UID trava tabelas** com referência de UID em modo
   exclusivo durante a migração (breve, mas é parada de escrita) e
   torna FKs para `profiles` adiáveis de forma permanente (efeito
   colateral da 084, mantido). Nome legado > 20 caracteres é cortado
   pelo clamp da 087 no reset (pós-checagem já aceita o corte).
6. **`record_action` pode gravar ação não executada** por quem já tem
   painel (auditoria declarativa do cliente, desenho da 069). As ações
   novas da 091 auditam no servidor; ban/foto/Momento antigos seguem
   declarativos até as RPCs deles auditarem.
7. **Catálogo de molduras fixo no SQL** (lista da 069/081): moldura
   nova no cliente sem entrar na lista é recusada pelo servidor.
8. Ordem obrigatória: fingerprint fresco → backup cifrado com
   restore testado → aprovação de Gabriel → aplicar → smoke como
   comum novo/antigo, UID 2/3, staff 4–50 e UID 1 → cliente.

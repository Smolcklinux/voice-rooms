# Lote final DM oficial — 089 (base A 88 + enxertos 1–5)

Estado: **local, não publicado, não aplicado, produção não tocada.**
Base: `criador-a` (vencedor 88). Criador B eliminado (84), C 85.
Nada de 061–079 arrastado; 062/065/075 futuras precisam reconciliar
com esta 089 (o caminho do `kind` já fica pronto).

## Enxertos aplicados

1. **Banido / anúncio-painel 2/3 (C):** banido vigente lê o aviso,
   mas não envia DM (trigger + `falou_dm_sender_banned`; UID 1 nunca
   cai na regra). Anúncio assinado em massa e aviso de painel de
   UID 2/3, no formato `[cargo] nome: texto`, só com
   `falou_verified_actor_uid(3)` = o próprio UID no servidor
   (e-mail confirmado do perfil, painel ativo, sem banimento) e
   conferência no cliente (`canSendSignedStaffMessage`) antes do
   fan-out/aviso. DM pessoal de 2/3 sem o formato assinado continua
   pela sessão vinculada — recomendação do julgamento para não
   travar a staff; decisão final é de Gabriel.
2. **Grants por coluna / kind congelado (C):** cliente só tem
   `select` nas 8 colunas da DM, `insert` nas 5 de envio e
   `update (read_at)`; sem grant de tabela, sem delete, anon/public
   sem nada. `kind/megaphone_key` sem grant para cliente e, se as
   colunas existirem, trigger `falou_protect_dm_kind` força
   `kind='dm'` no insert direto e congela os dois no update.
   Pós-condição aborta se qualquer grant divergir do mínimo.
3. **Export do próprio oficial (B):** `canalFallouOficialRecebido`
   (filtrado das recebidas do próprio UID) e, só para UID 1,
   `canalFallouOficialEnviado` (`from_uid=0`, que a RLS da 089 só
   devolve ao UID 1 verificado). Colunas explícitas, sem `select *`.
   Oficial alheio não entra: pós-089 o servidor só entrega
   participante + UID 1 verificado.
4. **Sem fallback de delete direto + mensagem honesta:** apagar
   conversa/todas só pela RPC; RPC ausente ou recusa = falha
   visível (toast existente, thread local intacta), nunca delete
   direto como plano B. Sessão sem vínculo vê na conversa:
   “Vincule sua conta para usar mensagens na nuvem…” e falha de
   envio sem vínculo anuncia o mesmo, sem botão fantasma.
5. **Ordem de publicação (quando Gabriel aprovar):**
   cliente tolerante → fingerprint somente-leitura fresco →
   backup lógico cifrado fora do repo público com restore testado
   → aplicar o SQL na mesma sessão do fingerprint (abort em
   divergência/objeto desconhecido) → conferir como comum novo,
   comum antigo, UID 2/3 e UID 1 (matriz fase 1 + broadcast,
   /clear, direcionado, realtime sem refresh) antes de dizer
   fechado. Rollback = contenção (congela escrita, não reabre).

## Cliente tolerante (antes do SQL)

- Oficial UID 1 e assinado 2/3 já nascem certos antes e depois.
- `checkDmCloudSession` usa `falou_my_uid` (executável desde a 087).
- `canSendSignedStaffMessage`: pré-089 a função não é executável
  pelo cliente; erro = estado antigo tolerado, pós-089 o trigger
  recusa o formato assinado de não verificado (tolerar o erro não
  reabre nada depois do SQL). Resposta de recusa bloqueia na tela.
- Janela conhecida: entre publicar o cliente e aplicar o SQL,
  apagar conversa falha honestamente (RPC ainda não existe) em vez
  do delete direto antigo. Manter a janela curta, na mesma sessão
  do fingerprint/backup. A brecha pré-089 continua aberta nessa
  janela, igual para qualquer ordem cliente→SQL.

## Regras preservadas

Entrada aberta (cadastrar/testar sem convite; DM pede vínculo com
mensagem honesta), usuários existentes ficam, UID 1 intocável,
Oficial puro só UID 1 verificado, `/clear` só UID 1 verificado,
2/3 assinados como eles mesmos, destinatário lê e não apaga o
Oficial, realtime pela policy de participante.

## Resíduos / limites honestos

- Anúncio em massa **sem** o formato assinado é indistinguível de
  DM pessoal linha a linha; o servidor barra o formato de equipe
  sem verificação e o cliente barra o caminho de anúncio/painel.
  Fechar também o envio em massa sem assinatura exigiria RPC de
  broadcast no servidor (enxerto do B, fora deste lote mínimo).
- Textos de alguns chamadores do painel ainda dizem “canal
  oficial” mesmo quando 2/3 avisa assinado (pré-existente no A);
  o retorno falso já é tratado honestamente (“aviso não gravado”).
- Fingerprint de produção, backup/restore e conferência ao vivo
  **não** foram feitos aqui: são passos da publicação aprovada.

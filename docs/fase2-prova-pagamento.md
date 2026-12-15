# Fase 2 — prova de pagamento/identidade no servidor (limites do lote 3)

O lote 3 endureceu o cliente (catálogo, total, anti-replay, taxa com
agregação, sucessor de PK/Ludo, saco com partes pré-comprometidas e
reembolso, megafone com entrega confirmada/cooldown, peerId com
sufixo aleatório, chat da nuvem validado, sem câmera de usuário).
O que o cliente NÃO consegue provar, e só a Fase 2 fecha:

1. **Presente/PK/balão/saco**: cliente modificado forja evento sem
   pagar. Fechamento: RPC transacional no Supabase (débito + registro
   idempotente por id de evento + broadcast assinado pelo servidor);
   PK e balão nascem desse registro, nunca do cliente.
2. **Saco da sorte**: reembolso/crédito moram no aparelho. Se quem
   mandou nunca mais abrir o app, só o servidor (saco no banco com
   expiração e crédito transacionais) devolve o ouro.
3. **Chat/DM da nuvem**: com RLS aberta, cliente modificado insere
   linha com uid alheio ou from_uid 0 (oficial). Fechamento: policy
   amarrando uid à sessão verificada e canal oficial só via RPC de
   staff/servidor.
4. **PeerJS (fallback e chamada 1:1)**: sem autenticação, peerId com
   UID alheio ainda é gerável. Fechamento: token assinado pelo
   servidor também no fallback, ou aposentar o PeerJS (LiveKit já
   tem identidade do token).
5. **Megafone**: cooldown/débito são do aparelho; servidor deve
   limitar fan-out e debitar na mesma transação da entrega.

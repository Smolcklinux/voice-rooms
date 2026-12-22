# Lote Dominó v3 — cliente (NÃO publicado, 090 NÃO aplicada)

Base: main fresca dos emojis `0f6c58b1057baa606e8a89bdf988f8dd4206e100`
(árvore `fallou-emojis-publicacao/final`); RoomView/wireGuard com
merge 3-vias (emojis + Dominó, conflitos só de adição resolvidos).
Porte cirúrgico só dos arquivos/hunks Dominó de
`~/workspace/fallou-domino-build/final` — a árvore final antiga NÃO foi
copiada por cima (ela regrediria AdminPanel/Eu/ranking/Momentos e o
atalho de loja por categoria do Eu na sala).

## Arquivos novos
- `src/components/RoomDomino.tsx` + `src/components/domino.css` (mesa v3:
  duplas, serpente, PRÓXIMO, plateia, alvos ≥52px, folha sobre a sala —
  voz contínua, barra da sala/original intactas)
- `src/lib/dominoEngine.ts` (regras/sanitização: mão alheia descartada
  mesmo se o servidor vazasse; revelação fim de mão só adversários)
- `src/lib/dominoApi.ts` (RPCs domino_*; sem 090 degrada honesto:
  "ainda não foi liberado neste servidor", sem mesa fingida)
- `tests/domino-final.test.mjs`, `tests/domino-090-simulacao-postgres.mjs`
- `docs/domino-final.md`; migrações 090 + fingerprint + rollback em
  `supabase/migrations/` (referência — NÃO aplicar antes de 091/092,
  fingerprint fresco, backup cifrado com restore e aprovação)
- `antes-depois.png` (mock rotulado, não captura)

## Arquivos alterados (só hunks Dominó)
- `src/components/RoomView.tsx` — import, estado/ping, botão no card
  Jogos, folha RoomDomino. Preservado: `funShopTab` (loja na categoria
  certa) e toast Lucky capped, que a árvore antiga perdia.
- `src/components/Festa.tsx` — `fetchDominoFesta` 30s, injeta selo nas
  salas/minha sala, textos Jogos; + trava `isRoomSuspended(mine)`.
- `src/lib/festaGames.ts` — Dominó rolando/Falta 1 entra na aba Jogos
  (só contagem do servidor; sem 090, null = nada fingido).
- `src/lib/types.ts` — `RoomInfo.domino`, mensagem `domino-ping` (sem dado).
- `src/lib/wireGuard.ts` — valida ping descartando campos extras.
- `tests/festa-jogos-lista.test.mjs` — regex atualizada p/ roomsWithDomino.

## Preservado byte a byte vs base
AdminPanel.tsx, RankSheet.tsx, Momento.tsx, EuTab.tsx (cmp idênticos).
Diff total vs base: 18 arquivos (acima + este doc + PNG). node_modules é symlink p/ base.

## Regras
Duplas, servidor autoritativo (identidade só falou_my_uid), mão alheia
nunca, sem aposta e sem cristal; ouro leve só fim por meta (+10/+5,
teto 40/dia Dominó, anti-AFK 6+ jogadas manuais e maioria manual)
REGISTRADO PENDENTE em domino_gold_credits — produção não tem
profiles.coins/diamonds (saldo local) e a 090 não cria coluna de
saldo; a carteira servidor 094/095 importa e marca paid. Dono abre e escolhe meta 50/100; saída forçada; bots com selo
sem mic completam com 2+ humanos; revanche só sentado.

## Testes (2026-12-22, nesta árvore)
- `node tests/domino-final.test.mjs` OK
- `node tests/domino-090-simulacao-postgres.mjs` OK (PGlite em /tmp)
- suíte completa `tests/*.test.mjs`: 105 passam, 0 falham
- `npx tsc -b` OK; `npm run build` OK (dist removido após conferir)
- oxlint: 0 erros (4 warnings nos arquivos novos; 42 no conjunto, maioria pré-existente RoomView/Festa)

## Riscos / ordem
1. Publicar cliente tolerante só após 091/092 e aprovação; conferir
   produção comum/UID1 (Ludo/Cinema/voz/Festa/painel/ranking normais).
2. Fingerprint 090 fresco → backup cifrado fora do repo c/ restore →
   090 na mesma sessão → smoke 2 aparelhos (voz junto, mão invisível,
   Festa rolando/Falta 1, ouro anti-AFK, revanche).
3. Sem aparelho: visual é mock+código; foto/moldura/fonte no Redmi e
   voz com mesa aberta seguem p/ smoke. Polling 2s estado, 30s Festa.
4. Rollback 090 não estorna ouro creditado.

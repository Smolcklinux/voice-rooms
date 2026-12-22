# Bugs baratos — criador A (cópia isolada, NÃO publicado)

Trabalho feito só em `~/workspace/fallou-bugs-baratos/criador-a/final`
(rsync de `~/workspace/voice-rooms` sem `.env*`, `.secrets`,
`node_modules`, `dist`, `.git`). Original intocado, nada publicado,
nenhuma produção/conta acessada.

Antes/depois: `antes-depois.png` (mock honesto rotulado — sem
aparelho, não é captura). Patch para portar sobre main fresca:
`portar.patch` (36 hunks, `git apply`/`patch -p1` na raiz do repo;
se a main andou, aplicar arquivo a arquivo pela lista abaixo).

## Os 5 bugs e a correção

1. **Mic mentindo** — `setMic` virou `Promise<boolean>` em todo o
   contrato (SDK, LiveKit, PeerJS). LiveKit aguarda
   `setMicrophoneEnabled`; na rejeição reemite o snapshot com o
   estado real da track, avisa no chat da sala e devolve `false`.
   `RoomView.toggleMic` mantém o toque otimista, mas reverte o ícone
   e mostra toast de erro quando o motor recusa (com guarda de
   sequência: rejeição de toque antigo não reverte toque novo).
   PeerJS devolve `false` sem track ou com mute forçado; SDK idem.
2. **Voltar no baú de boas-vindas** — o handler de voltar em
   `App.tsx` não chama mais `closeWelcomeChest` (dispensa permanente
   + `welcome_chest_dismiss` no servidor). Voltar só esconde, avisa
   por toast que o baú reaparece na próxima entrada (estado `seen`
   intacto) e a dispensa continua só no "Fechar sem resgatar"
   confirmado em dois passos dentro do baú.
3. **Presente forjado no LiveKit** — o `case 'gift'` do
   `engine-livekit.ts` agora passa pelo mesmo
   `verifyGiftEventOnServer` do PeerJS (from/to/gift/amount/roomCode)
   antes de `applyGift`/`onGift`: `unproven` não toca cena, não
   pontua PK e não entra no total; `legacy` (servidor sem a RPC)
   mantém o fluxo atual, igual ao PeerJS.
4. **Tela branca / chunk 404** — novo
   `src/components/ErrorBoundary.tsx`: global em `main.tsx` (volta do
   App; toast e vigia de versão ficam fora, vivos) e por aba
   (Planeta/Festa/Momentos/Mensagens/Eu) e sala em `App.tsx`, com a
   barra inferior fora do boundary da aba. Botão "Recarregar o
   Fallou" navega com `?fallouReload=<agora>` via `location.replace`
   (fura cache de HTML/chunk velho); erro que não é de chunk também
   oferece "Tentar de novo" (remonta só aquele pedaço). Cores do app
   (ink/panel/brand), sem laranja, sem emoji.
5. **Rotas mortas em `roomsApi`** — `/api/rooms` (GET lista e GET por
   código) agora vai com `Authorization: Bearer <token da sessão
   Supabase>` e timeout (`fetchWithTimeout` 8s; `getSession` com teto
   de 5s); sem sessão nem dispara (401 garantido) e o chamador segue
   pelo caminho local. Removidos os fantasmas: `reportGift`
   (POST `/api/leaderboard` só validava prova, não gravava placar —
   o GET agrega `gifts_log` que o `gift_send_server` já grava — e ia
   sem token) com a chamada no `RoomView`, e o POST `/api/rooms` do
   `registerRoom` (servidor só validava existência/dono sem gravar,
   resposta ignorada, 404/401 no caminho alcançado).

Preservado: barra inferior Planeta/Festa/Momentos/Mensagens/Eu,
cores do app sem laranja/emoji na UI nova, UID 1 intocável (nenhuma
proteção de dono alterada), inventário de funções (só saíram as duas
chamadas fantasma acima, que não faziam nada).

## Arquivos / hunks para portar

Novos:
- `src/components/ErrorBoundary.tsx`
- `tests/bugs-baratos-criador-a.test.mjs`
- `docs/bugs-baratos/{README.md,antes-depois.png,portar.patch}`

Alterados:
- `src/App.tsx` — voltar do baú só esconde; import + ErrorBoundary
  na sala e nas 5 abas.
- `src/main.tsx` — ErrorBoundary global em volta do `<App />`.
- `src/components/RoomView.tsx` — `micToggleSeqRef`, toggle com
  reversão + toast; sai import/chamada de `reportGift`.
- `src/lib/voice-sdk/types.ts` — `setMic(...): Promise<boolean>`
  (VoiceSdk e MediaEngine).
- `src/lib/voice-sdk/index.ts` — `setMic` async repassando o motor.
- `src/lib/voice-sdk/engine-livekit.ts` — import
  `verifyGiftEventOnServer`; `setMic` async com resultado real;
  gift verificado antes de contabilizar.
- `src/lib/voice-sdk/engine-peerjs.ts` — `setMic` async.
- `src/lib/voice.ts` — `VoiceEngine.setMic` devolve boolean real.
- `src/lib/roomsApi.ts` — `authedApiFetch` (token + timeout), GETs
  autenticados, fora POST fantasma e `reportGift`.
- `tests/sala-rpc-063-064-cliente.test.mjs` — 1 linha: a ordem
  "not-found antes do fallback" agora procura `authedApiFetch(...)`
  em vez de `fetch(...)` (semântica igual, teste atualizado).

## Provas (nesta cópia)

- Teste novo `tests/bugs-baratos-criador-a.test.mjs`: **falhava na
  base** (primeiro assert: contrato `setMic`) e passa depois.
- Relevantes verdes: bau-so-pessoa-nova, gift-announce, gift-review,
  pk-servidor-presente-destinatario, voltar-pilha,
  voltar-abas-transicao, room-criticals-lote1, api-esm-imports-voz,
  skeleton-salas-perf, sala-rpc-063-064-cliente.
- Suíte inteira: 103/106 passam. As 3 falhas
  (checkup-lote5-itens26-27-45-80, reset-piso-100000,
  room-overlays-lote4) são pré-existentes na base — os padrões que
  elas procuram já não existem no original (ex.: `setLudoNotice(true)`
  ausente no `RoomView` original) e nenhum arquivo delas foi tocado.
- `npx tsc -b` limpo; `npm run build` OK (só o aviso conhecido de
  chunks > 500 kB). `dist/` removido depois da prova.

## Riscos

- `setMic` assíncrono: chamadores que ignoram o retorno (mute do
  host, descer do palco) seguem iguais; só o toggle da tela usa o
  resultado. Toque rápido liga/desliga está protegido pela
  sequência nos dois lados (tela e motor LiveKit).
- Presente no LiveKit agora espera a verificação (1 ida ao servidor,
  igual ao PeerJS): cena pode atrasar um instante em rede ruim;
  combo agregado mantém o comportamento. Com a RPC presente e sem
  prova, presente de cliente antigo sem `serverEventId` não toca —
  é o fail-closed já decidido no PeerJS (065/073).
- Baú escondido pelo voltar só reaparece na próxima entrada/recarga
  (não há botão de reabrir na mesma sessão) — a recompensa não se
  perde, mas quem quiser resgatar na hora precisa reabrir o app.
  Se o Gabriel quiser, um atalho "seu baú" é frente separada.
- ErrorBoundary por aba usa `display: contents` no wrapper: sem
  caixa nova no layout; aba quebrada mantém barra inferior viva.
  O recarregar com `fallouReload` preserva caminho e demais
  parâmetros da URL.
- `/api/rooms` sem sessão não é mais chamado: em modo só-local a
  lista vem do aparelho (antes a chamada morria em 401 e caía no
  mesmo local, só que mais devagar e podendo pendurar).

## Smoke com 2 aparelhos (antes de publicar)

1. Mic: A sobe no palco, nega a permissão do microfone (ou liga o
   modo avião) e toca no mic — ícone volta a desligado + toast;
   B não ouve nada e vê A mutado. Repetir ligando de verdade: B ouve.
2. Baú: conta nova nos dois aparelhos (um de cada vez): abrir o baú,
   apertar voltar — toast de guardado, sem dispensa; fechar e
   reabrir o app — baú reaparece e resgata 1.000 + moldura uma vez.
   No outro, "Fechar sem resgatar" → confirmar — não reaparece.
3. Presente: A manda presente pago para B na sala LiveKit — cena,
   total e PK sobem nos dois. Presente sem prova (cliente velho/
   forjado) não toca cena nem pontua em nenhum dos dois.
4. Chunk: com o app aberto, publicar versão nova e trocar de aba —
   se der chunk velho, aparece a tela de recarregar (nunca branca);
   recarregar entra na versão nova logado, barra inferior intacta.
5. Salas: Festa lista salas e busca por código nos dois aparelhos;
   criar sala nova continua salvando e avisando se não foi à nuvem;
   mandar presente não gera erro nem chamada morta (rede do
   navegador sem POST `/api/leaderboard`).

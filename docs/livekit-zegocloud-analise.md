# Análise: ZEGOCLOUD (estilo) + LiveKit (motor) — plano do nosso próprio SDK de sala de voz

> Pesquisa e plano — **nenhum código foi alterado nesta fase**. Nada foi instalado, nenhuma conta foi criada, nenhum push foi feito.
> Data: 2026-12-07. App: Fallou Chat Voice (`~/workspace/voice-rooms`, React 19 + Vite + TypeScript, PeerJS P2P hoje, Supabase, Vercel).
> Fontes: docs oficiais ZEGOCLOUD e LiveKit (acessadas em 2026-12-07) + código atual do app (`src/lib/voice.ts`, `src/components/RoomView.tsx`, `api/*`).

---

## 1. O que o ZEGOCLOUD faz — e o que vale copiar (só a estrutura)

### 1.1 O produto: Live Audio Room Kit (UIKit pré-pronto)

O **Live Audio Room Kit** é um componente pré-pronto (UI + lógica de negócio juntas) para construir salas de voz. Recursos embutidos, segundo a documentação oficial:

- Sala de voz pronta para usar.
- **Remover falantes** (o anfitrião tira alguém do palco).
- **Troca e gerenciamento de assentos** (quem senta onde, travar/destrancar assento).
- **Layout de assentos configurável** (fileiras, espaçamento, alinhamento; o padrão são 2 fileiras de 4 assentos).
- Barra de menu extensível (botões diferentes por papel: anfitrião, falante, plateia).
- Gerenciamento de dispositivos (microfone/alto-falante).
- Estilo de UI customizável.
- **Chat de texto em tempo real** dentro da sala.
- **Pedir para subir ao palco** (a plateia pede; o anfitrião aprova ou rejeita — existe até um componente `CohostRequestList` para a fila de pedidos).

### 1.2 O modelo de papéis e assentos (o coração do estilo ZEGOCLOUD)

- **Papéis:** anfitrião (host), falante/co-host (speaker) e plateia (audience).
- **Palco com até 8 falantes** ao mesmo tempo; a plateia pode ter milhões de ouvintes.
- Só uma pessoa pode entrar como anfitrião por sala; os demais entram como plateia e pedem para subir.
- **Assento ao entrar:** dá para definir em qual assento o anfitrião/falante senta ao entrar (`takeSeatIndexWhenJoining`); existem assentos reservados só para o anfitrião (`hostSeatIndexes`).
- **Onda de som ao redor do avatar** de quem está falando (`showSoundWaveInAudioMode`) — é o anel/onda que mostra quem fala.
- Avatar do usuário por URL (`userAvatarUrl`), atributos por usuário na sala (para controlar o que a UI mostra).
- Microfone desligado ao entrar por padrão; alto-falante ligado ao entrar.
- Links de convite por papel ("entrar como co-host" / "entrar como plateia").

### 1.3 O estilo ZEGOCLOUD em 8 pontos (o que vamos copiar em estrutura)

1. **Palco de 8 poltronas em 2 fileiras de 4** — o anfitrião em destaque (trono/poltrona maior ou assento nº 1).
2. **Entrar sempre como ouvinte** — ninguém precisa de microfone para entrar; só quem sobe ao palco liga o microfone.
3. **Pedir para subir** — a plateia toca num botão "Subir ao palco" e o anfitrião aprova/rejeita numa lista de pedidos (não é automático, não é livre).
4. **Anel de voz no avatar** — quem está falando ganha onda/anil ao redor da foto; quem está mudo mostra o ícone de mudo.
5. **Botões por papel** — anfitrião vê: mutar, remover do palco, travar assento, encerrar; falante vê: mudo, sair do palco; plateia vê: pedir para subir, sair.
6. **Chat embutido na sala** — abaixo do palco, mesma tela, sem trocar de aba.
7. **Presentes com animação grande** — o presente aparece em tela cheia com quem enviou/recebeu (nosso item 9 já faz isso; o ZEGO só confirma o padrão).
8. **Controles mínimos na tela** — microfone, alto-falante, presentes, sair. Nada de painéis e contadores poluindo a sala (é o que o Gabriel pediu no redesign com poltronas).

### 1.4 Preço do ZEGOCLOUD (para referência — NÃO vamos usar)

- **10.000 minutos grátis ao se cadastrar** (pacote de teste, válido por 30 dias segundo a documentação oficial; contas pagas ganham 10.000 minutos por mês). Não é um plano gratuito permanente.
- Depois disso: **voz US$ 0,99 por 1.000 minutos** por participante; vídeo HD US$ 3,99 por 1.000 minutos.
- Não há mensalidade fixa para chamadas; há complementos pagos (painel de análise, efeitos de IA).

### 1.5 Por que NÃO usar o ZEGOCLOUD direto (decisão)

- **O Live Audio Room Kit não existe para Web/React.** Ele só existe para Android, iOS, Flutter e React Native. Para web, a ZEGOCLOUD oferece o Live Streaming Kit (vídeo, não sala de voz) e o Express Web SDK (baixo nível — teríamos que construir a sala inteira do zero em cima dele).
- **Código fechado e lock-in:** o kit é pré-pronto e proprietário; customizar além do que ele permite é difícil, e trocar de fornecedor depois significa reescrever tudo.
- **Segredo no cliente no modo teste:** a documentação de quick-start gera o token de teste com `serverSecret` no código do app — esse padrão **nunca** pode ir para produção (qualquer um extrai o segredo do bundle). Em produção, a ZEGO também exige um servidor próprio de token — ou seja, o trabalho de backend seria o mesmo que com o LiveKit.
- **Custo por minuto sem teto fixo:** US$ 0,99/1.000 min de voz parece barato, mas escala linearmente e sem plano mensal com franquia grande.

**Conclusão:** copiamos o *estilo e a estrutura* da sala do ZEGOCLOUD (assentos, papéis, pedir para subir, anel de voz, botões por papel) e construímos o motor com **LiveKit** (aberto, com SDK React maduro e plano gratuito permanente).

---

## 2. LiveKit — o motor recomendado

### 2.1 O que é

O LiveKit é um **servidor de mídia WebRTC open source (Apache 2.0)** do tipo **SFU** (Selective Forwarding Unit): cada participante envia seu áudio **uma vez** para o servidor, e o servidor repassa para todos os outros. É o oposto do mesh P2P atual (cada um envia para todos os outros).

- **SDKs:** `livekit-client` (núcleo), `@livekit/components-react` (componentes e hooks React), `livekit-server-sdk` (Node — para gerar tokens e gerenciar salas no servidor).
- **React 19:** suportado pelos componentes React atuais (`@livekit/components-react` v2).
- **Cloud gerenciada** (LiveKit Cloud) ou **self-hosted** (mesmo servidor, no nosso VPS/Docker).

### 2.2 Como o app React usa (o que importa para a sala de voz)

- `<LiveKitRoom token serverUrl>` — provedor de contexto da sala.
- `<RoomAudioRenderer />` — toca todos os áudios remotos (substitui o `<audio>` manual por participante que temos hoje).
- `useParticipants()` — todos na sala; `useLocalParticipant()` — eu; `useRemoteParticipants()` — os outros.
- `useIsSpeaking(participant)` — **quem está falando, sem AnalyserNode manual** (o LiveKit calcula o nível de áudio e emite o evento; é o que alimenta o anel de voz da poltrona).
- `useTracks({ source: Track.Source.Microphone })` — trilhas de áudio; `useTracks({ source: Track.Source.Camera })` — vídeo de quem está no palco com câmera.
- `useRoomContext()` / `useConnectionState()` — estado da conexão, reconexão automática (o SDK reconecta sozinho quando a rede cai).
- `localParticipant.setMicrophoneEnabled(true/false)` — mudo; `setCameraEnabled(...)` — câmera; `publishData()` — mensagens de dados (ex.: sinalizar "pedi para subir", sem passar pelo Supabase).
- `participant.setAttributes({ seat: '3' })` / `participant.metadata` — dá para carregar metadados (UID, avatar, cor, nível) junto com o participante.

### 2.3 Autenticação: token JWT gerado no servidor (obrigatório)

O app **nunca** gera token no navegador. O fluxo oficial (docs LiveKit):

1. O navegador pede um token ao nosso backend (`POST /api/livekit-token`, função serverless na Vercel — mesmo padrão de `api/push.ts`).
2. O backend valida quem é o usuário (sessão do Supabase) e se ele pode entrar naquela sala (a sala existe, ele não está bloqueado).
3. O backend assina um JWT com `livekit-server-sdk`:
   ```ts
   import { AccessToken } from 'livekit-server-sdk';
   const at = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, {
     identity: `uid-${uid}`,   // identidade única do usuário
     name: profile.name,      // nome exibido
     ttl: '1h',               // expira em 1 hora
   });
   at.addGrant({ roomJoin: true, room: `fallou-${roomCode}`, canPublish: true, canSubscribe: true });
   const token = await at.toJwt();
   ```
4. O navegador recebe `{ token, url }` e conecta com `<LiveKitRoom token={token} serverUrl={url}>`.
5. **Permissões por papel no próprio token:** plateia pode receber `canPublish: false` (não publica nada até subir ao palco; ao subir, pede um novo token com `canPublish: true` — ou publica só quando sentar, com `canPublish: true` e microfone desligado até lá; a decisão fica para a Fase 1).

**Variáveis de ambiente (Vercel, nunca no repo):**

| Variável | Onde vai | Visível no app? |
|---|---|---|
| `VITE_LIVEKIT_URL` | `wss://<projeto>.livekit.cloud` (URL pública do servidor) | Sim — é só um endereço, não é segredo |
| `LIVEKIT_API_KEY` | serverless (`api/livekit-token.ts`) | **Não** — só no painel da Vercel |
| `LIVEKIT_API_SECRET` | serverless (`api/livekit-token.ts`) | **Não** — só no painel da Vercel; nunca em relatório, memória, código ou chat |

### 2.4 Plano gratuito do LiveKit Cloud (Build) — valores confirmados em 2026

| Recurso | Build (grátis, para sempre) |
|---|---|
| Preço | US$ 0/mês, **sem cartão de crédito** |
| Minutos WebRTC (por participante) | **5.000/min por mês** |
| Egress (download) | 50 GB/mês |
| Conexões simultâneas | 100 |
| Minutos de agente (IA) | 1.000/mês (não usamos por enquanto) |
| Teto | **duro: sem overage** — ao atingir a cota, novas conexões falham até o mês virar |

Planos pagos (para quando crescer): **Ship** US$ 50/mês (150.000 min, 1.000 conexões), **Scale** US$ 500/mês (1.500.000 min, 5.000 conexões). Overage no Ship: ~US$ 0,0005 por minuto.

**Quanto dura o plano grátis para o Fallou?** Minuto é contado por participante: 1 sala com 8 pessoas no palco por 1 hora = 8 × 60 = **480 minutos**. Ou seja, o plano grátis cobre cerca de **10 horas de sala cheia (8 no palco) por mês**, ou ~80 horas de sala com 1 pessoa falando. É suficiente para testar, lançar e validar — mas **não** para uso pesado diário. Quando as salas começarem a encher todo dia, o próximo passo é o Ship (US$ 50/mês, ~312 horas de sala cheia por mês).

### 2.5 Self-hosted (opção futura, não agora)

O mesmo servidor LiveKit pode rodar no nosso próprio VPS (Docker, com `livekit/generate` criando a config + TLS + Redis). Custo: só o servidor e a banda; sem licença. Exige: VPS com boa CPU e banda, 2 DNS (servidor + TURN), certificado TLS e operação (atualizar, monitorar, escalar). **Recomendação: começar no LiveKit Cloud (zero operação) e só avaliar self-hosted quando o custo mensal do Cloud passar o custo de um VPS.**

---

## 3. PeerJS atual x LiveKit (comparação honesta)

| | **Hoje: PeerJS (mesh P2P)** | **Proposto: LiveKit (SFU)** |
|---|---|---|
| Arquitetura | Cada participante abre conexão com todos os outros | Cada um envia 1× ao servidor; servidor distribui |
| Limite prático no palco | ~8 pessoas (upload de cada um cresce com N²) | 8 no palco por regra do app; o servidor aguenta dezenas de falantes e centenas de ouvintes |
| Plateia grande | Cada ouvinte recebe N streams diretos — pesado | Ouvinte recebe só o que o servidor manda; escala para centenas |
| Dependência do anfitrião | A sala depende do peer do anfitrião estar online; se ele cai, a malha quebra | O servidor é o centro; anfitrião pode sair e a sala continua |
| Quem fala | AnalyserNode manual por stream (código próprio, frágil) | `useIsSpeaking()` pronto, calculado pelo servidor |
| Reconexão | Manual (timers de reconexão no `voice.ts`) | Automática no SDK |
| Latência | Baixa entre 2 pessoas; degrada com muitos | Baixa e estável (servidor perto do usuário) |
| Custo | Grátis (sinalização pública 0.peerjs.com, sem SLA) | Grátis até 5.000 min/mês; depois US$ 50/mês |
| Complexidade | Código próprio de malha (744 linhas em `voice.ts` + `call.ts`) | SDK pronto; nosso código vira uma camada fina |
| Vídeo | Mesh (mesmo problema de escala) | Mesmo SFU, com `dynacast`/qualidade adaptativa |
| Gravação | Não existe | Existe no servidor (paga; não é prioridade) |

**O que melhora de verdade para o Gabriel:** o áudio para de depender do celular do anfitrião (a causa mais provável dos problemas de "não escuto a outra pessoa"), a sala aguenta mais gente, o indicador de quem fala fica confiável, e a entrada/saída de participantes fica instantânea. **O que não muda:** salas, chat, presentes, perfil, login e Supabase continuam iguais — só o motor de voz/vídeo troca.

---

## 4. Nosso próprio SDK: `src/lib/voice-sdk/` (desenho)

### 4.1 Princípio: adaptador com a nossa cara, motor trocável

O app **nunca** importa `livekit-client` ou `peerjs` direto nos componentes. Ele importa só o nosso SDK. Por dentro, o SDK tem duas implementações da mesma interface: **LiveKit** (principal) e **PeerJS** (fallback, reaproveitando o `voice.ts` atual). Uma flag liga/desliga o motor sem tocar na tela da sala.

```
src/lib/voice-sdk/
  types.ts        — tipos do SDK (Seat, RoomParticipant, VoiceSdkEvents...)
  index.ts        — createVoiceSdk(engine: 'livekit' | 'peerjs') + hook useVoiceSdk()
  engine-livekit.ts — implementação LiveKit (livekit-client + components-react)
  engine-peerjs.ts  — implementação PeerJS (embrulha o VoiceEngine atual)
  seats.ts        — regras de assento (quem pode sentar, pedir, travar) — independente do motor
  tokens.ts       — busca do token em /api/livekit-token (com cache e refresh)
```

### 4.2 API que o app vai usar (contrato)

```ts
export type SeatNumber = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7; // palco
export interface RoomParticipant {
  uid: number;            // UID Fallou (1 = Gabriel admin)
  name: string;
  avatarUrl?: string;     // foto do Cloudinary
  color: string;
  isHost: boolean;
  seat: SeatNumber | null; // null = plateia
  micOn: boolean;
  camOn: boolean;
  speaking: boolean;      // anel de voz
  connectionQuality: 'excellent' | 'good' | 'poor' | 'lost';
}

export interface VoiceSdk {
  join(opts: { roomCode: string; profile: Profile; asListener: boolean }): Promise<void>;
  leave(): Promise<void>;
  requestSeat(seat: SeatNumber): Promise<void>;      // plateia pede; anfitrião aprova
  approveSeat(uid: number, seat: SeatNumber): Promise<void>; // só anfitrião
  rejectSeat(uid: number): Promise<void>;             // só anfitrião
  leaveSeat(): Promise<void>;                          // descer para a plateia
  setMic(on: boolean): Promise<void>;
  setCamera(on: boolean): Promise<void>;
  muteParticipant(uid: number): Promise<void>;         // só anfitrião
  removeFromStage(uid: number): Promise<void>;         // só anfitrião
  lockSeat(seat: SeatNumber, locked: boolean): Promise<void>; // só anfitrião
  onSnapshot(cb: (snap: { stage: RoomParticipant[]; audience: RoomParticipant[]; seatRequests: SeatRequest[] }) => void): () => void;
  onEvent(cb: (ev: VoiceEvent) => void): () => void;   // entrou, saiu, subiu, desceu, presente? não — só voz
}
```

### 4.3 Onde vive cada estado (decisão de arquitetura)

| Estado | Onde vive | Por quê |
|---|---|---|
| Sala existe, dono, título, capa, pública/privada | Supabase `rooms` (já existe) | Fonte de verdade do app; não muda |
| Quem está na sala (presença) | Supabase `room_members` (já existe) | Sobrevive a queda de conexão; alimenta a lista da Festa |
| **Assentos (quem senta onde, pedidos, travas)** | **Supabase `room_members.seat` (coluna nova) + `seat_requests` (tabela nova, ou Realtime)** | Assento é regra de negócio do Fallou (não do LiveKit); o anfitrião aprova mesmo com o LiveKit fora; evita condição de corrida entre dois motores |
| Áudio/vídeo, quem fala, mudo, qualidade | **LiveKit** (participante + trilhas) | É o trabalho do SFU; `useIsSpeaking()` substitui o AnalyserNode |
| Chat, presentes, moedas, XP | Supabase (já existe) | Não muda nada |
| Chamada 1 a 1 | **Fase 2:** sala LiveKit efêmera `call-<uidA>-<uidB>` | Mesmo motor; aposenta o `call.ts` PeerJS depois de provado |

**Identidade no LiveKit:** `identity = "fallou-<uid>"` (ex.: `fallou-1` para o Gabriel), `name` = nome do perfil, `metadata` = JSON `{ uid, avatarUrl, color, level }`. Nome da sala LiveKit: `fallou-<roomCode>` (ex.: `fallou-JVQ8BY`). Um usuário = um token por sala; o token expira em 1h e o SDK renova sozinho antes de vencer.

### 4.4 Como fica a tela da sala (estilo ZEGOCLOUD + nosso visual)

- `<LiveKitRoom>` envolve a `RoomView`; dentro, `RoomAudioRenderer` toca o áudio.
- As 8 poltronas leem o snapshot do SDK (não mais o `peers` do PeerJS): foto do Cloudinary, nome, anel de voz (`speaking`), ícone de mudo, coroa no anfitrião.
- O palco continua com a regra atual: entrar como ouvinte (sem microfone), pedir para subir, anfitrião aprova.
- A chamada 1 a 1 (`CallOverlay`) continua com PeerJS na Fase 1 e migra na Fase 2.

---

## 5. Plano de implementação em fases

### Fase 0 — Contas e chaves (sem código de sala ainda) — ~1 dia

1. **Gabriel cria a conta no LiveKit Cloud** (https://cloud.livekit.io — cadastro com e-mail/GitHub, sem cartão): criar um projeto, anotar a URL `wss://<projeto>.livekit.cloud`, criar uma API key (anotar key + secret).
2. **Eu coloco as variáveis na Vercel:** `VITE_LIVEKIT_URL` (Production/Preview/Development) e `LIVEKIT_API_KEY` + `LIVEKIT_API_SECRET` (Production/Preview/Development, como Secret).
3. **Endpoint de token** (`api/livekit-token.ts`, seguindo o padrão de `api/push.ts`): valida a sessão do usuário e a sala, assina o JWT com `livekit-server-sdk` (dependência só do servidor — `livekit-server-sdk` entra nas `dependencies` do projeto, mas só é importada pela função serverless, nunca pelo bundle do app).
4. **Teste de fumaça:** 2 navegadores entram numa sala LiveKit de teste e se ouvem; medir latência e confirmar que o token expira/renova.
5. **Critério de saída:** token sendo emitido, sala de teste com áudio funcionando, nada do app atual tocado.

### Fase 1 — SDK + sala no LiveKit, com fallback PeerJS — ~2–3 dias

1. Instalar `livekit-client` + `@livekit/components-react` (só no app; `livekit-server-sdk` já está da Fase 0).
2. Criar `src/lib/voice-sdk/` (tipos, `engine-livekit.ts`, `engine-peerjs.ts`, `seats.ts`, `tokens.ts`) e a migração Supabase: `room_members.seat` (integer, null = plateia) + tabela `seat_requests` (ou usar Realtime em `room_members`).
3. Reescrever a parte de mídia da `RoomView.tsx` para ler o snapshot do SDK; manter chat/presentes/assentos visuais iguais (o redesign com poltronas entra junto aqui, se ainda não tiver sido entregue).
4. **Flag de motor:** `VITE_VOICE_ENGINE=livekit | peerjs` (padrão `livekit` quando as chaves existem, `peerjs` quando não existem). Se o LiveKit falhar ao conectar (sem chave, sem rede, cota estourada), o SDK cai para o PeerJS sozinho e avisa no console/toast.
5. Testes: 2 celulares na mesma sala (áudio, mudo, subir/descer, anfitrião muta/remove, pedir para subir, sair e voltar, anfitrião sai e a sala continua).
6. **Critério de saída:** sala LiveKit funcionando com 2+ celulares; PeerJS intacto como fallback.

### Fase 2 — Chamada 1 a 1 no LiveKit — ~1 dia

1. Trocar o `call.ts` (PeerJS `fallou-call-<uid>`) por sala LiveKit efêmera entre os dois UIDs; manter a mesma tela (`CallOverlay`), toque, mudo, alto-falante, 30 s sem resposta e nota na DM.
2. Teste com 2 celulares; só então remover o código PeerJS da chamada (manter o da sala até a Fase 3).

### Fase 3 — Limpeza e escala — quando o LiveKit estiver provado

1. Remover `peerjs` das dependências e o `engine-peerjs.ts` (só depois de 1 semana de LiveKit estável em produção).
2. Monitoramento: painel simples no LiveKit Cloud (minutos usados no mês, conexões) + aviso quando chegar a 80% da cota gratuita; avaliar o plano Ship (US$ 50/mês) quando o uso justificar.
3. Futuro (não agora): gravação de sala, moderação por servidor (expulsar via `RoomServiceClient`), agentes de voz.

---

## 6. O que precisa do Gabriel (contas e chaves)

| # | O quê | Quem faz | Quando |
|---|---|---|---|
| 1 | Criar conta no **LiveKit Cloud** (cloud.livekit.io) e criar um projeto | Gabriel (eu guio passo a passo) | Antes da Fase 0 |
| 2 | Criar uma **API key** no projeto e me passar a **URL + key** (a pública pode vir por aqui; o **secret só pela tela segura/Vercel**, nunca por chat) | Gabriel | Fase 0 |
| 3 | Aprovar o **redeploy** na Vercel quando as variáveis forem colocadas (pode pedir código de verificação por e-mail, como da última vez) | Gabriel | Fase 0 |
| 4 | Testar com um amigo: entrar na sala, falar, subir/descer do palco | Gabriel + amigo | Fim da Fase 1 e da Fase 2 |

**Nada disso precisa de cartão de crédito** (plano Build é gratuito e não pede cartão).

---

## 7. Custos e limites (resumo)

| Cenário | Custo/mês |
|---|---|
| Testes e lançamento (até 5.000 min de participante/mês) | **US$ 0** (Build) |
| Uso regular (até 150.000 min/mês — ~312 h de sala com 8 no palco) | **US$ 50** (Ship) |
| Uso grande (até 1.500.000 min/mês) | **US$ 500** (Scale) |
| Self-hosted (VPS próprio) | Custo do servidor + banda (sem licença) |

Regra prática: 1 hora de sala com 8 no palco = 480 minutos. O plano grátis aguenta ~10 horas assim por mês. Se o app crescer, o Ship é o próximo degrau — e o self-hosted só vale quando o Cloud ficar mais caro que um VPS.

---

## 8. Riscos e como mitigar

| Risco | Mitigação |
|---|---|
| Cota gratuita estoura no meio do mês → salas param | Monitorar uso no painel; **fallback automático para PeerJS** quando o LiveKit recusar; avisar o Gabriel aos 80% da cota |
| Frio da função serverless (Vercel) atrasa o token | Token com TTL de 1h + renovação antes de vencer; endpoint leve, sem consulta pesada |
| Região do LiveKit Cloud longe do Brasil → latência | Escolher a região mais próxima no painel ao criar o projeto e medir a latência no teste de fumaça; se ficar ruim, avaliar self-hosted em São Paulo |
| Dois motores (LiveKit + PeerJS) divergem | O `voice-sdk` é a única interface; os componentes nunca importam o motor direto; o PeerJS sai na Fase 3 |
| Assento em dois lugares (Supabase x LiveKit) diverge | Assento vive **só** no Supabase; o LiveKit só carrega áudio/vídeo e o `metadata` do participante |
| Token vazado permite entrar em qualquer sala | Token vale 1h, para 1 sala e 1 identidade; o endpoint valida sessão e bloqueio antes de assinar; nunca gerar token no navegador |
| Safari/iOS bloqueia áudio sem gesto | Manter o padrão atual: entrar como ouvinte e pedir gesto ("Ativar som") antes de tocar áudio |

---

## 9. O que NÃO fazer (regras duras)

1. **Nunca colocar `LIVEKIT_API_SECRET` no app** (código, `.env` do front, bundle, relatório, memória ou chat). Só no painel da Vercel e no endpoint serverless.
2. **Nunca usar o token server da nuvem do LiveKit em produção** (é só para desenvolvimento — qualquer um geraria tokens).
3. **Nunca gerar token no navegador** (nem com a key "só para teste" — o segredo vaza no bundle).
4. **Não usar o ZEGOCLOUD direto** (sem kit web de sala de voz, código fechado, custo por minuto sem teto) — copiar só o estilo.
5. **Não copiar marca, nome, logo, imagens ou textos do ZEGOCLOUD** (nem do SoulChill) — só a estrutura da sala.
6. **Não remover o PeerJS** até o LiveKit provar que funciona com 2 celulares de verdade.
7. **Não prometer gravação, moderação por servidor ou agentes de voz** nesta migração — ficam para depois.

---

## 10. Fontes

- ZEGOCLOUD — Live Audio Room Kit (overview): https://www.zegocloud.com/docs/uikit/live-audio-room-kit-rn/overview
- ZEGOCLOUD — Live Audio Room Kit (config, assentos, papéis): https://www.zegocloud.com/docs/uikit/live-audio-room-kit-ios/api-reference/config
- ZEGOCLOUD — pacote gratuito de 10.000 minutos: https://www.zegocloud.com/docs/console/faqs/billing/complimentary-package
- ZEGOCLOUD — Live Streaming Kit Web (NPM): https://www.zegocloud.com/docs/uikit/live-streaming-kit-web/quick-start/using-npm-package-manager
- LiveKit — autenticação e TokenSource: https://docs.livekit.io/home/get-started/authentication/
- LiveKit — componentes React: https://docs.livekit.io/reference/components/react/guide/
- LiveKit — preços (Build/Ship/Scale): https://livekit.io/pricing (valores confirmados por fontes de 2026-04 a 2026-11: Build US$ 0 com 5.000 min WebRTC/mês + 50 GB egress + 100 conexões simultâneas)
- Código atual: `src/lib/voice.ts` (VoiceEngine PeerJS, 744 linhas), `src/components/RoomView.tsx` (1.654 linhas), `src/lib/call.ts` (chamada 1 a 1 PeerJS), `api/push.ts` (padrão de função serverless com segredo).

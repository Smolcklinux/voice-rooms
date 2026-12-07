# Fallou Chat Voice

App de **salas de voz e vídeo ao vivo** estilo Hago / Soulchill / Falla: entre numa sala, suba no palco, converse por voz e vídeo, mande presentes animados e suba no ranking — tudo funcionando de verdade, direto no navegador.

Repositório: **https://github.com/Smolcklinux/voice-rooms** (branch `main`)

## O que funciona

- **Lobby** — lista de salas ao vivo (nome, tema, host, código), busca por nome/tema, entrar por código de 6 letras, criar sala (nome, tema, pública ou privada).
- **Sala de voz e vídeo real (WebRTC)** — microfone e câmera via `getUserMedia`, ligar/desligar mic e câmera, trocar câmera frontal/traseira, grade de vídeo dos participantes, áudio de todos em tempo real.
- **Palco estilo Hago** — até 8 assentos no palco (círculos com avatar/vídeo) + plateia. Indicador de quem está falando (análise de volume via Web Audio API). O host pode mutar e expulsar participantes.
- **Chat de texto em tempo real** dentro da sala.
- **Presentes funcionando** — catálogo com 10 presentes (Rosa 10 até Castelo 1999 moedas). Cada usuário começa com 1000 moedas (localStorage). Enviar presente anima na tela de **todos** na sala, desconta as moedas, soma no ranking da sala em tempo real.
- **Recarga de moedas** — simulada (sem pagamento real, avisado no app).
- **Perfil** — nome, avatar com a inicial do nome e cor, persistidos em localStorage.
- **Áudio confiável** — o vídeo remoto é sempre mudo (só imagem) e o som de cada participante vem de um elemento de áudio dedicado, com `play()` explícito. Se o navegador bloquear o autoplay, aparece o botão "Ativar som". Cada participante tem controle próprio de volume e mudo, e há um botão "Testar som" que toca um tom curto para confirmar a saída de áudio do aparelho.

## Stack

- **Frontend:** React 19 + Vite + TypeScript + Tailwind CSS
- **Tempo real:** [PeerJS](https://peerjs.com/) (WebRTC mesh P2P, servidor público gratuito de sinalização `0.peerjs.com` — sem chaves, sem conta em serviço pago)
- **Backend:** Vercel Serverless Functions em `api/` (Node): `GET/POST /api/rooms`, `GET /api/gifts`, `GET/POST /api/leaderboard`

## Como rodar local

```bash
npm install
npm run dev
```

Abra http://localhost:5173. Para testar uma sala com duas pessoas, abra o app em duas abas (ou dois aparelhos) e entre na mesma sala pelo código.

> Para a API local funcionar junto, rode `npx vercel dev` em vez de `npm run dev`. Sem isso, o app usa o fallback local (salas salvas no navegador) e continua funcionando.

## Deploy na Vercel

1. Importe o repositório `Smolcklinux/voice-rooms` na Vercel.
2. Framework: **Vite**. Build command: `npm run build`. Output: `dist`.
3. Pronto — o frontend e as funções `api/` sobem juntos.

## Arquitetura

```
┌──────────────┐   getUserMedia    ┌──────────────┐
│  Navegador A │ ◄── áudio/vídeo ──► │  Navegador B │
│  (React)     │   WebRTC mesh     │  (React)     │
└──────┬───────┘   via PeerJS      └──────┬───────┘
       │  sinalização (0.peerjs.com)      │
       ▼                                  ▼
┌────────────────────────────────────────────────┐
│ Vercel Functions: /api/rooms, /api/gifts,      │
│ /api/leaderboard (registro leve, sem estado)   │
└────────────────────────────────────────────────┘
```

- **Sinalização:** o PeerJS conecta os participantes (o host tem o ID `fallou-<CÓDIGO>-host`). Depois de conectados, áudio, vídeo, chat e presentes trafegam direto entre os navegadores (mesh P2P), sem passar por servidor.
- **Estado autoritativo da sala** vive nos peers: roster, assentos, chat, presentes e ranking são sincronizados por mensagens de dados PeerJS.
- **Backend Vercel:** as funções usam store em memória por instância (serverless não guarda estado entre invocações). Elas registram salas e presentes enquanto a instância está quente e sempre retornam JSON válido; se a API estiver fora, o app usa o fallback em `localStorage` e a sala continua funcionando.

## Limites honestos

- **Mesh P2P:** cada participante se conecta com todos os outros. Funciona bem com até **~8 pessoas no palco**; acima disso o consumo de banda/CPU cresce e a qualidade cai. Não é um SFU (como LiveKit/Agora) — para centenas de ouvintes seria preciso um servidor de mídia dedicado.
- **Presentes e moedas são simulados localmente:** não há pagamento real, carteira nem servidor de economia. As moedas ficam no `localStorage` do aparelho.
- **Sem conta/login:** o perfil é local (nome + avatar). Não há moderação central nem gravação das salas.
- **HTTPS é obrigatório** para microfone/câmera no celular — a Vercel já serve por HTTPS.
- **Sala some se o host sair:** sem o host, os peers perdem a referência de entrada e a sala é encerrada para todos.

## Estrutura

```
voice-rooms/
├── api/                  # Vercel Serverless Functions
│   ├── rooms.ts          # GET/POST /api/rooms
│   ├── gifts.ts          # GET /api/gifts
│   └── leaderboard.ts    # GET/POST /api/leaderboard
├── src/
│   ├── App.tsx           # lobby <-> sala
│   ├── lib/
│   │   ├── types.ts      # tipos + constantes (avatars, temas)
│   │   ├── gifts.ts      # catálogo de presentes
│   │   ├── profile.ts    # perfil e moedas (localStorage)
│   │   ├── roomsApi.ts   # cliente da API + fallback local
│   │   └── voice.ts      # motor WebRTC/PeerJS (mesh, assentos, fala)
│   └── components/
│       ├── icons.tsx     # ícones SVG, selo de avatar e desenhos dos presentes
│       ├── Lobby.tsx     # lista de salas, criar, perfil, recarga
│       └── RoomView.tsx  # palco, vídeo, áudio, chat, presentes, ranking
├── vercel.json           # rewrites SPA
└── README.md
```

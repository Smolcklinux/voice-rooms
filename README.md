# Fallou Chat Voice

App de **salas de voz e vídeo ao vivo** estilo Hago / Soulchill / Falla: entre numa sala, suba no palco, converse por voz e vídeo, mande presentes animados e suba no ranking — tudo funcionando de verdade, direto no navegador.

Repositório: **https://github.com/Smolcklinux/voice-rooms** (branch `main`)

## O que funciona

- **Login/cadastro (tela única, sem abas)** — "Continuar com Google", "Continuar com Apple" e "Continuar com e-mail" (link discreto). E-mail + senha num só formulário: se o e-mail já existe, valida a senha; se não existe, cria a conta. Sem texto de boas-vindas, sem emojis. Rodapé com **Privacidade** e **Termos** (telas simples, com volta). O método usado por último ganha o selo **"Último usado"** (localStorage).
- **Cadastro "para conhecê-lo melhor"** — na primeira vez, o usuário informa nome, faixa etária (18-24, 25-34, 35-44, 45+), interesses (Música, Jogos, Karaokê, Namoro, Festa, Estudo, Filmes, Bate-papo), idioma (pt-BR, en, es) e a vibe da sala que procura (Descontraída, Romântica, Festa, Calma).
- **UID numérico por usuário** — 8 dígitos a partir de 10000000, sequencial, com checagem de colisão em localStorage. IDs 1–50 são reservados para administradores; o primeiro admin é o ID 1 (Gabriel, e-mail `gabrieln0661@gmail.com`). O UID aparece no perfil.
- **Filtros do lobby que funcionam de verdade** — por interesse, idioma e vibe, aplicados sobre as salas (que passam a ter idioma e vibe; salas antigas ganham os padrões pt-BR / Descontraída).
- **Limite de 1 sala por usuário** — ao tentar criar uma segunda sala, o app mostra a sala que ele já tem, com opção de entrar nela ou excluí-la para criar outra.
- **Lobby** — lista de salas ao vivo (nome, tema, host, código), busca por nome/tema, entrar por código de 6 letras, criar sala (nome, tema, idioma, vibe, pública ou privada).
- **Sala de voz e vídeo real (WebRTC)** — microfone e câmera via `getUserMedia`, ligar/desligar mic e câmera, trocar câmera frontal/traseira, grade de vídeo dos participantes, áudio de todos em tempo real.
- **Palco estilo Hago** — até 8 assentos no palco (círculos com avatar/vídeo) + plateia. Indicador de quem está falando (análise de volume via Web Audio API). O host pode mutar e expulsar participantes.
- **Chat de texto em tempo real** dentro da sala.
- **Presentes funcionando** — catálogo com 10 presentes (Rosa 10 até Castelo 1999 moedas). Cada usuário começa com 1000 moedas (localStorage). Enviar presente anima na tela de **todos** na sala, desconta as moedas, soma no ranking da sala em tempo real.
- **Recarga de moedas** — simulada (sem pagamento real, avisado no app).
- **Perfil** — nome, avatar com a inicial do nome e cor, UID numérico, provedor da conta e e-mail (quando houver), persistidos em localStorage. Dá para sair da conta no modal de perfil. O perfil antigo "Convidado-xxxx" não existe mais: ao abrir o app, quem não está logado cai na tela de acesso; se havia um nome real salvo no aparelho, ele já vem pré-preenchido no cadastro.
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

## Autenticação (local, de demonstração)

Não há servidor de contas. As contas ficam guardadas **neste aparelho** (localStorage):

- **E-mail + senha:** a senha é guardada apenas como **hash SHA-256 com salt** (Web Crypto; com fallback simples fora de contexto seguro) — nunca em texto claro.
- **Google / Apple:** os botões criam um **perfil local** e registram o provedor escolhido. **O login social REAL via OAuth ainda não funciona** — ele exige credenciais que ainda não existem:
  - **Google:** um OAuth Client ID gratuito no Google Cloud Console (tipo "Web application"), com a origem JavaScript autorizada = a URL de produção. Depois, o fluxo passa a usar a biblioteca Google Identity Services (`google.accounts.id`) e o `id_token` recebido precisa ser validado no servidor (função em `api/`) antes de criar a sessão.
  - **Apple:** exige conta **Apple Developer paga** (US$ 99/ano) para criar um Service ID + chave; o fluxo é o "Sign in with Apple" via `appleid.auth.signIn`, também com validação do token no servidor.
  - O código já está preparado: `src/lib/auth.ts` centraliza criação de conta, UID e sessão (`createSocialAccount` / `findAccountByProvider`), e o perfil já guarda `provider: 'google' | 'apple'`. Quando as credenciais existirem, basta trocar o `continueWithSocial` em `src/components/AuthScreen.tsx` pelo fluxo OAuth real e vincular a conta ao `provider` + identificador do provedor.
- **Sessão:** o UID da conta logada fica em localStorage; sem sessão, o app abre na tela de acesso.
- **UID:** sequencial a partir de 10000000 (8 dígitos), com o próximo UID e os UIDs usados guardados em localStorage; 1–50 reservados p/ admins (o primeiro admin é o ID 1, Gabriel).

## Limites do plano gratuito da Vercel (o que foi feito para não estourar)

- **Sem dependências pesadas:** nenhuma lib nova foi adicionada nesta parte — autenticação, hash (Web Crypto nativo) e filtros usam só o que o navegador já tem. O bundle final continua enxuto (~383 kB JS, ~112 kB gzip).
- **Sem chamadas de API em excesso:** login, cadastro, sessão, UID e filtros são 100% locais (localStorage). A única chamada de rede do lobby continua sendo o `GET /api/rooms` ao carregar/atualizar a lista.
- **Funções serverless mínimas e leves:** `api/` continua com 3 funções em memória, sem banco e sem estado persistente; a única mudança foi aceitar os campos `language`, `vibe` e `hostUid` no registro da sala.
- **Sem build pesado:** `tsc + vite` em ~2 s; nada de geração de imagem, OCR ou processamento no servidor.

## Limites honestos

- **Autenticação local de demonstração:** contas, senhas (com hash), UIDs e sessão vivem só no aparelho. Não há recuperação de senha, verificação de e-mail nem sincronização entre aparelhos — limpar os dados do site apaga a conta. O login social é simulado localmente (ver seção acima); o OAuth real depende das credenciais.
- **Mesh P2P:** cada participante se conecta com todos os outros. Funciona bem com até **~8 pessoas no palco**; acima disso o consumo de banda/CPU cresce e a qualidade cai. Não é um SFU (como LiveKit/Agora) — para centenas de ouvintes seria preciso um servidor de mídia dedicado.
- **Presentes e moedas são simulados localmente:** não há pagamento real, carteira nem servidor de economia. As moedas ficam no `localStorage` do aparelho.
- **Sem moderação central nem gravação das salas.**
- **HTTPS é obrigatório** para microfone/câmera no celular — a Vercel já serve por HTTPS.
- **Sala some se o host sair:** sem o host, os peers perdem a referência de entrada e a sala é encerrada para todos.
- **Excluir a sala** remove o registro local; o registro em memória da função serverless pode continuar listando a sala até a instância esfriar.

## Estrutura

```
voice-rooms/
├── api/                  # Vercel Serverless Functions
│   ├── rooms.ts          # GET/POST /api/rooms
│   ├── gifts.ts          # GET /api/gifts
│   └── leaderboard.ts    # GET/POST /api/leaderboard
├── src/
│   ├── App.tsx           # portão de acesso (login) <-> lobby <-> sala
│   ├── lib/
│   │   ├── types.ts      # tipos + constantes (avatars, temas, idades, idiomas, vibes)
│   │   ├── auth.ts       # autenticação local: contas, hash, UID, sessão
│   │   ├── gifts.ts      # catálogo de presentes
│   │   ├── profile.ts    # moedas e sala própria (localStorage)
│   │   ├── roomsApi.ts   # cliente da API + fallback local
│   │   └── voice.ts      # motor WebRTC/PeerJS (mesh, assentos, fala)
│   └── components/
│       ├── icons.tsx     # ícones SVG, selo de avatar e desenhos dos presentes
│       ├── AuthScreen.tsx # tela de acesso, cadastro, Privacidade e Termos
│       ├── Lobby.tsx     # lista de salas, filtros, criar, perfil, recarga
│       └── RoomView.tsx  # palco, vídeo, áudio, chat, presentes, ranking
├── vercel.json           # rewrites SPA
└── README.md
```

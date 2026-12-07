# Fallou Chat Voice

App de **salas de voz e vídeo ao vivo** estilo Hago / Soulchill / Falla: entre numa sala, suba no palco, converse por voz e vídeo, mande presentes animados e suba no ranking — tudo funcionando de verdade, direto no navegador.

Repositório: **https://github.com/Smolcklinux/voice-rooms** (branch `main`)

## O que funciona

- **Login/cadastro (tela única, sem abas)** — "Continuar com Google", "Continuar com Apple" e "Continuar com e-mail" (link discreto). E-mail + senha num só formulário: se o e-mail já existe, valida a senha; se não existe, cria a conta. Sem texto de boas-vindas, sem emojis. Rodapé com **Privacidade** e **Termos** (telas simples, com volta). O método usado por último ganha o selo **"Último usado"** (localStorage).
- **Cadastro "para conhecê-lo melhor"** — na primeira vez, o usuário informa nome, faixa etária (18-24, 25-34, 35-44, 45+), interesses (Música, Jogos, Karaokê, Namoro, Festa, Estudo, Filmes, Bate-papo), idioma (pt-BR, en, es) e a vibe da sala que procura (Descontraída, Romântica, Festa, Calma).
- **UID numérico por usuário** — 8 dígitos a partir de 10000000, sequencial, com checagem de colisão em localStorage. IDs 1–50 são reservados para administradores; o primeiro admin é o ID 1 (Gabriel, e-mail `gabrieln0661@gmail.com`). O UID aparece no perfil.
- **Filtros do lobby que funcionam de verdade** — por interesse, idioma e vibe, aplicados sobre as salas (que passam a ter idioma e vibe; salas antigas ganham os padrões pt-BR / Descontraída).
- **Limite de 1 sala por usuário** — ao tentar criar uma segunda sala, o app mostra a sala que ele já tem, com opção de entrar nela ou excluí-la para criar outra.
- **Lobby** — lista de salas ao vivo (nome, tema, host, código), busca por nome/tema, entrar por código de 6 letras, criar sala (nome, tema, idioma, vibe, pública ou privada). **Com o Supabase configurado, a lista é a mesma em todos os aparelhos** — um amigo em outro celular vê a sala que você criou — e atualiza ao vivo (Realtime, com atualização a cada 5 s se o Realtime falhar).
- **Sala de voz e vídeo real (WebRTC)** — microfone e câmera via `getUserMedia`, ligar/desligar mic e câmera, trocar câmera frontal/traseira, grade de vídeo dos participantes, áudio de todos em tempo real.
- **Palco estilo Hago** — até 8 assentos no palco (círculos com avatar/vídeo) + plateia. Indicador de quem está falando (análise de volume via Web Audio API). O host pode mutar e expulsar participantes.
- **Chat de texto em tempo real** dentro da sala. Com o Supabase configurado, o chat fica salvo no banco: quem entra depois vê as mensagens anteriores, e a mensagem chega em todos os aparelhos ao mesmo tempo.
- **Presentes animados (item 9)** — catálogo com 10 presentes (Rosa 10 até Castelo 1999 moedas). Cada usuário começa com 1000 moedas (localStorage). Cada presente tem a **sua própria animação grande em tela cheia** na sala (pétalas caindo na rosa, corações subindo, copos brindando, coroa brilhando com raios, carro atravessando a tela, foguete decolando, diamante girando, castelo surgindo) **e o seu próprio som** — tudo feito em CSS/SVG e sintetizado via WebAudio, sem arquivos externos. A sobreposição mostra o nome de quem enviou em destaque, o nome de quem recebeu e o **contador de combo (x2, x3...)** quando o mesmo presente é enviado em sequência. Presentes caros (499+) ganham brilho dourado e ficam mais tempo na tela. Na loja, cada presente mostra uma **prévia da animação** antes de mandar. Enviar presente desconta as moedas e soma no ranking da sala em tempo real. Com o Supabase configurado, o presente também é registrado no histórico compartilhado (`gifts_log`) e as moedas/XP sincronizam com o perfil na nuvem.
- **Efeitos da sala (item 9)** — no menu de configurações da sala (engrenagem no topo), duas chaves: **Efeito de entrada** e **Som dos presentes**, persistidas por usuário (local + coluna `profiles.room_fx`, migração `006_fx.sql`). Desligadas, nenhum efeito de entrada toca e nenhum som de presente toca. Há também um **botão de mudo rápido** na barra inferior da sala. Quando alguém com um "Efeito de Entrada" equipado sobe ao palco, toca um efeito de confete com o nome dele. Respeita "reduzir movimento" (sem animação quando o sistema pedir).
- **Notificações push (item 10)** — service worker + Web Push (VAPID). Em Eu > Notificações: chave mestra e uma chave por tipo (**seguir, presente, convite de sala, mensagem**), persistidas por usuário (local + coluna `profiles.notif_prefs`, migração `007_push.sql`). A inscrição push (endpoint + chaves) fica na tabela `push_subscriptions` e é entregue pela função serverless `api/push.ts` (biblioteca `web-push`). Variáveis na Vercel: `VITE_VAPID_PUBLIC_KEY` (pública, no app) e `VAPID_PRIVATE_KEY` (privada, só no painel da Vercel e no arquivo `.secrets/vapid-private-key.txt`, fora do repo). Sem as chaves, o app segue normal — só não chega push. Gatilhos: seguir alguém, receber presente, alguém entrar na sua sala, mensagem direta.
- **Recarga de moedas** — simulada (sem pagamento real, avisado no app), com tema visual próprio dourado.
- **Nível e XP** — o usuário ganha +20 XP ao entrar numa sala e +10 XP por presente enviado. O nível e o progresso para o próximo nível aparecem no perfil (número grande, legenda pequena embaixo) e resumidos no lobby.
- **Perfil** — nome, avatar com a inicial do nome e cor, UID numérico, provedor da conta e e-mail (quando houver), persistidos em localStorage. Dá para sair da conta no modal de perfil. O perfil antigo "Convidado-xxxx" não existe mais: ao abrir o app, quem não está logado cai na tela de acesso; se havia um nome real salvo no aparelho, ele já vem pré-preenchido no cadastro.
- **Áudio confiável** — o vídeo remoto é sempre mudo (só imagem) e o som de cada participante vem de um elemento de áudio dedicado, com `play()` explícito. Se o navegador bloquear o autoplay, aparece o botão "Ativar som". Cada participante tem controle próprio de volume e mudo, e há um botão "Testar som" que toca um tom curto para confirmar a saída de áudio do aparelho.
- **Momento (feed)** — publicações com texto e foto opcional (foto via Cloudinary), curtidas, comentários e seguir a partir do feed. Os posts do próprio usuário aparecem na aba Momentos do perfil.
- **Mensagem** — abas ALL / Friends / Official com conversas reais: chats das salas que você participou, mensagens diretas com contatos e o canal oficial de avisos do app. Nada inventado — sem histórico, o estado é vazio e honesto.
- **Amigos / Seguindo / Seguidores** — 3 abas com contadores reais e busca única por nome ou UID ("Search Name/UID"). Seguir / Deixar de seguir funciona na hora (Supabase quando configurado, local quando não). Tocar numa pessoa abre o perfil dela (avatar, UID, níveis, estatísticas e os momentos dela).
- **Bloquear usuário** — botão Bloquear no perfil e nas listas (com confirmação). Quem eu bloqueei some das bolhas do Planeta, da busca, das listas, do feed Momento, das mensagens e do chat da sala; não pode entrar na minha sala nem ver meus posts. Lista "Usuários bloqueados" na aba Eu, com Desbloquear. Tabela `blocked_users` no Supabase (migração 003) ou local sem ela.
- **Eu completo** — avatar com foto, UID, níveis de Riqueza e Popularidade, estatísticas reais (amigos, seguindo, seguidores, visitantes), a própria sala, família com rank, galeria de presentes recebidos de verdade e grade de atalhos (Nível, SVIP, Aristocracia, Família, Loja, Medalha, Tarefas, Minha sala, Meus acessórios, Dinâmica).
- **Tarefas diárias + Upgrade Tips** — meta de 60 corações em 3 dias, com progresso real medido no app (mensagens enviadas, tempo no palco, partidas de Ludo, tempo ao vivo, cristais gastos). Recompensas em corações e XP; tudo reinicia à meia-noite.
- **Nível de Riqueza** — sobe com o valor gasto em presentes, com barra de progresso e grade de privilégios por nível. **Carteira** — abas cristal / ouros / moedas de jogo, bônus de primeira recarga e recarga simulada (Boleto, PIX, Google Pay — sem pagamento real).
- **Avatar com foto** — grade de selos com iniciais e cores + envio de foto (Cloudinary). **Meus acessórios** — 6 abas (Luz traseira, Molduras, Efeitos de Entrada, Assento de Mic, Cartões de Sala, Janela de bate-papo), ganhos por nível, ciclo de tarefas ou loja simulada; tocar veste, tocar de novo remove.
- **Login com Google de verdade** — OAuth via Supabase (ver seção 5 abaixo). O login com Apple continua local (exige conta paga de desenvolvedor).

## Stack

- **Frontend:** React 19 + Vite + TypeScript + Tailwind CSS
- **Banco de dados (gratuito):** [Supabase](https://supabase.com/) — Postgres + Realtime. Salas, chat, presença e histórico de presentes vivem no banco; perfis (UID, moedas, XP) também. Sem as chaves, o app roda em modo local (ver seção Supabase).
- **Imagens (gratuito):** [Cloudinary](https://cloudinary.com/) — avatar, capa de sala e fotos de Momentos (upload unsigned, sem API secret no app). Sem as chaves, o envio de foto fica desativado e o app usa os selos de inicial (ver seção Cloudinary).
- **Tempo real:** [PeerJS](https://peerjs.com/) (WebRTC mesh P2P, servidor público gratuito de sinalização `0.peerjs.com` — sem chaves, sem conta em serviço pago)
- **Backend:** Vercel Serverless Functions em `api/` (Node): `GET/POST /api/rooms`, `GET /api/gifts`, `GET/POST /api/leaderboard` — usadas só como fallback quando o Supabase não está configurado

## Como rodar local

```bash
npm install
npm run dev
```

Abra http://localhost:5173. Para testar uma sala com duas pessoas, abra o app em duas abas (ou dois aparelhos) e entre na mesma sala pelo código.

> Para a API local funcionar junto, rode `npx vercel dev` em vez de `npm run dev`. Sem isso, o app usa o fallback local (salas salvas no navegador) e continua funcionando.

## Supabase — banco de dados gratuito (salas compartilhadas)

Sem o Supabase, as salas vivem na memória das funções da Vercel e no navegador de cada um — um amigo em outro celular **não vê** a sala que você criou. Com o Supabase (plano gratuito), a lista de salas, o chat, a presença e os presentes passam a ser compartilhados entre todos os aparelhos.

### 1. Criar o projeto (grátis)

1. Crie uma conta em [supabase.com](https://supabase.com/) (dá para entrar com o GitHub).
2. **New project** — nome: `fallou-chat-voice`, escolha uma senha forte para o banco e a região mais próxima (ex.: South America — São Paulo).
3. Aguarde o projeto ficar pronto (1–2 minutos).

### 2. Criar as tabelas

1. No painel do projeto, abra o **SQL Editor** → **New query**.
2. Cole o conteúdo inteiro de `supabase/schema.sql` deste repositório e clique em **Run**.
3. O script cria as tabelas `profiles`, `rooms`, `room_members`, `messages` e `gifts_log`, a sequência de UID (`next_user_uid()`, 8 dígitos a partir de 10000000, IDs 1–50 reservados p/ admins) e liga o Realtime para salas, mensagens e presença.
4. Para as funções sociais da Parte 3 (seguir, Momentos, tarefas, acessórios), rode também o arquivo `supabase/migrations/002_social.sql` no SQL Editor. Ele cria as tabelas `follows`, `moments_posts`, `moment_likes`, `daily_tasks` e `accessories_owned`, e adiciona as colunas `profiles.avatar_url` e `rooms.cover_url`. **Sem rodar o 002, o app continua funcionando em modo local** para essas funções (as chamadas ao banco falham em silêncio e caem para o `localStorage`).
5. Para o bloqueio (Parte 5), rode também `supabase/migrations/003_block.sql` no SQL Editor. Ele cria a tabela `blocked_users` e adiciona a coluna `profiles.gender` (usada pelo filtro de gênero do Planeta). **Sem rodar o 003, o bloqueio funciona só neste aparelho** (e o gênero continua só local).

### 3. Copiar as chaves

1. Em **Project Settings → API**, copie a **Project URL** e a chave **anon public**.
2. Crie um arquivo `.env.local` na raiz do projeto (não vai para o GitHub):
   ```bash
   VITE_SUPABASE_URL=https://SEU-PROJETO.supabase.co
   VITE_SUPABASE_ANON_KEY=SUA-CHAVE-ANON
   ```
3. Na Vercel (**Project → Settings → Environment Variables**), crie as mesmas duas variáveis (`VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`) e faça um novo deploy (ou um push na `main` — o deploy é automático). Projeto "fallou-chat-voice" criado em 2026-12-07 (região São Paulo, plano gratuito) e variáveis configuradas na Vercel em 2026-12-07 (Production, Preview e Development).

### 4. Como o app usa o Supabase

- **Salas:** criar, listar e entrar por código leem/escrevem na tabela `rooms` — a mesma lista em todos os aparelhos, atualizada ao vivo pelo Realtime (com atualização a cada 5 s se o Realtime falhar). O limite de 1 sala por usuário é garantido pelo `UNIQUE(owner_uid)` do banco.
- **Chat:** as mensagens vão para a tabela `messages` e chegam em todos os aparelhos pelo Realtime; quem entra depois vê o histórico.
- **Presença:** quem está na sala (ouvinte ou no palco) fica em `room_members`.
- **Presentes:** cada presente enviado é registrado em `gifts_log`; moedas e XP sincronizam com a tabela `profiles`.
- **UID:** com o Supabase configurado, o UID numérico é gerado no servidor (`rpc next_user_uid()`), sem colisão entre aparelhos. O Gabriel continua sendo o admin **UID 1**.
- **Sem as chaves, o app roda em modo local** (salas no navegador + API da Vercel) e continua funcionando — só não compartilha salas entre aparelhos.

### 5. Login com Google de verdade (OAuth via Supabase)

O botão "Continuar com Google" usa o OAuth do Supabase (`supabase.auth.signInWithOAuth({ provider: 'google' })`): redireciona para o Google e volta para o app, que cria/espelha o perfil na tabela `profiles` com o UID numérico de 8 dígitos (reutilizando o UID que já existir para o e-mail; conta nova aloca via `rpc next_user_uid()`; Gabriel continua sendo o admin **UID 1**). Nome e foto vêm do Google — a foto vai para `profiles.avatar_url` e aparece no avatar.

Para habilitar, no painel do Supabase: **Authentication → Providers → Google → Enable**, com o **Client ID** e o **Client Secret** de um OAuth Client gratuito no Google Cloud Console (tipo "Web application"). Em **Authentication → URL Configuration**, confira se a **Site URL** e os **Redirect URLs** incluem a URL de produção (ex.: `https://voice-rooms-nine.vercel.app`) e `http://localhost:5173` para testar local.

Sem o provedor habilitado, o botão mostra a mensagem "O login com Google ainda não foi habilitado no painel do Supabase". Sem as chaves do Supabase, o botão Google cai para o comportamento local atual e o login por e-mail continua funcionando — o app nunca quebra sem as chaves.

**Apple continua local:** o login com Apple exige conta Apple Developer paga (US$ 99/ano) para criar Service ID + chave, e não está nesta versão — o botão Apple cria um perfil local e deixa isso claro na tela.

## Cloudinary — imagens do app (avatar, capa de sala, Momentos)

As imagens vão para o [Cloudinary](https://cloudinary.com/) (plano gratuito); no Supabase guardamos **só a URL** (`profiles.avatar_url`, `rooms.cover_url`, `moments_posts.image_url`) — nenhum arquivo de imagem vai para o banco. O upload é *unsigned* (sem API secret — **o secret nunca vai para o app**): `POST https://api.cloudinary.com/v1_1/<cloud>/image/upload` com `FormData { file, upload_preset }`.

1. Crie uma conta gratuita no Cloudinary e anote o **cloud name**.
2. Em **Settings → Upload**, crie um **upload preset unsigned** chamado `falou` (pasta `fallou`).
3. No `.env.local` (dev) e nas variáveis da Vercel (Production, Preview e Development):
   ```bash
   VITE_CLOUDINARY_CLOUD_NAME=SEU-CLOUD-NAME
   VITE_CLOUDINARY_UPLOAD_PRESET=falou
   ```
4. Sem essas variáveis, o envio de foto fica desativado e o app continua com os selos de inicial — nunca quebra sem as chaves.

Limite do plano gratuito: 25 GB de armazenamento/mês e transformações com folga para o uso do app (avatars 200×200, capas 800 px, fotos de Momentos até 800 px de largura, no máximo 5 MB por imagem).

## Deploy na Vercel

1. Importe o repositório `Smolcklinux/voice-rooms` na Vercel.
2. Framework: **Vite**. Build command: `npm run build`. Output: `dist`.
3. **Variáveis de ambiente** (Settings → Environment Variables): `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` — sem elas o deploy funciona, mas o app roda em modo local. Para as fotos (avatar, capa, Momentos), adicione também `VITE_CLOUDINARY_CLOUD_NAME` e `VITE_CLOUDINARY_UPLOAD_PRESET` (ver seção Cloudinary).
4. Pronto — o frontend e as funções `api/` sobem juntos.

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
- **Estado compartilhado da sala** vive no **Supabase** (quando configurado): lista de salas, chat, presença e histórico de presentes. Sem as chaves, o app usa a API da Vercel + `localStorage` e a sala só existe em cada aparelho.
- **Estado autoritativo da voz/vídeo** vive nos peers: roster, assentos e quem está falando são sincronizados por mensagens de dados PeerJS.
- **Backend Vercel:** as funções usam store em memória por instância (serverless não guarda estado entre invocações). Elas registram salas e presentes enquanto a instância está quente e sempre retornam JSON válido; se a API estiver fora, o app usa o fallback em `localStorage` e a sala continua funcionando.

## Camada de dados (Supabase)

Todo acesso a dados passa por **uma camada só**:

- **`src/lib/store.ts` — único lugar que toca `localStorage`.** Expõe `store.getString/setString/remove/getJson/setJson` e o objeto `KEYS` com todas as chaves.
- **`src/lib/supabase.ts` — cliente Supabase preguiçoso.** Criado a partir de `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`; sem as chaves, devolve `null` e o app segue no modo local.
- **`src/lib/db.ts` — operações no Supabase.** Listar/criar/buscar/excluir salas, presença (`room_members`), chat (`messages`), presentes (`gifts_log`), UID via `rpc next_user_uid()`, perfis (moedas/XP). Toda função é "best effort": sem Supabase ou sem rede, devolve `null`/`false` e quem chama usa o fallback local — o app nunca quebra por causa do banco.
- **Módulos de domínio** — `auth.ts` (contas/sessão/UID — com Supabase, o UID vem do servidor e o perfil é espelhado na tabela `profiles`), `profile.ts` (moedas/sala própria) e `roomsApi.ts` (salas/presentes/ranking: usa `db.ts` quando o Supabase está configurado, senão `/api/*` + fallback local) — usam só o `store` e o `db`. Os componentes importam só esses módulos.
- **Transporte em tempo real** — voz e vídeo dentro da sala trafegam por WebRTC (PeerJS) em `voice.ts`; o chat usa o Supabase (Realtime) quando a sala está no banco e o PeerJS quando não está.
- **`supabase/schema.sql`** — o contrato do banco: tabelas, sequência de UID, RLS aberto (MVP) e Realtime. Rode no SQL Editor do Supabase.

## Autenticação (local, de demonstração) + Google OAuth

Não há servidor de contas próprio. As contas de e-mail ficam guardadas **neste aparelho** (localStorage):

- **E-mail + senha:** a senha é guardada apenas como **hash SHA-256 com salt** (Web Crypto; com fallback simples fora de contexto seguro) — nunca em texto claro.
- **Google (OAuth de verdade):** com o Supabase configurado e o provedor Google habilitado no Auth (ver seção 5 acima), o botão Google redireciona para o Google e volta com a sessão (`src/lib/auth.ts`: `signInWithGoogle()` / `loadGoogleSessionProfile()`). O perfil é espelhado na tabela `profiles` com UID numérico de 8 dígitos; nome e foto vêm do Google. Sem o provedor habilitado, o botão avisa que ainda não foi habilitado; sem Supabase, cai para o perfil local.
- **Apple (local):** o botão Apple cria um **perfil local** e registra o provedor escolhido. O login Apple real exige conta **Apple Developer paga** (US$ 99/ano) e não está nesta versão.
- **Sessão:** o UID da conta logada fica em localStorage; sem sessão, o app abre na tela de acesso.
- **UID:** sequencial a partir de 10000000 (8 dígitos), com o próximo UID e os UIDs usados guardados em localStorage; 1–50 reservados p/ admins (o primeiro admin é o ID 1, Gabriel).

## Design — as 5 regras (Parte 2)

1. **Uma cor de destaque só:** roxo profundo `#7c3aed`, usada **somente no botão principal** de cada tela ("Continuar com Google", "Continuar", "Criar minha conta", "Criar sala", "Criar e entrar", "Salvar perfil", "Entrar na minha sala", o botão de presente da sala e "Voltar ao lobby" na tela de erro). Todo o resto da interface usa tons neutros (cinzas/azulados escuros + off-white): chips selecionados, abas, selos ("Último usado", "AO VIVO", "Administrador"), links, ícones e botões secundários/destrutivos são todos neutros. A cor aparece também no mascote (logo), que é a marca do app, não um elemento de interface.
2. **Recarga com tema próprio:** a tela de recarga (`src/components/RechargeModal.tsx`, usada no lobby e na sala) tem fundo e destaques próprios — tons quentes/dourados escuros (`#1e1710`, `#2b2113`, dourado `#e0a93e`) — distintos do tema principal. Continua funcional (recarga simulada, avisado no app que não há pagamento real).
3. **Sem preto e branco puros:** fundo `#141a24`, texto `#eef1f6` (off-white); nenhum `#000`/`#fff` em nenhum arquivo do projeto (incluindo `public/favicon.svg` e `public/icons.svg`). Overlays usam `#0b0f16` com transparência.
4. **Mascote com no máximo 3 cores:** rostinho com fones (`src/components/Mascot.tsx`) em `#7c3aed`, `#eef1f6` e `#141a24` — usado no logo do lobby, na tela de acesso e no estado vazio do lobby (sem salas). O `favicon.svg` é o mesmo mascote.
5. **Número de progresso grande, texto pequeno embaixo:** o perfil mostra o nível em número grande (texto 5xl) com a legenda "NÍVEL" pequena embaixo, barra de progresso e "X / Y XP — faltam Z XP para o nível N+1". XP: +20 por entrar numa sala, +10 por presente enviado; para subir do nível N para o N+1 são `100 * N` XP (`src/lib/level.ts`).

Exceções conscientes às regras 1 e 3 (conteúdo, não interface): as cores dos **presentes** (cada presente tem sua cor no catálogo), as cores de **avatar** escolhidas pelo usuário e as cores dos **temas de sala** continuam coloridas — são conteúdo gerado/escolhido, não destaque da interface. O logotipo do Google no botão de login mantém as cores da marca.

## Limites do plano gratuito da Vercel (o que foi feito para não estourar)

- **Sem dependências pesadas:** nenhuma lib nova foi adicionada nesta parte — autenticação, hash (Web Crypto nativo) e filtros usam só o que o navegador já tem. O bundle final continua enxuto (~383 kB JS, ~112 kB gzip).
- **Parte 2 (design) sem custo de plano:** nenhuma dependência nova; mascote é SVG inline, nível/XP é cálculo local em `src/lib/level.ts` (sem chamada de API), e a recarga continua simulada no aparelho. O bundle ficou em ~381 kB JS (~112 kB gzip) e o build em ~2,7 s.
- **Sem chamadas de API em excesso:** login, cadastro, sessão, UID e filtros são 100% locais (localStorage). A única chamada de rede do lobby continua sendo o `GET /api/rooms` ao carregar/atualizar a lista.
- **Funções serverless mínimas e leves:** `api/` continua com 3 funções em memória, sem banco e sem estado persistente; a única mudança foi aceitar os campos `language`, `vibe` e `hostUid` no registro da sala.
- **Sem build pesado:** `tsc + vite` em ~2 s; nada de geração de imagem, OCR ou processamento no servidor.

## Limites do plano gratuito do Supabase (o que foi feito para não estourar)

- **Uma lib só:** só o `@supabase/supabase-js` foi adicionado (~100 kB no bundle). Nada de SDKs extras.
- **Poucas chamadas:** o lobby lista salas 1 vez ao abrir (depois só muda via Realtime); o chat busca 1 vez ao entrar na sala e recebe o resto pelo Realtime; o polling de 5 s só liga se o Realtime falhar — e só enquanto a tela estiver aberta.
- **Sem polling do ranking nem da presença:** presentes vão para o `gifts_log` 1 vez por envio; a presença (`room_members`) é 1 upsert ao entrar e 1 delete ao sair.
- **Free tier do Supabase cobre o uso inicial com folga** (500 MB de banco, 50 mil usuários/mês no Auth, 2 GB de transferência). Se o app crescer muito, o Realtime e o volume de mensagens são os primeiros a acompanhar — aí valeria rever os limites ou o plano.
- **RLS aberto (MVP):** as políticas do `schema.sql` liberam tudo para a chave anon. Isso é proposital nesta fase (o app não tem login no servidor), mas **precisa endurecer** antes de o app ter usuários de verdade: hoje qualquer pessoa com a URL e a chave anon consegue ler/escrever nas tabelas.

## Limites honestos

- **Sem as chaves do Supabase, as salas não são compartilhadas:** o app funciona em modo local (salas no navegador + API da Vercel), e um amigo em outro celular não vê a sua sala. Coloque `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` na Vercel para ligar o compartilhamento.
- **Autenticação local de demonstração:** contas, senhas (com hash), UIDs e sessão vivem só no aparelho. Não há recuperação de senha, verificação de e-mail nem sincronização entre aparelhos — limpar os dados do site apaga a conta. O login com Google é OAuth de verdade quando o provedor está habilitado no Supabase (ver seção 5); o login Apple é local (ver seção acima).
- **Amigos/seguidores e busca sem Supabase:** sem o banco, as relações vivem só neste aparelho e a busca só encontra contatos conhecidos (quem você encontrou nas salas ou seguiu). Com o Supabase + migração 002, seguir e buscar funcionam entre aparelhos.
- **Momentos e tarefas sem Supabase:** os posts, curtidas e o progresso das tarefas ficam no aparelho. Com o Supabase + migração 002, os posts e as curtidas são compartilhados; o progresso das tarefas também é salvo no banco (tabela `daily_tasks`).
- **Mesh P2P:** cada participante se conecta com todos os outros. Funciona bem com até **~8 pessoas no palco**; acima disso o consumo de banda/CPU cresce e a qualidade cai. Não é um SFU (como LiveKit/Agora) — para centenas de ouvintes seria preciso um servidor de mídia dedicado.
- **Presentes e moedas são simulados localmente:** não há pagamento real, carteira nem servidor de economia. As moedas ficam no `localStorage` do aparelho.
- **Sem moderação central nem gravação das salas.**
- **HTTPS é obrigatório** para microfone/câmera no celular — a Vercel já serve por HTTPS.
- **Sala some se o host sair:** sem o host, os peers perdem a referência de entrada e a sala é encerrada para todos.
- **Excluir a sala** remove o registro local; o registro em memória da função serverless pode continuar listando a sala até a instância esfriar.

## Estrutura

```
voice-rooms/
├── api/                  # Vercel Serverless Functions (fallback sem Supabase)
│   ├── rooms.ts          # GET/POST /api/rooms
│   ├── gifts.ts          # GET /api/gifts
│   └── leaderboard.ts    # GET/POST /api/leaderboard
├── supabase/
│   ├── schema.sql        # tabelas, sequência de UID, RLS e Realtime
│   └── migrations/
│       └── 002_social.sql # follows, moments_posts, moment_likes, daily_tasks, accessories_owned + avatar_url/cover_url
│       └── 003_block.sql  # blocked_users + profiles.gender
├── src/
│   ├── App.tsx           # portão de acesso (login) <-> lobby <-> sala
│   ├── lib/
│   │   ├── types.ts      # tipos + constantes (avatars, temas, idades, idiomas, vibes)
│   │   ├── auth.ts       # autenticação local + login Google OAuth via Supabase
│   │   ├── cloudinary.ts # upload unsigned de imagens (avatar, capa, Momentos)
│   │   ├── social.ts     # camada social local: follows, momentos, tarefas, carteira, acessórios
│   │   ├── accessories.ts # catálogo de acessórios (6 categorias, arte em CSS)
│   │   ├── gifts.ts      # catálogo de presentes
│   │   ├── level.ts      # nível e XP (local, sem API)
│   │   ├── profile.ts    # moedas e sala própria (localStorage via store)
│   │   ├── roomsApi.ts   # salas/presentes/ranking (Supabase ou /api/* + local)
│   │   ├── store.ts      # CAMADA ÚNICA DE DADOS LOCAIS (só aqui há localStorage)
│   │   ├── supabase.ts   # cliente Supabase preguiçoso (null sem as chaves)
│   │   ├── db.ts         # operações no Supabase (salas, chat, presentes, perfis, social)
│   │   ├── voice.ts      # motor WebRTC/PeerJS (mesh, assentos, fala)
│   └── components/
│       ├── icons.tsx     # ícones SVG, selo de avatar e desenhos dos presentes
│       ├── Mascot.tsx    # mascote do Fallou (SVG, 3 cores)
│       ├── RechargeModal.tsx # recarga de moedas (tema próprio dourado)
│       ├── AuthScreen.tsx # tela de acesso, cadastro, Privacidade e Termos
│       ├── Festa.tsx     # lobby de salas (filtros, Ludo, criação)
│       ├── Momento.tsx   # feed de Momentos (publicar, curtir, comentar, seguir)
│       ├── Mensagem.tsx  # conversas (salas, contatos, canal oficial)
│       ├── EuTab.tsx     # perfil completo (estatísticas, sala, família, atalhos)
│       ├── FollowList.tsx # Amigos/Seguindo/Seguidores + busca por nome/UID
│       ├── UserProfile.tsx # perfil de outro usuário
│       ├── TasksPanel.tsx # tarefas diárias + Upgrade Tips
│       ├── WealthLevel.tsx # Nível de Riqueza e privilégios
│       ├── WalletPanel.tsx # carteira (cristal/ouros/moedas, recarga simulada)
│       ├── AvatarPicker.tsx # configurar avatar (selos + foto Cloudinary)
│       ├── AccessoriesPanel.tsx # Meus acessórios (6 abas + FAQ)
│       ├── EuPanels.tsx  # SVIP, Aristocracia, Família, Medalha, Loja, Dinâmica
│       └── RoomView.tsx  # palco, vídeo, áudio, chat, presentes, ranking
├── vercel.json           # rewrites SPA
└── README.md
```

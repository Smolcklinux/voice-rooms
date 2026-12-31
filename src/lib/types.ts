export type AuthProvider = 'email' | 'google' | 'apple';
export type Language = 'pt-BR' | 'en' | 'es';

/** Gênero (obrigatório no cadastro; não pode ser alterado depois). Sem valor = aparece só no filtro "Todos". */
export type Gender = 'masculino' | 'feminino' | 'outro' | 'prefiro-nao-dizer';

export const GENDER_OPTIONS: { value: Gender; label: string }[] = [
  { value: 'masculino', label: 'Homem' },
  { value: 'feminino', label: 'Mulher' },
  { value: 'outro', label: 'Não binário' },
  { value: 'prefiro-nao-dizer', label: 'Prefiro não dizer' },
];

export interface Profile {
  /** UID numérico único da conta: comum a partir de 100000 (1–50 reservados p/ admins). */
  uid: string;
  name: string;
  avatar: string; // inicial do nome (1 letra), exibida no selo colorido
  color: string; // hex da cor do avatar
  email?: string;
  provider: AuthProvider;
  isAdmin?: boolean;
  /** Dados do cadastro (formulário "para conhecê-lo melhor"). */
  ageRange?: string;
  interests?: string[];
  language?: Language;
  vibe?: string;
  /** Gênero (escolhido no cadastro; não pode ser alterado). Usado só pelo filtro do Planeta; sem ele, só aparece em "Todos". */
  gender?: Gender;
  /** Idade em anos (13–100), informada no cadastro ou na tela "Complete seu cadastro" (login Google). */
  age?: number;
  /** XP acumulado (nível/progresso, 100% local). */
  xp?: number;
  /** Foto do avatar enviada ao Cloudinary (URL). Sem ela, usa o selo com inicial. */
  avatarUrl?: string;
  /** Moldura de avatar vestida (id do catálogo de acessórios) — viaja na
   * nuvem (profiles.equipped_frame, migração 015) para aparecer em volta
   * da foto em listas, perfil e DMs dos outros aparelhos. */
  frameId?: string;
  /** Balão de chat vestido (id do catálogo de acessórios) — viaja na nuvem
   * (profiles.equipped_bubble, migração 015). */
  bubbleId?: string;
  /** TAG escolhida para exibir (só o UID 1 escolhe, no próprio perfil):
   * 'oficial' | 'admin' | 'staff' | 'moderador' | 'none' (esconde a TAG).
   * null/ausente = TAG automática do cargo. Viaja na nuvem
   * (profiles.display_tag, migração 016) e no 'look' da sala. */
  displayTag?: string | null;
  /** Fotos de capa do perfil (até 3, URLs do Cloudinary) — carrossel na página de perfil. */
  coverPhotos?: string[];
  /** Assinatura do perfil (texto livre, até 140 caracteres). */
  bio?: string;
  /** Pet de personalidade (teste obrigatório): astuto|carismatico|apaixonado|energetico|misterioso|ousado. */
  petId?: string;
  /** Itens vestidos no pet (Estúdio) — viajam na nuvem (migração 040). */
  petEquipped?: string[];
  /** Aura/humor do pet (Estúdio) — viaja na nuvem (migração 040). */
  petAura?: string;
  /** Pet escolhido para exibição no Estúdio (migração 040). Separado do
   * pet de personalidade (petId), que nunca é apagado pela troca. */
  petDisplayId?: string;
  /** Data de nascimento (AAAA-MM-DD). Nunca exibida; só a idade calculada. */
  birthDate?: string;
  country?: string;
  /** Ocultar a idade para outros usuários. */
  hideAge?: boolean;
  /** Tags do perfil (ex.: interesses em destaque). */
  tags?: string[];
  /** Painel de ADM retirado (profiles.panel_revoked_at, epoch ms).
   * Na sala oficial desliga dono/staff operacional deste perfil.
   * Ausente = não conhecido neste aparelho (servidor decide). */
  panelRevokedAt?: number;
}

/** UID de administrador: 1–50 (o Gabriel é o UID 1). Só visual — quem é admin é definido pelo UID. */
export function isAdminUid(uid: string): boolean {
  const n = Number(uid);
  return Number.isInteger(n) && n >= 1 && n <= 50;
}

export interface RoomInfo {
  code: string;
  name: string;
  topic: string;
  color: string; // cor do tema da sala
  isPrivate: boolean;
  /** Atividade ao vivo reportada pela sala (migração 079): só vale
   * com carimbo fresco — ver lib/festaGames.ts. */
  liveActivity?: 'ludo' | 'cinema' | 'pk' | null;
  /** Dominó da sala (090, domino_festa_list): rolando ou Falta 1.
   * Só contagem; sem nome de jogador e sem mão. */
  domino?: import('./dominoEngine').DominoFestaInfo | null;
  liveActivityAt?: number;
  /** Sala protegida por senha de 4 dígitos do dono (migração 057).
   * Só a bandeira viaja — a senha/hash nunca sai do servidor. */
  hasPassword?: boolean;
  /** Nº de cadeiras no total (4/8/12/15) — room_list_public/
   * room_get_by_code (063). Ausente em sala só local/pré-063. */
  seatCount?: number;
  /** Só sobe quem for convidado (063) — idem, vem da RPC. */
  stageInviteOnly?: boolean;
  /** O servidor diz se eu posso entrar agora (room_get_by_code). */
  canEnter?: boolean;
  /** Código antigo (letras+números) — só para achar a sala na transição. */
  legacyCode?: string;
  /** Banimento só da sala (migração 074): usuário continua normal. */
  roomBannedUntil?: string | null;
  roomBanReason?: string | null;
  hostName: string;
  hostUid?: string;
  createdAt: number;
  participants?: number;
  /** Idioma da sala (padrão: pt-BR p/ salas antigas sem o dado). */
  language?: Language;
  /** Vibe da sala (padrão: Descontraída p/ salas antigas sem o dado). */
  vibe?: string;
  /** id (uuid) da sala no Supabase — ausente em salas só locais. */
  dbId?: string;
  /** Capa da sala: cor do selo escolhida pelo host (sem upload). */
  cover?: string;
  /** Foto da capa enviada ao Cloudinary (URL). Sem ela, usa a cor da capa. */
  coverUrl?: string;
  /** Anúncio da sala, até 100 caracteres (texto do host). */
  announcement?: string;
  /** Mensagem automática de boas-vindas do dono (migração 013) — quando
   * alguém entra na sala, o dono envia este texto no chat. Vazia = nada. */
  welcomeMessage?: string;
  /** Etiquetas da sala (temas), no máximo 3. */
  tags?: string[];
  /** Sala oficial da plataforma (Gabriel, 2026-12-22): sem dono
   * (hostUid ausente), NÃO fixada; só aparece aberta por comando
   * no chat oficial. Ver lib/officialRooms.ts. */
  officialKind?: 'welcome' | 'games' | 'support';
  /** Oficial aberta pelo comando; fechada some e não é entrável. */
  officialIsOpen?: boolean;
  /** Slug oficial no servidor (configuração via RPC oficial). */
  officialSlug?: string;
  /** Tema das cadeiras vindo do servidor (oficial: config dos donos). */
  seatTheme?: string;
}

export interface PeerMeta {
  peerId: string;
  uid: string;
  name: string;
  avatar: string; // inicial do nome (1 letra)
  /** Foto de perfil (URL do Cloudinary) — viaja no hello/roster para todos. Sem ela, usa o selo com inicial. */
  avatarUrl?: string;
  color: string;
  isHost: boolean;
  seat: number; // 0-7 palco, 8+ plateia
  /** true quando está no palco (com microfone); false = ouvinte na plateia. Sala só de voz: sem câmera de usuário (Cinema é só YouTube). */
  onStage: boolean;
  micOn: boolean;
  /** Efeito de entrada equipado (acessório "Efeitos de Entrada") — item 9. */
  entryEffect?: string;
  /** Moldura de avatar vestida (acessório "Molduras") — viaja no
   * hello/roster (PeerJS) e nos metadados do token LiveKit para todos.
   * No meio da sessão, o valor ao vivo vem da mensagem 'look' do wire. */
  frame?: string;
  /** Balão de chat vestido (acessório "Janela de bate-papo") — valor ao
   * vivo da mensagem 'look' do wire; mensagens sem balão próprio usam
   * este como fallback. */
  bubble?: string;
  /** TAG escolhida pelo usuário para exibir (só o UID 1 escolhe) — viaja no
   * hello/roster e no 'look' do wire, como a moldura e o balão. */
  displayTag?: string;
  /** Onda sonora vestida (acessório "Ondas sonoras") — viaja no
   * hello/roster e no 'look' do wire, como a moldura e o balão. */
  wave?: string;
}

export interface ChatMessage {
  id: string;
  from: string;
  avatar: string; // inicial do nome (1 letra)
  color: string;
  text: string;
  at: number;
  system?: boolean;
  /** URL do áudio (Cloudinary) quando a mensagem é de voz. */
  audioUrl?: string;
  /** Duração do áudio em segundos (arredondada). */
  audioDuration?: number;
  /** UID de quem falou (para filtrar mensagens de quem eu bloqueei). */
  uid?: string;
  /** Nível de quem falou (quando o remetente informou; chat local/PeerJS). */
  level?: number;
  /** Balão de chat vestido de quem falou (id do catálogo de acessórios) —
   * viaja no wire e fica salvo em messages.bubble_id (migração 015). */
  bubble?: string;
}

export type GiftCategoryId = 'casal' | 'lucky' | 'novos' | 'exclusivos' | 'vip' | 'aristocracia' | 'pet';

export interface GiftDef {
  id: string;
  name: string;
  icon: string; // chave do desenho SVG em GiftIcon
  price: number;
  color: string;
  categories: GiftCategoryId[];
  /** Presente com vídeo em tela cheia ao enviar. */
  video?: boolean;
  /** Selinho da galeria (Novo, VIP, Casal...). */
  badge?: string;
  /** Presente Lucky de retorno fixo garantido por marcos de combo. */
  lucky?: boolean;
  /** Nível de Aristocracia (riqueza) mínimo para enviar; ausente = sem trava. */
  minWealthLevel?: number;
}

export interface GiftEvent {
  id: string;
  giftId: string;
  icon: string; // chave do desenho SVG em GiftIcon
  giftName: string;
  price: number;
  fromName: string;
  fromAvatar: string; // inicial do nome (1 letra)
  /** peerId de quem enviou (Fatia 4: animação do presente voando de uma cadeira para outra). */
  fromPeerId?: string;
  toName: string;
  toPeerId: string;
  at: number;
  /** Combo Fallou 2026: quantidade enviada de uma vez (1, 10 ou 100). */
  qty?: number;
  /** Total em cristais (preço do catálogo x qty). Quem recebe confere
   * contra o catálogo; divergência = evento descartado (lote 3). */
  total?: number;
  /** Evento provado do gift_send_server (065). Quem recebe confere
   * com gift_event_verify antes de cena/PK; ausente = cliente antigo
   * ou servidor sem a RPC (caminho de hoje). */
  serverEventId?: string;
}

export type WireMessage =
  | { type: 'hello'; meta: PeerMeta }
  | { type: 'roster'; peers: PeerMeta[]; hostId: string }
  | { type: 'peer-joined'; meta: PeerMeta }
  | { type: 'peer-left'; peerId: string }
  | { type: 'peer-state'; peerId: string; micOn: boolean; onStage?: boolean }
  | { type: 'chat'; msg: ChatMessage }
  | { type: 'gift'; event: GiftEvent }
  /** Reação com emoji — aparece voando na tela de todo mundo na sala. */
  | { type: 'reaction'; emoji: string; fromName: string; fromPeerId: string; animId?: string }
  /** Visual equipado (moldura + balão) — vale na hora para todo mundo na
   * sala, sem reentrar: quem veste/troca transmite, quem recebe atualiza
   * o participante (avatar com moldura e balão das mensagens). Também é
   * enviado ao entrar na sala e quando alguém novo entra, para não
   * depender do meta do token LiveKit (que fica em cache ~55 min).
   * O efeito de entrada equipado viaja junto: quem sobe no palco com
   * efeito dispara a animação na tela de todo mundo (RoomView). */
  | { type: 'look'; peerId: string; frame?: string; bubble?: string; displayTag?: string; wave?: string; entryEffect?: string }
  | { type: 'mute'; targetId: string }
  | { type: 'kick'; targetId: string }
  /** O host tira alguém do palco (volta para a plateia). */
  | { type: 'stage-remove'; peerId: string }
  /** O host convida alguém da plateia para uma cadeira (peerId = convidado). */
  | { type: 'seat-invite'; peerId: string; seat: number | null; fromName: string }
  /** O convidado responde ao convite (peerId = convidado). */
  | { type: 'seat-invite-reply'; peerId: string; accepted: boolean }
  /** O host cancela o convite (peerId = convidado). */
  | { type: 'seat-invite-cancel'; peerId: string }
  | { type: 'seat'; peerId: string; seat: number }
  /** Ouvinte pede para subir no palco; o host responde com roster ou seat -1 (palco cheio). */
  | { type: 'stage-request'; peerId: string }
  /** Funções da sala estilo SoulChill (admins, saco da sorte). */
  | { type: 'custom'; data: RoomCustomMessage };

/** PK completo: estado autoritativo transmitido pelo dono/admin que iniciou. */
export interface PkTeam { uid: string; name: string }
export interface PkContributor { uid: string; name: string; team: 'a' | 'b'; points: number }
export interface PkState {
  id: string;
  startedAt: number;
  endsAt: number;
  durationMin: number;
  punishment: string;
  teamA: PkTeam;
  teamB: PkTeam;
  scoreA: number;
  scoreB: number;
  contributors: PkContributor[];
  luckyStartsAt: number;
  luckyEndsAt: number;
  finished: boolean;
  winner: 'a' | 'b' | 'draw' | null;
  /** UID do aparelho autoridade do placar/relógio (lote 3: se ele sair,
   * um sucessor determinístico assume com epoch maior; estado de epoch
   * menor é ignorado, então a autoridade antiga não volta a pontuar). */
  authorityUid?: string;
  authorityEpoch?: number;
  /** PK nascido no servidor (073): placar/janela/vencedor vêm do
   * room_pk_score derivado do gifts_log; scoreA/scoreB/contributors/
   * finished/winner deste estado são só exibição do último placar do
   * servidor — valor vindo pelo fio nunca é aceito como verdade.
   * Ausente = PK local antigo (servidor sem a 073). */
  serverPkId?: string;
}

/** Cinema sincronizado: posição é a do instante updatedAt (relógio do controlador). */
export interface CinemaVideo { videoId: string; title: string }
export interface CinemaState {
  videoId: string;
  title: string;
  playing: boolean;
  positionSec: number;
  updatedAt: number;
  queue: CinemaVideo[];
  controllerUid: string;
}

/** Mensagens extras da sala (administradores + saco da sorte). */
export type RoomCustomMessage =
  | { kind: 'room-admins'; uids: string[] }
  | { kind: 'seat-count'; count: number }
  | { kind: 'youtube'; videoId: string; title: string; startedAt: number }
  | { kind: 'wheel'; names: string[]; winner: string; spinId: string }
  | { kind: 'bullet'; text: string; name: string }
  | { kind: 'seat-theme'; theme: string }
  | { kind: 'cinema'; on: boolean }
  | { kind: 'pk-state'; state: PkState | null }
  | { kind: 'cinema-state'; state: CinemaState | null }
  | { kind: 'room-blacklist'; list: { uid: string; name: string; until: number }[] }
  | { kind: 'room-unban'; uid: string }
  | { kind: 'room-mute'; uid: string; muted: boolean }
  | { kind: 'room-mutes'; uids: string[] }
  | { kind: 'stage-mode'; inviteOnly: boolean }
  | { kind: 'locked-seats'; seats: number[] }
  | { kind: 'ludo-state'; state: unknown }
  /** Lobby B fusão: estado das cadeirinhas (autoridade vigente publica; null fecha). */
  | { kind: 'ludo-lobby-state'; state: unknown }
  /** Pedido para descer numa cadeirinha vaga (uid = remetente real). */
  | { kind: 'ludo-lobby-sit'; uid: string; seat: number }
  | { kind: 'ludo-lobby-leave'; uid: string }
  /** Dono convida quem está em cima (uid = convidado). */
  | { kind: 'ludo-lobby-invite'; uid: string }
  | { kind: 'ludo-lobby-accept'; uid: string }
  | { kind: 'ludo-lobby-decline'; uid: string }
  /** "Quero jogar" em cima (selo Querendo, TTL 60s; uid = remetente). */
  | { kind: 'ludo-lobby-want'; uid: string }
  | { kind: 'ludo-lobby-unwant'; uid: string }
  | { kind: 'ludo-roll'; uid: string }
  | { kind: 'ludo-move'; uid: string; token: number }
  | { kind: 'ludo-quit'; uid: string }
  | { kind: 'ludo-close' }
  /** Dominó: ping SEM dado da mesa (mão nunca viaja pelo fio); só
   * avisa para reler o estado redigido do servidor (090). */
  | { kind: 'domino-ping'; event: 'start' | 'hand_end' | 'action' }
  | { kind: 'lucky-bag'; id: string; fromUid: string; fromName: string; total: number; parts: number; shares?: number[]; expiresAt?: number }
  | { kind: 'lucky-grab'; bagId: string; uid: string; name: string }
  | { kind: 'lucky-result'; bagId: string; uid: string; amount: number; shareIndex?: number }
  | { kind: 'lucky-expired'; bagId: string; refunded: number }
  | { kind: 'lucky-return'; giftId: string; amount: number; milestone: number; name: string };

export function avatarInitial(name: string): string {
  const letter = name.trim().charAt(0);
  return letter ? letter.toUpperCase() : 'F';
}

export const AVATAR_COLORS = ['#8b5cf6', '#ec4899', '#f59e0b', '#10b981', '#3b82f6', '#ef4444', '#14b8a6', '#f97316'];

export const ROOM_THEMES = [
  { topic: 'Música', color: '#8b5cf6' },
  { topic: 'Bate-papo', color: '#3b82f6' },
  { topic: 'Jogos', color: '#10b981' },
  { topic: 'Namoro', color: '#ec4899' },
  { topic: 'Karaokê', color: '#f59e0b' },
  { topic: 'Festa', color: '#ef4444' },
  { topic: 'Estudo', color: '#14b8a6' },
  { topic: 'Filmes', color: '#f97316' },
  { topic: 'Anime', color: '#a78bfa' },
  { topic: 'Esporte', color: '#22c55e' },
  { topic: 'Tecnologia', color: '#38bdf8' },
  { topic: 'Humor', color: '#facc15' },
  { topic: 'Natureza', color: '#4ade80' },
  { topic: 'Arte', color: '#fb7185' },
  { topic: 'Negócios', color: '#94a3b8' },
  { topic: 'Família', color: '#fda4af' },
];

export const INTERESTS = ['Música', 'Jogos', 'Karaokê', 'Namoro', 'Festa', 'Estudo', 'Filmes', 'Bate-papo'];

export const LANGUAGES: { code: Language; label: string }[] = [
  { code: 'pt-BR', label: 'Português' },
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Español' },
];

export const VIBES = ['Descontraída', 'Romântica', 'Festa', 'Calma'];

export function randomUid(): string {
  return Math.random().toString(36).slice(2, 8);
}

/** Id de evento anti-replay (presente/balão/saco): imprevisível e
 * único por envio — replay do mesmo id é descartado no receptor. */
export function randomEventId(): string {
  try {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    if (c && typeof c.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      c.getRandomValues(bytes);
      return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch { /* cai para o aleatório comum */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** ID da sala: 6 dígitos, só números, separado do UID (Gabriel,
 * 2026-12-17) — fácil de compartilhar e banir só a sala não bane o
 * usuário. Unicidade final é do banco (unique + retry na criação). */
export function randomRoomCode(): string {
  let n = 0;
  try {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    n = buf[0] % 900000;
  } catch {
    n = Math.floor(Math.random() * 900000);
  }
  return String(100000 + n);
}

export function isNumericRoomId(code: string): boolean {
  // 101/102/103 são os IDs reservados das salas oficiais (101);
  // sala de usuário continua 6 dígitos (randomRoomCode/painel).
  return /^[0-9]{6}$/.test(code.trim()) || ['101', '102', '103'].includes(code.trim());
}

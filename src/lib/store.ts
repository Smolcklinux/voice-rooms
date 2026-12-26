/**
 * Camada única de dados do Fallou Chat Voice.
 *
 * TODO O ACESSO A DADOS PERSISTIDOS passa por aqui — nenhum outro arquivo
 * do app toca `localStorage` diretamente. Contas, sessão, moedas, sala
 * própria e salas locais vivem neste módulo; os módulos de domínio
 * (`auth.ts`, `profile.ts`, `roomsApi.ts`) e os componentes só usam as
 * funções abaixo (e nunca `localStorage`).
 *
 * Por que: o app ganhou banco de dados de verdade com Supabase
 * (`src/lib/db.ts` + `src/lib/supabase.ts`). Os dados persistidos locais
 * continuam passando por aqui; os dados compartilhados (salas, chat,
 * presentes, perfis na nuvem) passam pelo `db.ts` — `roomsApi.ts` escolhe
 * entre os dois conforme o Supabase esteja configurado ou não.
 *
 * O que NÃO passa por aqui (e por quê):
 * - Voz/vídeo/chat/presentes dentro da sala: trafegam em tempo real por
 *   WebRTC (PeerJS) em `voice.ts`; não são dados persistidos.
 * - Catálogo de presentes e regras de nível/XP (`gifts.ts`, `level.ts`):
 *   são constantes/regras, não dados do usuário.
 */

export const KEYS = {
  /** Contas locais (e-mail + senha com hash, ou sociais locais). */
  accounts: 'fallou.auth.accounts.v1',
  /** UID da sessão atual. */
  session: 'fallou.auth.session.v1',
  /** Último método de login usado (google | apple | email). */
  lastMethod: 'fallou.auth.lastMethod.v1',
  /** Próximo UID numérico a alocar. */
  nextUid: 'fallou.auth.nextUid.v1',
  /** UIDs já usados (para checar colisão). */
  usedUids: 'fallou.auth.usedUids.v1',
  /** Perfil local antigo (pré-cadastro), só p/ migração do nome. */
  legacyProfile: 'fallou.profile.v1',
  /** Avatares anteriores deste aparelho (URLs, mais recente primeiro) — p/ "Carregar foto existente". */
  avatarHistory: 'fallou.profile.avatarHistory.v1',
  /** Saldo antigo de moedas (removido do app) — só lido uma vez na
   * migração para ouro (migrateCoinsToGold, em profile.ts). */
  coins: 'fallou.coins.v1',
  /** Código da única sala que o usuário pode ter. */
  myRoom: 'fallou.myroom.v1',
  /** Formato antigo: lista de salas próprias (migração). */
  legacyMyRooms: 'fallou.myrooms.v1',
  /** Salas criadas neste navegador (fallback local da API). */
  localRooms: 'fallou.rooms.local.v1',
  /** Sala só-local antiga aguardando reparo p/ o servidor: quarentena,
   * nunca lista nem entra (fantasma) até a gravação ser confirmada. */
  roomQuarantine: 'fallou.rooms.quarantine.v1',
  /** Extras da sala (capa, anúncio, etiquetas) por código — local. */
  roomExtras: 'fallou.rooms.extras.v1',
  /** Códigos das salas favoritadas por este usuário. */
  favorites: 'fallou.rooms.favorites.v1',
  /** Membros/seguidores de cada sala (código da sala -> contatos) — espelho local da tabela room_followers. */
  roomFollowers: 'fallou.rooms.followers.v1',
  /** Assentos trancados por sala (código -> índices 0-7), controle local do host. */
  lockedSeats: 'fallou.rooms.lockedSeats.v1',
  /** Recompensa diária da sala já resgatada (código -> data ISO). */
  dailyReward: 'fallou.rooms.dailyReward.v1',
  /* ---------------- Parte 3: social, tarefas, carteira, acessórios ---------------- */
  /** Contatos conhecidos neste aparelho (uid -> contato). */
  contacts: 'fallou.social.contacts.v1',
  /** Região aproximada do usuário (lat/lng arredondados, só p/ filtro "Ao redor"). */
  myRegion: 'fallou.planet.my-region.v1',
  /** Relações: { following: Contact[], followers: Contact[] }. */
  follows: 'fallou.social.follows.v1',
  /** Usuários bloqueados por mim (lista de { uid, name, color, avatarUrl?, at }). */
  blocked: 'fallou.social.blocked.v1',
  /** Apelidos que eu dei (uid -> { uid, remark, at }) — só visíveis para mim. */
  remarks: 'fallou.social.remarks.v1',
  /** Denúncias que eu enviei (lista de Report). */
  reports: 'fallou.social.reports.v1',
  /** Posts de Momentos criados neste aparelho. */
  moments: 'fallou.social.moments.v1',
  /** Likes dados neste aparelho (postId -> true). */
  momentLikes: 'fallou.social.momentLikes.v1',
  /** Progresso das tarefas diárias (por data). */
  tasks: 'fallou.social.tasks.v1',
  /** Carteira: cristais, ouros, gastos e vales. */
  wallet: 'fallou.social.wallet.v1',
  /** Acessórios: { owned: {cat: [ids]}, equipped: {cat: id} }. */
  accessories: 'fallou.social.accessories.v1',
  /** Mensagens diretas locais (uid do contato -> mensagens). */
  dmThreads: 'fallou.social.dmThreads.v1',
  /** Não lidas por conversa (chave -> quantidade). */
  unread: 'fallou.social.unread.v1',
  /** Família criada neste aparelho. */
  family: 'fallou.social.family.v1',
  /** Presentes recebidos (galeria do perfil). */
  receivedGifts: 'fallou.social.receivedGifts.v1',
  /** Códigos das salas em que o usuário já entrou. */
  joinedRooms: 'fallou.social.joinedRooms.v1',
  /** Chaves de efeitos da sala (item 9): { entryEffect, giftSound }. */
  roomFx: 'fallou.room.fx.v1',
  /** Preferências de notificações push (item 10): { enabled, follow, gift, invite, message }. */
  notif: 'fallou.notif.prefs.v1',
  /** Inscrição push deste aparelho (item 10, espelho local da tabela push_subscriptions). */
  pushSub: 'fallou.notif.sub.v1',
  /** Registro UnifiedPush aguardando login/ativação/migração (híbrido). */
  pushPending: 'fallou.notif.pendingUnifiedPush.v1',
  /** Prazo (ms) do estado "ativando" push nativo; vencido sem inscrição = rollback da chave. */
  pushActivating: 'fallou.notif.activatingUntil.v1',
  /** Visitantes do perfil: 0 até existir dado real (só cresce com dado real). */
  visitors: 'fallou.social.visitors.v1',
  /** Feedbacks enviados neste aparelho (Perguntas & Feedback da aba Eu). */
  feedback: 'fallou.social.feedback.v1',
  /** Remoções de foto pela staff já aplicadas neste aparelho (uid -> photo_removed_at em ms).
   * Impede a foto removida de voltar pelo sync local; depois de aplicada,
   * uma foto nova escolhida pela pessoa volta a sincronizar normalmente. */
  photoRemovalAck: 'fallou.moderation.photoRemovalAck.v1',
  /** Consentimento SEPARADO para marketing (LGPD): { granted, at }.
   * Padrão: não concedido. Não confundir com notificações do serviço. */
  marketingConsent: 'fallou.privacy.marketingConsent.v1',
  /** Pet de personalidade DESTA conta (antes era chave global e vazava
   * entre contas no mesmo aparelho). */
  myPet: 'fallou.myPet',
  /** Pet de exibição do Estúdio, por conta. */
  petDisplay: 'fallou.petDisplay',
  /** Aura do pet (id do pet da aura), por conta. */
  petAura: 'fallou.petAura',
  /** Validade local do selo Fallou Star, por conta. */
  inviteStarUntil: 'fallou.invite.starUntil',
} as const;

/**
 * Dados locais separados POR CONTA (teste de invasão 2026-12-12): antes
 * carteira, acessórios, DMs, tarefas etc. eram chaves globais — trocar de
 * conta no mesmo aparelho herdava tudo da conta anterior, e a exportação
 * de dados vazava o que estivesse no aparelho. Agora cada chave de usuário
 * ganha o sufixo `:<uid>` da sessão atual. O legado sem sufixo migra uma
 * única vez para a primeira conta que abrir o app atualizado (marcador de
 * dono) e some — a próxima conta começa limpa.
 */
const SCOPED_KEYS = new Set<string>([
  KEYS.avatarHistory,
  KEYS.coins,
  KEYS.myRoom,
  KEYS.legacyMyRooms,
  KEYS.localRooms,
  KEYS.roomQuarantine,
  KEYS.roomExtras,
  KEYS.favorites,
  KEYS.roomFollowers,
  KEYS.lockedSeats,
  KEYS.dailyReward,
  KEYS.contacts,
  KEYS.myRegion,
  KEYS.follows,
  KEYS.blocked,
  KEYS.remarks,
  KEYS.reports,
  KEYS.moments,
  KEYS.momentLikes,
  KEYS.tasks,
  KEYS.wallet,
  KEYS.accessories,
  KEYS.dmThreads,
  KEYS.unread,
  KEYS.family,
  KEYS.receivedGifts,
  KEYS.joinedRooms,
  KEYS.roomFx,
  KEYS.notif,
  KEYS.pushSub,
  KEYS.pushPending,
  KEYS.pushActivating,
  KEYS.visitors,
  KEYS.feedback,
  KEYS.photoRemovalAck,
  KEYS.marketingConsent,
  KEYS.myPet,
  KEYS.petDisplay,
  KEYS.petAura,
  KEYS.inviteStarUntil,
]);

const LEGACY_OWNER_KEY = 'fallou.localDataOwner.v1';
const UID_RE = /^(?:[1-9]|[1-4]\d|50|[1-9]\d{5,})$/;

function sessionUid(): string | null {
  try {
    const uid = localStorage.getItem(KEYS.session);
    return uid && UID_RE.test(uid) ? uid : null;
  } catch {
    return null;
  }
}

function resolveKey(key: string): string {
  if (!SCOPED_KEYS.has(key)) return key;
  const uid = sessionUid();
  if (!uid) return key;
  const scoped = `${key}:${uid}`;
  try {
    if (localStorage.getItem(scoped) === null) {
      const legacy = localStorage.getItem(key);
      const owner = localStorage.getItem(LEGACY_OWNER_KEY);
      if (legacy !== null && (!owner || owner === uid)) {
        localStorage.setItem(scoped, legacy);
        localStorage.setItem(LEGACY_OWNER_KEY, uid);
        localStorage.removeItem(key);
      }
    }
  } catch {
    // armazenamento indisponível — segue com a chave resolvida
  }
  return scoped;
}

/** Apaga os dados locais de uma conta (exclusão de conta). */
const WELCOME_KEYS = ['fallou.welcomeChest.v2.', 'fallou.welcomeChest.v1.'];

export function removeScopedUserData(uid: string): void {
  try {
    for (const key of SCOPED_KEYS) localStorage.removeItem(`${key}:${uid}`);
    for (const prefix of WELCOME_KEYS) localStorage.removeItem(`${prefix}${uid}`);
  } catch {
    // ignora
  }
}

/** Move os dados locais quando o UID muda (promoção p/ ID administrativo). */
export function moveScopedUserData(oldUid: string, newUid: string): void {
  if (!oldUid || !newUid || oldUid === newUid) return;
  try {
    for (const key of SCOPED_KEYS) {
      const from = `${key}:${oldUid}`;
      const to = `${key}:${newUid}`;
      const raw = localStorage.getItem(from);
      if (raw !== null && localStorage.getItem(to) === null) localStorage.setItem(to, raw);
      localStorage.removeItem(from);
    }
    // Marca do baú de boas-vindas migra junto (Lago 2026-12-19:
    // resgate só-local ficou órfão no UID antigo e o baú reapareceu).
    for (const prefix of WELCOME_KEYS) {
      const raw = localStorage.getItem(`${prefix}${oldUid}`);
      if (raw !== null && localStorage.getItem(`${prefix}${newUid}`) === null) {
        localStorage.setItem(`${prefix}${newUid}`, raw);
      }
      localStorage.removeItem(`${prefix}${oldUid}`);
    }
    if (localStorage.getItem(LEGACY_OWNER_KEY) === oldUid) {
      localStorage.setItem(LEGACY_OWNER_KEY, newUid);
    }
  } catch {
    // ignora
  }
}

export const store = {
  getString(key: string): string | null {
    try {
      return localStorage.getItem(resolveKey(key));
    } catch {
      return null;
    }
  },

  setString(key: string, value: string): void {
    try {
      localStorage.setItem(resolveKey(key), value);
    } catch {
      // armazenamento indisponível (ex.: modo privado) — o app segue com
      // os valores em memória da sessão.
    }
  },

  remove(key: string): void {
    try {
      localStorage.removeItem(resolveKey(key));
    } catch {
      // ignora
    }
  },

  getJson<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(resolveKey(key));
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  },

  setJson(key: string, value: unknown): void {
    try {
      localStorage.setItem(resolveKey(key), JSON.stringify(value));
    } catch {
      // ignora (ver setString)
    }
  },
};

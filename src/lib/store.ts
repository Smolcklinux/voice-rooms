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
  /** Saldo de moedas do usuário. */
  coins: 'fallou.coins.v1',
  /** Código da única sala que o usuário pode ter. */
  myRoom: 'fallou.myroom.v1',
  /** Formato antigo: lista de salas próprias (migração). */
  legacyMyRooms: 'fallou.myrooms.v1',
  /** Salas criadas neste navegador (fallback local da API). */
  localRooms: 'fallou.rooms.local.v1',
  /** Extras da sala (capa, anúncio, etiquetas) por código — local. */
  roomExtras: 'fallou.rooms.extras.v1',
  /** Códigos das salas favoritadas por este usuário. */
  favorites: 'fallou.rooms.favorites.v1',
  /** Assentos trancados por sala (código -> índices 0-7), controle local do host. */
  lockedSeats: 'fallou.rooms.lockedSeats.v1',
  /** Recompensa diária da sala já resgatada (código -> data ISO). */
  dailyReward: 'fallou.rooms.dailyReward.v1',
} as const;

export const store = {
  getString(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },

  setString(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      // armazenamento indisponível (ex.: modo privado) — o app segue com
      // os valores em memória da sessão.
    }
  },

  remove(key: string): void {
    try {
      localStorage.removeItem(key);
    } catch {
      // ignora
    }
  },

  getJson<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  },

  setJson(key: string, value: unknown): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // ignora (ver setString)
    }
  },
};

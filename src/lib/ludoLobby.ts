/**
 * Lobby do Ludo da sala (fluxo Gabriel 2026-12-22) — puro, sem
 * React/DOM/rede. Cópia isolada do Criador B com as correções:
 *
 * 1. DONO SAI -> MESA NÃO FICA ÓRFÃ: `lobbyHostLeft` libera a
 *    cadeirinha do dono, cancela a contagem se a mesa desfez e
 *    passa a autoridade (hostEpoch+1) para o sucessor
 *    determinístico presente: sentado na ordem das cadeirinhas,
 *    depois moderador da sala presente. Sem ninguém presente para
 *    assumir, devolve null (a mesa fecha — nunca fica uma mesa
 *    que ninguém consegue comandar/cancelar).
 * 2. CONVITE EXPIRA: convite carrega expiresAt (30s). Aceite
 *    depois do prazo é recusado; `lobbyPruneExpired` limpa e o
 *    dono pode convidar de novo. "Querendo" também expira (60s).
 * 3. SELO "QUERENDO": quem está sentado esperando ou marcou que
 *    quer jogar (em cima) tem status 'querendo'; convidado tem
 *    'convidado'. No jogo o selo vira "Jogando" (tela do jogo).
 *
 * Fluxo: sala abre direto (sem mensagem de carregando), banner e
 * acessos em cima, gente da sala em cima, cadeirinhas embaixo
 * (máx. 4; quem desce joga). Dono pode convidar; convidado
 * aceita e desce. Completou 4 -> contagem de 3s -> jogo.
 * Quem não joga fica na sala normal com a bolinha para assistir.
 *
 * Autoridade do lobby é o hostUid vigente; ele aplica
 * sentar/levantar/convite e publica com seq crescente.
 * Ação ilegal devolve a MESMA referência (não vira broadcast).
 */

export const LUDO_LOBBY_SEATS = 4;
export const LUDO_COUNTDOWN_MS = 3000;
export const LUDO_INVITE_TTL_MS = 30_000;
export const LUDO_WANTING_TTL_MS = 60_000;

export interface LudoLobbySeat {
  uid: string;
  name: string;
  /** Parceiro BOT completando vaga (Gabriel, 2026-12-23): só entra
   * após 10s de espera + oferta aceita pelo dono da mesa, é
   * identificado BOT na tela, não tem microfone e nunca fica
   * sozinho na mesa sem humano real. */
  bot?: boolean;
}

/** UIDs do pool de bots (LUDO_BOTS na engine). Só estes podem
 * carregar `bot: true` vindo pelo fio. */
export const LUDO_BOT_UIDS = new Set([
  '20000001', '20000002', '20000003', '20000004', '20000005', '20000006',
]);
export const isLudoBotUid = (uid: unknown): boolean =>
  typeof uid === 'string' && LUDO_BOT_UIDS.has(uid);

export interface LudoLobbyInvite {
  uid: string;
  /** Fim absoluto (ms) do convite; aceite depois disso recusa. */
  expiresAt: number;
}

export interface LudoLobbyState {
  id: string;
  hostUid: string;
  /** Sobe a cada sucessão; estado de autoridade antiga cai. */
  hostEpoch: number;
  /** Exatamente 4 cadeirinhas; null = vaga. Duplas: 0+2 x 1+3. */
  seats: (LudoLobbySeat | null)[];
  invited: LudoLobbyInvite[];
  /** Quem está em cima e marcou "quero jogar" (selo Querendo). */
  wanting: LudoLobbyInvite[];
  phase: 'lobby' | 'countdown';
  countdownEndsAt: number | null;
  seq: number;
}

const UID_RE = /^(?:[1-9]|[1-4]\d|50|[1-9]\d{5,})$/;
export const isLudoUid = (v: unknown): v is string =>
  typeof v === 'string' && UID_RE.test(v);

const cleanName = (v: unknown): string =>
  typeof v === 'string'
    ? v.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 20) || 'Usuário'
    : 'Usuário';

export function createLudoLobby(id: string, hostUid: string, hostName: string): LudoLobbyState {
  return {
    id,
    hostUid,
    hostEpoch: 0,
    seats: [{ uid: hostUid, name: cleanName(hostName) }, null, null, null],
    invited: [],
    wanting: [],
    phase: 'lobby',
    countdownEndsAt: null,
    seq: 0,
  };
}

export const lobbySeatedCount = (s: LudoLobbyState): number =>
  s.seats.filter(Boolean).length;

export const lobbyIsFull = (s: LudoLobbyState): boolean =>
  lobbySeatedCount(s) === LUDO_LOBBY_SEATS;

export const lobbySeatOf = (s: LudoLobbyState, uid: string): number =>
  s.seats.findIndex((x) => x?.uid === uid);

export function lobbyPlayers(s: LudoLobbyState): LudoLobbySeat[] | null {
  if (!lobbyIsFull(s)) return null;
  // Sem humano real não há partida: bot nunca joga sozinho.
  if (lobbyHumanCount(s) === 0) return null;
  return s.seats.map((x) => ({ uid: x!.uid, name: x!.name, bot: x!.bot === true }));
}

export const lobbyHumanCount = (s: LudoLobbyState): number =>
  s.seats.filter((x) => x && !x.bot).length;

export const lobbyBotCount = (s: LudoLobbyState): number =>
  s.seats.filter((x) => x?.bot).length;

/**
 * Dono aceitou a oferta (10s de espera, ninguém entrou): bots do
 * pool completam as vagas e a contagem de 3s arma em seguida
 * (applyLobby/lobbyStartCountdown). Sem humano sentado ou sem
 * vaga devolve a MESMA referência — bot não inicia mesa sozinho.
 */
export function lobbyFillWithBots(
  s: LudoLobbyState,
  botPool: { uid: string; name: string }[],
): LudoLobbyState {
  if (lobbyHumanCount(s) === 0 || lobbyIsFull(s)) return s;
  const used = new Set(s.seats.filter(Boolean).map((x) => x!.uid));
  const available = botPool.filter((b) => isLudoBotUid(b.uid) && !used.has(b.uid));
  if (available.length === 0) return s;
  let next = 0;
  const seats = s.seats.map((x) => {
    if (x) return x;
    const bot = available[next];
    if (!bot) return null;
    next += 1;
    return { uid: bot.uid, name: cleanName(bot.name), bot: true };
  });
  return bump(s, { seats, invited: [], wanting: [] });
}

/** Tira os bots das cadeirinhas (humano chegou/quer esperar gente). */
export function lobbyRemoveBots(s: LudoLobbyState): LudoLobbyState {
  if (lobbyBotCount(s) === 0) return s;
  return bump(s, { seats: s.seats.map((x) => (x?.bot ? null : x)) });
}

/** Bot nunca fica sozinho: sem humano sentado, bots saem. */
const stripBotsIfNoHuman = (seats: (LudoLobbySeat | null)[]): (LudoLobbySeat | null)[] =>
  seats.some((x) => x && !x.bot) ? seats : seats.map((x) => (x?.bot ? null : x));

const alive = (list: LudoLobbyInvite[], now: number) =>
  list.filter((i) => i.expiresAt > now);

export const lobbyInviteOf = (s: LudoLobbyState, uid: string, now: number) =>
  s.invited.find((i) => i.uid === uid && i.expiresAt > now) ?? null;

export const lobbyIsInvited = (s: LudoLobbyState, uid: string, now: number): boolean =>
  lobbyInviteOf(s, uid, now) !== null;

/** Segundos restantes do convite (para a tela), null se não há. */
export function lobbyInviteLeft(s: LudoLobbyState, uid: string, now: number): number | null {
  const inv = lobbyInviteOf(s, uid, now);
  return inv ? Math.max(0, Math.ceil((inv.expiresAt - now) / 1000)) : null;
}

export const lobbyIsWanting = (s: LudoLobbyState, uid: string, now: number): boolean =>
  s.wanting.some((i) => i.uid === uid && i.expiresAt > now);

/** Selo da pessoa no lobby: sentado ou querendo = 'querendo'. */
export function lobbyStatusOf(
  s: LudoLobbyState,
  uid: string,
  now: number,
): 'querendo' | 'convidado' | null {
  if (lobbySeatOf(s, uid) !== -1 || lobbyIsWanting(s, uid, now)) return 'querendo';
  if (lobbyIsInvited(s, uid, now)) return 'convidado';
  return null;
}

const bump = (s: LudoLobbyState, patch: Partial<LudoLobbyState>): LudoLobbyState => {
  const next = { ...s, ...patch, seq: s.seq + 1 };
  if (!lobbyIsFull(next)) {
    next.phase = 'lobby';
    next.countdownEndsAt = null;
  }
  return next;
};

/** Limpa convites/"querendo" vencidos. Nada vencido: mesma ref. */
export function lobbyPruneExpired(s: LudoLobbyState, now: number): LudoLobbyState {
  const invited = alive(s.invited, now);
  const wanting = alive(s.wanting, now);
  if (invited.length === s.invited.length && wanting.length === s.wanting.length) return s;
  return bump(s, { invited, wanting });
}

/** Desce para a vaga (ou troca de cadeirinha). */
export function lobbySit(
  s: LudoLobbyState,
  uid: string,
  name: string,
  seat: number,
  now: number = Date.now(),
): LudoLobbyState {
  if (!isLudoUid(uid) || !Number.isInteger(seat) || seat < 0 || seat >= LUDO_LOBBY_SEATS) return s;
  const occupant = s.seats[seat];
  // Humano chegando entra no lugar do bot (bot cede a vaga).
  if (occupant && occupant.uid !== uid && !occupant.bot) return s;
  if (isLudoBotUid(uid)) return s; // bot só entra via lobbyFillWithBots
  const current = lobbySeatOf(s, uid);
  if (current === seat) return s;
  if (current === -1 && lobbyIsFull(s) && !occupant?.bot) return s;
  const seats = s.seats.map((x) => (x?.uid === uid ? null : x));
  seats[seat] = { uid, name: cleanName(name) };
  return bump(s, {
    seats,
    invited: alive(s.invited, now).filter((i) => i.uid !== uid),
    wanting: alive(s.wanting, now).filter((i) => i.uid !== uid),
  });
}

/** Levanta da cadeirinha (volta para a sala, assistindo). */
export function lobbyLeave(s: LudoLobbyState, uid: string): LudoLobbyState {
  if (lobbySeatOf(s, uid) === -1) return s;
  return bump(s, { seats: s.seats.map((x) => (x?.uid === uid ? null : x)) });
}

/** Só o dono convida, só quem não está sentado; expira em 30s.
 * Convidar de novo quem já tem convite vivo não renova (sem spam
 * de prazo); vencido, pode convidar outra vez. */
export function lobbyInvite(
  s: LudoLobbyState,
  byUid: string,
  uid: string,
  now: number = Date.now(),
): LudoLobbyState {
  if (byUid !== s.hostUid || !isLudoUid(uid) || uid === s.hostUid) return s;
  if (lobbySeatOf(s, uid) !== -1 || lobbyIsFull(s)) return s;
  if (lobbyIsInvited(s, uid, now)) return s;
  const invited = [...alive(s.invited, now), { uid, expiresAt: now + LUDO_INVITE_TTL_MS }]
    .slice(0, 20);
  return bump(s, { invited });
}

export function lobbyDecline(s: LudoLobbyState, uid: string): LudoLobbyState {
  if (!s.invited.some((i) => i.uid === uid)) return s;
  return bump(s, { invited: s.invited.filter((i) => i.uid !== uid) });
}

/** Aceite: só com convite VIVO. Vencido = recusado (e limpo). */
export function lobbyAccept(
  s: LudoLobbyState,
  uid: string,
  name: string,
  seat?: number,
  now: number = Date.now(),
): LudoLobbyState {
  if (!lobbyIsInvited(s, uid, now)) {
    return s.invited.some((i) => i.uid === uid) ? lobbyPruneExpired(s, now) : s;
  }
  const target =
    seat !== undefined && Number.isInteger(seat) && seat >= 0 && seat < LUDO_LOBBY_SEATS && !s.seats[seat]
      ? seat
      : s.seats.findIndex((x) => !x);
  if (target === -1) return s;
  return lobbySit(s, uid, name, target, now);
}

/** "Quero jogar": selo Querendo em cima, expira em 60s. */
export function lobbyWant(
  s: LudoLobbyState,
  uid: string,
  now: number = Date.now(),
): LudoLobbyState {
  if (!isLudoUid(uid) || lobbySeatOf(s, uid) !== -1 || lobbyIsWanting(s, uid, now)) return s;
  const wanting = [...alive(s.wanting, now), { uid, expiresAt: now + LUDO_WANTING_TTL_MS }]
    .slice(0, 20);
  return bump(s, { wanting });
}

export function lobbyUnwant(s: LudoLobbyState, uid: string): LudoLobbyState {
  if (!s.wanting.some((i) => i.uid === uid)) return s;
  return bump(s, { wanting: s.wanting.filter((i) => i.uid !== uid) });
}

/** Completou 4: o dono arma a contagem de 3s (uma vez só). */
export function lobbyStartCountdown(s: LudoLobbyState, now: number): LudoLobbyState {
  if (!lobbyIsFull(s) || s.phase === 'countdown') return s;
  return bump(s, { phase: 'countdown', countdownEndsAt: now + LUDO_COUNTDOWN_MS });
}

export function lobbyCountdownLeft(s: LudoLobbyState, now: number): number | null {
  if (s.phase !== 'countdown' || s.countdownEndsAt === null) return null;
  return Math.max(0, Math.ceil((s.countdownEndsAt - now) / 1000));
}

/**
 * Quem assume se o dono sair da sala: sentado presente na ordem
 * das cadeirinhas; senão moderador da sala presente (admin/UID 1);
 * senão quem está querendo/convidado presente. Determinístico:
 * todo aparelho calcula o mesmo sucessor da mesma lista.
 */
export function lobbySuccessor(
  s: LudoLobbyState,
  presentUids: string[],
  moderatorUids: string[] = [],
  now: number = Date.now(),
): string | null {
  const present = new Set(presentUids);
  present.delete(s.hostUid);
  for (const seat of s.seats) {
    if (seat && present.has(seat.uid)) return seat.uid;
  }
  for (const uid of moderatorUids) {
    if (present.has(uid)) return uid;
  }
  for (const i of [...alive(s.wanting, now), ...alive(s.invited, now)]) {
    if (present.has(i.uid)) return i.uid;
  }
  return null;
}

/**
 * Dono saiu da sala (não só levantou da cadeirinha): libera a
 * cadeira dele, limpa convites dele, cancela contagem se a mesa
 * desfez e passa a autoridade ao sucessor (epoch+1). Sem sucessor
 * presente devolve null — a mesa fecha em vez de ficar órfã.
 * Quem chama só invoca com o dono ausente confirmado (folga para
 * a lista de presentes convergir, como na posse do jogo).
 */
export function lobbyHostLeft(
  s: LudoLobbyState,
  presentUids: string[],
  moderatorUids: string[] = [],
  now: number = Date.now(),
): LudoLobbyState | null {
  if (presentUids.includes(s.hostUid)) return s;
  const successor = lobbySuccessor(s, presentUids, moderatorUids, now);
  if (!successor) return null;
  const seats = stripBotsIfNoHuman(
    s.seats.map((x) => (x?.uid === s.hostUid ? null : x)),
  );
  return bump(s, {
    hostUid: successor,
    hostEpoch: s.hostEpoch + 1,
    seats,
    invited: [],
    wanting: alive(s.wanting, now).filter((i) => i.uid !== s.hostUid),
  });
}

/** Libera cadeirinhas/convites de quem saiu da sala. */
export function lobbyPruneAbsent(
  s: LudoLobbyState,
  presentUids: string[],
  now: number = Date.now(),
): LudoLobbyState {
  const present = new Set(presentUids);
  const seats = stripBotsIfNoHuman(
    s.seats.map((x) => (x && !x.bot && !present.has(x.uid) ? null : x)),
  );
  const invited = alive(s.invited, now).filter((i) => present.has(i.uid));
  const wanting = alive(s.wanting, now).filter((i) => present.has(i.uid));
  const changed =
    seats.some((x, i) => x !== s.seats[i]) ||
    invited.length !== s.invited.length ||
    wanting.length !== s.wanting.length;
  return changed ? bump(s, { seats, invited, wanting }) : s;
}

function sanitizeInvites(
  raw: unknown,
  seated: Set<string>,
  now: number,
  ttl: number,
): LudoLobbyInvite[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 20) return null;
  const out: LudoLobbyInvite[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    // Legado: invited era string[] — converte com prazo curto.
    const uid = typeof entry === 'string'
      ? entry
      : entry && typeof entry === 'object' && !Array.isArray(entry)
        ? (entry as Record<string, unknown>).uid
        : null;
    if (!isLudoUid(uid) || seen.has(uid) || seated.has(uid)) continue;
    seen.add(uid);
    let expiresAt = now + ttl;
    if (entry && typeof entry === 'object') {
      const rawExp = Number((entry as Record<string, unknown>).expiresAt);
      if (!Number.isFinite(rawExp)) return null;
      // Prazo forjado longo não segura convite para sempre.
      expiresAt = Math.min(rawExp, now + ttl);
    }
    if (expiresAt > now) out.push({ uid, expiresAt });
  }
  return out;
}

/**
 * Estado vindo pelo fio: formato fechado, teto de 4, sem UID
 * repetido, contagem só com mesa cheia e prazo curto, convites
 * com prazo clampado, epoch/seq precisam avançar.
 */
export function sanitizeLudoLobby(
  raw: unknown,
  current: LudoLobbyState | null,
  now: number = Date.now(),
): LudoLobbyState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.id !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(m.id)) return null;
  if (!isLudoUid(m.hostUid)) return null;
  const hostEpoch = m.hostEpoch === undefined ? 0 : m.hostEpoch;
  if (!Number.isInteger(hostEpoch) || (hostEpoch as number) < 0 || (hostEpoch as number) > 1000) return null;
  if (!Array.isArray(m.seats) || m.seats.length !== LUDO_LOBBY_SEATS) return null;
  const seats: (LudoLobbySeat | null)[] = [];
  const seen = new Set<string>();
  for (const entry of m.seats) {
    if (entry === null) {
      seats.push(null);
      continue;
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const e = entry as Record<string, unknown>;
    if (!isLudoUid(e.uid) || seen.has(e.uid)) return null;
    seen.add(e.uid);
    seats.push({
      uid: e.uid,
      name: cleanName(e.name),
      // `bot: true` forjado em UID humano é ignorado.
      bot: e.bot === true && isLudoBotUid(e.uid),
    });
  }
  // Mesa só de bots (sem humano real) não existe pelo fio.
  if (seats.some((x) => x?.bot) && !seats.some((x) => x && !x.bot)) return null;
  const invited = sanitizeInvites(m.invited, seen, now, LUDO_INVITE_TTL_MS);
  const wanting = sanitizeInvites(m.wanting, seen, now, LUDO_WANTING_TTL_MS);
  if (!invited || !wanting) return null;
  if (!Number.isInteger(m.seq) || (m.seq as number) < 0 || (m.seq as number) > 100000) return null;
  const seq = m.seq as number;
  if (current && current.id === m.id) {
    if ((hostEpoch as number) < current.hostEpoch) return null;
    if ((hostEpoch as number) === current.hostEpoch && seq <= current.seq) return null;
  }
  const full = seats.every(Boolean);
  const phase = m.phase === 'countdown' && full ? 'countdown' : 'lobby';
  let countdownEndsAt: number | null = null;
  if (phase === 'countdown') {
    const ends = Number(m.countdownEndsAt);
    if (!Number.isFinite(ends) || ends < now - 1000 || ends > now + LUDO_COUNTDOWN_MS + 2000) {
      return null;
    }
    countdownEndsAt = ends;
  }
  return {
    id: m.id,
    hostUid: m.hostUid,
    hostEpoch: hostEpoch as number,
    seats,
    invited,
    wanting,
    phase,
    countdownEndsAt,
    seq,
  };
}

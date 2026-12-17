/**
 * UID 1 = dono do app (staff.OWNER_UID). Comparação local para este
 * módulo continuar puro/sem dependências e testável direto no Node,
 * como os outros testes de regressão do projeto.
 */
function isAppOwner(uid: string | number | undefined | null): boolean {
  return uid !== undefined && uid !== null && String(uid) === '1';
}

/**
 * Regras de moderação/estado da sala (lote 2, 2026-12-14) — funções
 * puras, sem navegador, para a tela, o SDK, os dois motores e o
 * wireGuard aplicarem EXATAMENTE a mesma regra:
 *
 * - UID 1 intocável: ninguém muta/desce/expulsa/bane o dono do app.
 * - Dono da sala protegido: admin não muta/bane/desce/expulsa o dono;
 *   só o UID 1 está acima dele. O dono continua podendo tudo na
 *   própria sala (inclusive nos admins).
 * - Admin de verdade: dono, admin nomeado e UID 1 moderam; comum não.
 * - Cadeira do dono (índice 0) só é convidável pelo dono ou UID 1.
 * - Estado da sala (só-convidados, nº de cadeiras, tema, mutados,
 *   lista negra, cadeiras trancadas, admins) só vale vindo de quem
 *   tem poder sobre ele — validado no recebimento (wireGuard/tela).
 *
 * Limite honesto: isto é regra de cliente. Cliente modificado pode
 * ignorar ordem de sair/mutar e forjar estado até a Fase 2 fechar
 * com servidor (token LiveKit com grants de moderação, RLS e RPCs
 * de assento/mute/blacklist no Supabase). O que estas funções
 * garantem é que o app honesto nunca executa ordem sem poder, nunca
 * toca UID 1/dono protegido e sempre converge para o mesmo estado.
 */

export interface RoomAuthority {
  /** UID do dono da sala (undefined = ainda não conhecido). */
  hostUid?: string | null;
  /** UIDs dos admins nomeados pelo dono. */
  adminUids: readonly string[];
  /**
   * A lista de admins já é conhecida nesta sessão (veio do dono/UID 1
   * ou eu sou o dono)? Sem isso, "admin não está na lista" pode ser só
   * estado que ainda não chegou — convite não é recusado por isso.
   */
  adminsKnown?: boolean;
}

function uidOf(uid: string | number | undefined | null): string {
  return uid === undefined || uid === null ? '' : String(uid);
}

/** Dono da sala, admin nomeado ou UID 1 podem moderar a sala. */
export function canModerateRoom(
  actorUid: string | number | undefined | null,
  auth: RoomAuthority,
): boolean {
  const actor = uidOf(actorUid);
  if (!actor) return false;
  if (isAppOwner(actor)) return true;
  if (auth.hostUid && actor === String(auth.hostUid)) return true;
  return auth.adminUids.includes(actor);
}

/**
 * Quem manda pode moderar ESTE alvo (mutar/descer/expulsar/banir)?
 * - alvo UID 1: nunca (nem outro UID 1 "moderando" a si mesmo por
 *   esta via; sair/descer/mutar a si mesmo é ação própria, fora daqui);
 * - alvo dono da sala: só o UID 1;
 * - ninguém modera a si mesmo por esta via;
 * - quem manda precisa poder moderar a sala.
 */
export function canModerateTarget(
  actorUid: string | number | undefined | null,
  targetUid: string | number | undefined | null,
  auth: RoomAuthority,
): boolean {
  const actor = uidOf(actorUid);
  const target = uidOf(targetUid);
  if (!actor || !target || actor === target) return false;
  if (isAppOwner(target)) return false;
  if (auth.hostUid && target === String(auth.hostUid) && !isAppOwner(actor)) return false;
  return canModerateRoom(actor, auth);
}

/** Alvo protegido contra este ator (UID 1 sempre; dono contra admin). */
export function isProtectedTarget(
  actorUid: string | number | undefined | null,
  targetUid: string | number | undefined | null,
  auth: RoomAuthority,
): boolean {
  const target = uidOf(targetUid);
  if (isAppOwner(target)) return true;
  return Boolean(
    auth.hostUid && target === String(auth.hostUid) && !isAppOwner(actorUid),
  );
}

/**
 * Convite para cadeira: quem convida precisa moderar a sala; a
 * cadeira do dono (0) só o dono ou o UID 1 convidam para ela —
 * admin nunca convida ninguém para a cadeira do dono.
 */
export function canInviteToSeat(
  actorUid: string | number | undefined | null,
  seat: number | null | undefined,
  auth: RoomAuthority,
): boolean {
  const actor = uidOf(actorUid);
  if (!canModerateRoom(actor, auth)) return false;
  if (seat === 0) {
    return isAppOwner(actor) || Boolean(auth.hostUid && actor === String(auth.hostUid));
  }
  return true;
}

/**
 * Conferência do convite no aceite: quem convidou tinha poder?
 * - UID 1, dono ou admin conhecido: sim;
 * - autoridade conhecida e convidador fora dela: não;
 * - autoridade ainda desconhecida (lista de admins não chegou):
 *   aceita o convite comum, mas a cadeira do dono continua barrada
 *   (sem provar que quem convidou é o dono/UID 1, ninguém senta no 0
 *   por convite — cai para outra cadeira livre).
 */
export function inviteAuthorityOk(
  inviterUid: string | number | undefined | null,
  seat: number | null | undefined,
  auth: RoomAuthority,
): boolean {
  const inviter = uidOf(inviterUid);
  if (!inviter) return false;
  if (seat === 0) return canInviteToSeat(inviter, 0, auth);
  if (canModerateRoom(inviter, auth)) return true;
  // Dono conhecido e convidador fora de dono/admin/UID 1: sem poder,
  // mesmo que a lista de admins ainda não tenha chegado (admin de
  // verdade reenvia depois da sincronização do estado, em segundos).
  // Dono desconhecido é sala só local, onde o motor já barrou convite
  // de quem não é host/admin/UID 1 no transporte.
  return !auth.hostUid;
}

/** Mensagens de estado que só o dono da sala (ou UID 1) pode mandar. */
export const ROOM_STATE_HOST_ONLY = [
  'room-admins',
  'seat-count',
  'seat-theme',
] as const;
// Ludo (lote 3): 'ludo-state'/'ludo-close' NÃO são mais só-do-dono
// aqui porque a autoridade da partida pode ser assumida por um
// sucessor determinístico quando o dono sai. A tela valida o
// remetente de verdade (dono, autoridade atual ou sucessor, com
// epoch/seq e formato fechado — sanitizeLudoState). Abrir partida
// nova continua só do dono: estado inicial sem partida vigente só
// vale vindo do dono/UID 1 (conferido na tela).

/** Mensagens de estado que dono, admin ou UID 1 podem mandar. */
export const ROOM_STATE_ADMIN_ONLY = [
  'youtube',
  'cinema',
  'cinema-state',
  'pk-state',
  'room-blacklist',
  'room-unban',
  'room-mute',
  'room-mutes',
  'stage-mode',
  'locked-seats',
  // Roleta (072): so dono/admin/UID 1 gira, e o vencedor vem
  // sorteado do servidor (room_wheel_spin/verify), nunca de quem gira.
  'wheel',
] as const;

/**
 * O remetente pode mandar este tipo de estado da sala? Usado pelo
 * wireGuard/tela no recebimento e pela retransmissão periódica:
 * estado forjado por comum (ou por admin no que é só do dono) é
 * descartado, nunca aplicado.
 */
export function isRoomStateSenderAuthorized(
  kind: string,
  senderUid: string | number | undefined | null,
  auth: RoomAuthority,
): boolean {
  const sender = uidOf(senderUid);
  if (!sender) return false;
  if ((ROOM_STATE_HOST_ONLY as readonly string[]).includes(kind)) {
    return isAppOwner(sender) || Boolean(auth.hostUid && sender === String(auth.hostUid));
  }
  if ((ROOM_STATE_ADMIN_ONLY as readonly string[]).includes(kind)) {
    return canModerateRoom(sender, auth);
  }
  return true;
}

/* ---------------- lista negra ---------------- */

export interface BlacklistEntry {
  uid: string;
  name: string;
  until: number;
}

/** Só banimentos vigentes, sem UID 1, um por pessoa (o mais longo). */
export function activeBlacklist(
  list: readonly BlacklistEntry[],
  now = Date.now(),
): BlacklistEntry[] {
  const byUid = new Map<string, BlacklistEntry>();
  for (const b of list) {
    if (!b || typeof b.uid !== 'string' || isAppOwner(b.uid)) continue;
    if (typeof b.until !== 'number' || b.until <= now) continue;
    const cur = byUid.get(b.uid);
    if (!cur || b.until > cur.until) byUid.set(b.uid, b);
  }
  return [...byUid.values()].slice(0, 100);
}

export function isBlacklisted(
  list: readonly BlacklistEntry[],
  uid: string | number | undefined | null,
  now = Date.now(),
): boolean {
  if (isAppOwner(uid)) return false;
  const target = uidOf(uid);
  return list.some((b) => b.uid === target && b.until > now);
}

/**
 * Mescla lista negra recebida: do dono/UID 1 ela é a verdade inteira
 * (desbanir propaga removendo); de admin ela só SOMA banimentos —
 * admin com lista velha nunca desbane ninguém sem querer. Desbanir
 * de admin viaja como ordem explícita ('room-unban').
 */
export function mergeBlacklist(
  current: readonly BlacklistEntry[],
  incoming: readonly BlacklistEntry[],
  fromHostOrOwner: boolean,
  now = Date.now(),
): BlacklistEntry[] {
  if (fromHostOrOwner) return activeBlacklist(incoming, now);
  return activeBlacklist([...current, ...incoming], now);
}

/* ---------------- mutados da sala ---------------- */

/** Aplica mute/desmute de uma pessoa. UID 1 nunca entra na lista. */
export function applyRoomMute(
  current: readonly string[],
  uid: string,
  muted: boolean,
): string[] {
  if (isAppOwner(uid)) return current.filter((u) => !isAppOwner(u));
  return muted
    ? [...new Set([...current, uid])].filter((u) => !isAppOwner(u))
    : current.filter((u) => u !== uid);
}

/**
 * Mescla a lista de mutados recebida: do dono/UID 1 é a verdade
 * inteira; de admin só soma mutes (desmute de admin viaja como
 * 'room-mute' individual). Assim admin com estado velho não desmuta
 * quem o dono mutou, e o "mutar todos" continua travando o desmute.
 */
export function mergeMutedUids(
  current: readonly string[],
  incoming: readonly string[],
  fromHostOrOwner: boolean,
): string[] {
  const clean = incoming.filter((u) => typeof u === 'string' && !isAppOwner(u));
  if (fromHostOrOwner) return [...new Set(clean)].slice(0, 100);
  return [...new Set([...current, ...clean])].filter((u) => !isAppOwner(u)).slice(0, 100);
}

/* ---------------- corrida de cadeira ---------------- */

/**
 * Quem perde quando dois sentam na mesma cadeira ao mesmo tempo:
 * UID 1 e o dono na cadeira dele nunca perdem; entre comuns perde o
 * UID maior (determinístico: os dois aparelhos calculam o mesmo
 * perdedor sem precisar de relógio nem servidor). Quem perde vai
 * para outra cadeira livre ou para a plateia, com aviso.
 */
export function seatRaceLoser(
  uidA: string,
  uidB: string,
  seat: number,
  hostUid?: string | null,
): string {
  if (isAppOwner(uidA)) return uidB;
  if (isAppOwner(uidB)) return uidA;
  if (seat === 0 && hostUid) {
    if (uidA === String(hostUid)) return uidB;
    if (uidB === String(hostUid)) return uidA;
  }
  return Number(uidA) > Number(uidB) ? uidA : uidB;
}

/**
 * Escolha de cadeira com conferência completa (convite/toque):
 * cadeira pedida vale se existe (dentro do nº de cadeiras), está
 * livre e — sendo trancada — só com convite explícito para ela ou
 * poder de moderação. Senão cai para a primeira livre destrancada
 * (nunca a do dono) e marca `moved` para a tela avisar.
 */
export function resolveSeatChoice(opts: {
  wanted: number | null | undefined;
  occupied: readonly number[];
  locked: readonly number[];
  seatCount: number;
  /** Convite explícito para a cadeira pedida abre o cadeado dela. */
  explicitInvite?: boolean;
  /** Dono/admin/UID 1 senta em cadeira trancada. */
  canUseLocked?: boolean;
}): { seat: number | null; moved: boolean } {
  const maxSeat = Math.min(14, Math.max(1, opts.seatCount) - 1);
  const wanted = opts.wanted;
  if (
    wanted !== null &&
    wanted !== undefined &&
    Number.isInteger(wanted) &&
    wanted >= 0 &&
    wanted <= maxSeat &&
    !opts.occupied.includes(wanted) &&
    (!opts.locked.includes(wanted) || opts.explicitInvite || opts.canUseLocked)
  ) {
    return { seat: wanted, moved: false };
  }
  for (let seat = 1; seat <= maxSeat; seat++) {
    if (!opts.occupied.includes(seat) && !opts.locked.includes(seat)) {
      return { seat, moved: wanted !== null && wanted !== undefined };
    }
  }
  return { seat: null, moved: wanted !== null && wanted !== undefined };
}

/* ---------------- fallback PeerJS -> LiveKit ---------------- */

/**
 * Voltar do modo compatível (PeerJS) para o LiveKit: tentativas com
 * backoff e teto — nunca loop. Depois da última, fica no compatível
 * até sair e entrar de novo (com aviso, sem dividir em silêncio).
 */
export const FALLBACK_RETRY_DELAYS_MS = [20_000, 60_000, 180_000];

export function fallbackRetryDelay(attempt: number): number | null {
  return attempt >= 0 && attempt < FALLBACK_RETRY_DELAYS_MS.length
    ? FALLBACK_RETRY_DELAYS_MS[attempt]
    : null;
}

/** Tempo que expulso (sem banimento) espera para voltar à mesma sala. */
export const KICK_COOLDOWN_MS = 5 * 60_000;

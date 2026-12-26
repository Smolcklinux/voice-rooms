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
  /** Sala oficial da plataforma (101): UID 1–3 agem como donos
   *  (cadeira 0, estado/configuração e moderação); staff UID 4–50
   *  modera só quem não é dono. UID 1 intocável e UID 2/3 não agem
   *  um no outro. */
  official?: boolean;
  /**
   * UIDs com painel retirado (panel_revoked_at) CONHECIDOS neste
   * aparelho (perfil próprio ou remetente buscado na nuvem). Na
   * sala oficial, revogado não modera, não configura e o estado
   * dele não vale. UID 1 nunca é revogado. Sem dado conhecido,
   * a lista vem vazia/ausente — o servidor continua autoridade.
   */
  revokedUids?: readonly string[];
}

function uidOf(uid: string | number | undefined | null): string {
  return uid === undefined || uid === null ? '' : String(uid);
}

/**
 * UID canônico: só dígitos, sem zero à esquerda, sem sinal/espaço/
 * notação. '01', '+1', ' 1', '1e0' e '0x1' NÃO são o UID 1 — sem
 * isto, Number(actor) promovia autodeclaração torta a staff/dono.
 */
export function canonicalRoomUid(
  uid: string | number | undefined | null,
): string {
  const s = uidOf(uid);
  return /^[1-9]\d*$/.test(s) ? s : '';
}

/** Staff da plataforma UID 4–50 (modera na oficial, não configura). */
export function isOfficialStaffUid(uid: string | number | undefined | null): boolean {
  const s = canonicalRoomUid(uid);
  if (!s) return false;
  const n = Number(s);
  return n >= 4 && n <= 50;
}

export function isOfficialOwnerUid(uid: string | number | undefined | null): boolean {
  const s = uidOf(uid);
  return /^[1-3]$/.test(s);
}

/** Painel retirado conhecido p/ este UID (UID 1 nunca). */
export function isRevokedUid(
  uid: string | number | undefined | null,
  auth: RoomAuthority,
): boolean {
  const actor = canonicalRoomUid(uid);
  if (!actor || isAppOwner(actor)) return false;
  return (auth.revokedUids ?? []).some((u) => canonicalRoomUid(u) === actor);
}

/**
 * Dono da sala, admin nomeado ou UID 1 podem moderar a sala.
 * Na OFICIAL não existe admin nomeado: só donos UID 1–3 e staff
 * UID 4–50 (adminUids é ignorado), e revogado conhecido não pode.
 */
export function canModerateRoom(
  actorUid: string | number | undefined | null,
  auth: RoomAuthority,
): boolean {
  const actor = canonicalRoomUid(actorUid);
  if (!actor) return false;
  if (isAppOwner(actor)) return true;
  if (auth.official) {
    if (isRevokedUid(actor, auth)) return false;
    const n = Number(actor);
    return n >= 1 && n <= 50;
  }
  if (auth.hostUid && actor === canonicalRoomUid(auth.hostUid)) return true;
  return auth.adminUids.some((u) => canonicalRoomUid(u) === actor);
}

/**
 * Hierarquia única da staff na sala oficial (alvo):
 * UID 1 modera qualquer um (menos si/UID 1); UID 2/3 moderam
 * staff/comum, nunca um ao outro nem o UID 1; UID 4–10 moderam
 * alvo UID >= 11 (staff menor e comum); UID 11–50 só alvo comum
 * (UID > 50). Revogado conhecido não modera ninguém.
 */
export function canOfficialModerateTarget(
  actorUid: string | number | undefined | null,
  targetUid: string | number | undefined | null,
  auth: RoomAuthority,
): boolean {
  const actor = canonicalRoomUid(actorUid);
  const target = canonicalRoomUid(targetUid);
  if (!actor || !target || actor === target || isAppOwner(target)) return false;
  if (isRevokedUid(actor, auth)) return false;
  const a = Number(actor);
  const t = Number(target);
  if (a === 1) return true;
  if (a === 2 || a === 3) return t >= 4;
  if (a >= 4 && a <= 10) return t >= 11;
  if (a >= 11 && a <= 50) return t > 50;
  return false;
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
  const actor = canonicalRoomUid(actorUid);
  const target = canonicalRoomUid(targetUid);
  if (!actor || !target || actor === target) return false;
  if (isAppOwner(target)) return false;
  if (auth.official) return canOfficialModerateTarget(actor, target, auth);
  if (auth.hostUid && target === canonicalRoomUid(auth.hostUid) && !isAppOwner(actor)) return false;
  return canModerateRoom(actor, auth);
}

/** Alvo protegido contra este ator (UID 1 sempre; dono contra admin). */
export function isProtectedTarget(
  actorUid: string | number | undefined | null,
  targetUid: string | number | undefined | null,
  auth: RoomAuthority,
): boolean {
  const target = canonicalRoomUid(targetUid);
  if (isAppOwner(target)) return true;
  if (auth.official) {
    // Dono/staff é protegido contra quem está abaixo na hierarquia
    // (UID 2/3 entre si, staff menor contra maior, revogado).
    const t = Number(target);
    return t >= 1 && t <= 50 && canonicalRoomUid(actorUid) !== target
      && !canOfficialModerateTarget(actorUid, target, auth);
  }
  return Boolean(
    auth.hostUid && target === canonicalRoomUid(auth.hostUid) && !isAppOwner(actorUid),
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
  const actor = canonicalRoomUid(actorUid);
  if (!canModerateRoom(actor, auth)) return false;
  if (seat === 0) {
    if (auth.official) return isOfficialOwnerUid(actor);
    return isAppOwner(actor) || Boolean(auth.hostUid && actor === canonicalRoomUid(auth.hostUid));
  }
  return true;
}

/**
 * Convite para ESTA pessoa nesta cadeira: na sala oficial, a
 * cadeira do dono (0) só é oferecida a UID 1–3, e só por UID 1–3.
 * Staff/comum nunca é alvo da cadeira 0 oficial, mesmo convidado
 * por um dono — e staff nunca convida ninguém para ela.
 */
export function canInviteTargetToSeat(
  actorUid: string | number | undefined | null,
  targetUid: string | number | undefined | null,
  seat: number | null | undefined,
  auth: RoomAuthority,
): boolean {
  if (!canInviteToSeat(actorUid, seat, auth)) return false;
  if (auth.official && seat === 0) return isOfficialOwnerUid(targetUid);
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
  targetUid?: string | number | null,
): boolean {
  const inviter = canonicalRoomUid(inviterUid);
  if (!inviter) return false;
  if (seat === 0) {
    // Aceite da cadeira 0 oficial: quem convida E quem aceita são
    // UID 1–3. Sem alvo conhecido, vale a regra do convidador;
    // com alvo comum/staff, o convite não senta ninguém no 0.
    if (auth.official && targetUid !== undefined && targetUid !== null
      && !isOfficialOwnerUid(targetUid)) return false;
    return canInviteToSeat(inviter, 0, auth);
  }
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
/**
 * Na sala oficial, configuração/diversão da sala é só dos donos
 * UID 1–3: staff UID 4–50 NÃO manda só-convidados,
 * cadeado, Cinema/YouTube, PK nem roleta. Staff só modera:
 * mute/desmute, lista negra e desbanir.
 */
export const ROOM_STATE_OFFICIAL_OWNER_ONLY = [
  'youtube',
  'cinema',
  'cinema-state',
  'pk-state',
  'stage-mode',
  'locked-seats',
  'wheel',
] as const;

export const ROOM_STATE_OFFICIAL_MODERATION = [
  'room-blacklist',
  'room-unban',
  'room-mute',
  'room-mutes',
] as const;

export function isRoomStateSenderAuthorized(
  kind: string,
  senderUid: string | number | undefined | null,
  auth: RoomAuthority,
): boolean {
  const sender = canonicalRoomUid(senderUid);
  if (!sender) return false;
  // Oficial: admin nomeado não existe — 'room-admins' não promete
  // admin nenhum e não vale de ninguém (nem de dono).
  if (auth.official && kind === 'room-admins') return false;
  // Estado de staff/dono revogado conhecido não vale na oficial.
  if (auth.official && isRevokedUid(sender, auth)
    && ((ROOM_STATE_HOST_ONLY as readonly string[]).includes(kind)
      || (ROOM_STATE_ADMIN_ONLY as readonly string[]).includes(kind))) {
    return false;
  }
  if ((ROOM_STATE_HOST_ONLY as readonly string[]).includes(kind)) {
    if (auth.official) return isOfficialOwnerUid(sender);
    return isAppOwner(sender) || Boolean(auth.hostUid && sender === canonicalRoomUid(auth.hostUid));
  }
  if (auth.official
    && (ROOM_STATE_OFFICIAL_OWNER_ONLY as readonly string[]).includes(kind)) {
    return isOfficialOwnerUid(sender);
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
  official = false,
): BlacklistEntry[] {
  const byUid = new Map<string, BlacklistEntry>();
  for (const b of list) {
    if (!b || typeof b.uid !== 'string' || isAppOwner(b.uid)) continue;
    if (official && isOfficialOwnerUid(b.uid)) continue;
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
  official = false,
): boolean {
  if (isAppOwner(uid)) return false;
  if (official && isOfficialOwnerUid(uid)) return false;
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
  official = false,
): BlacklistEntry[] {
  if (fromHostOrOwner) return activeBlacklist(incoming, now, official);
  return activeBlacklist([...current, ...incoming], now, official);
}

/* ---------------- mutados da sala ---------------- */

/** Aplica mute/desmute de uma pessoa. UID 1 nunca entra na lista. */
export function applyRoomMute(
  current: readonly string[],
  uid: string,
  muted: boolean,
  official = false,
): string[] {
  const protectedUid = (u: string) => isAppOwner(u) || (official && isOfficialOwnerUid(u));
  if (protectedUid(uid)) return current.filter((u) => !protectedUid(u));
  return muted
    ? [...new Set([...current, uid])].filter((u) => !protectedUid(u))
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
  official = false,
): string[] {
  const protectedUid = (u: string) => isAppOwner(u) || (official && isOfficialOwnerUid(u));
  const clean = incoming.filter((u) => typeof u === 'string' && !protectedUid(u));
  if (fromHostOrOwner) return [...new Set(clean)].slice(0, 100);
  return [...new Set([...current, ...clean])].filter((u) => !protectedUid(u)).slice(0, 100);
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
  official = false,
): string {
  if (isAppOwner(uidA)) return uidB;
  if (isAppOwner(uidB)) return uidA;
  if (official && seat === 0) {
    if (isOfficialOwnerUid(uidA) && !isOfficialOwnerUid(uidB)) return uidB;
    if (isOfficialOwnerUid(uidB) && !isOfficialOwnerUid(uidA)) return uidA;
    // Dois donos na cadeira 0: fica o menor UID (determinístico
    // nos dois aparelhos); o outro vai para outra cadeira livre.
    if (isOfficialOwnerUid(uidA) && isOfficialOwnerUid(uidB)) {
      return Number(uidA) > Number(uidB) ? uidA : uidB;
    }
  }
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

import type { RoomInfo } from './types';

/**
 * PIN de sala de 4 a 6 dígitos (Gabriel, 2026-12-22; ponte 093):
 * se o dono trancar a sala, outro usuário só entra com o PIN que o
 * dono criou. O PIN nunca vive no cliente: só o hash bcrypt fica
 * no servidor e a conferência é por RPC. Aqui só regras puras.
 * Moderador da sala não vê, não define e digita o PIN como
 * qualquer visitante; dono e UID 1 entram direto.
 */
export function sanitizeRoomPin(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 6);
}

export function isValidRoomPin(pin: string): boolean {
  return /^\d{4,6}$/.test(pin);
}

/** Espelho da regra do servidor: repetido/sequência não entra. */
export function isWeakRoomPin(pin: string): boolean {
  if (!isValidRoomPin(pin)) return true;
  if (/^(\d)\1+$/.test(pin) || /^(\d\d)\1+$/.test(pin)) return true;
  return [
    '0123', '1234', '2345', '3456', '4567', '5678', '6789',
    '9876', '8765', '7654', '6543', '5432', '4321', '3210',
    '01234', '12345', '23456', '34567', '45678', '56789',
    '98765', '87654', '76543', '65432', '54321',
    '012345', '123456', '234567', '345678', '456789',
    '987654', '876543', '765432', '654321', '112233',
    '121212', '123123', '2580', '0852',
  ].includes(pin);
}

/** Dono da sala e UID 1 (imunidade) entram direto; os demais digitam. */
export function needsRoomPassword(
  room: Pick<RoomInfo, 'hasPassword' | 'hostUid'>,
  uid: string | undefined,
): boolean {
  if (!room.hasPassword) return false;
  if (uid === '1') return false;
  if (uid && room.hostUid && uid === room.hostUid) return false;
  return true;
}

/**
 * Balão de presente nunca anuncia nem abre sala privada/com senha:
 * anunciar vazaria quem está onde e o código clicável ofereceria
 * a tela de PIN de sala fechada a qualquer um. Dono e UID 1
 * continuam entrando direto pelo balão. O caminho do seguidor é
 * outro: o "estou em festa" do perfil (servidor só devolve para
 * quem segue a pessoa).
 */
export function isRoomAnnounceable(
  room: Pick<RoomInfo, 'isPrivate' | 'hasPassword'>,
): boolean {
  return !room.isPrivate && !room.hasPassword;
}

export function canOpenRoomFromBalloon(
  room: Pick<RoomInfo, 'isPrivate' | 'hasPassword' | 'hostUid'>,
  uid: string | undefined,
): boolean {
  if (uid === '1') return true;
  if (uid && room.hostUid && uid === room.hostUid) return true;
  return isRoomAnnounceable(room);
}

/** Estado "estou em festa" que o servidor devolve para o perfil. */
export interface PartyStatus {
  inParty: boolean;
  roomCode: string | null;
  /** Null em sala trancada/privada: nome não vaza pelo perfil. */
  roomName: string | null;
  hostUid: string | null;
  hasPassword: boolean;
  isPrivate: boolean;
  canEnter: boolean;
}

export function partyPillLabel(_status: PartyStatus, _isMe: boolean): string {
  // Gabriel, 2026-12-22: presença discreta, só "Em festa".
  // Nunca anunciar no perfil que a sala tem PIN/senha.
  return 'Em festa';
}

/**
 * Sala mínima para o toque no "estou em festa" abrir a porta/PIN.
 * Dono preservado: sala trancada/privada não devolve hostUid do
 * servidor, mas se a festa é minha e o código é o da MINHA sala,
 * eu sou o dono — sem isto o dono caía na tela do PIN da própria
 * sala e perdia o isHost. Festa minha em sala alheia não vira dono.
 */
export function partyRoomStub(
  status: PartyStatus,
  opts?: { meUid?: string; targetUid?: string; myRoomCode?: string | null },
): RoomInfo | null {
  if (!status.inParty || !status.roomCode) return null;
  const iAmHost =
    (opts?.meUid && status.hostUid === opts.meUid) ||
    (opts?.meUid && opts.targetUid === opts.meUid &&
      opts.myRoomCode && opts.myRoomCode === status.roomCode);
  return {
    code: status.roomCode,
    name: status.roomName ?? 'Sala protegida',
    topic: 'Bate-papo',
    color: '#a855f7',
    isPrivate: status.isPrivate,
    hasPassword: status.hasPassword,
    hostName: '',
    hostUid: status.hostUid ?? (iAmHost ? (opts?.meUid as string) : ''),
    participants: 0,
    createdAt: Date.now(),
  };
}

/** Info mínima de entrada que o servidor devolve (room_entry_info). */
export interface RoomEntryInfo {
  code: string;
  name: string | null;
  hostUid: string | null;
  hostName: string | null;
  isPrivate: boolean;
  hasPassword: boolean;
  authorized: boolean;
  canEnter: boolean;
  /**
   * Id (uuid) da sala no servidor — SÓ vem quando autorizado.
   * Sem ele, privada autorizada (passe/seguidor/convite sem PIN)
   * entrava num stub sem room_members/heartbeat/chat/cadeiras,
   * porque a busca comum esconde a privada alheia. Não
   * autorizado: null, e o cliente ignora qualquer id que venha.
   */
  roomId: string | null;
}

/**
 * Sala mínima a partir do entry_info, SEM vazar metadado: sem
 * autorização, nome/dono/capa/id nunca vêm do objeto que quem
 * chamou tinha na mão (lista velha, convite, código) — a tela
 * do PIN de sala privada mostra só "Sala protegida". Com
 * autorização (passe de 45 min, seguidor/convite em sala sem
 * PIN, dono), nome, dono e id são os frescos do servidor: o
 * dbId é o que liga membros/heartbeat/chat/cadeiras. Convite
 * não fura PIN — com PIN e sem passe o servidor não autoriza
 * e isto devolve só a porta sanitizada.
 */
export function entryInfoRoom(
  entry: RoomEntryInfo,
  base?: RoomInfo | null,
): RoomInfo {
  if (!entry.authorized) {
    return {
      code: entry.code,
      name: 'Sala protegida',
      topic: 'Bate-papo',
      color: '#a855f7',
      isPrivate: entry.isPrivate,
      hasPassword: entry.hasPassword,
      hostName: '',
      hostUid: '',
      participants: 0,
      createdAt: Date.now(),
    };
  }
  return {
    ...(base ?? {
      topic: 'Bate-papo',
      color: '#a855f7',
      participants: 0,
      createdAt: Date.now(),
    }),
    code: entry.code,
    name: entry.name ?? base?.name ?? 'Sala',
    isPrivate: entry.isPrivate,
    hasPassword: entry.hasPassword,
    hostName: entry.hostName ?? base?.hostName ?? '',
    hostUid: entry.hostUid ?? base?.hostUid ?? '',
    // Id fresco do servidor manda; id do objeto base só se for
    // da MESMA sala (servidor antigo sem room_id) — nunca stub
    // de privada sem dbId fingindo sala completa.
    dbId: entry.roomId ??
      (base?.code === entry.code ? base.dbId : undefined),
    // Capa só do objeto base quando a sala não é privada: capa de
    // privada não viaja em stub de quem ainda não entrou.
    coverUrl: entry.isPrivate ? undefined : base?.coverUrl,
    cover: entry.isPrivate ? undefined : base?.cover,
  };
}

/**
 * O que a tela do PIN pode mostrar: sala privada nunca exibe
 * nome/dono/capa antes do PIN, independente de quem chamou
 * (Festa, código, convite, perfil, deep-link). Pública com PIN já
 * é listada com nome — mantém. Dono e UID 1 veem a própria.
 */
export function gateRoomForDisplay(room: RoomInfo, uid: string | undefined): RoomInfo {
  if (!room.isPrivate) return room;
  if (uid === '1' || (uid && room.hostUid && uid === room.hostUid)) return room;
  return {
    ...room,
    name: 'Sala protegida',
    hostName: '',
    hostUid: '',
    // Id também é metadado sensível antes da autorização: sem
    // ele não dá para ler membros/chat da privada pelo cliente.
    dbId: undefined,
    coverUrl: undefined,
    cover: undefined,
    welcomeMessage: undefined,
    announcement: undefined,
  };
}

export type RoomEntryDecision =
  | { action: 'enter-authorized' }
  | { action: 'gate'; room: RoomInfo }
  | { action: 'denied' }
  | { action: 'private-no-pin' }
  | { action: 'check-fresh' };

/**
 * Decisão de entrada do visitante a partir do entry_info fresco:
 * passe válido (45 min) entra sem pedir PIN de novo; seguidor em
 * privada sem PIN entra; privada/pública com PIN sem passe abre a
 * tela do PIN sanitizada; banido/lista negra (canEnter=false)
 * recusa genérica; sem entry_info (ponte ausente/erro), cai para
 * a conferência fresca antiga — mas sala conhecida com PIN abre o
 * gate sanitizado em vez de entrar com objeto velho.
 */
export function decideRoomEntry(
  room: RoomInfo,
  entry: RoomEntryInfo | null,
  uid: string | undefined,
  passwordOk = false,
): RoomEntryDecision {
  if (entry) {
    if (!entry.canEnter) return { action: 'denied' };
    if (entry.authorized) return { action: 'enter-authorized' };
    if (entry.hasPassword) return { action: 'gate', room: entryInfoRoom(entry) };
    if (entry.isPrivate) return { action: 'private-no-pin' };
    return { action: 'check-fresh' };
  }
  // PIN recém-conferido sem entry_info (ponte ausente): confere a
  // sala fresca e entra; nunca reabre o PIN em loop nem usa o
  // objeto velho.
  if (passwordOk) return { action: 'check-fresh' };
  if (room.hasPassword) return { action: 'gate', room: gateRoomForDisplay(room, uid) };
  return { action: 'check-fresh' };
}

/**
 * Pedido de entrada a partir de qualquer superfície (perfil em
 * Mensagens/Momentos/FollowList/RoomView/Eu/Planeta/deep-link):
 * handler direto quando existe; senão evento para o App com ack;
 * sem ack (ninguém escutando), fallback visível — copia o código
 * e avisa o caminho. Pill nunca é fantasma nem silenciosa.
 */
export async function requestRoomJoin(
  room: RoomInfo,
  deps: {
    onJoinRoom?: (room: RoomInfo) => void;
    dispatch: (room: RoomInfo) => void;
    waitAck: () => Promise<boolean>;
    copyCode: (code: string) => Promise<boolean>;
    notify: (message: string) => void;
  },
): Promise<'handler' | 'event' | 'fallback'> {
  if (deps.onJoinRoom) {
    deps.onJoinRoom(room);
    return 'handler';
  }
  // Listener do ack ANTES do dispatch: o App responde o ack de
  // forma síncrona dentro do handler do evento — registrar
  // depois perdia o ack, a pill entrava na sala E ainda caía
  // no fallback (código copiado + aviso) 350 ms depois.
  // waitAck() registra o listener ao ser chamado (executor da
  // Promise roda na hora); só então o evento é disparado.
  const ackPromise = deps.waitAck();
  deps.dispatch(room);
  if (await ackPromise) return 'event';
  const copied = await deps.copyCode(room.code).catch(() => false);
  deps.notify(
    copied
      ? `Código da sala copiado (${room.code}). Entre pela aba Festa com esse código.`
      : `Entre pela aba Festa com o código ${room.code}.`,
  );
  return 'fallback';
}

/** Poll da festa pausa com a aba oculta (volta relê na hora). */
export function shouldPollParty(documentHidden: boolean): boolean {
  return !documentHidden;
}

import type { RoomInfo } from './types';

/**
 * Salas oficiais da plataforma (Gabriel, 2026-12-22) — fusão A+B.
 * Tela do A, servidor do B, bloqueadores do fiscal corrigidos:
 * - Nada de localStorage: horário/escala/ticket vêm e vão pela RPC
 *   real (migração 101). Sem servidor, erro honesto — nunca protocolo
 *   falso nem cartão fantasma.
 * - officialKind só nasce do servidor (official_rooms_list ou
 *   rooms.official_kind/owner_uid=0). Código 101–103 sozinho NÃO faz
 *   sala de usuário virar oficial nem some com a sala dele.
 * - Sala NÃO fica fixada na Festa e nasce FECHADA. Só abre por
 *   comando no chat oficial (/bem-vindos, /jogos, /suporte, UID 1–3)
 *   e fecha com /fbemvindos, /fjogos, /fsuporte.
 *   Fechada não aparece nem é entrável; aberta aparece na
 *   lista normal. Horário é só do atendimento.
 * - Dono no banco é a plataforma (hostName "Fallou Oficial", hostUid
 *   ausente, fora de uma sala por usuário), mas UID 1, 2 e 3 AGEM
 *   como donos na sala oficial: cadeira do dono, moderação,
 *   abrir/fechar e configuração. UID 1 intocável; UID 2/3 não agem
 *   um no outro (só UID 1 está acima dos dois).
 * Módulo puro p/ testar no Node; RPC fica em officialRoomsApi.ts.
 */

export type OfficialRoomKind = 'welcome' | 'games' | 'support';

export const OFFICIAL_TIMEZONE = 'America/Sao_Paulo';
export const OFFICIAL_SEAT_COUNT = 15;

/** Chaves do modelo local do Criador A: apagadas no logout e ao abrir
 *  a seção, p/ ticket/config fantasma não ficar no aparelho. */
export const LEGACY_OFFICIAL_LOCAL_KEYS = [
  'fallou.officialRooms.config.v1',
  'fallou.supportTickets.v1',
] as const;

export function clearLegacyOfficialLocalData(
  storage: Pick<Storage, 'removeItem'> | null | undefined =
    typeof localStorage !== 'undefined' ? localStorage : null,
): void {
  if (!storage) return;
  for (const key of LEGACY_OFFICIAL_LOCAL_KEYS) {
    try { storage.removeItem(key); } catch { /* ignora */ }
  }
}

export interface OfficialCatalogEntry {
  kind: OfficialRoomKind;
  slug: string;
  code: string;
  name: string;
  topic: string;
  petId: 'astuto' | 'carismatico' | 'apaixonado' | 'energetico' | 'misterioso' | 'ousado';
  petName: string;
  color: string;
  announcement: string;
  welcomeMessage: string;
}

/** Catálogo visual (pet/cor/textos). Nome, código, descrição,
 *  horários e escala vêm do servidor; isto é só a roupa. */
export const OFFICIAL_CATALOG: OfficialCatalogEntry[] = [
  {
    kind: 'welcome', slug: 'bem-vindo-ao-fallou', code: '101',
    name: 'Bem-vindo ao Fallou', topic: 'Bate-papo',
    petId: 'carismatico', petName: 'Carismático', color: '#8b5cf6',
    announcement: 'Sala oficial de recepção. Chegou agora, comece por aqui.',
    welcomeMessage:
      'Bem-vindo ao Fallou! Esta é a sala oficial de recepção. Fale com a equipe, conheça as regras e depois explore as salas da Festa.',
  },
  {
    kind: 'games', slug: 'sala-de-jogos', code: '102',
    name: 'Sala de Jogos', topic: 'Jogos',
    petId: 'energetico', petName: 'Energético', color: '#06b6d4',
    announcement: 'Sala oficial de jogos: Ludo e Cinema com voz. Dominó e Ludo com voz.',
    welcomeMessage:
      'Bem-vindo à Sala de Jogos oficial! Abra o Ludo ou o Cinema aqui dentro, ou veja na aba Jogos da Festa onde já tem partida rolando.',
  },
  {
    kind: 'support', slug: 'suporte-fallou', code: '103',
    name: 'Suporte Fallou', topic: 'Bate-papo',
    petId: 'astuto', petName: 'Astuto', color: '#2563eb',
    announcement: 'Sala oficial de suporte. Dúvidas e denúncias na fila privada.',
    welcomeMessage:
      'Você está no Suporte Fallou. Para dúvida ou denúncia, use o botão Pedir ajuda: o pedido é privado e só a equipe oficial vê.',
  },
];

export function officialCatalog(kind: OfficialRoomKind): OfficialCatalogEntry {
  return OFFICIAL_CATALOG.find((c) => c.kind === kind) ?? OFFICIAL_CATALOG[0];
}

const KIND_BY_CODE: Record<string, OfficialRoomKind> = {
  '101': 'welcome', '102': 'games', '103': 'support',
};

/**
 * Kind oficial a partir de uma linha de `rooms`: só com prova do
 * servidor — official_kind válido, ou dono plataforma (owner_uid=0)
 * com código reservado. Sala de usuário com código 101 (antes da
 * 101) continua sala comum, visível e dele.
 */
export function officialKindFromServerRow(row: {
  code?: string | null;
  owner_uid?: number | string | null;
  official_kind?: string | null;
  is_official?: boolean | null;
}): OfficialRoomKind | undefined {
  // Dono plataforma é 0 EXATO: null/undefined/'' não são 0
  // (Number(null) === 0 transformava linha sem dono em oficial).
  const ownerIsPlatform = row.owner_uid === 0 || row.owner_uid === '0';
  if (!ownerIsPlatform) return undefined;
  if (row.is_official === false) return undefined;
  const codeKind = row.code ? KIND_BY_CODE[row.code] : undefined;
  const kind = row.official_kind;
  if (kind !== null && kind !== undefined) {
    // Kind presente tem que casar com o código reservado da sala:
    // kind 'support' em código 654321 (ou 'games' no 101) é linha
    // incompatível/forjada, não sala oficial.
    return (kind === 'welcome' || kind === 'games' || kind === 'support')
      && codeKind === kind
      ? kind
      : undefined;
  }
  return codeKind;
}

/** Sala oficial? Só pelo selo do servidor (officialKind). */
export function isOfficialRoom(
  room: Pick<RoomInfo, 'officialKind'> | null | undefined,
): boolean {
  return Boolean(room?.officialKind);
}

/** Tira as oficiais (selo do servidor) da lista comum da Festa. */
export function withoutOfficialRooms<T extends RoomInfo>(rooms: readonly T[]): T[] {
  return rooms.filter((r) => !isOfficialRoom(r));
}

/** Oficial aberta pelo comando? Fechada some da Festa p/ todo mundo. */
export function isOfficialRoomOpen(
  room: Pick<RoomInfo, 'officialKind' | 'officialIsOpen'> | null | undefined,
): boolean {
  return Boolean(room?.officialKind) && room?.officialIsOpen === true;
}

/** Lista normal da Festa: comum sempre; oficial só quando aberta. */
export function withoutClosedOfficialRooms<T extends RoomInfo>(rooms: readonly T[]): T[] {
  return rooms.filter((r) => !isOfficialRoom(r) || isOfficialRoomOpen(r));
}

/**
 * Salas visíveis na lista normal: comum sempre permanece, oficial
 * só aberta. (fetchRooms normaliza antes e usa este helper.)
 */
export function visibleRooms<T extends RoomInfo>(rooms: readonly T[]): T[] {
  return withoutClosedOfficialRooms(rooms);
}

/** Oficial fechada (selo do servidor sem official_is_open=true). */
export function isClosedOfficialRoom(
  room: Pick<RoomInfo, 'officialKind' | 'officialIsOpen'> | null | undefined,
): boolean {
  return isOfficialRoom(room) && !isOfficialRoomOpen(room);
}

/**
 * Quem pode entrar/inspecionar oficial FECHADA: donos UID 1–3
 * (UID 2/3 revogado perde; UID 1 nunca). Comum/staff nunca —
 * vale p/ fetchRoomByCode, joinRoomGate e lista, em qualquer
 * fonte (select direto, RPC ou API). O token de voz reconfere.
 */
export function canEnterClosedOfficialRoom(
  uid: string | number | undefined | null,
  panelRevokedAt?: string | number | null,
): boolean {
  if (!isOfficialRoomOwner(uid)) return false;
  return String(uid) === '1' || !panelRevokedAt;
}

/** Fechada barra este UID? (comum, staff, dono revogado, sem UID) */
export function blockedByClosedOfficialRoom(
  room: Pick<RoomInfo, 'officialKind' | 'officialIsOpen'> | null | undefined,
  uid: string | number | undefined | null,
  panelRevokedAt?: string | number | null,
): boolean {
  return isClosedOfficialRoom(room)
    && !canEnterClosedOfficialRoom(uid, panelRevokedAt);
}

/**
 * Anúncio oficial é a `description` do servidor
 * (official_rooms.description, via official_rooms_list/live_state),
 * não o anúncio local do aparelho nem texto de catálogo.
 * Description vazia limpa o anúncio; sem description (null/
 * undefined = fonte não respondeu) mantém o que a sala já tinha
 * (rooms.announcement sincronizado, quando existir).
 */
export function withOfficialDescription<T extends RoomInfo>(
  room: T,
  description: string | null | undefined,
): T {
  if (!isOfficialRoom(room) || description === null || description === undefined) {
    return room;
  }
  const text = description.trim().slice(0, 500);
  return { ...room, announcement: text || undefined };
}

// ── Comandos do chat oficial (Gabriel, 2026-12-22) ──────────────────

export type OfficialCommandAction = 'open' | 'close' | 'help';

export interface OfficialCommand {
  command: string;
  action: OfficialCommandAction;
  kind: OfficialRoomKind | null;
}

export const OFFICIAL_COMMANDS: readonly OfficialCommand[] = [
  { command: '/bem-vindos', action: 'open', kind: 'welcome' },
  { command: '/jogos', action: 'open', kind: 'games' },
  { command: '/suporte', action: 'open', kind: 'support' },
  { command: '/fbemvindos', action: 'close', kind: 'welcome' },
  { command: '/fjogos', action: 'close', kind: 'games' },
  { command: '/fsuporte', action: 'close', kind: 'support' },
  { command: '/help', action: 'help', kind: null },
] as const;

/** Comando exato (sem argumento): "/jogos agora" não abre nada. */
export function parseOfficialCommand(body: string): OfficialCommand | null {
  const normalized = (body ?? '').trim().toLowerCase();
  return OFFICIAL_COMMANDS.find((c) => c.command === normalized) ?? null;
}

/** Abrir/fechar sala oficial: dono/ADM completo UID 1–3 (servidor reconfere). */
export function canRunOfficialRoomCommand(
  uid: string | number | undefined | null,
): boolean {
  return isOfficialRoomOwner(uid);
}

/** UID 1, 2 e 3 são os donos operacionais das salas oficiais. */
export function isOfficialRoomOwner(
  uid: string | number | undefined | null,
): boolean {
  const n = canonicalOfficialUid(uid);
  return n !== null && n >= 1 && n <= 3;
}

/**
 * Um dono oficial pode agir sobre este alvo?
 * UID 1 nunca é alvo; UID 2/3 não agem um no outro nem em si por
 * esta via; UID 1 pode agir em UID 2/3 e nos demais.
 */
export function canOfficialOwnerActOn(
  actorUid: string | number | undefined | null,
  targetUid: string | number | undefined | null,
): boolean {
  const actor = canonicalOfficialUid(actorUid);
  const target = canonicalOfficialUid(targetUid);
  if (!isOfficialRoomOwner(actor) || target === null || actor === target) return false;
  if (target === 1) return false;
  if (actor !== 1 && isOfficialRoomOwner(target)) return false;
  return true;
}

/** /help no chat oficial: ADM/dono e staff UID 1–50. */
export function canSeeOfficialHelp(
  uid: string | number | undefined | null,
): boolean {
  const n = canonicalOfficialUid(uid);
  return n !== null && n >= 1 && n <= 50;
}

export function officialHelpText(): string {
  return [
    'Comandos do chat oficial (ADM/dono):',
    '/bem-vindos — abre Bem-vindo ao Fallou (101)',
    '/jogos — abre Sala de Jogos (102)',
    '/suporte — abre Suporte Fallou (103)',
    '/fbemvindos — fecha Bem-vindo ao Fallou',
    '/fjogos — fecha Sala de Jogos',
    '/fsuporte — fecha Suporte Fallou',
    '/help — mostra esta lista',
    '/pn — abre o painel de administração',
    '/clear — limpa o canal oficial (só UID 1)',
    'Donos da sala oficial: UID 1, 2 e 3 (cadeira do dono, moderação, abrir/fechar e configurar).',
    'UID 1 intocável; UID 2/3 não agem um no outro.',
    'Sala fechada não aparece na Festa nem é entrável para os demais.',
  ].join('\n');
}

// ── Dados do servidor (official_rooms_list, migração 101) ───────────

export interface OfficialStaffMember {
  uid: number;
  role: string;
  display_name: string;
}

export interface OfficialSlot {
  id: string;
  weekday: number; // 0=domingo … 6=sábado (America/Sao_Paulo)
  starts_at: string;
  ends_at: string; // "24:00" = meia-noite
  label: string;
  is_active: boolean;
  staff: OfficialStaffMember[];
}

export interface ServerOfficialRoom {
  slug: string;
  kind: OfficialRoomKind;
  code: string;
  title: string;
  description: string;
  timezone: string;
  room_id: string | null;
  room_code: string | null;
  seat_count: number;
  is_public: boolean;
  has_password: boolean;
  /** Atendimento aberto agora (servidor, SP). */
  service_open: boolean;
  /** Sala aberta pelo comando no chat oficial. Fechada = invisível. */
  is_open: boolean;
  /** Config dos donos no servidor (quando a lista trouxer). */
  stage_invite_only?: boolean | null;
  stageInviteOnly?: boolean | null;
  seat_theme?: string | null;
  description_version?: number | null;
  seatTheme?: string | null;
  slots: OfficialSlot[];
}

/** RoomInfo p/ entrar pelo mesmo caminho das outras salas. */
export function officialRoomInfo(
  server: ServerOfficialRoom,
  participants?: number,
): RoomInfo {
  const catalog = officialCatalog(server.kind);
  return {
    code: server.code,
    name: server.title || catalog.name,
    topic: catalog.topic,
    color: catalog.color,
    isPrivate: false,
    hasPassword: false,
    seatCount: OFFICIAL_SEAT_COUNT,
    stageInviteOnly: typeof server.stage_invite_only === 'boolean'
      ? server.stage_invite_only
      : typeof server.stageInviteOnly === 'boolean'
        ? server.stageInviteOnly
        : undefined,
    seatTheme: server.seat_theme ?? server.seatTheme ?? undefined,
    officialSlug: server.slug || catalog.slug,
    hostName: 'Fallou Oficial',
    hostUid: undefined,
    createdAt: 0,
    participants,
    language: 'pt-BR',
    vibe: 'Descontraída',
    dbId: server.room_id ?? undefined,
    announcement: (server.description || catalog.announcement).slice(0, 500),
    welcomeMessage: catalog.welcomeMessage,
    tags: ['Oficial'],
    officialKind: server.kind,
    officialIsOpen: server.is_open === true,
  };
}

// ── Hierarquia ───────────────────────────────────────────────────────

export function canonicalOfficialUid(
  uid: string | number | undefined | null,
): number | null {
  if (uid === undefined || uid === null) return null;
  const s = String(uid);
  if (!/^[1-9]\d*$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

export function officialRoleLabel(
  uid: string | number | undefined | null,
): string | null {
  const n = canonicalOfficialUid(uid);
  if (n === null) return null;
  if (n === 1) return 'Oficial';
  if (n >= 2 && n <= 3) return 'Super Admin';
  if (n >= 4 && n <= 10) return 'Admin';
  if (n >= 11 && n <= 50) return 'Moderador';
  return null;
}

/** Configura horário/escala: UID 1–3 (servidor reconfere). */
export function canConfigureOfficialRooms(
  uid: string | number | undefined | null,
): boolean {
  return isOfficialRoomOwner(uid);
}

/** Atende ticket: staff UID 1–50 (servidor esconde caso do acusado). */
export function canAttendSupport(uid: string | number | undefined | null): boolean {
  const n = canonicalOfficialUid(uid);
  return n !== null && n >= 1 && n <= 50;
}

/** UID 2/3 não edita/desativa/apaga horário com UID 1 escalado. */
export function canTouchOfficialSlot(
  actorUid: string | number | undefined | null,
  slot: Pick<OfficialSlot, 'staff'>,
): boolean {
  const actor = canonicalOfficialUid(actorUid);
  if (!canConfigureOfficialRooms(actor)) return false;
  if (actor === 1) return true;
  // Horário com outro dono (UID 1 ou o outro UID 2/3) não é mexido:
  // editar/desativar/apagar afetaria o outro dono.
  return !slot.staff.some((s) => s.uid !== actor && isOfficialRoomOwner(s.uid));
}

/** Escalar/desescalar/atribuir: UID 2/3 só a si ou staff 4–50. */
export function canAssignOfficialStaff(
  actorUid: string | number | undefined | null,
  targetUid: string | number | undefined | null,
): boolean {
  const actor = canonicalOfficialUid(actorUid);
  const target = canonicalOfficialUid(targetUid);
  if (!canConfigureOfficialRooms(actor) || target === null || target > 50) return false;
  if (actor === 1 || actor === target) return true;
  return !isOfficialRoomOwner(target);
}

// ── Horários (America/Sao_Paulo) ─────────────────────────────────────

const DAY_LABELS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
export const WEEKDAY_LABELS = [
  'Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado',
] as const;

export function parseHm(value: string): number | null {
  if (value === '24:00') return 24 * 60;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value ?? '');
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** "24:00" (servidor) vira "00:00" na tela. */
export function displayHm(value: string): string {
  return value === '24:00' ? '00:00' : value;
}

export function formatDays(days: readonly number[]): string {
  const sorted = [...new Set(days)].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
  if (sorted.length === 7) return 'todos os dias';
  if (sorted.join(',') === '1,2,3,4,5') return 'seg a sex';
  if (sorted.join(',') === '1,2,3,4,5,6') return 'seg a sáb';
  return sorted.map((d) => DAY_LABELS[d]).join(', ');
}

export interface OfficialShiftGroup {
  label: string;
  days: number[];
  startsAt: string;
  endsAt: string;
  staff: OfficialStaffMember[];
  slotIds: string[];
}

/** Agrupa slots por dia em turnos legíveis (mesmo horário/escala). */
export function groupOfficialSlots(slots: readonly OfficialSlot[]): OfficialShiftGroup[] {
  const groups = new Map<string, OfficialShiftGroup>();
  for (const slot of slots) {
    const staffKey = slot.staff.map((s) => s.uid).join(',');
    const key = `${slot.label}|${slot.starts_at}|${slot.ends_at}|${staffKey}`;
    const group = groups.get(key) ?? {
      label: slot.label || 'Atendimento',
      days: [], startsAt: slot.starts_at, endsAt: slot.ends_at,
      staff: slot.staff, slotIds: [],
    };
    group.days.push(slot.weekday);
    group.slotIds.push(slot.id);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function formatShiftGroup(group: OfficialShiftGroup): string {
  return `${formatDays(group.days)} · ${displayHm(group.startsAt)} às ${displayHm(group.endsAt)}`;
}

export function saoPauloNow(now: Date): { day: number; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: OFFICIAL_TIMEZONE,
    weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  const hour = Number(get('hour')) % 24;
  return { day: day < 0 ? now.getDay() : day, minutes: hour * 60 + Number(get('minute')) };
}

export function currentOfficialSlot(
  slots: readonly OfficialSlot[],
  now: Date,
): OfficialSlot | null {
  const { day, minutes } = saoPauloNow(now);
  return slots.find((slot) => {
    const start = parseHm(slot.starts_at);
    const end = parseHm(slot.ends_at);
    return slot.weekday === day && start !== null && end !== null
      && minutes >= start && minutes < end;
  }) ?? null;
}

export interface OfficialServiceStatus {
  open: boolean;
  label: string;
  detail: string;
}

export function serviceStatus(
  room: Pick<ServerOfficialRoom, 'slots'>,
  now: Date = new Date(),
): OfficialServiceStatus {
  const slot = currentOfficialSlot(room.slots, now);
  if (slot) {
    const staff = slot.staff
      .map((s) => `UID ${s.uid} (${officialRoleLabel(s.uid) ?? 'staff'})`)
      .join(', ');
    return {
      open: true,
      label: `Atendimento aberto até ${displayHm(slot.ends_at)}`,
      detail: staff ? `Plantão: ${staff}` : 'Plantão a confirmar na escala',
    };
  }
  const groups = groupOfficialSlots(room.slots);
  return {
    open: false,
    label: 'Atendimento fechado agora',
    detail: groups[0]
      ? `Atendimento: ${formatShiftGroup(groups[0])}`
      : 'Atendimento a confirmar na escala',
  };
}

// ── Anti-imitação (espelho do servidor, p/ aviso imediato) ──────────

const HOMOGLYPHS: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y', к: 'k',
  м: 'm', і: 'i', ѕ: 's', ј: 'j', һ: 'h',
  '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's',
};

export function normalizeOfficialName(name: string): string {
  return (name ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split('').map((ch) => HOMOGLYPHS[ch] ?? ch).join('')
    .replace(/[^a-z0-9]/g, '');
}

export function isReservedOfficialName(name: string): boolean {
  const n = normalizeOfficialName(name);
  return [
    'bemvindoaofallou', 'saladejogos', 'suportefallou', 'tiresuasduvidas',
    'tiresuasduvidasdenuncias', 'fallouoficial', 'oficialfallou', 'suporteoficial',
  ].includes(n)
    || n.includes('fallouoficial')
    || n.includes('suportefallou')
    || n.includes('bemvindoaofallou')
    || (n.includes('fallou') && n.includes('suporte'));
}

// ── Ticket de suporte (validação; servidor é a autoridade) ──────────

export type SupportTicketKind = 'duvida' | 'denuncia';

export interface SupportTicketInput {
  kind: SupportTicketKind;
  subject: string;
  details: string;
  targetUid?: string;
}

export function validateSupportTicket(
  input: SupportTicketInput,
  authorUid: string,
): string[] {
  const errors: string[] = [];
  if (input.kind !== 'duvida' && input.kind !== 'denuncia') {
    errors.push('Escolha se é dúvida ou denúncia.');
  }
  const subject = (input.subject ?? '').trim();
  if (subject.length < 3) errors.push('Escreva um assunto curto (pelo menos 3 letras).');
  if (subject.length > 120) errors.push('Assunto muito longo (máximo 120 letras).');
  const details = (input.details ?? '').trim();
  if (details.length < 10) errors.push('Descreva com um pouco mais de detalhe (pelo menos 10 letras).');
  if (details.length > 4000) errors.push('Descrição muito longa (máximo 4000 letras).');
  if (input.kind === 'denuncia') {
    const target = canonicalOfficialUid((input.targetUid ?? '').trim());
    if (target === null) {
      errors.push('Informe o UID numérico de quem você está denunciando.');
    } else if (String(target) === String(canonicalOfficialUid(authorUid))) {
      errors.push('Você não pode denunciar a si mesmo.');
    }
  }
  return errors;
}

export const TICKET_STATUS_LABELS: Record<string, string> = {
  aberto: 'Pendente',
  em_atendimento: 'Em atendimento',
  aguardando_usuario: 'Aguardando você',
  resolvido: 'Resolvido',
  fechado: 'Fechado',
};

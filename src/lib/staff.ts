/** Hierarquia visual da staff — TAG + medalha por cargo (só visual: não muda
 *  quem tem acesso ao painel de Moderação, que continua só para admin UID 1–50).
 *  Admin = UID 1–50. O Gabriel é UID 1 = Oficial (TAG própria, diferente da
 *  TAG "Dono" de quem é dono da sala, para não confundir). */

/** Cargos da staff, por UID. */
export type StaffRole = 'oficial' | 'dono' | 'superadmin' | 'admin' | 'moderador' | 'staff';

/** UID do dono do app (Gabriel) — a conta mais privilegiada. */
export const OWNER_UID = '1';

/** Explicação curta mostrada quando uma ação é barrada pela imunidade. */
export const OWNER_IMMUNITY_NOTICE =
  'O dono do app (UID 1) não pode ser silenciado, removido do palco, expulso nem bloqueado.';

/**
 * Imunidade do UID 1 (pedido do Gabriel): ninguém — dono da sala, host,
 * moderador, admin ou usuário comum — pode silenciar o microfone dele,
 * removê-lo do palco/cadeira, expulsá-lo da sala, bloqueá-lo ou baní-lo.
 * A regra é aplicada em camadas: interface (botões somem/desativam),
 * envio (SDK e motores não mandam a ordem), recebimento (o cliente do
 * UID 1 ignora ordem de mute/kick/remover de qualquer um) e banco
 * (migração 023). O UID 1 continua podendo fazer tudo nos outros, e sai
 * da sala / desce do palco quando quiser (ação própria nunca é barrada).
 */
export function isAppOwner(uid: string | number | undefined | null): boolean {
  return uid !== undefined && uid !== null && String(uid) === OWNER_UID;
}


/** UID canônico: só dígitos, sem zero à esquerda, sem notação (check-up 2026-12-16). */
export function canonicalUid(uid: string | number | undefined | null): number | null {
  if (uid === undefined || uid === null) return null;
  const s = String(uid);
  if (!/^[1-9]\d*$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

/** Nível base do painel /pn pelo UID (antes de conferir revogação). */
export type AdminPanelAccess = 'full' | 'limited';

export function baseAdminPanelAccess(
  uid: string | number | undefined | null,
): AdminPanelAccess | null {
  const n = canonicalUid(uid);
  if (n === null) return null;
  if (n >= 1 && n <= 3) return 'full';
  if (n >= 4 && n <= 50) return 'limited';
  return null;
}

/**
 * Quem pode tirar/devolver o painel de quem (Gabriel, 2026-12-12):
 * - só painel completo (UID 1–3) mexe nisso;
 * - UID 2/3 só mexem em UID 4–50;
 * - só o UID 1 mexe no painel do UID 2 e do UID 3;
 * - ninguém tira/devolve o próprio painel;
 * - o painel do UID 1 NUNCA pode ser retirado (nem aparece a opção).
 */
export function canManageAdminPanel(
  actorUid: string | number | undefined | null,
  targetUid: string | number | undefined | null,
): boolean {
  const actor = canonicalUid(actorUid);
  const target = canonicalUid(targetUid);
  if (actor === null || target === null) return false;
  if (target === 1 || target < 2 || target > 50) return false;
  if (actor === target) return false;
  if (actor === 1) return true;
  if (actor === 2 || actor === 3) return target >= 4;
  return false;
}

/** TAG que o UID 1 escolhe exibir (só ele tem o seletor): 'none' esconde a TAG. */
export type DisplayTagId = 'oficial' | 'admin' | 'staff' | 'moderador' | 'none';

/** Opções do seletor de TAG do UID 1 (no próprio perfil, tocando na TAG/medalha). */
export const DISPLAY_TAG_OPTIONS: { id: DisplayTagId | 'auto'; label: string }[] = [
  { id: 'auto', label: 'Automática' },
  { id: 'oficial', label: 'Oficial' },
  { id: 'admin', label: 'Admin' },
  { id: 'staff', label: 'Staff' },
  { id: 'moderador', label: 'Moderador' },
  { id: 'none', label: 'Nenhuma' },
];

export interface StaffRoleInfo {
  role: StaffRole;
  /** Texto da TAG. */
  label: string;
  /** Classe CSS da TAG no chat (cor + animação). */
  tagClass: string;
  /** Ícone SVG da medalha (nada de emoji). */
  medal: 'crown' | 'star' | 'shield' | 'medal';
}

const ROLES: Record<StaffRole, StaffRoleInfo> = {
  oficial: { role: 'oficial', label: 'Oficial', tagClass: 'chat-tag-dono', medal: 'crown' },
  dono: { role: 'dono', label: 'Dono', tagClass: 'chat-tag-dono', medal: 'crown' },
  superadmin: { role: 'superadmin', label: 'Super Admin', tagClass: 'chat-tag', medal: 'star' },
  admin: { role: 'admin', label: 'Admin', tagClass: 'chat-tag-admin', medal: 'shield' },
  moderador: { role: 'moderador', label: 'Moderador', tagClass: 'chat-tag-moderador', medal: 'medal' },
  staff: { role: 'staff', label: 'Staff', tagClass: 'chat-tag', medal: 'star' },
};

/** Cargo pelo UID: 1 = Oficial, 2–3 = Super Admin, 4–10 = Admin, 11–50 = Moderador. */
export function roleForUid(uid: string | number | undefined | null): StaffRole | null {
  // UID estrito: "1abc", "01" e " 1" não são o UID 1 (parseInt aceitaria).
  if (typeof uid === 'string' && !/^(0|[1-9]\d*)$/.test(uid)) return null;
  const n = typeof uid === 'string' ? Number(uid) : uid;
  if (n === undefined || n === null || !Number.isInteger(n)) return null;
  if (n === 1) return 'oficial';
  if (n >= 2 && n <= 3) return 'superadmin';
  if (n >= 4 && n <= 10) return 'admin';
  if (n >= 11 && n <= 50) return 'moderador';
  return null;
}

/** TAG do chat da sala, por precedência: Oficial (UID 1) > Super Admin (2–3) >
 *  Admin (4–10) > Moderador (11–50) > dono daquela sala (só naquela sala).
 *  Quem não é staff nem dono da sala não tem TAG.
 *  `displayTag` é a TAG que o usuário escolheu exibir (só o UID 1 escolhe):
 *  'none' esconde a TAG (para se passar por usuário comum); qualquer outro
 *  valor mostra aquela TAG; ausente usa o cargo automático. */
export function chatTagFor(
  uid: string | number | undefined | null,
  roomOwnerUid: string | number | undefined | null,
  displayTag?: string | null,
): StaffRoleInfo | null {
  // SEGURANÇA: displayTag só é honrada para o UID 1 (único que tem o
  // seletor). Antes qualquer usuário comum podia gravar/enviar
  // displayTag:'oficial' e aparecer com TAG de dono/Admin/Staff.
  const n = canonicalUid(uid) ?? 0;
  if (n >= 1 && n <= 3) {
    if (displayTag === 'none') return null;
    // Oficial é só do UID 1; UID 2/3 escolhem as demais.
    if (displayTag && displayTag in ROLES && (n === 1 || displayTag !== 'oficial')) return ROLES[displayTag as StaffRole];
  }
  const role = roleForUid(uid);
  if (role) return ROLES[role];
  const u = uid === undefined || uid === null ? null : String(uid);
  const o = roomOwnerUid === undefined || roomOwnerUid === null ? null : String(roomOwnerUid);
  if (u !== null && o !== null && u === o) return ROLES.dono;
  return null;
}

/** TAG da página de perfil: só pelo UID (sem dono de sala). Respeita a TAG escolhida. */
export function profileTagFor(
  uid: string | number | undefined | null,
  displayTag?: string | null,
): StaffRoleInfo | null {
  const n = canonicalUid(uid) ?? 0;
  if (n >= 1 && n <= 3) {
    if (displayTag === 'none') return null;
    if (displayTag && displayTag in ROLES && (n === 1 || displayTag !== 'oficial')) return ROLES[displayTag as StaffRole];
  }
  const role = roleForUid(uid);
  return role ? ROLES[role] : null;
}

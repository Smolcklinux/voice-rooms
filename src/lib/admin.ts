import { claimAdminGrant, listPendingGrants, type BanInfo } from './db';
import { findAccessory } from './accessories';
import { addCrystals, ownAccessory } from './social';
import { roleForUid } from './staff';

/**
 * Painel de administração (/pn) + banimento (migração 020).
 *
 * Hierarquia definida pelo Gabriel em 2026-12-12:
 * - UID 1, 2 e 3: painel COMPLETO de dono (moldura, cristais,
 *   banir/desbanir, trocar ID, remoção de foto e de momentos).
 * - UID 4–50 (Admin/Moderador): painel LIMITADO, só com remoção de
 *   foto e remoção de momentos. Nada além disso.
 * - Usuário comum: /pn não faz nada.
 *
 * A transmissão no canal oficial continua SÓ do UID 1 (pedido original
 * dele): UID 2–50 têm o campo no canal oficial apenas para digitar /pn.
 */
export type AdminPanelAccess = 'full' | 'limited';

export function adminPanelAccess(uid: string): AdminPanelAccess | null {
  const n = Number(uid);
  if (!Number.isInteger(n)) return null;
  if (n >= 1 && n <= 3) return 'full';
  if (n >= 4 && n <= 50) return 'limited';
  return null;
}

export function canUseAdminPanel(uid: string): boolean {
  return adminPanelAccess(uid) !== null;
}

/** Só o UID 1 transmite como Fallou Oficial no canal oficial. */
export function canBroadcastOfficial(uid: string): boolean {
  return String(uid) === '1';
}

/** Cargo administrativo pelo UID (mesma hierarquia das TAGs). */
export function adminRoleLabel(uid: string | number): string | null {
  switch (roleForUid(uid)) {
    case 'oficial':
      return 'Oficial';
    case 'superadmin':
      return 'Super Admin';
    case 'admin':
      return 'Admin';
    case 'moderador':
      return 'Moderador';
    default:
      return null;
  }
}

/* ---------------- suporte (tela de banido) ----------------
 * PREENCHER ANTES DE PUBLICAR: o Gabriel precisa passar o número de
 * WhatsApp do suporte e confirmar o e-mail. Enquanto estiver vazio, a
 * tela de banido mostra os botões desativados com o aviso de que o
 * contato ainda não foi configurado — nenhum número é inventado.
 * Formato do WhatsApp: só dígitos com DDI+DDD (ex.: '5511999999999'). */
export const SUPPORT_WHATSAPP = '';
export const SUPPORT_EMAIL = '';

/* ---------------- identificação da empresa (CDC/LGPD) ----------------
 * [PREENCHER] ANTES DE LANÇAR AO PÚBLICO/COBRAR: o CDC (art. 31) e o
 * Decreto do e-commerce (7.962/2013, art. 2º) exigem nome empresarial,
 * CNPJ, endereço e contato visíveis; a LGPD (art. 41) pede o contato
 * do encarregado de dados (DPO). Nada aqui é inventado: enquanto
 * estiver vazio, a tela "Privacidade e seus dados" mostra
 * "[PREENCHER]" no lugar. Preencher num lugar só: aqui. */
export const COMPANY_LEGAL_NAME = ''; // [PREENCHER] razão social ou nome do MEI
export const COMPANY_CNPJ = ''; // [PREENCHER] CNPJ
export const COMPANY_ADDRESS = ''; // [PREENCHER] endereço completo
export const DPO_NAME = ''; // [PREENCHER] nome do encarregado de dados
export const DPO_EMAIL = ''; // [PREENCHER] e-mail do encarregado/privacidade

/** Data e hora do banimento no formato da tela de banido (pt-BR). */
export function formatBanDateTime(at: number): string {
  const d = new Date(at);
  const date = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const time = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return `${date} às ${time}`;
}

/** Só a data (dd/mm/aaaa) — usada no "até" da duração da suspensão. */
export function formatBanDate(at: number): string {
  return new Date(at).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

/**
 * Duração total da suspensão em dias, derivada de banned_at/banned_until
 * (o painel grava until = at + dias exatos). null = permanente.
 */
export function banDurationDays(ban: BanInfo): number | null {
  if (ban.bannedUntil == null) return null;
  return Math.max(1, Math.round((ban.bannedUntil - ban.bannedAt) / 86_400_000));
}

/** Selo do topo da tela de banido: "Suspensão 7 Dias" / "Banimento Permanente". */
export function banBadgeLabel(ban: BanInfo): string {
  const days = banDurationDays(ban);
  if (days == null) return 'Banimento Permanente';
  return days === 1 ? 'Suspensão 1 Dia' : `Suspensão ${days} Dias`;
}

/** Linha "Duração" do cartão: "7 dias (até 19/12/2026)" / "Permanente". */
export function banDurationLabel(ban: BanInfo): string {
  const days = banDurationDays(ban);
  if (days == null || ban.bannedUntil == null) return 'Permanente';
  const unit = days === 1 ? 'dia' : 'dias';
  return `${days} ${unit} (até ${formatBanDate(ban.bannedUntil)})`;
}

/**
 * Resgata as entregas pendentes do painel /pn (moldura/cristais).
 * Posse e saldo são locais, então a entrega só entra neste aparelho:
 * primeiro marca o resgate na nuvem com UPDATE condicional (só um
 * aparelho consegue marcar — sem duplicar), depois aplica localmente.
 * Devolve a descrição do que foi resgatado (para o aviso na tela).
 *
 * Limite honesto: se o app fechar entre marcar o resgate e aplicar
 * (janela de milissegundos), a entrega se perde em vez de duplicar —
 * escolha deliberada: duplicar cristais/moldura seria pior.
 */
export async function redeemPendingGrants(uid: string): Promise<string[]> {
  const pending = await listPendingGrants(uid);
  const received: string[] = [];
  for (const grant of pending) {
    const claimed = await claimAdminGrant(grant.id);
    if (!claimed) continue; // outro aparelho resgatou primeiro
    if (grant.kind === 'crystals') {
      const amount = Math.max(0, Math.floor(grant.amount ?? 0));
      if (amount > 0) {
        addCrystals(amount);
        received.push(`${amount} cristais`);
      }
    } else if (grant.itemId) {
      const item = findAccessory('frame', grant.itemId);
      const expiresAt =
        grant.durationDays != null ? Date.now() + grant.durationDays * 86_400_000 : undefined;
      ownAccessory('frame', grant.itemId, expiresAt);
      received.push(
        item
          ? `${item.name}${grant.durationDays != null ? ` (${grant.durationDays} dias)` : ' (permanente)'}`
          : 'uma moldura',
      );
    }
  }
  return received;
}

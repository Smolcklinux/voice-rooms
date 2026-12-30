import { useCallback, useEffect, useState } from 'react';
import {
  claimAdminGrant,
  getAdminPanelState,
  listPendingGrants,
  resolveAdminPanelAccess,
  type BanInfo,
} from './db';
import { findAccessory } from './accessories';
import { addCrystals, ownAccessory } from './social';
import { MAX_WALLET_BALANCE } from './economy';
import { creditProvenSource, recordProvenOwnedItem } from './walletServer';
import { baseAdminPanelAccess, canonicalUid, isAppOwner, roleForUid, type AdminPanelAccess } from './staff';
import { panelGrantExpiresAt } from './baixosLogic';

export { panelGrantExpiresAt } from './baixosLogic';

/**
 * Painel de administração (/pn) + banimento (migração 020).
 *
 * Hierarquia definida pelo Gabriel em 2026-12-12:
 * - UID 1, 2 e 3: painel COMPLETO de dono (moldura, cristais,
 *   banir/desbanir, trocar ID, remoção de foto e de momentos).
 * - UID 4–50 (Admin/Moderador): painel LIMITADO, só com remoção de
 *   foto e remoção de momentos. Nada além disso.
 * - Usuário comum: /pn não faz nada.
 * - ADM com painel retirado (migração 024): /pn não abre nada e as
 *   ações de staff param; conta, UID e TAG continuam os mesmos. O
 *   painel do UID 1 nunca pode ser retirado, e ban no UID 1 é
 *   extremamente proibido (travas no cliente e no banco).
 *
 * Transmitir COMO Fallou Oficial é SÓ do UID 1 (check-up 2026-12-16,
 * A2): UID 2–3 podem anunciar no canal assinando com cargo e nome
 * ("[Super Admin] Nome: ..."), nunca como Fallou Oficial; UID 4–50
 * têm o campo no canal oficial apenas para digitar /pn.
 */
export type { AdminPanelAccess };

/**
 * Nível BASE do painel pelo UID, sem conferir revogação. Não use para
 * liberar ação: quem libera é resolveAdminPanelAccess/useAdminPanelAccess
 * (conferem panel_revoked_* na nuvem; UID 1 sempre completo).
 */
export function adminPanelAccess(uid: string): AdminPanelAccess | null {
  return baseAdminPanelAccess(uid);
}

export { resolveAdminPanelAccess };

export interface AdminPanelAccessState {
  access: AdminPanelAccess | null;
  /** true enquanto a primeira conferência na nuvem não voltou (UID 2–50). */
  checking: boolean;
  /** true = painel retirado confirmado na nuvem. */
  revoked: boolean;
  refresh: () => Promise<AdminPanelAccess | null>;
}

/**
 * Acesso ao painel conferido na nuvem (migração 024): abre só se o
 * painel estiver ativo; reconfere a cada minuto e ao voltar para a aba
 * — se tirarem o painel com ele aberto, fecha sozinho. UID 1 é completo
 * na hora, sem depender de rede (o painel dele nunca é retirado).
 * Sem confirmação (offline/sem a migração), UID 2–50 fica sem painel.
 */
export function useAdminPanelAccess(uid: string, enabled = true): AdminPanelAccessState {
  const base = baseAdminPanelAccess(uid);
  const [access, setAccess] = useState<AdminPanelAccess | null>(() =>
    isAppOwner(uid) ? 'full' : null,
  );
  const [checking, setChecking] = useState(() => enabled && !!base && !isAppOwner(uid));
  const [revoked, setRevoked] = useState(false);

  const refresh = useCallback(async (): Promise<AdminPanelAccess | null> => {
    if (isAppOwner(uid)) {
      setAccess('full');
      setChecking(false);
      setRevoked(false);
      return 'full';
    }
    if (!baseAdminPanelAccess(uid)) {
      setAccess(null);
      setChecking(false);
      setRevoked(false);
      return null;
    }
    const [next, state] = await Promise.all([
      resolveAdminPanelAccess(uid),
      getAdminPanelState(uid),
    ]);
    setAccess(next);
    setRevoked(state.known && state.revoked);
    setChecking(false);
    return next;
  }, [uid]);

  useEffect(() => {
    if (!enabled) {
      setChecking(false);
      return;
    }
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 60_000);
    const onVisible = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, refresh]);

  return { access: enabled ? access : null, checking, revoked, refresh };
}

/**
 * Só o UID 1 transmite COMO Fallou Oficial no canal oficial
 * (check-up 2026-12-16, A2). UID 2–3 não entram aqui: o anúncio deles
 * vai assinado com cargo e nome, sem a identidade oficial — quem
 * decide esse caminho é a tela (Mensagem), conferindo o painel.
 * UID não canônico ("01", "1e1") não é o UID 1.
 */
export function canBroadcastOfficial(uid: string): boolean {
  return canonicalUid(uid) === 1;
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
 * estiver vazio, a tela "Privacidade e seus dados" simplesmente não
 * mostra a linha (sem "[PREENCHER]" para o usuário). Preencher num
 * lugar só: aqui. */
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
export interface RedeemedGrants {
  /** Descrição do que entrou (para o aviso na tela). */
  labels: string[];
  /** Total de cristais creditados neste resgate (para a celebração). */
  crystals: number;
  /**
   * Cristais creditados NO SERVIDOR neste resgate: já têm lançamento
   * no extrato, então quem celebra é a detecção pelo extrato
   * (panelReward) — celebrar aqui também duplicaria a festa.
   */
  serverCrystals: number;
  /** Cristais creditados só neste aparelho (fallback sem servidor). */
  localCrystals: number;
}

export async function redeemPendingGrants(uid: string): Promise<RedeemedGrants> {
  const pending = await listPendingGrants(uid);
  const received: string[] = [];
  let crystals = 0;
  let serverCrystals = 0;
  let localCrystals = 0;
  for (const grant of pending) {
    if (grant.kind === 'crystals') {
      // Carteira no servidor (054): a RPC consome a entrega e credita
      // uma vez só. 'failed' não marca nada e tenta no próximo ciclo.
      const credit = await creditProvenSource(uid, 'panel_grant', grant.id);
      if (credit.status === 'server') {
        if (credit.credited > 0) {
          crystals += credit.credited;
          serverCrystals += credit.credited;
          received.push(`${credit.credited.toLocaleString('pt-BR')} cristais`);
        }
        continue;
      }
      if (credit.status === 'failed') continue;
      // 'local': sem a 054, fluxo antigo abaixo.
    }
    const claimed = await claimAdminGrant(grant.id);
    if (!claimed) continue; // outro aparelho resgatou primeiro
    if (grant.kind === 'crystals') {
      // Valor fora do teto da carteira ou não-inteiro não credita nem
      // anuncia sucesso (a entrega já foi marcada resgatada acima).
      const amount = grant.amount ?? 0;
      if (Number.isInteger(amount) && amount > 0 && amount <= MAX_WALLET_BALANCE) {
        const credited = addCrystals(amount);
        if (credited > 0) {
          crystals += credited;
          localCrystals += credited;
          received.push(`${credited.toLocaleString('pt-BR')} cristais`);
        }
      }
    } else if (grant.itemId) {
      const item = findAccessory('frame', grant.itemId);
      // Constelações únicas do Pet enviadas pelo painel entram
      // (Gabriel, 2026-12-16), inclusive a de outro pet.
      if (!item) continue;
      // Prazo inválido nunca vira permanente: sem prazo só é permanente
      // quando a entrega veio sem duração (null), dito explicitamente.
      const days = grant.durationDays;
      if (days != null && (!Number.isInteger(days) || days <= 0)) continue;
      const expiresAt = panelGrantExpiresAt(grant);
      if (expiresAt != null && expiresAt <= Date.now()) {
        received.push(`${item.name} (prazo já tinha vencido antes do resgate)`);
        continue;
      }
      const applied =
        expiresAt != null
          ? ownAccessory('frame', grant.itemId, { expiresAt })
          : ownAccessory('frame', grant.itemId, { permanent: true });
      if (!applied) continue;
      // Prova de entrega do painel (A3): sem ela, o merge com o
      // servidor apagava a moldura da mochila e desequipa quem
      // vestia, porque a posse do painel não tem linha em
      // owned_items ainda.
      recordProvenOwnedItem(
        uid,
        {
          kind: 'frame',
          itemId: grant.itemId,
          expiresAt,
          permanent: expiresAt == null,
        },
        'panel_grant',
        grant.id,
      );
      const leftDays = expiresAt != null ? Math.max(1, Math.ceil((expiresAt - Date.now()) / 86_400_000)) : null;
      received.push(`${item.name}${leftDays != null ? ` (${leftDays} ${leftDays === 1 ? 'dia restante' : 'dias restantes'})` : ' (permanente)'}`);
    }
  }
  return { labels: received, crystals, serverCrystals, localCrystals };
}

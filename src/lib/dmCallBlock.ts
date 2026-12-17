import { isAppOwner } from './staff';
import { blockUser, unblockUser, isBlocked, type Contact } from './social';
import { submitReport, type ReportReason } from './reports';

/**
 * Bloquear/denunciar da DM (combinado A, 2026-12-17).
 * Fallou não tem chamadas 1 a 1 (Gabriel, 2026-12-17): aqui só
 * vivem as regras de segurança da conversa privada — bloqueio
 * local+nuvem com imunidade do UID 1 e denúncia na fila do painel.
 */

export interface DmPeer {
  uid: string;
  name: string;
  color: string;
  avatarUrl?: string;
}

/* ---------------- regras de bloqueio / denúncia ---------------- */

export type DmBlockRefusal = 'self' | 'owner';

export interface DmBlockEligibility {
  allowed: boolean;
  refusal?: DmBlockRefusal;
}

/**
 * Quem pode ser bloqueado a partir da DM. UID 1 nunca: imunidade do
 * dono da plataforma (social.blockUser também ignora, e isBlocked
 * devolve false para ele — aqui a regra aparece para a tela poder
 * explicar em vez de mostrar um botão que não faz nada).
 */
export function dmBlockEligibility(myUid: string, peerUid: string): DmBlockEligibility {
  if (!peerUid || peerUid === myUid) return { allowed: false, refusal: 'self' };
  if (isAppOwner(peerUid)) return { allowed: false, refusal: 'owner' };
  return { allowed: true };
}

export interface DmReportEligibility {
  allowed: boolean;
  /** Denúncia contra o UID 1 entra na fila, sem punição automática. */
  ownerTarget: boolean;
}

/**
 * Denunciar é permitido contra qualquer pessoa (menos si mesmo),
 * inclusive o UID 1: a denúncia vai para a fila do painel como as
 * outras, mas nenhuma punição automática nasce dela contra o dono
 * da plataforma — imunidade vale para punição, não para registro.
 */
export function dmReportEligibility(myUid: string, peerUid: string): DmReportEligibility {
  return {
    allowed: !!peerUid && peerUid !== myUid,
    ownerTarget: isAppOwner(peerUid),
  };
}

export function isDmPeerBlocked(peerUid: string): boolean {
  return isBlocked(peerUid);
}

/** Bloqueia a pessoa da DM (local + nuvem, via social.blockUser). */
export async function blockDmPeer(peer: DmPeer, myUid: string): Promise<boolean> {
  if (!dmBlockEligibility(myUid, peer.uid).allowed) return false;
  const contact: Contact = {
    uid: peer.uid,
    name: peer.name,
    color: peer.color,
    avatarUrl: peer.avatarUrl,
  };
  await blockUser(contact, myUid);
  return isBlocked(peer.uid);
}

/** Desbloqueia a pessoa da DM (local + nuvem). */
export async function unblockDmPeer(peerUid: string, myUid: string): Promise<boolean> {
  await unblockUser(peerUid, myUid);
  return !isBlocked(peerUid);
}

/**
 * Denúncia a partir da DM. Devolve o mesmo contrato de
 * reports.submitReport: synced=false é denúncia guardada só neste
 * aparelho (a tela avisa), duplicate é a igual das últimas 24 h.
 */
export async function submitDmReport(input: {
  myUid: string;
  peer: DmPeer;
  reason: ReportReason;
  details: string;
}): Promise<{ synced: boolean; duplicate: boolean; ownerTarget: boolean }> {
  const eligibility = dmReportEligibility(input.myUid, input.peer.uid);
  if (!eligibility.allowed) return { synced: false, duplicate: false, ownerTarget: false };
  const { synced, duplicate } = await submitReport({
    reporterUid: input.myUid,
    targetUid: input.peer.uid,
    targetType: 'user',
    targetName: input.peer.name,
    reason: input.reason,
    details: input.details,
  });
  return { synced, duplicate: !!duplicate, ownerTarget: eligibility.ownerTarget };
}

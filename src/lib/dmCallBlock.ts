import { getSupabase } from './supabase';
import { fetchWithTimeout } from './withTimeout';
import { isAppOwner } from './staff';
import { blockUser, unblockUser, isBlocked, type Contact } from './social';
import { submitReport, type ReportReason } from './reports';

/**
 * Chamada 1 a 1 + bloquear/denunciar da DM (combinado A, 2026-12-17).
 *
 * Nada aqui reinventa infraestrutura: a chamada continua sendo a do
 * lib/call.ts (PeerJS + CallOverlay do App), o bloqueio é o do
 * lib/social.ts (local + nuvem, imunidade do UID 1 já dentro) e a
 * denúncia é a do lib/reports.ts (fila do painel). Este módulo só
 * junta as regras da conversa privada num lugar só e fecha a brecha
 * que faltava: o microfone do palco fechado TAMBÉM no servidor.
 *
 * Palco durante a chamada 1 a 1, em duas camadas:
 * 1. Cliente (já existia, B9/V15): RoomView registra o fechamento do
 *    mic da sala em call.ts; ligar/aceitar fecha antes de abrir a
 *    conversa e ele nunca reabre sozinho.
 * 2. Servidor (novo aqui): POST /api/livekit-token action
 *    'stage-revoke' com alvo = eu mesmo. O servidor aceita auto-
 *    revogação (self dispensa ser admin da sala) e tira o
 *    canPublish do participante no LiveKit — cliente modificado não
 *    publica para a sala durante a chamada. Ao encerrar,
 *    'stage-grant' devolve a PERMISSÃO de publicar (o servidor
 *    reconfere cadeira/mute); o microfone em si continua fechado
 *    até a pessoa abrir na mão, como já era.
 *
 * Limite honesto do servidor: dono da sala mantém canPublish mesmo
 * na auto-revogação (keepPublish em api/livekit-token.ts, para o
 * dono nunca perder o próprio palco). Para o dono, quem protege é
 * a camada 1 (mic fechado no cliente). O retorno diz isso em vez
 * de fingir fechamento total: server === 'kept-owner'.
 * Sem LiveKit (fallback PeerJS da sala) não há token para revogar:
 * server === 'failed' e vale só a camada 1. A chamada NÃO é
 * barrada por isso — o vazamento possível é do próprio mic de quem
 * liga, e a camada 1 já o fechou; barrar puniria quem está certo.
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

/* ---------------- palco fechado no servidor ---------------- */

export interface DmStageContext {
  /** Código da sala onde estou agora (null = fora de sala). */
  roomCode: string | null;
  myUid: string;
  /** Estou sentado no palco com permissão de publicar. */
  onStage: boolean;
}

let stageContext: DmStageContext | null = null;

/**
 * A sala aberta registra onde estou (RoomView, ao montar/mudar de
 * cadeira) para a chamada saber se há palco para fechar no
 * servidor. Registrar null ao sair da sala.
 */
export function registerDmStageContext(ctx: DmStageContext | null): void {
  stageContext = ctx;
}

export type DmStageServerState =
  | 'closed' // servidor tirou o canPublish
  | 'kept-owner' // dono da sala: servidor mantém canPublish (limite acima)
  | 'failed' // sem LiveKit/rede/sessão: vale só o mic fechado no cliente
  | 'not-on-stage' // em sala, mas sem palco: nada para fechar
  | 'no-room'; // fora de sala: nada para fechar

export interface DmStageGuardResult {
  /** Mic da sala fechado no cliente (camada 1). */
  clientMicClosed: boolean;
  server: DmStageServerState;
}

interface ActiveGuard {
  roomCode: string;
  myUid: string;
  serverClosed: boolean;
}

let activeGuard: ActiveGuard | null = null;

async function supabaseAccessToken(): Promise<string | undefined> {
  try {
    const sb = getSupabase();
    if (!sb) return undefined;
    const { data } = await sb.auth.getSession();
    return data.session?.access_token ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Pede ao servidor para tirar/devolver meu canPublish na sala.
 * Mesmo endpoint e contrato de voice-sdk/tokens.ts
 * (requestStagePermission), mas lendo o canPublish da resposta —
 * é ele que separa 'closed' de 'kept-owner'. Nunca lança.
 */
async function setStagePublishOnServer(
  roomCode: string,
  myUid: string,
  grant: boolean,
): Promise<{ ok: boolean; canPublish?: boolean }> {
  try {
    const res = await fetchWithTimeout(
      '/api/livekit-token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomCode,
          uid: myUid,
          action: grant ? 'stage-grant' : 'stage-revoke',
          targetUid: Number(myUid),
          accessToken: await supabaseAccessToken(),
        }),
      },
      4000,
    );
    const d = (await res.json().catch(() => null)) as
      | { ok?: boolean; canPublish?: boolean }
      | null;
    return { ok: d?.ok === true, canPublish: d?.canPublish };
  } catch {
    return { ok: false };
  }
}

/**
 * Fecha o palco para a chamada 1 a 1: mic no cliente na hora e
 * canPublish no servidor em seguida. Chamar ANTES de discar
 * (startDmCall já chama) e ao ACEITAR chamada recebida (App).
 */
export async function beginDmCallStageGuard(): Promise<DmStageGuardResult> {
  let clientMicClosed = false;
  try {
    const call = await import('./call');
    clientMicClosed = call.closeStageMicForCall();
  } catch {
    clientMicClosed = false;
  }

  const ctx = stageContext;
  if (!ctx?.roomCode) return { clientMicClosed, server: 'no-room' };
  if (!ctx.onStage) return { clientMicClosed, server: 'not-on-stage' };

  const { ok, canPublish } = await setStagePublishOnServer(ctx.roomCode, ctx.myUid, false);
  if (!ok) return { clientMicClosed, server: 'failed' };
  if (canPublish === true) return { clientMicClosed, server: 'kept-owner' };
  activeGuard = { roomCode: ctx.roomCode, myUid: ctx.myUid, serverClosed: true };
  return { clientMicClosed, server: 'closed' };
}

/**
 * Encerra a guarda ao fim da chamada: devolve a permissão de
 * publicar se foi o servidor que tirou. O microfone continua
 * fechado — reabrir é gesto manual, nunca automático. Se a
 * devolução falhar (desci da cadeira, fui mutado, rede), a pessoa
 * senta de novo / o fluxo normal de palco religa; nada reabre
 * sozinho. Idempotente: chamar sem guarda ativa não faz nada.
 * Se ninguém chamar, o canPublish fica tirado até o próximo
 * stage-grant do fluxo da sala — lado seguro (privacidade), nunca
 * o contrário.
 */
export async function endDmCallStageGuard(): Promise<void> {
  const guard = activeGuard;
  activeGuard = null;
  if (!guard?.serverClosed) return;
  await setStagePublishOnServer(guard.roomCode, guard.myUid, true);
}

/**
 * Liga para a pessoa da DM: fecha o palco (cliente + servidor) e
 * só então disca pela infraestrutura existente (call.requestCall,
 * que também fecha o mic do cliente — fechar duas vezes é inofensivo).
 * Quem chamou recebe o estado do palco para avisar com honestidade
 * se o servidor não confirmou. Pessoa bloqueada não recebe ligação
 * minha pela DM: desbloqueie antes (a tela nem mostra o botão).
 */
export async function startDmCall(
  peer: DmPeer,
  myUid: string,
): Promise<{ started: boolean; guard: DmStageGuardResult }> {
  const guard = await beginDmCallStageGuard();
  if (peer.uid === myUid || isBlocked(peer.uid)) {
    await endDmCallStageGuard();
    return { started: false, guard };
  }
  const call = await import('./call');
  call.requestCall({
    uid: peer.uid,
    name: peer.name,
    color: peer.color,
    avatarUrl: peer.avatarUrl,
  });
  return { started: true, guard };
}

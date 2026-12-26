/**
 * Exclusão completa de conta (LGPD) em DUAS ETAPAS — criador B.
 *
 * Etapa 1 (solicitar): folha no Eu explica o que some e oferece
 *   baixar os dados em JSON antes (exportData.ts).
 * Etapa 2 (confirmar): senha da conta ou código enviado ao e-mail
 *   (conta Google) — a prova é conferida NO SERVIDOR, não aqui:
 *   token fresco não prova nada (refresh emite token novo).
 * Execução: POST /api/delete-account com sessão + prova (o servidor
 *   deriva o ator da sessão, recusa UID 1–50, confere a prova ele
 *   mesmo e chama delete_my_account_v2 da ponte 098, só
 *   service_role — varredura dinâmica de todas as tabelas,
 *   ledger/auditoria anonimizados, UID aposentado, mídia e login
 *   do Auth enfileirados com retry).
 * Só depois do ok do servidor: limpa o local e volta ao login.
 * Qualquer falha antes disso: NADA é apagado, conta continua logada.
 *
 * Sem Supabase configurado (modo local), a conta só existe neste
 * aparelho: a exclusão é a limpeza local completa.
 */
import {
  accountDeletionBlockReason,
  deletionProofOk,
  reauthMethodFor,
  type DeletionProof,
} from './accountDeletion';
import { listAccounts } from './auth';
import { clearEconomyForUid } from './economy';
import { clearInviteLocalData } from './invite';
import { disablePush } from './push';
import { KEYS, removeScopedUserData, store } from './store';
import { getSupabase } from './supabase';

export { accountDeletionBlockReason, reauthMethodFor };

export type DeleteAccountResult =
  | { ok: true; cloud: 'deleted' | 'local-only' }
  | { ok: false; error: string };

/**
 * Chaves locais com dados do usuário. Só são apagadas quando a conta
 * excluída é a única conta local do aparelho: o estado social (carteira,
 * acessórios, DMs...) não é separado por conta, então apagar com outra
 * conta presente destruiria os dados dela. nextUid/usedUids ficam sempre
 * (evita reaproveitar UID já usado neste aparelho).
 */
const LOCAL_USER_DATA_KEYS: string[] = [
  KEYS.legacyProfile,
  KEYS.avatarHistory,
  KEYS.coins,
  KEYS.myRoom,
  KEYS.legacyMyRooms,
  KEYS.localRooms,
  KEYS.roomQuarantine,
  KEYS.roomExtras,
  KEYS.favorites,
  KEYS.roomFollowers,
  KEYS.lockedSeats,
  KEYS.dailyReward,
  KEYS.contacts,
  KEYS.myRegion,
  KEYS.follows,
  KEYS.blocked,
  KEYS.remarks,
  KEYS.reports,
  KEYS.moments,
  KEYS.momentLikes,
  KEYS.tasks,
  KEYS.wallet,
  KEYS.accessories,
  KEYS.dmThreads,
  KEYS.unread,
  KEYS.family,
  KEYS.receivedGifts,
  KEYS.joinedRooms,
  KEYS.roomFx,
  KEYS.notif,
  KEYS.pushSub,
  KEYS.visitors,
  KEYS.feedback,
  KEYS.photoRemovalAck,
  KEYS.lastMethod,
];

/**
 * Apaga os registros desta conta que moram dentro de mapas globais
 * (chave única com entrada por UID): Lucky, saco da sorte, megafone,
 * baú do tesouro, bolsa/popularidade de presentes e família. As outras
 * contas do aparelho ficam intactas.
 */
function wipeUidEntriesInMaps(uid: string): void {
  try {
    for (const key of [
      'fallou.luckyReturn.v1',
      'fallou.luckyBagCredit.v1',
      'fallou.megaphone.v1',
    ]) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const map = JSON.parse(raw) as Record<string, unknown>;
      if (map && typeof map === 'object' && uid in map) {
        delete map[uid];
        localStorage.setItem(key, JSON.stringify(map));
      }
    }
    const treasureRaw = localStorage.getItem('fallou.treasureChest.v1');
    if (treasureRaw) {
      const map = JSON.parse(treasureRaw) as Record<string, unknown>;
      for (const k of Object.keys(map ?? {})) {
        if (k.startsWith(`${uid}:`)) delete map[k];
      }
      localStorage.setItem('fallou.treasureChest.v1', JSON.stringify(map));
    }
    const bagsRaw = localStorage.getItem('fallou.luckyBagPending.v1');
    if (bagsRaw) {
      const list = JSON.parse(bagsRaw) as { uid?: string }[];
      if (Array.isArray(list)) {
        localStorage.setItem(
          'fallou.luckyBagPending.v1',
          JSON.stringify(list.filter((b) => b?.uid !== uid)),
        );
      }
    }
    for (const key of [
      `fallou.giftBag.${uid}`,
      `fallou.giftSentCount.${uid}`,
      `fallou.family.announce:${uid}`,
      `fallou.family.tasks:${uid}`,
      `fallou.family.treasure:${uid}`,
    ]) {
      localStorage.removeItem(key);
    }
  } catch {
    // ignora — a limpeza principal já rodou
  }
}

function wipeLocalAccountData(uid: string): void {
  const remaining = listAccounts().filter((a) => a.uid !== uid);
  store.setJson(KEYS.accounts, remaining);
  store.remove(KEYS.session);
  // Dados locais são por conta (sufixo do UID): apaga os desta conta sem
  // tocar nas outras. Legado sem sufixo só sai se não restar conta.
  removeScopedUserData(uid);
  // Economia (extrato/teto/check-in/gasto), Convide e Ganhe (diário de
  // crédito, código pendente, selo) e mapas por UID também saem.
  clearEconomyForUid(uid);
  clearInviteLocalData(uid);
  wipeUidEntriesInMaps(uid);
  if (remaining.length === 0) {
    for (const key of LOCAL_USER_DATA_KEYS) store.remove(key);
    for (const key of [
      'fallou.myPet',
      'fallou.petAura',
      'fallou.petDisplay',
      'fallou.official.sent.v1',
      'fallou.ledger.v1',
      'fallou.economy.earn.v1',
      'fallou.economy.checkin.v1',
      'fallou.economy.crystalSpend.v1',
      'fallou.invite.creditJournal.v1',
      'fallou.luckyReturn.v1',
      'fallou.luckyBagCredit.v1',
      'fallou.luckyBagPending.v1',
      'fallou.megaphone.v1',
      'fallou.treasureChest.v1',
    ]) {
      try {
        localStorage.removeItem(key);
      } catch {
        // ignora
      }
    }
  }
}

export type ReauthResult =
  | { ok: true; accessToken: string }
  | { ok: false; error: string };

function accountEmail(uid: string): string {
  return (listAccounts().find((a) => a.uid === uid)?.email ?? '')
    .trim()
    .toLowerCase();
}

export function deletionReauthMethod(uid: string) {
  const account = listAccounts().find((a) => a.uid === uid);
  return reauthMethodFor(account?.provider);
}

/** Etapa 2 (Google): envia código de confirmação ao e-mail da conta. */
export async function sendDeletionEmailCode(uid: string): Promise<ReauthResult> {
  const sb = getSupabase();
  const email = accountEmail(uid);
  if (!sb || !email) {
    return { ok: false, error: 'Não encontrei o e-mail desta conta. Fale com o suporte para excluir.' };
  }
  const { error } = await sb.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false },
  });
  if (error) {
    return { ok: false, error: 'Não consegui enviar o código agora. Confira o e-mail e tente de novo.' };
  }
  // accessToken vazio = código enviado, aguardando digitação.
  return { ok: true, accessToken: '' };
}

/**
 * Executa a exclusão mandando a prova da etapa 2 para o SERVIDOR
 * conferir. Sem prova (ou sem nuvem), não executa — exceto modo
 * local sem Supabase, em que a conta só existe neste aparelho.
 */
export async function deleteAccount(
  uid: string,
  proof?: DeletionProof,
): Promise<DeleteAccountResult> {
  const blocked = accountDeletionBlockReason(uid);
  if (blocked) return { ok: false, error: blocked };

  const sb = getSupabase();
  if (!sb) {
    await disablePush(uid).catch(() => undefined);
    wipeLocalAccountData(uid);
    return { ok: true, cloud: 'local-only' };
  }
  if (!deletionProofOk(proof)) {
    return {
      ok: false,
      error: 'Confirme sua identidade (senha ou código no e-mail) para excluir. Sua conta NÃO foi excluída.',
    };
  }
  const { data: sessionData } = await sb.auth.getSession();
  const accessToken = sessionData.session?.access_token ?? '';
  if (!accessToken) {
    return {
      ok: false,
      error: 'Sessão não encontrada. Entre de novo para excluir. Sua conta NÃO foi excluída.',
    };
  }

  let res: Response;
  try {
    res = await fetch('/api/delete-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accessToken,
        expectedUid: Number(uid),
        proof,
      }),
    });
  } catch {
    return {
      ok: false,
      error: 'Não consegui excluir agora. Sua conta NÃO foi excluída. Confira a conexão e tente de novo.',
    };
  }
  const data = (await res.json().catch(() => null)) as {
    ok?: unknown;
    error?: unknown;
  } | null;
  if (!res.ok || !data || data.ok !== true) {
    return {
      ok: false,
      error:
        typeof data?.error === 'string' && data.error
          ? data.error
          : 'O servidor não confirmou a exclusão. Sua conta NÃO foi excluída.',
    };
  }

  await disablePush(uid).catch(() => undefined);
  wipeLocalAccountData(uid);
  // Encerra a sessão local do Auth (o login já foi apagado no servidor).
  await sb.auth.signOut().catch(() => undefined);
  return { ok: true, cloud: 'deleted' };
}

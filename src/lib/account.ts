/**
 * Exclusão de conta (LGPD) — botão "Excluir minha conta" nas
 * configurações da aba Eu.
 *
 * Fluxo:
 * 1. Nuvem: chama a função SQL `delete_my_account(p_uid)` (migração 021),
 *    que apaga de forma atômica o perfil e todos os dados ligados ao UID
 *    (sala, mensagens, DMs, Momento, follows, presentes, tarefas,
 *    bloqueios, denúncias feitas, push, convites, visitas...). A função é
 *    SECURITY DEFINER porque a migração 019 tirou o DELETE direto de
 *    profiles/reports/gifts_log/moments_* — sem reabrir DELETE genérico.
 * 2. Só depois do sucesso na nuvem: limpa os dados locais deste aparelho
 *    e remove a conta local. Quem chama (EuTab) então usa o mesmo
 *    onLogout de "Sair da conta" para voltar à tela de login.
 * 3. Se a nuvem falhar (ex.: migração 021 ainda não aplicada), NADA é
 *    apagado localmente e a conta continua logada — nunca fingir que
 *    excluiu.
 *
 * Sem Supabase configurado (modo local), a conta só existe neste
 * aparelho: a exclusão é a limpeza local completa.
 *
 * Contas administrativas (UID 1–50) não se excluem por aqui: o UID 1 é a
 * conta do dono e a função SQL recusa toda a faixa 1–50, para ninguém
 * apagar a equipe chamando a função direto com a anon key (limitação do
 * modelo atual sem identidade verificável — Fase 2, Supabase Auth).
 */
import { listAccounts } from './auth';
import { disablePush } from './push';
import { KEYS, removeScopedUserData, store } from './store';
import { getSupabase } from './supabase';

/** Motivo do bloqueio da exclusão, ou null se a conta pode se excluir. */
export function accountDeletionBlockReason(uid: string): string | null {
  const n = Number(uid);
  if (n === 1) {
    return 'A conta do dono (UID 1) não pode ser excluída por aqui, para você não se apagar sem querer. Se um dia precisar mesmo, fale com o suporte.';
  }
  if (Number.isInteger(n) && n >= 2 && n <= 50) {
    return 'Contas administrativas (UID 1 a 50) não podem ser excluídas pelo aplicativo. Peça ao dono do app ou ao suporte.';
  }
  return null;
}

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

function wipeLocalAccountData(uid: string): void {
  const remaining = listAccounts().filter((a) => a.uid !== uid);
  store.setJson(KEYS.accounts, remaining);
  store.remove(KEYS.session);
  // Dados locais são por conta (sufixo do UID): apaga os desta conta sem
  // tocar nas outras. Legado sem sufixo só sai se não restar conta.
  removeScopedUserData(uid);
  if (remaining.length === 0) {
    for (const key of LOCAL_USER_DATA_KEYS) store.remove(key);
  }
}

/**
 * Exclui a conta de verdade: nuvem primeiro (migração 021), local depois.
 * Em caso de falha na nuvem, retorna erro e não apaga nada localmente.
 */
export async function deleteAccount(uid: string): Promise<DeleteAccountResult> {
  const blocked = accountDeletionBlockReason(uid);
  if (blocked) return { ok: false, error: blocked };

  const sb = getSupabase();
  if (!sb) {
    // Modo local: a conta só existe neste aparelho.
    await disablePush(uid).catch(() => undefined);
    wipeLocalAccountData(uid);
    return { ok: true, cloud: 'local-only' };
  }

  // Contenção 027: o servidor só exclui com a sessão verificada do dono
  // (login Google). Sem sessão, nem chama — mostra o caminho do suporte
  // em vez de um erro genérico. Conta só local volta a excluir sozinha
  // na Fase 2 (login Supabase Auth).
  const { data: sessionData } = await sb.auth.getSession();
  if (!sessionData.session) {
    return {
      ok: false,
      error:
        'Para excluir a conta pelo app, entre com o Google (mesmo e-mail da conta) e tente de novo. Se sua conta é só com e-mail e senha, fale com o suporte para excluir. Sua conta NÃO foi excluída.',
    };
  }

  const { error } = await sb.rpc('delete_my_account', { p_uid: Number(uid) });
  if (error) {
    const msg = `${error.code ?? ''} ${error.message ?? ''}`;
    if (msg.includes('42501') || msg.includes('Sessão verificada')) {
      return {
        ok: false,
        error:
          'A sessão não confere com a conta. Entre com o Google (mesmo e-mail da conta) e tente de novo, ou fale com o suporte. Sua conta NÃO foi excluída.',
      };
    }
    if (msg.includes('administrativ')) {
      return {
        ok: false,
        error: 'Contas administrativas não podem ser excluídas pelo aplicativo. Sua conta NÃO foi excluída.',
      };
    }
    if (
      msg.includes('PGRST202') ||
      msg.includes('42883') ||
      msg.includes('Could not find the function')
    ) {
      return {
        ok: false,
        error:
          'A exclusão de conta ainda não está ativa no servidor. Sua conta NÃO foi excluída. Tente de novo mais tarde ou fale com o suporte.',
      };
    }
    return {
      ok: false,
      error: 'Não consegui excluir a conta agora. Sua conta NÃO foi excluída. Confira a conexão e tente de novo.',
    };
  }

  // Nuvem apagada: cancela o push deste aparelho e limpa o local.
  await disablePush(uid).catch(() => undefined);
  wipeLocalAccountData(uid);
  return { ok: true, cloud: 'deleted' };
}

/**
 * Baú de boas-vindas (Gabriel, 2026-12-15; regra apertada em
 * 2026-12-16): SÓ para pessoa nova, depois do cadastro e do teste do
 * pet — 1.000 cristais + moldura pintada do pet, permanente. Conta que
 * já existia nunca vê o baú. Recarregar/fechar o app com o baú aberto
 * sem resgatar NÃO perde a recompensa: ele reaparece na próxima
 * entrada. Só some após o resgate ou a dispensa de propósito
 * ("Fechar sem resgatar" confirmado).
 *
 * A marca 'pending' nasce na conclusão do cadastro (AuthScreen).
 * Quem confirma o e-mail pelo link ou nasce pelo Google não passava
 * por lá e nunca via o baú (B2): a reconciliação reconhece também
 * conta local recém-nascida (até 7 dias, mesmo limite do servidor
 * na 056) sem marca nenhuma. Conta antiga, UID 1 e estado já
 * resolvido/resgatado nunca reabrem.
 */
import type { PetId } from './personality';
import { addCrystals, loadAccessories, ownAccessory, saveAccessories } from './social';
import { getSupabase } from './supabase';
import { creditProvenSource, isWalletServerMode, recordProvenOwnedItem } from './walletServer';
import { KEYS, store } from './store';

export { WELCOME_CRYSTALS } from './welcomeClaim';
import {
  WELCOME_CRYSTALS,
  decideWelcomeBirthOpen,
  decideWelcomeClaim,
  welcomeChestCanClaim,
  welcomeChestCloseState,
  type WelcomeChestState,
} from './welcomeClaim';

const key = (uid: string) => `fallou.welcomeChest.v2.${uid}`;
const legacyKey = (uid: string) => `fallou.welcomeChest.v1.${uid}`;

function readState(uid: string): WelcomeChestState {
  try {
    const v = localStorage.getItem(key(uid));
    return v === 'pending' ||
      v === 'seen' ||
      v === 'claimed' ||
      v === 'claimed-local' ||
      v === 'resolved'
      ? v
      : null;
  } catch {
    return null;
  }
}

function writeState(uid: string, state: Exclude<WelcomeChestState, null>): boolean {
  try {
    localStorage.setItem(key(uid), state);
    return localStorage.getItem(key(uid)) === state;
  } catch {
    return false;
  }
}

function readLegacy(uid: string): string | null {
  try {
    return localStorage.getItem(legacyKey(uid));
  } catch {
    return null;
  }
}

/**
 * Marca o baú como pendente. SÓ a conclusão de um cadastro novo chama
 * isto (AuthScreen) — entrar numa conta existente nunca chama.
 * Não reabre baú visto, resgatado ou resolvido.
 */
export function markWelcomeChestPending(uid: string): boolean {
  if (uid === '1') return false; // UID 1 nunca vê baú (regra do Gabriel)
  if (readState(uid) !== null) return false;
  if (readLegacy(uid) === 'claimed') {
    writeState(uid, 'claimed');
    return false;
  }
  return writeState(uid, 'pending');
}

/**
 * Nascimento confirmado por quem concluiu o cadastro (na hora, link
 * de e-mail ou Google): marca pendente uma vez só. Conta restaurada
 * (isNewAccount=false) nunca marca.
 */
export function markWelcomeChestPendingForNewAccount(uid: string, isNewAccount: boolean): boolean {
  if (!isNewAccount) return false;
  return markWelcomeChestPending(uid);
}

/** Quando a conta local nasceu neste aparelho (null = não sabe). */
function accountCreatedAt(uid: string): number | null {
  const accounts = store.getJson<{ uid?: unknown; createdAt?: unknown }[]>(KEYS.accounts, []);
  if (!Array.isArray(accounts)) return null;
  const found = accounts.find((a) => a && String(a.uid) === uid);
  return typeof found?.createdAt === 'number' && Number.isFinite(found.createdAt)
    ? found.createdAt
    : null;
}

export function welcomeChestPending(uid: string): boolean {
  return readState(uid) === 'pending';
}

/** Registra no servidor que o baú foi dispensado (sem creditar nada),
 * para não reaparecer em outro aparelho. Sem a migração 056, ignora. */
function dismissOnServer(): void {
  const sb = getSupabase();
  if (!sb) return;
  void sb.rpc('welcome_chest_dismiss').then(
    () => undefined,
    () => undefined,
  );
}

/**
 * Decide se o baú abre nesta entrada e já deixa a marca certa:
 * - cadastro novo pendente ou visto sem resgatar/dispensar: abre e
 *   marca 'seen' — 'seen' NÃO resolve; recarregar sem resgatar faz o
 *   baú reaparecer. Só o resgate ('claimed') ou a dispensa explícita
 *   ('resolved', em closeWelcomeChest) encerram.
 * - pendente antigo (v1, conta que já existia): resolve em silêncio,
 *   registra a dispensa no servidor sem creditar e NÃO abre, sem erro.
 * - qualquer outro estado: não abre.
 */
export function reconcileWelcomeChest(uid: string, petId?: PetId, equippedFrameId?: string): boolean {
  const frameId = petId ? welcomeFrameId(petId) : null;
  const accessories = loadAccessories();
  const welcomeFrameOwned = !!frameId && (
    equippedFrameId === frameId ||
    accessories.equipped.frame === frameId ||
    (accessories.owned.frame ?? []).includes(frameId)
  );
  const action = decideWelcomeBirthOpen({
    uid,
    state: readState(uid),
    legacy: readLegacy(uid),
    accountCreatedAt: accountCreatedAt(uid),
    welcomeFrameOwned,
  });
  if (action === 'show') {
    writeState(uid, 'seen');
    return true;
  }
  if (action === 'dismiss-legacy') {
    writeState(uid, 'resolved');
    dismissOnServer();
  } else if (action === 'adopt-legacy-claimed') {
    writeState(uid, 'claimed');
  } else if (action === 'adopt-frame-claimed') {
    // Resgate anterior provado pela moldura: marca local para o
    // registro silencioso no servidor (registerLocalWelcomeClaim),
    // que credita a fonte provada uma vez só, sem abrir o baú.
    if (readState(uid) !== 'claimed') writeState(uid, 'claimed-local');
  }
  return false;
}

/**
 * Fechou o baú: se não resgatou, resolve para sempre (não reaparece na
 * próxima entrada) e registra a dispensa no servidor sem creditar.
 */
export function closeWelcomeChest(uid: string): void {
  const next = welcomeChestCloseState(readState(uid));
  writeState(uid, next);
  if (next === 'resolved') dismissOnServer();
}

export function welcomeFrameId(petId: PetId): string {
  return `frame-constelacao-${petId}`;
}

function localClaimed(uid: string): boolean {
  const s = readState(uid);
  return s === 'claimed' || s === 'claimed-local' || readLegacy(uid) === 'claimed';
}

/** Credita a recompensa neste aparelho. Só chamar com a marca local
 * já gravada. Com a carteira no servidor (054) os 1.000 entram lá;
 * local só credita no fallback sem a migração/sessão. */
function creditWelcomeReward(uid: string, petId: PetId, crystalsLocal = true): void {
  if (crystalsLocal) addCrystals(WELCOME_CRYSTALS, 'Baú de boas-vindas');
  const frameId = welcomeFrameId(petId);
  ownAccessory('frame', frameId, { permanent: true }); // baú: permanente explícito
  recordProvenOwnedItem(
    uid,
    { kind: 'frame', itemId: frameId, expiresAt: null, permanent: true },
    'welcome',
    petId,
  );
  const s = loadAccessories();
  saveAccessories({ ...s, equipped: { ...s.equipped, frame: frameId } });
}

/** Resgate só local (sem servidor/sessão): 1.000 cristais + moldura do
 * pet permanente e já vestida, uma vez. Marca 'claimed-local' para a
 * próxima entrada com sessão registrar no servidor sem pagar de novo. */
export function claimWelcomeChest(uid: string, petId: PetId): boolean {
  if (!welcomeChestCanClaim(readState(uid))) return false;
  // Grava o resgate ANTES de creditar e confere a gravação: se não
  // salvar, não credita (senão reabrir pagaria de novo).
  if (!writeState(uid, 'claimed-local')) return false;
  creditWelcomeReward(uid, petId);
  return true;
}

export type WelcomeClaimOutcome =
  /** Servidor registrou agora e a recompensa entrou neste aparelho. */
  | 'claimed'
  /** Já resgatado (neste ou em outro aparelho): nada creditou de novo. */
  | 'already'
  /** Sem RPC/sessão agora: resgate local honesto, registro depois. */
  | 'local'
  /** Não deu para confirmar agora: nada creditou, tentar de novo. */
  | 'failed';

function rpcMissing(message: string): boolean {
  return /does not exist|schema cache|could not find|404/i.test(message);
}

/** Erro de sessão/permissão: entrada restaurada do aparelho sem sessão
 * verificada viva. Não é erro para a pessoa: resgata local e registra
 * no servidor na próxima entrada com sessão. */
let lastClaimOutcome: { uid: string; outcome: WelcomeClaimOutcome; at: number } | null = null;

/**
 * Último resultado de resgate neste aparelho. A tela do baú lê isto
 * para não comemorar 'already' como recebido mesmo quando quem monta
 * a tela só repassa sucesso/fracasso (B9).
 */
export function consumeLastWelcomeClaimOutcome(uid?: string): WelcomeClaimOutcome | null {
  if (!lastClaimOutcome) return null;
  if (uid && lastClaimOutcome.uid !== uid) return null;
  if (Date.now() - lastClaimOutcome.at > 60_000) return null;
  const outcome = lastClaimOutcome.outcome;
  lastClaimOutcome = null;
  return outcome;
}

function sessionMissing(message: string): boolean {
  return /sessão verificada|permission denied|not authenticated|jwt|42501/i.test(message);
}

/**
 * Resgate com o servidor (migração 053): a RPC claim_welcome_chest
 * marca uma vez por conta em qualquer aparelho.
 * - Servidor diz "agora": credita uma vez (carteira do servidor).
 * - Servidor diz "já foi"/dispensado/conta antiga: nada credita de novo.
 * - RPC ainda não existe ou sessão não verificada E a carteira do
 *   servidor nunca foi vista: resgate local honesto
 *   ('claimed-local'), registrado depois sem pagar de novo. Com a
 *   carteira do servidor conhecida, crédito local seria fantasma
 *   (some na sincronização): devolve 'failed' para tentar com sessão.
 * - Erro de rede: nada credita e devolve 'failed' para tentar de novo
 *   ainda nesta primeira entrada.
 */
async function claimWelcomeChestOnServerOnce(
  uid: string,
  petId: PetId,
): Promise<WelcomeClaimOutcome> {
  const state = readState(uid);
  const alreadyLocal = localClaimed(uid);
  if (!alreadyLocal && !welcomeChestCanClaim(state)) return 'already';
  const sb = getSupabase();
  if (!sb) return claimWelcomeChest(uid, petId) ? 'local' : 'failed';
  try {
    const { data, error } = await sb.rpc('claim_welcome_chest');
    if (error) {
      const message = error.message ?? '';
      if (rpcMissing(message) || sessionMissing(message)) {
        if (alreadyLocal) return 'already';
        if (isWalletServerMode(uid)) return 'failed';
        return claimWelcomeChest(uid, petId) ? 'local' : 'failed';
      }
      return 'failed';
    }
    const row = (Array.isArray(data) ? data[0] : data) as
      | { claimed?: unknown; crystals?: unknown }
      | null;
    const decision = decideWelcomeClaim(row, alreadyLocal);
    if (decision === 'failed') return 'failed';
    if (decision === 'already') {
      writeState(uid, 'claimed');
      // Resgate antigo/local: o crédito provado entra na carteira do
      // servidor uma vez; duplicado credita 0.
      await creditProvenSource(uid, 'welcome');
      return 'already';
    }
    if (!writeState(uid, 'claimed')) return 'failed';
    const credit = await creditProvenSource(uid, 'welcome');
    // 'local' = sem a 054, credita no aparelho. 'failed' = servidor
    // tem a marca do baú e a sync credita depois; nada local para
    // não pagar duas vezes.
    creditWelcomeReward(uid, petId, credit.status === 'local');
    return 'claimed';
  } catch {
    return 'failed';
  }
}

export async function claimWelcomeChestOnServer(
  uid: string,
  petId: PetId,
): Promise<WelcomeClaimOutcome> {
  const outcome = await claimWelcomeChestOnServerOnce(uid, petId);
  lastClaimOutcome = { uid, outcome, at: Date.now() };
  return outcome;
}

/**
 * Resgate que ficou só no aparelho ('claimed-local'): registra no
 * servidor em silêncio numa entrada com sessão, sem abrir baú e sem
 * pagar de novo. Chamado na abertura do app; falha adia para a próxima.
 */
export async function registerLocalWelcomeClaim(uid: string, petId: PetId): Promise<void> {
  if (readState(uid) !== 'claimed-local') return;
  await claimWelcomeChestOnServer(uid, petId);
}

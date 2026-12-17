import { getSupabase } from './supabase';
import { addCrystals, expiryKey, loadAccessories, ownAccessory } from './social';
import { cleanText, safeImageUrl } from './wireGuard';
import { KEYS, store } from './store';
import { creditProvenSource, recordProvenOwnedItem, syncOwnedFromServer } from './walletServer';

/**
 * Convide e Ganhe (Gabriel, 2026-12-14).
 *
 * Cada usuário tem um código e um link personalizado
 * (https://voice-rooms-nine.vercel.app/?convite=CÓDIGO). Quem cria a
 * conta pelo link ganha 1.000 cristais e o convite conta para quem
 * convidou. Com 5/10/20/35/50/75/100 convidados que criaram conta, a
 * pessoa abre 7 baús de recompensa; o último dá o selo + medalha
 * Fallou Star por 90 dias.
 *
 * A verdade (código, contagem, baús abertos, validade do selo) mora no
 * banco (migração 042, RPCs invite_*). Sem a migração aplicada, a tela
 * mostra o link com código derivado do UID e aviso honesto — nada é
 * creditado localmente sem o servidor confirmar.
 */

export const INVITE_CRYSTALS = 1000;
export const STAR_DAYS = 90;

export interface InviteChest {
  /** 1..7 */
  n: number;
  /** Convidados que criaram conta para abrir. */
  goal: number;
  rewardLabel: string;
  crystals?: number;
  item?: { category: string; id: string; days: number };
  star?: boolean;
}

export const INVITE_CHESTS: InviteChest[] = [
  { n: 1, goal: 5, rewardLabel: '200 cristais', crystals: 200 },
  { n: 2, goal: 10, rewardLabel: 'Moldura Pulso Festa Neon por 7 dias', item: { category: 'frame', id: 'frame-pulso-neon', days: 7 } },
  { n: 3, goal: 20, rewardLabel: '500 cristais', crystals: 500 },
  { n: 4, goal: 35, rewardLabel: 'Efeito de entrada Meteoro Fallou por 7 dias', item: { category: 'entry', id: 'entry-meteoro', days: 7 } },
  { n: 5, goal: 50, rewardLabel: 'Moldura Névoa Galáctica por 31 dias', item: { category: 'frame', id: 'frame-nevoa-galactica', days: 31 } },
  { n: 6, goal: 75, rewardLabel: '2.000 cristais', crystals: 2000 },
  { n: 7, goal: 100, rewardLabel: 'Selo e medalha Fallou Star por 90 dias + 3.000 cristais', crystals: 3000, star: true },
];

const PENDING_KEY = 'fallou.invite.pendingCode';
const JOURNAL_KEY = 'fallou.invite.creditJournal.v1';

/**
 * Diário de crédito do Convide e Ganhe (recuperável sem servidor novo):
 * o servidor marca o baú/convite como usado e o crédito entra na
 * carteira local. Se o app fechar entre a confirmação do servidor e o
 * crédito, sem diário a recompensa sumia. Agora a intenção é gravada
 * ANTES do RPC e o crédito só é marcado depois de entrar; na próxima
 * abertura, baú aberto no servidor + intenção pendente neste aparelho
 * = crédito recuperado uma única vez.
 *
 * Limite honesto: o diário é deste aparelho. Abrir o baú num aparelho
 * e trocar de celular antes do crédito não recupera no aparelho novo
 * (a carteira também é local por aparelho) — a tela avisa isso.
 * Crédito autoritativo no servidor é a Fase 2.
 */
interface InviteJournal {
  chestsCredited: number[];
  pendingChest?: number;
  redeemCredited?: boolean;
  pendingRedeemCode?: string;
}

function loadJournal(uid: string): InviteJournal {
  try {
    const all = JSON.parse(localStorage.getItem(JOURNAL_KEY) ?? '{}') as Record<string, InviteJournal>;
    const j = all[uid];
    return {
      chestsCredited: Array.isArray(j?.chestsCredited) ? j.chestsCredited : [],
      pendingChest: j?.pendingChest,
      redeemCredited: j?.redeemCredited === true,
      pendingRedeemCode: j?.pendingRedeemCode,
    };
  } catch {
    return { chestsCredited: [] };
  }
}

function saveJournal(uid: string, journal: InviteJournal): void {
  if (!uid) return;
  try {
    const all = JSON.parse(localStorage.getItem(JOURNAL_KEY) ?? '{}') as Record<string, InviteJournal>;
    all[uid] = journal;
    localStorage.setItem(JOURNAL_KEY, JSON.stringify(all));
  } catch {
    // ignora — sem diário, o fluxo normal continua
  }
}

/** Apaga o diário/pendências do convite desta conta (exclusão de conta). */
export function clearInviteLocalData(uid: string): void {
  try {
    const all = JSON.parse(localStorage.getItem(JOURNAL_KEY) ?? '{}') as Record<string, InviteJournal>;
    delete all[uid];
    localStorage.setItem(JOURNAL_KEY, JSON.stringify(all));
    localStorage.removeItem(PENDING_KEY);
    localStorage.removeItem(`${KEYS.inviteStarUntil}:${uid}`);
    localStorage.removeItem(KEYS.inviteStarUntil);
  } catch {
    // ignora
  }
}

async function creditChestReward(uid: string, chest: InviteChest, starUntil: number): Promise<void> {
  if (chest.crystals) {
    // Com a carteira no servidor (054) o cristal do baú entra lá,
    // uma vez por baú; 'failed' a sync credita depois pelo registro
    // invite_chests. Local só no fallback sem a migração.
    const credit = uid
      ? await creditProvenSource(uid, 'invite_chest', String(chest.n))
      : { status: 'local' as const };
    if (credit.status === 'local') {
      addCrystals(chest.crystals, `Convide e Ganhe: baú ${chest.n}`);
    }
  }
  if (chest.item) {
    // Os dias do baú somam em cima da validade que a pessoa já tem:
    // quem comprou a moldura por 31 dias não perde tempo ao abrir o baú.
    const current =
      loadAccessories().expires?.[expiryKey(chest.item.category, chest.item.id)] ?? 0;
    const base = Math.max(Date.now(), current);
    const expiresAt = base + chest.item.days * 86_400_000;
    ownAccessory(chest.item.category, chest.item.id, { expiresAt });
    // Prova de entrega: sem linha em owned_items ainda, o merge da
    // mochila não apaga nem desequipa o item do baú (A3). A sync em
    // seguida puxa a linha do servidor quando ela existir.
    if (uid) {
      recordProvenOwnedItem(
        uid,
        { kind: chest.item.category, itemId: chest.item.id, expiresAt, permanent: false },
        'invite_chest',
        String(chest.n),
      );
      await syncOwnedFromServer(uid);
    }
  }
  if (chest.star && starUntil > 0) saveStarUntil(starUntil);
}

export function normalizeInviteCode(raw: string | null | undefined): string {
  const code = (raw ?? '').trim().toUpperCase();
  return /^[A-Z0-9]{6,12}$/.test(code) ? code : '';
}

/** Código de reserva (antes da migração): derivado do UID, estável. */
export function fallbackInviteCode(uid: string): string {
  const n = Number(uid);
  if (!Number.isFinite(n) || n <= 0) return '';
  return `F${n.toString(36).toUpperCase().padStart(7, '0')}`;
}

export function inviteLink(code: string): string {
  return `https://voice-rooms-nine.vercel.app/?convite=${encodeURIComponent(code)}`;
}

export function savePendingInviteCode(code: string): void {
  const c = normalizeInviteCode(code);
  if (!c) return;
  try {
    localStorage.setItem(PENDING_KEY, c);
  } catch {
    // ignora
  }
}

export function loadPendingInviteCode(): string {
  try {
    return normalizeInviteCode(localStorage.getItem(PENDING_KEY));
  } catch {
    return '';
  }
}

export function clearPendingInviteCode(): void {
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch {
    // ignora
  }
}

/** Validade local do selo Fallou Star (cache do valor do servidor). */
/** Selo por conta: sem sessão, nenhum selo aparece (não vaza). */
export function saveStarUntil(untilMs: number): void {
  if (!store.getString(KEYS.session)) return;
  // Selo vale 90 dias: validade absurda vinda de fora não vira selo eterno.
  const plausible =
    Number.isFinite(untilMs) &&
    untilMs > Date.now() &&
    untilMs <= Date.now() + (STAR_DAYS + 2) * 86_400_000;
  if (plausible) store.setString(KEYS.inviteStarUntil, String(untilMs));
  else store.remove(KEYS.inviteStarUntil);
}

export function loadStarUntil(): number {
  if (!store.getString(KEYS.session)) return 0;
  const v = Number(store.getString(KEYS.inviteStarUntil));
  return Number.isFinite(v) && v > Date.now() ? v : 0;
}

export interface InviteProgress {
  code: string;
  invited: number;
  openedChests: number[];
  starUntil: number;
  /** false = migração 042 ainda não aplicada / sem nuvem. */
  fromServer: boolean;
  /** Baú cujo crédito foi recuperado agora pelo diário local. */
  recoveredChest?: number;
}

interface ProgressRow {
  code?: string;
  invited?: number;
  opened_chests?: number[];
  star_until?: string | null;
}

function toProgress(row: ProgressRow | null, uid: string): InviteProgress | null {
  if (!row || typeof row !== 'object') return null;
  const starUntil = row.star_until ? Date.parse(row.star_until) || 0 : 0;
  saveStarUntil(starUntil);
  return {
    code: normalizeInviteCode(row.code) || fallbackInviteCode(uid),
    invited: Math.max(0, Math.floor(Number(row.invited) || 0)),
    openedChests: Array.isArray(row.opened_chests)
      ? row.opened_chests.filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
      : [],
    starUntil,
    fromServer: true,
  };
}

/** Meu código + progresso. Sem servidor, devolve o código de reserva. */
export async function fetchInviteProgress(uid: string): Promise<InviteProgress> {
  const fallback: InviteProgress = {
    code: fallbackInviteCode(uid),
    invited: 0,
    openedChests: [],
    starUntil: loadStarUntil(),
    fromServer: false,
  };
  const sb = getSupabase();
  if (!sb) return fallback;
  try {
    const { data, error } = await sb.rpc('invite_my_progress');
    if (error) return fallback;
    const row = (Array.isArray(data) ? data[0] : data) as ProgressRow | null;
    const progress = toProgress(row, uid);
    if (!progress) return fallback;
    // Baú de item já aberto e item ainda na mochila: registra a prova
    // com a validade atual para o merge não apagar na próxima sync
    // (quem já perdeu o item depende do backfill em owned_items no
    // servidor — validade antiga não se inventa no cliente).
    {
      const accessories = loadAccessories();
      for (const chest of INVITE_CHESTS) {
        if (!chest.item || !progress.openedChests.includes(chest.n)) continue;
        if (!(accessories.owned[chest.item.category] ?? []).includes(chest.item.id)) continue;
        const expiresAt = accessories.expires?.[expiryKey(chest.item.category, chest.item.id)];
        recordProvenOwnedItem(
          uid,
          {
            kind: chest.item.category,
            itemId: chest.item.id,
            expiresAt: expiresAt ?? null,
            permanent: expiresAt === undefined,
          },
          'invite_chest',
          String(chest.n),
        );
      }
    }
    // Recuperação: baú aberto no servidor com intenção pendente neste
    // aparelho e crédito ainda não marcado = credita agora, uma vez.
    const journal = loadJournal(uid);
    if (journal.pendingChest) {
      const pending = INVITE_CHESTS.find((c) => c.n === journal.pendingChest);
      if (pending && progress.openedChests.includes(pending.n) && !journal.chestsCredited.includes(pending.n)) {
        await creditChestReward(uid, pending, progress.starUntil);
        journal.chestsCredited = [...journal.chestsCredited, pending.n];
        journal.pendingChest = undefined;
        saveJournal(uid, journal);
        progress.recoveredChest = pending.n;
      } else if (!progress.openedChests.includes(journal.pendingChest)) {
        // O RPC nunca chegou ao servidor: intenção velha, limpa.
        journal.pendingChest = undefined;
        saveJournal(uid, journal);
      }
    }
    return progress;
  } catch {
    return fallback;
  }
}

export interface InviterInfo {
  name: string;
  avatarUrl?: string;
  petId?: string;
}

/** Quem convidou (só nome/foto/pet) para a tela do link. */
export async function lookupInviter(code: string): Promise<InviterInfo | null> {
  const c = normalizeInviteCode(code);
  const sb = getSupabase();
  if (!c || !sb) return null;
  try {
    const { data, error } = await sb.rpc('invite_lookup', { p_code: c });
    if (error) return null;
    const row = (Array.isArray(data) ? data[0] : data) as
      | { display_name?: string; avatar_url?: string; pet_id?: string }
      | null;
    if (!row) return null;
    return {
      name: cleanText(row.display_name, 24, 'Um amigo'),
      avatarUrl: safeImageUrl(row.avatar_url),
      petId: typeof row.pet_id === 'string' ? row.pet_id : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Erro para a pessoa, sem texto técnico bruto do servidor: só passa a
 * mensagem de regra já escrita em português (código inválido, já usou,
 * faltam convidados...); o resto vira um aviso simples com retry.
 */
function friendlyInviteError(msg: string, fallback: string): string {
  const clean = msg.trim();
  const technical =
    /supabase|migraç|postgres|postgrest|schema|relation|function .* does not exist|permission denied|violates|duplicate key|syntax|column|table|rpc|sql/i;
  const knownRule =
    /inválid|já usou|já foi aberto|si mesmo|conta nova|só vale|não encontrad|faltam convidados|sessão verificada/i;
  return clean && clean.length <= 200 && !technical.test(clean) && knownRule.test(clean)
    ? clean
    : fallback;
}

export type RedeemResult =
  | { ok: true; crystals: number }
  // retry: sessão verificada ainda não pronta (ex.: confirmação de
  // e-mail pendente) — código fica guardado e tenta na próxima abertura,
  // sem mostrar erro para quem acabou de criar a conta.
  | { ok: false; error: string; retry?: boolean };

/**
 * Registra o convite depois do cadastro completo. O servidor valida:
 * sessão vinculada, conta nova, sem autoconvite, uma vez por conta.
 * Os 1.000 cristais só entram se o servidor confirmar o registro novo.
 */
export async function redeemPendingInvite(myUid: string): Promise<RedeemResult | null> {
  const code = loadPendingInviteCode();
  if (!code) return null;
  if (code === fallbackInviteCode(myUid)) {
    clearPendingInviteCode();
    return { ok: false, error: 'Convite para si mesmo não conta.' };
  }
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem para validar o convite.' };
  const journal = loadJournal(myUid);
  if (!journal.redeemCredited) {
    journal.pendingRedeemCode = code;
    saveJournal(myUid, journal);
  }
  try {
    const { data, error } = await sb.rpc('invite_redeem', { p_code: code });
    if (error) {
      const msg = error.message ?? '';
      // Recuperação: o servidor já registrou este convite (ex.: o app
      // fechou entre a confirmação e o crédito) e o diário deste
      // aparelho mostra a intenção sem crédito — credita uma vez.
      if (/já usou um convite/i.test(msg) && journal.pendingRedeemCode === code && !journal.redeemCredited) {
        journal.redeemCredited = true;
        journal.pendingRedeemCode = undefined;
        saveJournal(myUid, journal);
        clearPendingInviteCode();
        const credit = await creditProvenSource(myUid, 'invite');
        if (credit.status === 'local') {
          addCrystals(INVITE_CRYSTALS, 'Convide e Ganhe: convite aceito');
        }
        return { ok: true, crystals: INVITE_CRYSTALS };
      }
      // Erros definitivos limpam o código (senão o aviso repetia em toda
      // abertura do app); sessão pendente e rede mantêm para tentar de novo.
      if (/inválid|já|si mesmo|antiga|conta nova|só vale|não encontrad/i.test(msg)) {
        clearPendingInviteCode();
      }
      if (/sessão verificada/i.test(msg)) {
        return {
          ok: false,
          error: friendlyInviteError(msg, 'Não consegui validar o convite agora.'),
          retry: true,
        };
      }
      return { ok: false, error: friendlyInviteError(msg, 'Não consegui validar o convite agora. Tente de novo.') };
    }
    const row = (Array.isArray(data) ? data[0] : data) as { crystals?: unknown } | null;
    // O valor do convite é fixo: só os 1.000 cristais da regra creditam.
    // Zero, fracionário ou valor arbitrário vindo do servidor é recusado
    // SEM concluir — código e diário ficam pendentes para a próxima
    // tentativa/recuperação, nada entra na carteira (item 68).
    const crystals = row?.crystals;
    if (crystals !== INVITE_CRYSTALS) {
      return {
        ok: false,
        error: 'Não consegui confirmar os cristais do convite agora. Eles não foram perdidos: tente abrir o app de novo.',
        retry: true,
      };
    }
    clearPendingInviteCode();
    if (crystals > 0) {
      const credit = await creditProvenSource(myUid, 'invite');
      if (credit.status === 'local') {
        addCrystals(crystals, 'Convide e Ganhe: convite aceito');
      }
    }
    journal.redeemCredited = true;
    journal.pendingRedeemCode = undefined;
    saveJournal(myUid, journal);
    return { ok: true, crystals };
  } catch {
    return { ok: false, error: 'Não consegui validar o convite agora.' };
  }
}

export type OpenChestResult =
  | { ok: true; chest: InviteChest; starUntil: number }
  | { ok: false; error: string };

/**
 * Abre um baú: o servidor confere a contagem e marca aberto (uma vez).
 * Só depois da confirmação a recompensa entra na carteira/mochila.
 */
export async function openInviteChest(n: number, uid = ''): Promise<OpenChestResult> {
  const chest = INVITE_CHESTS.find((c) => c.n === n);
  if (!chest) return { ok: false, error: 'Baú inválido.' };
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem para abrir o baú.' };
  const journal = loadJournal(uid);
  if (journal.chestsCredited.includes(n)) {
    return { ok: false, error: 'Este baú já foi aberto e a recompensa já entrou neste aparelho.' };
  }
  // Intenção gravada antes do RPC: se o app fechar no meio, a próxima
  // abertura recupera o crédito (fetchInviteProgress).
  journal.pendingChest = n;
  saveJournal(uid, journal);
  try {
    const { data, error } = await sb.rpc('invite_open_chest', { p_chest: n });
    if (error) {
      const msg = error.message || 'Não consegui abrir o baú.';
      if (/já foi aberto/i.test(msg) && !journal.chestsCredited.includes(n)) {
        // Servidor já abriu (resposta perdida/crash): credita pelo diário.
        const starUntil = loadStarUntil();
        await creditChestReward(uid, chest, starUntil);
        journal.chestsCredited = [...journal.chestsCredited, n];
        journal.pendingChest = undefined;
        saveJournal(uid, journal);
        return { ok: true, chest, starUntil };
      }
      if (/faltam convidados|inválido|sessão verificada/i.test(msg)) {
        journal.pendingChest = undefined;
        saveJournal(uid, journal);
      }
      return { ok: false, error: friendlyInviteError(msg, 'Não consegui abrir o baú agora. Tente de novo.') };
    }
    const row = (Array.isArray(data) ? data[0] : data) as { star_until?: string | null } | null;
    // A recompensa creditada é a do catálogo fixo (INVITE_CHESTS), nunca
    // um valor vindo do servidor. No baú do selo, a validade precisa ser
    // plausível (futura, até ~90 dias): fora disso não credita nem marca
    // concluído — a intenção fica no diário para recuperar (item 68).
    const parsedStar = row?.star_until ? Date.parse(row.star_until) || 0 : 0;
    if (
      chest.star &&
      (parsedStar <= Date.now() || parsedStar > Date.now() + (STAR_DAYS + 2) * 86_400_000)
    ) {
      return {
        ok: false,
        error: 'Não consegui confirmar a recompensa do baú agora. Ela não foi perdida: abra esta tela de novo.',
      };
    }
    const starUntil = chest.star ? parsedStar : loadStarUntil();
    await creditChestReward(uid, chest, starUntil);
    journal.chestsCredited = [...journal.chestsCredited, n];
    journal.pendingChest = undefined;
    saveJournal(uid, journal);
    return { ok: true, chest, starUntil };
  } catch {
    // Rede caiu sem resposta: a intenção fica no diário para recuperar.
    return { ok: false, error: 'Não consegui abrir o baú agora. Se ele abrir no servidor, a recompensa entra sozinha na próxima vez que você abrir esta tela.' };
  }
}

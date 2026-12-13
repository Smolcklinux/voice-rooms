import { useEffect, useRef, useState } from 'react';
import type { Profile } from '../lib/types';
import {
  OFFICIAL_UID,
  clearBanOnCloud,
  createAdminGrant,
  getAdminPanelState,
  getProfileOnCloud,
  hideMomentOnCloud,
  listAdminSlotsOnCloud,
  listBannedUsers,
  listMomentsByUserOnCloud,
  promoteUserToAdminUid,
  adminNewRoomCode,
  adminDeleteRoom,
  removeUserPhotosOnCloud,
  restoreMomentOnCloud,
  searchProfilesOnCloud,
  sendDirectMessage,
  setAdminPanelRevokedOnCloud,
  verifiedSessionEmail,
  setBanOnCloud,
  type AdminPanelState,
  type AdminSlot,
  type BannedUser,
  type CloudContact,
} from '../lib/db';
import { ACCESSORY_CATEGORIES } from '../lib/accessories';
import {
  adminPanelAccess,
  adminRoleLabel,
  banDurationLabel,
  formatBanDateTime,
  resolveAdminPanelAccess,
  useAdminPanelAccess,
  type AdminPanelAccess,
} from '../lib/admin';
import { canManageAdminPanel, isAppOwner } from '../lib/staff';
import { signInWithGoogle } from '../lib/auth';
import type { MomentPost } from '../lib/social';
import { AvatarBadge, Icon } from './icons';

type Section = 'frame' | 'crystals' | 'ban' | 'banned' | 'photo' | 'moments' | 'promote' | 'panel' | 'room';

/** Molduras que o painel pode entregar — TODAS, inclusive a Oficial e a
 * Constelação (Gabriel, 2026-12-12: a Oficial entra no painel para ele
 * mandar quando quiser; a Constelação é só do painel, nunca da loja).
 * A Oficial só aparece para o UID 1 (filtro no componente). */
const GRANTABLE_FRAMES =
  ACCESSORY_CATEGORIES.find((c) => c.id === 'frame')?.items ?? [];

/** Prazos da moldura entregue: os mesmos da loja + permanente (presente
 * do admin é a exceção à regra "toda moldura tem prazo"). */
const FRAME_DAYS: { label: string; days?: number }[] = [
  { label: '1 dia', days: 1 },
  { label: '3 dias', days: 3 },
  { label: '7 dias', days: 7 },
  { label: '31 dias', days: 31 },
  { label: 'Permanente' },
];

/** Durações da suspensão/banimento (undefined = permanente). */
const BAN_DAYS: { label: string; days?: number }[] = [
  { label: '1 dia', days: 1 },
  { label: '3 dias', days: 3 },
  { label: '7 dias', days: 7 },
  { label: '30 dias', days: 30 },
  { label: 'Permanente' },
];

const FULL_TABS: { id: Section; label: string }[] = [
  { id: 'frame', label: 'Enviar moldura' },
  { id: 'crystals', label: 'Enviar diamantes' },
  { id: 'ban', label: 'Banir' },
  { id: 'banned', label: 'Banidos' },
  { id: 'photo', label: 'Remover foto' },
  { id: 'moments', label: 'Remover momentos' },
  { id: 'promote', label: 'Trocar ID' },
  { id: 'panel', label: 'Tirar painel' },
  { id: 'room', label: 'Sala do usuário' },
];

/** Painel limitado da staff (UID 4–50): SÓ foto e momentos, nada além. */
const LIMITED_TABS: { id: Section; label: string }[] = [
  { id: 'photo', label: 'Remover foto' },
  { id: 'moments', label: 'Remover momentos' },
];

/**
 * Painel de administração — abre digitando /pn no canal oficial.
 * Hierarquia (Gabriel, 2026-12-12): UID 1–3 painel completo de dono;
 * UID 4–50 painel limitado (só remoção de foto e de momentos); usuário
 * comum não abre nada. Entregas viram linhas em admin_grants (migração
 * 020) e o destinatário resgata ao abrir o app; avisos chegam no canal
 * oficial da pessoa.
 */
export default function AdminPanel({ me, onClose }: { me: Profile; onClose: () => void }) {
  const baseAccess = adminPanelAccess(me.uid);
  // Acesso conferido na nuvem (migração 024): painel retirado não abre,
  // e se tirarem com ele aberto, fecha sozinho na reconferência.
  const panelAccess = useAdminPanelAccess(me.uid, Boolean(baseAccess));
  const access = panelAccess.access;
  const [section, setSection] = useState<Section>(baseAccess === 'limited' ? 'photo' : 'frame');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<CloudContact[]>([]);
  const [target, setTarget] = useState<CloudContact | null>(null);
  const [frameId, setFrameId] = useState(() => GRANTABLE_FRAMES.find((i) => i.id !== 'frame-oficial' || me.uid === '1')?.id ?? '');
  const [frameDays, setFrameDays] = useState<number | undefined>(7);
  const [crystals, setCrystals] = useState('100');
  const [banReason, setBanReason] = useState('');
  const [banDays, setBanDays] = useState<number | undefined>(7);
  const [confirmBan, setConfirmBan] = useState(false);
  const [confirmPhoto, setConfirmPhoto] = useState(false);
  const [confirmMomentId, setConfirmMomentId] = useState('');
  const [confirmPromote, setConfirmPromote] = useState(false);
  const [panelReason, setPanelReason] = useState('');
  const [confirmPanel, setConfirmPanel] = useState(false);
  const [panelState, setPanelState] = useState<AdminPanelState | null>(null);
  const [panelStateLoading, setPanelStateLoading] = useState(false);
  const [banned, setBanned] = useState<BannedUser[] | null>(null);
  const [moments, setMoments] = useState<MomentPost[] | null>(null);
  const [momentsLoading, setMomentsLoading] = useState(false);
  const [adminSlots, setAdminSlots] = useState<AdminSlot[] | null>(null);
  const [newUid, setNewUid] = useState('');
  const [acting, setActing] = useState(false);
  // Trava síncrona anti clique-duplo: o estado `acting` só vale no próximo
  // render, e a reconferência de acesso (await) abria janela para a mesma
  // ação rodar duas vezes (moldura/cristais duplicados, ban repetido).
  const actingRef = useRef(false);
  const claimActing = (): boolean => {
    if (actingRef.current) return false;
    actingRef.current = true;
    setActing(true);
    return true;
  };
  const releaseActing = (): void => {
    actingRef.current = false;
    setActing(false);
  };
  const [notice, setNotice] = useState('');
  // Sessão Google verificada neste aparelho: sem ela, trocar ID, enviar
  // diamantes/moldura e banir são recusados pelo banco (020/025). Era o
  // motivo silencioso de "não está trocando / não está distribuindo".
  const [googleEmail, setGoogleEmail] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    void verifiedSessionEmail().then(setGoogleEmail);
  }, []);
  const needsGoogle = googleEmail === null;

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(''), 5000);
  };

  useEffect(() => {
    if (section !== 'banned' || access !== 'full') return;
    void listBannedUsers().then(setBanned);
  }, [section, access]);

  useEffect(() => {
    if ((section !== 'promote' && section !== 'panel') || access !== 'full') return;
    void listAdminSlotsOnCloud().then(setAdminSlots);
  }, [section, access]);

  // Estado do painel do ADM escolhido (ativo/retirado), direto da nuvem.
  useEffect(() => {
    if (section !== 'panel' || !target || isAppOwner(target.uid)) {
      setPanelState(null);
      return;
    }
    let alive = true;
    setPanelStateLoading(true);
    void getAdminPanelState(target.uid).then((state) => {
      if (!alive) return;
      setPanelState(state);
      setPanelStateLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [section, target?.uid]);

  useEffect(() => {
    if (section !== 'moments' || !target || !access) return;
    let alive = true;
    setMomentsLoading(true);
    void listMomentsByUserOnCloud(target.uid).then((list) => {
      if (!alive) return;
      setMoments(list);
      setMomentsLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [section, target?.uid, access]);

  if (!baseAccess) return null;
  if (panelAccess.checking || !access) {
    return (
      <div className="fixed inset-0 z-[80] flex flex-col bg-ink">
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 pt-16 text-center">
          <p className="text-base font-bold text-paper">
            {panelAccess.checking ? 'Conferindo seu acesso...' : 'Acesso ao painel retirado'}
          </p>
          <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-faint/70">
            {panelAccess.checking
              ? 'Um instante.'
              : 'Seu acesso ao painel de administração foi retirado. Sua conta, seu UID e sua TAG continuam os mesmos.'}
          </p>
          <button
            onClick={onClose}
            className="mt-6 rounded-xl bg-paper/10 px-6 py-3 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
          >
            Voltar
          </button>
        </main>
      </div>
    );
  }
  // Distribuir diamantes é SÓ do UID 1 (Gabriel, 2026-12-12): UID 2/3
  // abrem o painel completo, mas sem essa aba — e o banco também trava.
  const tabs =
    access === 'full'
      ? FULL_TABS.filter((t) => t.id !== 'crystals' || me.uid === '1')
      : LIMITED_TABS;
  // Oficial e Constelação primeiro na grade (são as do painel).
  const grantableFrames = GRANTABLE_FRAMES.filter(
    (i) => i.id !== 'frame-oficial' || me.uid === '1',
  ).sort((a, b) => {
    const rank = (id: string) =>
      id === 'frame-oficial' ? 0 : id === 'frame-constelacao' ? 1 : 2;
    return rank(a.id) - rank(b.id);
  });

  const search = async () => {
    const q = query.trim();
    if (!q || searching) return;
    setSearching(true);
    let found: CloudContact[] = [];
    try {
      found = (await searchProfilesOnCloud(q)) ?? [];
    // UID exato que a busca parcial não trouxe (ex.: perfil sem nome igual).
    if (/^\d+$/.test(q) && !found.some((c) => c.uid === q)) {
      const exact = await getProfileOnCloud(q);
      if (exact) found = [exact, ...found];
    }
    } catch {
      found = [];
    } finally {
      setSearching(false);
    }
    setResults(found.filter((c) => c.uid !== OFFICIAL_UID));
    if (found.length === 0) showNotice('Nenhum usuário encontrado. Confira o UID ou o nome.');
  };

  const pickTarget = (c: CloudContact) => {
    setTarget(c);
    setConfirmBan(false);
    setConfirmPhoto(false);
    setConfirmMomentId('');
    setConfirmPromote(false);
    setConfirmPanel(false);
    setPanelReason('');
    setMoments(null);
  };

  const needTarget = (): CloudContact | null => {
    if (!target) {
      showNotice('Busque e escolha o usuário primeiro.');
      return null;
    }
    return target;
  };

  /**
   * Reconfere o MEU acesso na nuvem antes de cada ação sensível: se o
   * painel foi retirado com ele aberto, a ação não roda.
   */
  const ensureAccess = async (required: AdminPanelAccess): Promise<boolean> => {
    const fresh = await resolveAdminPanelAccess(me.uid);
    if (!fresh || (required === 'full' && fresh !== 'full')) {
      showNotice('Seu acesso ao painel foi retirado. Esta ação não foi feita.');
      return false;
    }
    return true;
  };

  /** Aviso no canal oficial do destinatário (identidade Fallou Oficial). */
  const notifyOfficial = (toUid: string, text: string) => {
    void sendDirectMessage(OFFICIAL_UID, toUid, text);
  };

  const sendFrame = async () => {
    const t = needTarget();
    if (!t || acting || !(await ensureAccess('full'))) return;
    const item = grantableFrames.find((i) => i.id === frameId);
    if (!item) return;
    if (!claimActing()) return;
    const result = await createAdminGrant({
      toUid: t.uid,
      kind: 'frame',
      itemId: item.id,
      durationDays: frameDays,
      createdBy: me.uid,
    });
    releaseActing();
    if (!result.ok) {
      if (result.needsGoogle) setGoogleEmail(null);
      showNotice(result.error);
      return;
    }
    notifyOfficial(
      t.uid,
      `Você recebeu a moldura "${item.name}"${frameDays ? ` por ${frameDays} dias` : ' permanente'}! Ela já está na sua mochila (Eu → Meus acessórios).`,
    );
    showNotice(`Moldura "${item.name}" enviada para ${t.name} (UID ${t.uid}).`);
  };

  const sendCrystals = async () => {
    if (me.uid !== '1') {
      showNotice('Distribuir diamantes é só do UID 1.');
      return;
    }
    const t = needTarget();
    if (!t || acting || !(await ensureAccess('full'))) return;
    const amount = Math.floor(Number(crystals));
    if (!Number.isFinite(amount) || amount <= 0) {
      showNotice('Digite uma quantidade de diamantes maior que zero.');
      return;
    }
    if (!claimActing()) return;
    const result = await createAdminGrant({
      toUid: t.uid,
      kind: 'crystals',
      amount,
      createdBy: me.uid,
    });
    releaseActing();
    if (!result.ok) {
      if (result.needsGoogle) setGoogleEmail(null);
      showNotice(result.error);
      return;
    }
    notifyOfficial(t.uid, `Você recebeu ${amount} cristais! O saldo já foi atualizado na sua carteira.`);
    showNotice(`${amount} diamantes enviados para ${t.name} (UID ${t.uid}).`);
  };

  const ban = async () => {
    const t = needTarget();
    if (!t || acting || !(await ensureAccess('full'))) return;
    if (t.uid === '1' || t.uid === me.uid) {
      showNotice('O UID 1 não pode ser banido.');
      return;
    }
    if (me.uid !== '1' && Number(t.uid) >= 2 && Number(t.uid) <= 3) {
      showNotice('Só o UID 1 pode banir o UID 2 ou 3.');
      return;
    }
    const reason = banReason.trim();
    if (!reason) {
      showNotice('Digite o motivo — ele aparece na tela da pessoa.');
      return;
    }
    if (!confirmBan) {
      setConfirmBan(true);
      return;
    }
    if (!claimActing()) return;
    const info = await setBanOnCloud(t.uid, reason, me.uid, banDays ?? null);
    releaseActing();
    setConfirmBan(false);
    if (!info) {
      showNotice('Não consegui banir. A migração 020 já foi aplicada no Supabase?');
      return;
    }
    setBanReason('');
    showNotice(
      banDays
        ? `${t.name} (UID ${t.uid}) foi suspenso por ${banDays} ${banDays === 1 ? 'dia' : 'dias'} (protocolo #${info.protocol}). Ele sai do app em até 1 minuto e volta sozinho quando vencer.`
        : `${t.name} (UID ${t.uid}) foi banido permanentemente (protocolo #${info.protocol}). Ele sai do app em até 1 minuto.`,
    );
  };

  const unban = async (u: BannedUser) => {
    if (acting || !(await ensureAccess('full'))) return;
    if (!claimActing()) return;
    const ok = await clearBanOnCloud(u.uid, me.uid);
    releaseActing();
    if (!ok) {
      showNotice('Não consegui desbanir. Tente de novo.');
      return;
    }
    setBanned((cur) => (cur ?? []).filter((x) => x.uid !== u.uid));
    notifyOfficial(u.uid, 'Sua conta foi liberada. Bem-vindo de volta ao Fallou Chat Voice!');
    showNotice(`${u.name} (UID ${u.uid}) foi desbanido.`);
  };

  /** Staff limitada não mexe em foto/momentos do dono (UID 1–3). */
  const moderationGuard = (t: CloudContact): boolean => {
    if (t.uid === '1' || t.uid === me.uid) {
      showNotice('Não dá para fazer isso com o UID 1 nem com você mesmo por aqui.');
      return false;
    }
    if (access === 'limited' && Number(t.uid) >= 1 && Number(t.uid) <= 3) {
      showNotice('A staff não remove foto/momentos do UID 1, 2 ou 3.');
      return false;
    }
    return true;
  };

  const removePhoto = async () => {
    const t = needTarget();
    if (!t || acting || !moderationGuard(t) || !(await ensureAccess('limited'))) return;
    if (!t.avatarUrl && !(t.coverPhotos && t.coverPhotos.length > 0)) {
      showNotice(`${t.name} não tem foto de perfil nem de capa para remover.`);
      return;
    }
    if (!confirmPhoto) {
      setConfirmPhoto(true);
      return;
    }
    if (!claimActing()) return;
    const ok = await removeUserPhotosOnCloud(t.uid, me.uid);
    releaseActing();
    setConfirmPhoto(false);
    if (!ok) {
      showNotice('Não consegui remover. A migração 020 já foi aplicada no Supabase?');
      return;
    }
    const cleaned = { ...t, avatarUrl: undefined, coverPhotos: [] };
    setTarget(cleaned);
    setResults((cur) => cur.map((c) => (c.uid === t.uid ? cleaned : c)));
    notifyOfficial(
      t.uid,
      'Sua foto de perfil e suas fotos de capa foram removidas pela moderação do Fallou por violarem as regras da comunidade. Você pode enviar uma nova foto no seu perfil.',
    );
    showNotice(`Fotos de ${t.name} (UID ${t.uid}) removidas. A pessoa foi avisada no canal oficial.`);
  };

  const removeMoment = async (post: MomentPost) => {
    const t = needTarget();
    if (!t || acting || !moderationGuard(t) || !(await ensureAccess('limited'))) return;
    if (confirmMomentId !== post.id) {
      setConfirmMomentId(post.id);
      return;
    }
    if (!claimActing()) return;
    const ok = await hideMomentOnCloud(post.id, me.uid);
    releaseActing();
    setConfirmMomentId('');
    if (!ok) {
      showNotice('Não consegui remover o momento. A migração 020 já foi aplicada no Supabase?');
      return;
    }
    setMoments((cur) =>
      (cur ?? []).map((p) => (p.id === post.id ? { ...p, hidden: true, hiddenBy: me.uid } : p)),
    );
    notifyOfficial(
      t.uid,
      'Um momento seu foi removido pela moderação do Fallou por violar as regras da comunidade.',
    );
    showNotice(`Momento de ${t.name} removido do feed. A pessoa foi avisada no canal oficial.`);
  };

  const restoreMoment = async (post: MomentPost) => {
    const t = needTarget();
    if (!t || acting || !moderationGuard(t) || !(await ensureAccess('limited'))) return;
    if (!claimActing()) return;
    const ok = await restoreMomentOnCloud(post.id, me.uid);
    releaseActing();
    if (!ok) {
      showNotice('Não consegui restaurar o momento. Tente de novo.');
      return;
    }
    setMoments((cur) =>
      (cur ?? []).map((p) =>
        p.id === post.id ? { ...p, hidden: false, hiddenAt: undefined, hiddenBy: undefined } : p,
      ),
    );
    notifyOfficial(t.uid, 'Um momento seu que tinha sido removido foi restaurado pela moderação do Fallou.');
    showNotice(`Momento de ${t.name} restaurado no feed.`);
  };

  const occupied = new Map((adminSlots ?? []).map((s) => [s.uid, s]));

  const promote = async () => {
    const t = needTarget();
    if (!t || acting || !(await ensureAccess('full'))) return;
    if (t.uid === '1' || t.uid === me.uid) {
      showNotice('Não dá para trocar o ID do UID 1 nem o seu próprio por aqui.');
      return;
    }
    if (!newUid) {
      showNotice('Escolha um ID administrativo livre (2–50).');
      return;
    }
    if (occupied.has(newUid)) {
      showNotice(`O UID ${newUid} já está ocupado por ${occupied.get(newUid)?.name}. Escolha outro.`);
      return;
    }
    if (me.uid !== '1' && (Number(t.uid) <= 3 || Number(newUid) <= 3)) {
      showNotice('Só o UID 1 mexe nos IDs 1, 2 e 3.');
      return;
    }
    if (!confirmPromote) {
      setConfirmPromote(true);
      return;
    }
    if (!claimActing()) return;
    const result = await promoteUserToAdminUid(t.uid, newUid);
    releaseActing();
    setConfirmPromote(false);
    if (!result.ok) {
      if (result.needsGoogle) setGoogleEmail(null);
      showNotice(result.error);
      return;
    }
    const role = adminRoleLabel(newUid);
    notifyOfficial(
      newUid,
      `Parabéns! Seu ID mudou para ${newUid} e agora você é ${role} da equipe Fallou. Feche e abra o app para o novo ID valer no seu aparelho.`,
    );
    setTarget({ ...t, uid: newUid, isAdmin: true });
    setResults((cur) => cur.map((c) => (c.uid === t.uid ? { ...c, uid: newUid, isAdmin: true } : c)));
    setNewUid('');
    void listAdminSlotsOnCloud().then(setAdminSlots);
    showNotice(
      `${t.name} agora é UID ${newUid} (${role}). O ID novo atualiza em até 1 minuto em todos os aparelhos (perfil, busca e conversas), sem perder a conta.`,
    );
  };

  /**
   * Tirar/devolver o painel de um ADM (migração 024). Hierarquia igual à
   * da troca de ID; o painel do UID 1 nem aparece como opção. A pessoa
   * mantém conta, UID e TAG — só perde o painel e as ações de staff.
   * Aviso no canal oficial sem expor quem tirou (padrão das outras ações).
   */
  const changePanel = async (revoked: boolean) => {
    const t = needTarget();
    if (!t || acting || !(await ensureAccess('full'))) return;
    if (isAppOwner(t.uid)) {
      showNotice('O painel do UID 1 nunca pode ser retirado.');
      return;
    }
    if (!canManageAdminPanel(me.uid, t.uid)) {
      showNotice(
        t.uid === me.uid
          ? 'Você não pode tirar o seu próprio painel.'
          : 'Só o UID 1 mexe no painel do UID 2 e do UID 3. UID 2/3 só mexem em UID 4–50.',
      );
      return;
    }
    if (!panelState?.known) {
      showNotice('Não consegui confirmar o estado do painel na nuvem. Confira a internet e tente de novo.');
      return;
    }
    if (!confirmPanel) {
      setConfirmPanel(true);
      return;
    }
    if (!claimActing()) return;
    const result = await setAdminPanelRevokedOnCloud({
      targetUid: t.uid,
      revoked,
      reason: panelReason,
      byUid: me.uid,
    });
    releaseActing();
    setConfirmPanel(false);
    if (!result.ok) {
      showNotice(result.error);
      return;
    }
    setPanelState(result.state);
    const updated: CloudContact = {
      ...t,
      panelRevokedAt: result.state.revokedAt,
      panelRevokedBy: result.state.revokedBy,
      panelRevokedReason: result.state.reason,
    };
    setTarget(updated);
    setResults((cur) => cur.map((c) => (c.uid === t.uid ? updated : c)));
    setAdminSlots((cur) =>
      (cur ?? []).map((slot) =>
        slot.uid === t.uid
          ? {
              ...slot,
              panelRevokedAt: result.state.revokedAt,
              panelRevokedBy: result.state.revokedBy,
              panelRevokedReason: result.state.reason,
              panelStateKnown: true,
            }
          : slot,
      ),
    );
    setPanelReason('');
    notifyOfficial(
      t.uid,
      revoked
        ? `Seu acesso ao painel de administração do Fallou foi retirado.${result.state.reason ? ` Motivo: ${result.state.reason}` : ''} Sua conta, seu UID e sua TAG continuam os mesmos.`
        : 'Seu acesso ao painel de administração do Fallou foi devolvido. Digite /pn no canal oficial para abrir.',
    );
    showNotice(
      revoked
        ? `Painel de ${t.name} (UID ${t.uid}) retirado. Ele mantém conta, UID e TAG; /pn não abre mais para ele.`
        : `Painel de ${t.name} (UID ${t.uid}) devolvido.`,
    );
  };

  const refreshPanelState = async () => {
    if (!target || isAppOwner(target.uid)) return;
    setPanelStateLoading(true);
    setPanelState(await getAdminPanelState(target.uid));
    setPanelStateLoading(false);
  };

  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-ink">
      <header className="border-b border-paper/10 bg-ink/95">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Fechar painel"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand/20 text-paper ring-1 ring-brand/40">
            <Icon name="shield" size={20} />
          </span>
          <span className="min-w-0">
            <span className="block font-bold text-paper">Painel de administração</span>
            <span className="block text-xs text-faint/60">
              {access === 'full'
                ? `Painel completo de dono — UID ${me.uid} (${adminRoleLabel(me.uid)})`
                : `Painel da staff — UID ${me.uid} (${adminRoleLabel(me.uid)}): só foto e momentos`}
            </span>
          </span>
        </div>
        <div className="ux-snap-x mx-auto flex max-w-3xl gap-1 overflow-x-auto px-4 pb-3">
          {tabs.map((s) => (
            <button
              key={s.id}
              onClick={() => {
                setSection(s.id);
                setConfirmBan(false);
                setConfirmPhoto(false);
                setConfirmMomentId('');
                setConfirmPromote(false);
                setConfirmPanel(false);
              }}
              className={`shrink-0 rounded-full px-4 py-2 text-sm font-bold active:scale-95 ${
                section === s.id ? 'bg-paper/15 text-paper ring-1 ring-paper/30' : 'text-faint/70'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 overflow-y-auto px-4 py-4">
        {needsGoogle && access === 'full' && (
          <div className="mb-4 rounded-2xl bg-amber-500/15 px-4 py-3 ring-1 ring-amber-400/30">
            <p className="text-sm font-bold leading-relaxed text-amber-200">
              Você está sem a sessão verificada do Google neste aparelho. Trocar ID, enviar
              diamantes/moldura e banir só funcionam com ela (trava de segurança do banco) —
              sem ela, essas ações são recusadas.
            </p>
            <button
              onClick={() => void signInWithGoogle()}
              className="mt-3 w-full rounded-xl bg-paper py-2.5 text-sm font-bold text-ink active:scale-95"
            >
              Entrar com o Google agora
            </button>
            <p className="mt-2 text-center text-xs text-amber-200/70">
              Depois de entrar, volte ao canal oficial e digite /pn de novo.
            </p>
          </div>
        )}
        {notice && (
          <p className="mb-4 rounded-2xl bg-paper/10 px-4 py-3 text-sm font-bold text-paper ring-1 ring-paper/20">
            {notice}
          </p>
        )}

        {section !== 'banned' && (
          <>
            <label className="block text-xs font-bold uppercase tracking-wide text-faint/60">
              Usuário (UID ou nome)
            </label>
            <div className="mt-2 flex gap-2">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value.slice(0, 60))}
                placeholder="Ex.: 10000001 ou Maria"
                className="w-full rounded-full bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 placeholder:text-faint/40 focus:ring-paper/40"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void search();
                }}
              />
              <button
                onClick={() => void search()}
                disabled={searching}
                className="flex shrink-0 items-center gap-2 rounded-full bg-brand px-4 py-3 text-sm font-bold text-paper active:scale-95 disabled:opacity-60"
              >
                <Icon name="search" size={16} />
                {searching ? 'Buscando...' : 'Buscar'}
              </button>
            </div>

            {results.length > 0 && (
              <div className="mt-3 space-y-1">
                {results.map((c) => (
                  <button
                    key={c.uid}
                    onClick={() => pickTarget(c)}
                    className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-left active:opacity-70 ${
                      target?.uid === c.uid ? 'bg-brand/20 ring-1 ring-brand/50' : 'bg-panel ring-1 ring-paper/10'
                    }`}
                  >
                    <AvatarBadge name={c.name} color={c.color} size={40} imageUrl={c.avatarUrl} frameId={c.frameId} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold text-paper">{c.name}</span>
                      <span className="block text-xs text-faint/70">
                        UID {c.uid}
                        {adminRoleLabel(c.uid) ? ` • ${adminRoleLabel(c.uid)}` : ''}
                        {c.panelRevokedAt ? ' • painel retirado' : ''}
                      </span>
                    </span>
                    {target?.uid === c.uid && <Icon name="check" size={18} />}
                  </button>
                ))}
              </div>
            )}

            {target && (
              <p className="mt-3 text-sm text-faint/80">
                Escolhido: <b className="text-paper">{target.name}</b> (UID {target.uid}
                {adminRoleLabel(target.uid) ? ` • ${adminRoleLabel(target.uid)}` : ''})
              </p>
            )}
          </>
        )}

        {section === 'frame' && access === 'full' && (
          <div className="mt-5">
            <label className="block text-xs font-bold uppercase tracking-wide text-faint/60">
              Moldura (miniatura de verdade, como fica no avatar)
            </label>
            <div className="ux-stagger mt-2 grid grid-cols-2 gap-2">
              {grantableFrames.map((item) => (
                <button
                  key={item.id}
                  onClick={() => setFrameId(item.id)}
                  className={`rounded-2xl px-3 py-4 text-center active:scale-[0.98] ${
                    frameId === item.id ? 'bg-brand/20 ring-1 ring-brand/50' : 'bg-panel ring-1 ring-paper/10'
                  }`}
                >
                  <span className="mb-3 flex items-center justify-center py-1">
                    <AvatarBadge
                      name={target?.name ?? 'Você'}
                      color={target?.color ?? item.bg}
                      size={56}
                      imageUrl={target?.avatarUrl}
                      frameId={item.id}
                    />
                  </span>
                  <span className="block text-sm font-bold text-paper">{item.name}</span>
                  {(item.id === 'frame-oficial' || item.id === 'frame-constelacao') && (
                    <span className="mt-1 inline-block rounded-full bg-paper/10 px-2 py-0.5 text-[10px] font-bold text-mist ring-1 ring-paper/20">
                      {item.id === 'frame-oficial' ? 'Oficial — só você envia' : 'Só pelo painel'}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <label className="mt-5 block text-xs font-bold uppercase tracking-wide text-faint/60">
              Quantos dias?
            </label>
            <div className="mt-2 flex flex-wrap gap-1">
              {FRAME_DAYS.map((d) => (
                <button
                  key={d.label}
                  onClick={() => setFrameDays(d.days)}
                  className={`rounded-full px-4 py-2 text-sm font-bold active:scale-95 ${
                    frameDays === d.days ? 'bg-paper/15 text-paper ring-1 ring-paper/30' : 'text-faint/70'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
            <button
              onClick={() => void sendFrame()}
              disabled={acting}
              className="mt-6 w-full rounded-xl bg-brand py-3 text-sm font-bold text-paper active:scale-95 disabled:opacity-60"
            >
              {acting ? 'Enviando...' : 'Enviar moldura'}
            </button>
            <p className="mt-2 text-center text-xs text-faint/60">
              A moldura entra na mochila da pessoa quando ela abrir o app.
            </p>
          </div>
        )}

        {section === 'crystals' && access === 'full' && me.uid === '1' && (
          <div className="mt-5">
            <label className="block text-xs font-bold uppercase tracking-wide text-faint/60">
              Quantidade de diamantes (cristais)
            </label>
            <input
              value={crystals}
              onChange={(e) => setCrystals(e.target.value.replace(/[^\d]/g, '').slice(0, 9))}
              inputMode="numeric"
              placeholder="Ex.: 500"
              className="mt-2 w-full rounded-full bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 placeholder:text-faint/40 focus:ring-paper/40"
            />
            <button
              onClick={() => void sendCrystals()}
              disabled={acting}
              className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-brand py-3 text-sm font-bold text-paper active:scale-95 disabled:opacity-60"
            >
              <Icon name="gem" size={16} />
              {acting ? 'Enviando...' : 'Enviar diamantes'}
            </button>
            <p className="mt-2 text-center text-xs text-faint/60">
              Os diamantes somam no saldo de cristais quando a pessoa abrir o app. Só o UID 1 distribui.
            </p>
          </div>
        )}

        {section === 'ban' && access === 'full' && (
          <div className="mt-5">
            <label className="block text-xs font-bold uppercase tracking-wide text-faint/60">
              Motivo
            </label>
            <textarea
              value={banReason}
              onChange={(e) => {
                setBanReason(e.target.value.slice(0, 500));
                setConfirmBan(false);
              }}
              rows={3}
              placeholder="Ex.: Linguagem ofensiva em sala de voz, mesmo depois de avisos."
              className="mt-2 w-full rounded-2xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 placeholder:text-faint/40 focus:ring-paper/40"
            />
            <label className="mt-5 block text-xs font-bold uppercase tracking-wide text-faint/60">
              Duração
            </label>
            <div className="mt-2 flex flex-wrap gap-1">
              {BAN_DAYS.map((d) => (
                <button
                  key={d.label}
                  onClick={() => {
                    setBanDays(d.days);
                    setConfirmBan(false);
                  }}
                  className={`rounded-full px-4 py-2 text-sm font-bold active:scale-95 ${
                    banDays === d.days ? 'bg-paper/15 text-paper ring-1 ring-paper/30' : 'text-faint/70'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-faint/60">
              Motivo, duração, UID e protocolo aparecem na tela da pessoa. Ela sai do app
              (inclusive da sala) em até 1 minuto. Suspensão com prazo vence sozinha — não
              precisa desbanir na mão.
            </p>
            {target && isAppOwner(target.uid) && (
              <p className="mt-4 rounded-2xl bg-paper/10 px-4 py-3 text-sm font-bold text-paper ring-1 ring-paper/20">
                O UID 1 é o dono do app e nunca pode ser banido.
              </p>
            )}
            <button
              onClick={() => void ban()}
              disabled={acting || Boolean(target && isAppOwner(target.uid))}
              className="mt-6 w-full rounded-xl bg-red-500 py-3 text-sm font-bold text-white active:scale-95 disabled:opacity-60"
            >
              {target && isAppOwner(target.uid)
                ? 'UID 1 não pode ser banido'
                : acting
                  ? 'Aplicando...'
                  : confirmBan
                  ? `Confirmar: ${target?.name ?? 'usuário'} — ${banDays ? `${banDays} ${banDays === 1 ? 'dia' : 'dias'}` : 'permanente'}?`
                  : banDays
                    ? 'Suspender usuário'
                    : 'Banir permanentemente'}
            </button>
          </div>
        )}

        {section === 'banned' && access === 'full' && (
          <div>
            {banned === null && (
              <p className="py-8 text-center text-sm text-faint/70">
                Carregando banidos... (sem a migração 020, esta lista não carrega)
              </p>
            )}
            {banned !== null && banned.length === 0 && (
              <div className="py-12 text-center">
                <p className="text-base font-bold text-paper">Ninguém banido</p>
                <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-faint/70">
                  Suspensões vencidas somem daqui sozinhas. Quando você banir alguém na aba
                  Banir, a pessoa aparece aqui com motivo, duração e protocolo.
                </p>
              </div>
            )}
            {(banned ?? []).map((u) => (
              <div key={u.uid} className="mb-2 rounded-2xl bg-panel px-4 py-3 ring-1 ring-paper/10">
                <div className="flex items-center gap-3">
                  <AvatarBadge name={u.name} color={u.color} size={44} imageUrl={u.avatarUrl} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold text-paper">{u.name}</span>
                    <span className="block text-xs text-faint/70">
                      UID {u.uid} • {banDurationLabel(u)} • {formatBanDateTime(u.bannedAt)}
                      {u.protocol ? ` • #${u.protocol}` : ''}
                      {u.bannedBy ? ` • por UID ${u.bannedBy}` : ''}
                    </span>
                  </span>
                  <button
                    onClick={() => void unban(u)}
                    disabled={acting}
                    className="shrink-0 rounded-full bg-paper/10 px-4 py-2 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95 disabled:opacity-60"
                  >
                    Desbanir
                  </button>
                </div>
                {u.reason && <p className="mt-2 text-sm leading-relaxed text-faint/80">Motivo: {u.reason}</p>}
              </div>
            ))}
          </div>
        )}

        {section === 'photo' && (
          <div className="mt-5">
            {!target && (
              <p className="py-8 text-center text-sm text-faint/70">
                Busque o usuário acima para ver e remover a foto dele.
              </p>
            )}
            {target && (
              <>
                <div className="flex items-center gap-4 rounded-2xl bg-panel px-4 py-4 ring-1 ring-paper/10">
                  <AvatarBadge
                    name={target.name}
                    color={target.color}
                    size={72}
                    imageUrl={target.avatarUrl}
                    frameId={target.frameId}
                  />
                  <span className="min-w-0">
                    <span className="block truncate font-bold text-paper">{target.name}</span>
                    <span className="block text-xs text-faint/70">
                      {target.avatarUrl ? 'Foto de perfil atual' : 'Sem foto de perfil'}
                      {target.coverPhotos && target.coverPhotos.length > 0
                        ? ` • ${target.coverPhotos.length} foto(s) de capa`
                        : ' • sem foto de capa'}
                    </span>
                  </span>
                </div>
                {target.coverPhotos && target.coverPhotos.length > 0 && (
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    {target.coverPhotos.map((url) => (
                      <img
                        key={url}
                        src={url}
                        alt="Foto de capa do usuário"
                        loading="lazy"
                        decoding="async"
                        className="h-24 w-full rounded-2xl object-cover ring-1 ring-paper/10"
                      />
                    ))}
                  </div>
                )}
                <p className="mt-3 text-xs leading-relaxed text-faint/60">
                  Remove a foto de perfil E as fotos de capa, inclusive dos posts do Momento e
                  da lista de visitantes. A pessoa é avisada no canal oficial e pode enviar uma
                  foto nova depois.
                </p>
                <button
                  onClick={() => void removePhoto()}
                  disabled={acting}
                  className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-red-500 py-3 text-sm font-bold text-white active:scale-95 disabled:opacity-60"
                >
                  <Icon name="trash" size={16} />
                  {acting
                    ? 'Removendo...'
                    : confirmPhoto
                      ? `Confirmar remoção das fotos de ${target.name}?`
                      : 'Remover foto'}
                </button>
              </>
            )}
          </div>
        )}

        {section === 'moments' && (
          <div className="mt-5">
            {!target && (
              <p className="py-8 text-center text-sm text-faint/70">
                Busque o usuário acima para listar os momentos dele.
              </p>
            )}
            {target && momentsLoading && (
              <p className="py-8 text-center text-sm text-faint/70">Carregando momentos...</p>
            )}
            {target && !momentsLoading && moments === null && (
              <p className="py-8 text-center text-sm text-faint/70">
                Não consegui carregar os momentos. A migração 020 já foi aplicada no Supabase?
              </p>
            )}
            {target && !momentsLoading && moments !== null && moments.length === 0 && (
              <p className="py-8 text-center text-sm text-faint/70">
                {target.name} ainda não postou nenhum momento.
              </p>
            )}
            {(moments ?? []).map((post) => (
              <div key={post.id} className="mb-2 rounded-2xl bg-panel px-4 py-3 ring-1 ring-paper/10">
                <div className="flex items-start gap-3">
                  {post.imageUrl && (
                    <img
                      src={post.imageUrl}
                      alt="Foto do momento"
                      loading="lazy"
                      decoding="async"
                      className="h-16 w-16 shrink-0 rounded-xl object-cover ring-1 ring-paper/10"
                    />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm leading-relaxed text-paper">
                      {post.text || '(sem texto)'}
                    </span>
                    <span className="mt-1 block text-xs text-faint/70">
                      {formatBanDateTime(post.at)}
                      {post.hidden
                        ? ` • REMOVIDO${post.hiddenBy ? ` por UID ${post.hiddenBy}` : ''}`
                        : ''}
                    </span>
                  </span>
                </div>
                {post.hidden ? (
                  <button
                    onClick={() => void restoreMoment(post)}
                    disabled={acting}
                    className="mt-3 w-full rounded-xl bg-paper/10 py-2.5 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95 disabled:opacity-60"
                  >
                    Restaurar momento
                  </button>
                ) : (
                  <button
                    onClick={() => void removeMoment(post)}
                    disabled={acting}
                    className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-red-500 py-2.5 text-sm font-bold text-white active:scale-95 disabled:opacity-60"
                  >
                    <Icon name="trash" size={15} />
                    {confirmMomentId === post.id
                      ? 'Confirmar remoção deste momento?'
                      : 'Remover momento'}
                  </button>
                )}
              </div>
            ))}
            {target && moments !== null && moments.length > 0 && (
              <p className="mt-2 text-xs leading-relaxed text-faint/60">
                Momento removido some do feed para todo mundo, com curtidas e comentários
                junto. Dá para restaurar aqui se foi engano.
              </p>
            )}
          </div>
        )}

        {section === 'room' && access === 'full' && (
          <div className="mt-5">
            <p className="text-sm leading-relaxed text-faint/80">
              Cada usuário tem somente uma sala e o ID dela só muda aqui no painel.
              Gere um novo ID para a sala do usuário escolhido ou delete a sala dele.
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <button
                disabled={!target || target.uid === '1' || acting}
                onClick={async () => {
                  if (!target || target.uid === '1' || !(await ensureAccess('full'))) return;
                  if (!window.confirm(`Gerar um novo ID para a sala de ${target.name} (UID ${target.uid})? O código atual para de funcionar.`)) return;
                  if (!claimActing()) return;
                  try {
                    const r = await adminNewRoomCode(target.uid);
                    showNotice(r.ok ? `Novo ID da sala de ${target.name}: ${r.code}` : (r.error ?? 'Erro ao gerar ID.'));
                  } finally {
                    releaseActing();
                  }
                }}
                className="rounded-2xl bg-brand px-4 py-3.5 text-sm font-bold text-paper active:scale-[0.99] disabled:opacity-40"
              >
                Gerar novo ID de sala
              </button>
              <button
                disabled={!target || target.uid === '1' || acting}
                onClick={async () => {
                  if (!target || target.uid === '1' || !(await ensureAccess('full'))) return;
                  if (!window.confirm(`Deletar a sala de ${target.name} (UID ${target.uid})?`)) return;
                  if (!claimActing()) return;
                  try {
                    const r = await adminDeleteRoom(target.uid);
                    showNotice(r.ok ? `Sala de ${target.name} deletada.` : (r.error ?? 'Erro ao deletar sala.'));
                  } finally {
                    releaseActing();
                  }
                }}
                className="rounded-2xl bg-red-600 px-4 py-3.5 text-sm font-bold text-paper active:scale-[0.99] disabled:opacity-40"
              >
                Deletar sala do usuário
              </button>
              {!target && <p className="text-xs text-faint/60">Busque e escolha o usuário acima primeiro.</p>}
            </div>
          </div>
        )}

        {section === 'promote' && access === 'full' && (
          <div className="mt-5">
            <p className="text-sm leading-relaxed text-faint/80">
              Troca o ID do usuário escolhido para um ID administrativo livre. O cargo segue a
              hierarquia: 2–3 Super Admin, 4–10 Admin, 11–50 Moderador. Sala, mensagens,
              seguidores, momentos e histórico acompanham a pessoa; na próxima abertura do
              app, o aparelho dela adota o ID novo sem perder a conta.
            </p>
            {target && !target.email && (
              <p className="mt-3 rounded-2xl bg-amber-500/15 px-4 py-3 text-xs font-bold leading-relaxed text-amber-200 ring-1 ring-amber-400/30">
                Atenção: {target.name} não tem e-mail na conta. A adoção do ID novo no aparelho
                dele vai pelo ID antigo — peça para ele fechar e abrir o app logo depois da
                troca. Se não adotar, ele deve sair e entrar de novo e avisar você.
              </p>
            )}
            <label className="mt-5 block text-xs font-bold uppercase tracking-wide text-faint/60">
              Novo ID administrativo
            </label>
            {adminSlots === null && (
              <p className="mt-2 text-sm text-faint/70">Carregando IDs ocupados...</p>
            )}
            <div className="mt-2 grid grid-cols-5 gap-2">
              {Array.from({ length: 49 }, (_, i) => String(i + 2)).map((uid) => {
                const slot = occupied.get(uid);
                const selected = newUid === uid;
                return (
                  <button
                    key={uid}
                    disabled={Boolean(slot)}
                    onClick={() => {
                      setNewUid(uid);
                      setConfirmPromote(false);
                    }}
                    title={slot ? `UID ${uid} — ${slot.name}` : `UID ${uid} livre — ${adminRoleLabel(uid)}`}
                    className={`rounded-2xl px-2 py-2.5 text-center active:scale-95 ${
                      slot
                        ? 'bg-panel/50 text-faint/35 ring-1 ring-paper/5'
                        : selected
                          ? 'bg-brand/25 text-paper ring-1 ring-brand/60'
                          : 'bg-panel text-paper ring-1 ring-paper/10'
                    }`}
                  >
                    <span className="block text-sm font-bold">{uid}</span>
                    <span className="block truncate text-[10px] text-faint/70">
                      {slot ? slot.name : adminRoleLabel(uid)}
                    </span>
                  </button>
                );
              })}
            </div>
            {target && newUid && (
              <p className="mt-4 rounded-2xl bg-paper/10 px-4 py-3 text-sm font-bold text-paper ring-1 ring-paper/20">
                {target.name}: UID {target.uid}
                {adminRoleLabel(target.uid) ? ` (${adminRoleLabel(target.uid)})` : ''} → UID {newUid} (
                {adminRoleLabel(newUid)})
              </p>
            )}
            <p className="mt-3 text-xs leading-relaxed text-faint/60">
              Segurança: a troca só funciona com sessão Google verificada de UID 1–3 — conta
              só de e-mail local não consegue promover. ID ocupado nunca é reutilizado por
              cima de outra pessoa.
            </p>
            <button
              onClick={() => void promote()}
              disabled={acting}
              className="mt-5 w-full rounded-xl bg-brand py-3 text-sm font-bold text-paper active:scale-95 disabled:opacity-60"
            >
              {acting
                ? 'Trocando ID...'
                : confirmPromote && target && newUid
                  ? `Confirmar: ${target.name} UID ${target.uid} → UID ${newUid} (${adminRoleLabel(newUid)})?`
                  : 'Trocar ID do usuário'}
            </button>
          </div>
        )}

        {section === 'panel' && access === 'full' && (
          <div className="mt-5">
            <p className="text-sm leading-relaxed text-faint/80">
              Tirar o painel de um ADM (UID 2–50): ele mantém conta, UID e TAG, mas o /pn não
              abre mais para ele e as ações de staff param. Dá para devolver quando quiser.
              UID 2/3 só mexem em UID 4–50; só o UID 1 mexe no painel do UID 2 e do UID 3;
              ninguém mexe no próprio painel. O painel do UID 1 nunca pode ser retirado.
            </p>

            <label className="mt-5 block text-xs font-bold uppercase tracking-wide text-faint/60">
              ADMs atuais
            </label>
            {adminSlots === null && (
              <p className="mt-2 text-sm text-faint/70">Carregando ADMs...</p>
            )}
            {adminSlots !== null &&
              adminSlots.filter((slot) => !isAppOwner(slot.uid)).length === 0 && (
                <p className="mt-2 text-sm text-faint/70">
                  Nenhum ADM além do UID 1 por enquanto. Promova alguém na aba Trocar ID.
                </p>
              )}
            <div className="mt-2 space-y-1">
              {(adminSlots ?? [])
                .filter((slot) => !isAppOwner(slot.uid))
                .map((slot) => (
                  <button
                    key={slot.uid}
                    onClick={() =>
                      pickTarget({
                        uid: slot.uid,
                        name: slot.name,
                        color: slot.color,
                        avatarUrl: slot.avatarUrl,
                        isAdmin: true,
                        panelRevokedAt: slot.panelRevokedAt,
                        panelRevokedBy: slot.panelRevokedBy,
                        panelRevokedReason: slot.panelRevokedReason,
                      })
                    }
                    className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-left active:opacity-70 ${
                      target?.uid === slot.uid
                        ? 'bg-brand/20 ring-1 ring-brand/50'
                        : 'bg-panel ring-1 ring-paper/10'
                    }`}
                  >
                    <AvatarBadge name={slot.name} color={slot.color} size={40} imageUrl={slot.avatarUrl} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold text-paper">{slot.name}</span>
                      <span className="block text-xs text-faint/70">
                        UID {slot.uid} • {adminRoleLabel(slot.uid)} •{' '}
                        {!slot.panelStateKnown
                          ? 'estado não confirmado'
                          : slot.panelRevokedAt
                            ? 'painel retirado'
                            : 'painel ativo'}
                      </span>
                    </span>
                    {target?.uid === slot.uid && <Icon name="check" size={18} />}
                  </button>
                ))}
            </div>

            {!target && (
              <p className="py-8 text-center text-sm text-faint/70">
                Escolha um ADM na lista ou busque pelo UID/nome acima.
              </p>
            )}

            {target && isAppOwner(target.uid) && (
              <p className="mt-5 rounded-2xl bg-paper/10 px-4 py-3 text-sm font-bold text-paper ring-1 ring-paper/20">
                O painel do UID 1 (dono do app) nunca pode ser retirado.
              </p>
            )}

            {target && !isAppOwner(target.uid) && (Number(target.uid) < 2 || Number(target.uid) > 50) && (
              <p className="mt-5 rounded-2xl bg-paper/10 px-4 py-3 text-sm font-bold text-paper ring-1 ring-paper/20">
                {target.name} (UID {target.uid}) não é ADM — não tem painel para tirar.
              </p>
            )}

            {target && !isAppOwner(target.uid) && Number(target.uid) >= 2 && Number(target.uid) <= 50 && target.uid === me.uid && (
              <p className="mt-5 rounded-2xl bg-paper/10 px-4 py-3 text-sm font-bold text-paper ring-1 ring-paper/20">
                Você não pode tirar o seu próprio painel.
              </p>
            )}

            {target &&
              !isAppOwner(target.uid) &&
              Number(target.uid) >= 2 &&
              Number(target.uid) <= 50 &&
              target.uid !== me.uid &&
              !canManageAdminPanel(me.uid, target.uid) && (
                <p className="mt-5 rounded-2xl bg-paper/10 px-4 py-3 text-sm font-bold text-paper ring-1 ring-paper/20">
                  Só o UID 1 mexe no painel do UID 2 e do UID 3.
                </p>
              )}

            {target && canManageAdminPanel(me.uid, target.uid) && (
              <div className="mt-5">
                {panelStateLoading && (
                  <p className="py-6 text-center text-sm text-faint/70">
                    Conferindo o estado do painel na nuvem...
                  </p>
                )}
                {!panelStateLoading && panelState && !panelState.known && (
                  <>
                    <p className="rounded-2xl bg-amber-500/15 px-4 py-3 text-sm font-bold leading-relaxed text-amber-200 ring-1 ring-amber-400/30">
                      Não consegui confirmar o estado do painel de {target.name} na nuvem
                      (internet ou migração 024 ainda não aplicada). Nada foi mudado.
                    </p>
                    <button
                      onClick={() => void refreshPanelState()}
                      className="mt-4 w-full rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
                    >
                      Conferir de novo
                    </button>
                  </>
                )}
                {!panelStateLoading && panelState?.known && panelState.revoked && (
                  <>
                    <div className="rounded-2xl bg-panel px-4 py-4 ring-1 ring-paper/10">
                      <p className="font-bold text-paper">
                        Painel de {target.name} (UID {target.uid}): RETIRADO
                      </p>
                      <p className="mt-1 text-sm leading-relaxed text-faint/80">
                        {panelState.revokedAt
                          ? `Retirado em ${formatBanDateTime(panelState.revokedAt)}`
                          : 'Retirado'}
                        {panelState.revokedBy ? ` por UID ${panelState.revokedBy}` : ''}.
                        {panelState.reason ? ` Motivo: ${panelState.reason}` : ''}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-faint/60">
                        Conta, UID e TAG continuam os mesmos; /pn e as ações de staff não
                        funcionam para ele.
                      </p>
                    </div>
                    <button
                      onClick={() => void changePanel(false)}
                      disabled={acting}
                      className="mt-5 w-full rounded-xl bg-brand py-3 text-sm font-bold text-paper active:scale-95 disabled:opacity-60"
                    >
                      {acting
                        ? 'Devolvendo...'
                        : confirmPanel
                          ? `Confirmar: devolver o painel de ${target.name} (UID ${target.uid})?`
                          : 'Devolver painel'}
                    </button>
                  </>
                )}
                {!panelStateLoading && panelState?.known && !panelState.revoked && (
                  <>
                    <div className="rounded-2xl bg-panel px-4 py-4 ring-1 ring-paper/10">
                      <p className="font-bold text-paper">
                        Painel de {target.name} (UID {target.uid}): ATIVO
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-faint/60">
                        {Number(target.uid) <= 3
                          ? 'Painel completo de dono.'
                          : 'Painel limitado da staff (só foto e momentos).'}{' '}
                        Ao tirar, conta, UID e TAG ficam; /pn e as ações de staff param.
                      </p>
                    </div>
                    <label className="mt-5 block text-xs font-bold uppercase tracking-wide text-faint/60">
                      Motivo (opcional)
                    </label>
                    <textarea
                      value={panelReason}
                      onChange={(e) => {
                        setPanelReason(e.target.value.slice(0, 500));
                        setConfirmPanel(false);
                      }}
                      rows={3}
                      placeholder="Ex.: Abusou da remoção de fotos. (a pessoa vê o motivo no canal oficial)"
                      className="mt-2 w-full rounded-2xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 placeholder:text-faint/40 focus:ring-paper/40"
                    />
                    <button
                      onClick={() => void changePanel(true)}
                      disabled={acting}
                      className="mt-5 w-full rounded-xl bg-red-500 py-3 text-sm font-bold text-white active:scale-95 disabled:opacity-60"
                    >
                      {acting
                        ? 'Tirando...'
                        : confirmPanel
                          ? `Confirmar: tirar o painel de ${target.name} (UID ${target.uid})?`
                          : 'Tirar painel'}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

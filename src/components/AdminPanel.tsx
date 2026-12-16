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
  adminDeleteRoom,
  removeUserPhotosOnCloud,
  restoreMomentOnCloud,
  grantWelcomeReward,
  searchUsersForPanel,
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
import { purgeContactPhoto, type MomentPost } from '../lib/social';
import { MAX_WALLET_BALANCE } from '../lib/economy';
import { AvatarBadge, Icon, type IconName } from './icons';
import '../admin-panel.css';

type Section = 'frame' | 'crystals' | 'ban' | 'banned' | 'photo' | 'moments' | 'promote' | 'panel' | 'room';

/** Molduras que o painel pode entregar: todas do catálogo, incluindo
 * as 6 Constelações únicas do Pet (Gabriel, 2026-12-16; whitelist do
 * servidor na migração 058). A Oficial só aparece para o UID 1. */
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

const FULL_TABS: { id: Section; label: string; icon: IconName }[] = [
  { id: 'frame', label: 'Enviar moldura', icon: 'sparkles' },
  { id: 'crystals', label: 'Enviar diamantes', icon: 'gem' },
  { id: 'ban', label: 'Banir', icon: 'flag' },
  { id: 'banned', label: 'Banidos', icon: 'lock' },
  { id: 'photo', label: 'Remover foto', icon: 'image' },
  { id: 'moments', label: 'Remover momentos', icon: 'camera' },
  { id: 'promote', label: 'Trocar ID', icon: 'crown' },
  { id: 'panel', label: 'Tirar painel', icon: 'shield' },
  { id: 'room', label: 'Sala do usuário', icon: 'home' },
];

/** Painel limitado da staff (UID 4–50): SÓ foto e momentos, nada além. */
const LIMITED_TABS: { id: Section; label: string; icon: IconName }[] = [
  { id: 'photo', label: 'Remover foto', icon: 'image' },
  { id: 'moments', label: 'Remover momentos', icon: 'camera' },
];

/** Título e explicação de cada aba, no topo da seção (design 2026-12-13). */
const SECTION_META: Record<Section, { title: string; desc: string }> = {
  frame: { title: 'Enviar moldura', desc: 'Escolha a moldura e o prazo para o usuário selecionado.' },
  crystals: { title: 'Enviar diamantes', desc: 'Só o UID 1 distribui cristais pelo painel.' },
  ban: { title: 'Banir usuário', desc: 'Motivo, duração e protocolo aparecem na tela da pessoa.' },
  banned: { title: 'Banidos', desc: 'Suspensões ativas, com motivo e opção de desbanir.' },
  photo: { title: 'Remover foto', desc: 'Foto de perfil e fotos de capa do usuário selecionado.' },
  moments: { title: 'Remover momentos', desc: 'Posts do usuário selecionado no Momento.' },
  promote: { title: 'Trocar ID', desc: 'Promova o usuário para um ID administrativo livre.' },
  panel: { title: 'Tirar painel', desc: 'Controle o acesso dos ADMs ao painel /pn.' },
  room: { title: 'Sala do usuário', desc: 'ID permanente da sala e reset das configurações.' },
};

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
  const [searchState, setSearchState] = useState<'idle' | 'loading' | 'error' | 'empty' | 'done'>('idle');
  const [confirmWelcome, setConfirmWelcome] = useState(false);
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
  const [bannedFailed, setBannedFailed] = useState(false);
  const [moments, setMoments] = useState<MomentPost[] | null>(null);
  const [momentsLoading, setMomentsLoading] = useState(false);
  const [adminSlots, setAdminSlots] = useState<AdminSlot[] | null>(null);
  const [slotsFailed, setSlotsFailed] = useState(false);
  const [newUid, setNewUid] = useState('');
  const [acting, setActing] = useState(false);
  // Trava síncrona anti clique-duplo: o estado `acting` só vale no próximo
  // render, e a reconferência de acesso (await) abria janela para a mesma
  // ação rodar duas vezes (moldura/cristais duplicados, ban repetido).
  const actingRef = useRef(false);
  const noticeTimerRef = useRef<number | null>(null);
  const searchSeqRef = useRef(0);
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
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(''), 5000);
  };

  // Carregando (null), falha (flag) e vazio são três estados diferentes:
  // falha nunca vira "ninguém banido"/"IDs livres" (item 73).
  const loadBanned = async () => {
    setBanned(null);
    setBannedFailed(false);
    const list = await listBannedUsers().catch(() => null);
    if (list === null) setBannedFailed(true);
    else setBanned(list);
  };
  const loadSlots = async () => {
    setAdminSlots(null);
    setSlotsFailed(false);
    const list = await listAdminSlotsOnCloud().catch(() => null);
    if (list === null) setSlotsFailed(true);
    else setAdminSlots(list);
  };

  useEffect(() => {
    if (section !== 'banned' || access !== 'full') return;
    void loadBanned();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, access]);

  useEffect(() => {
    if ((section !== 'promote' && section !== 'panel') || access !== 'full') return;
    void loadSlots();
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  // Aba Remover foto: relê o alvo na nuvem. O resultado da busca pode
  // estar velho (foto já removida/trocada em outro aparelho) e o painel
  // mostrava — ou negava — uma foto que não era mais a atual.
  useEffect(() => {
    if (section !== 'photo' || !target || !access) return;
    let alive = true;
    void getProfileOnCloud(target.uid, { allowIncomplete: true }).then((fresh) => {
      if (!alive || !fresh) return;
      setTarget((cur) => (cur && cur.uid === fresh.uid ? fresh : cur));
      setResults((cur) => cur.map((c) => (c.uid === fresh.uid ? fresh : c)));
      setConfirmPhoto(false);
    });
    return () => {
      alive = false;
    };
    // só ao entrar na aba / trocar de alvo
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, target?.uid, access]);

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
      <div className="pn-root fixed inset-0 z-[80] flex flex-col">
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 pt-16 text-center">
          <p className="text-base font-semibold text-paper">
            {panelAccess.checking ? 'Conferindo seu acesso...' : 'Acesso ao painel retirado'}
          </p>
          <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-faint/70">
            {panelAccess.checking
              ? 'Um instante.'
              : 'Seu acesso ao painel de administração foi retirado. Sua conta, seu UID e sua TAG continuam os mesmos.'}
          </p>
          <button
            onClick={onClose}
            className="pn-btn-secondary mt-6" style={{ width: 'auto', marginInline: 'auto', paddingInline: 28 }}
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
    // Únicas primeiro: só-painel, depois as 6 Constelações do Pet.
    const panelRank = (i: (typeof GRANTABLE_FRAMES)[number]) =>
      i.unlock.type === 'panel' ? 0 : i.unlock.type === 'welcome' ? 1 : 2;
    return rank(a.id) - rank(b.id) || panelRank(a) - panelRank(b);
  });

  const search = async (raw?: string) => {
    const q = (raw ?? query).trim();
    const seq = ++searchSeqRef.current;
    setSearching(true);
    setSearchState('loading');
    let found: CloudContact[] = [];
    let failed = false;
    try {
      const searched = await searchUsersForPanel(q);
      if (searched === null) failed = true;
      else found = searched;
      if (!failed && /^\d+$/.test(q) && !found.some((c) => c.uid === q)) {
        const exact = await getProfileOnCloud(q, { allowIncomplete: true });
        if (exact) found = [exact, ...found];
      }
    } catch {
      failed = true;
    } finally {
      if (seq === searchSeqRef.current) setSearching(false);
    }
    if (seq !== searchSeqRef.current) return;
    const visible = found.filter((c) => c.uid !== OFFICIAL_UID);
    setResults(visible);
    setSearchState(failed ? 'error' : visible.length === 0 ? 'empty' : 'done');
  };

  // Ao abrir, lista os usuários mais recentes; digitando, busca sozinho.
  useEffect(() => {
    if (!access) return;
    const t = window.setTimeout(() => void search(query), query ? 350 : 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, access]);

  const pickTarget = (c: CloudContact) => {
    setTarget(c);
    setConfirmBan(false);
    setConfirmPhoto(false);
    setConfirmMomentId('');
    setConfirmPromote(false);
    setConfirmPanel(false);
    setConfirmWelcome(false);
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

  /** Aviso no canal oficial do destinatário (identidade Fallou Oficial).
   * Devolve se gravou: quem anuncia "a pessoa foi avisada" confere. */
  const notifyOfficial = async (toUid: string, text: string): Promise<boolean> => {
    const sent = await sendDirectMessage(OFFICIAL_UID, toUid, text, undefined, { official: true });
    return sent !== null;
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
    if (!result.ok) {
      releaseActing();
      if (result.needsGoogle) setGoogleEmail(null);
      showNotice(result.error);
      return;
    }
    // Aviso aguardado e sem antecipar: a moldura só entra na mochila
    // quando a pessoa abrir o app e resgatar a entrega.
    const notified = await notifyOfficial(
      t.uid,
      `Uma moldura "${item.name}"${frameDays ? ` por ${frameDays} dias` : ' permanente'} foi enviada para você! Ela entra na sua mochila quando você abrir o app (Eu → Meus acessórios).`,
    );
    releaseActing();
    showNotice(
      notified
        ? `Moldura "${item.name}" enviada para ${t.name} (UID ${t.uid}). Entra na mochila quando ele abrir o app; a pessoa foi avisada no canal oficial.`
        : `Moldura "${item.name}" enviada para ${t.name} (UID ${t.uid}). Entra na mochila quando ele abrir o app. O aviso no canal oficial não foi gravado; avise a pessoa por outro caminho.`,
    );
  };

  const sendWelcomeReward = async () => {
    const t = needTarget();
    if (!t || me.uid !== '1' || acting || !(await ensureAccess('full'))) return;
    if (!claimActing()) return;
    const result = await grantWelcomeReward(t.uid, me.uid);
    if (!result.ok) {
      releaseActing();
      if (result.needsGoogle) setGoogleEmail(null);
      showNotice(result.error);
      return;
    }
    setConfirmWelcome(false);
    if (result.already) {
      releaseActing();
      showNotice(`${t.name} (UID ${t.uid}) já tinha resgatado a recompensa de primeiro usuário. Nada foi creditado de novo.`);
      return;
    }
    const item = grantableFrames.find((i) => i.id === result.frameId);
    const notified = await notifyOfficial(
      t.uid,
      `Sua recompensa de primeiro usuário foi concedida pela equipe: moldura "${item?.name ?? 'Constelação do seu pet'}" permanente e ${result.crystals.toLocaleString('pt-BR')} cristais já estão na sua conta!`,
    );
    releaseActing();
    showNotice(
      `Recompensa de primeiro usuário concedida para ${t.name} (UID ${t.uid}): ${item?.name ?? result.frameId} vestida e ${result.crystals.toLocaleString('pt-BR')} cristais creditados.${notified ? ' A pessoa foi avisada no canal oficial.' : ' O aviso no canal oficial não foi gravado.'}`,
    );
  };

  const sendCrystals = async () => {
    if (me.uid !== '1') {
      showNotice('Distribuir diamantes é só do UID 1.');
      return;
    }
    const t = needTarget();
    if (!t || acting || !(await ensureAccess('full'))) return;
    const amount = Number(crystals);
    if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_WALLET_BALANCE) {
      showNotice(
        `Digite de 1 a ${MAX_WALLET_BALANCE.toLocaleString('pt-BR')} diamantes (teto da carteira).`,
      );
      return;
    }
    if (!claimActing()) return;
    const result = await createAdminGrant({
      toUid: t.uid,
      kind: 'crystals',
      amount,
      createdBy: me.uid,
    });
    if (!result.ok) {
      releaseActing();
      if (result.needsGoogle) setGoogleEmail(null);
      showNotice(result.error);
      return;
    }
    const notified = await notifyOfficial(
      t.uid,
      `${amount.toLocaleString('pt-BR')} cristais foram enviados para você! Eles entram no seu saldo quando você abrir o app.`,
    );
    releaseActing();
    showNotice(
      notified
        ? `${amount.toLocaleString('pt-BR')} diamantes enviados para ${t.name} (UID ${t.uid}). Entram no saldo quando ele abrir o app; a pessoa foi avisada no canal oficial.`
        : `${amount.toLocaleString('pt-BR')} diamantes enviados para ${t.name} (UID ${t.uid}). Entram no saldo quando ele abrir o app. O aviso no canal oficial não foi gravado; avise a pessoa por outro caminho.`,
    );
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
    if (googleEmail === null) {
      showNotice(
        'Você está sem a sessão verificada do Google neste aparelho — banir só funciona com ela. Toque em "Entrar com o Google agora" aqui em cima.',
      );
      return;
    }
    if (!confirmBan) {
      setConfirmBan(true);
      return;
    }
    if (!claimActing()) return;
    const result = await setBanOnCloud(t.uid, reason, me.uid, banDays ?? null);
    releaseActing();
    setConfirmBan(false);
    if (!result.ok) {
      if (result.needsGoogle) setGoogleEmail(null);
      showNotice(result.error);
      return;
    }
    const info = result.info;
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
    const result = await clearBanOnCloud(u.uid, me.uid);
    if (!result.ok) {
      releaseActing();
      if (result.needsGoogle) setGoogleEmail(null);
      showNotice(result.error);
      return;
    }
    setBanned((cur) => (cur ?? []).filter((x) => x.uid !== u.uid));
    const notified = await notifyOfficial(
      u.uid,
      'Sua conta foi liberada. Bem-vindo de volta ao Fallou Chat Voice!',
    );
    releaseActing();
    showNotice(
      notified
        ? `${u.name} (UID ${u.uid}) foi desbanido. A pessoa foi avisada no canal oficial.`
        : `${u.name} (UID ${u.uid}) foi desbanido. O aviso no canal oficial não foi gravado; avise a pessoa por outro caminho.`,
    );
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
    if (googleEmail === null) {
      showNotice(
        'Você está sem a sessão verificada do Google neste aparelho — remover foto só funciona com ela. Toque em "Entrar com o Google agora" aqui em cima.',
      );
      return;
    }
    if (!confirmPhoto) {
      setConfirmPhoto(true);
      return;
    }
    if (!claimActing()) return;
    const result = await removeUserPhotosOnCloud(t.uid, me.uid);
    setConfirmPhoto(false);
    if (!result.ok) {
      releaseActing();
      // Erro real do banco (sessão Google, hierarquia, migração): antes
      // qualquer falha virava "migração 020 aplicada?" e a staff não
      // sabia que faltava entrar com o Google.
      if (result.needsGoogle) setGoogleEmail(null);
      showNotice(result.error);
      return;
    }
    const cleaned = { ...t, avatarUrl: undefined, coverPhotos: [], photoRemovedAt: result.removedAt };
    setTarget(cleaned);
    setResults((cur) => cur.map((c) => (c.uid === t.uid ? cleaned : c)));
    // Limpa a foto dos caches deste aparelho (contatos/DM/Planeta):
    // a nuvem zerou, mas o retrato local continuava aparecendo aqui.
    purgeContactPhoto(t.uid);
    const notified = await notifyOfficial(
      t.uid,
      'Sua foto de perfil e suas fotos de capa foram removidas pela moderação do Fallou por violarem as regras da comunidade. Você pode enviar uma nova foto no seu perfil.',
    );
    releaseActing();
    showNotice(
      notified
        ? `Fotos de ${t.name} (UID ${t.uid}) removidas. A pessoa foi avisada no canal oficial.`
        : `Fotos de ${t.name} (UID ${t.uid}) removidas. O aviso no canal oficial não foi gravado; avise a pessoa por outro caminho.`,
    );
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
    setConfirmMomentId('');
    if (!ok) {
      releaseActing();
      showNotice('Não consegui remover o momento. Confira a sessão verificada do Google e tente de novo.');
      return;
    }
    setMoments((cur) =>
      (cur ?? []).map((p) => (p.id === post.id ? { ...p, hidden: true, hiddenBy: me.uid } : p)),
    );
    const notified = await notifyOfficial(
      t.uid,
      'Um momento seu foi removido pela moderação do Fallou por violar as regras da comunidade.',
    );
    releaseActing();
    showNotice(
      notified
        ? `Momento de ${t.name} removido do feed. A pessoa foi avisada no canal oficial.`
        : `Momento de ${t.name} removido do feed. O aviso no canal oficial não foi gravado; avise a pessoa por outro caminho.`,
    );
  };

  const restoreMoment = async (post: MomentPost) => {
    const t = needTarget();
    if (!t || acting || !moderationGuard(t) || !(await ensureAccess('limited'))) return;
    if (!claimActing()) return;
    const ok = await restoreMomentOnCloud(post.id, me.uid);
    if (!ok) {
      releaseActing();
      showNotice('Não consegui restaurar o momento. Tente de novo.');
      return;
    }
    setMoments((cur) =>
      (cur ?? []).map((p) =>
        p.id === post.id ? { ...p, hidden: false, hiddenAt: undefined, hiddenBy: undefined } : p,
      ),
    );
    const notified = await notifyOfficial(
      t.uid,
      'Um momento seu que tinha sido removido foi restaurado pela moderação do Fallou.',
    );
    releaseActing();
    showNotice(
      notified
        ? `Momento de ${t.name} restaurado no feed. A pessoa foi avisada no canal oficial.`
        : `Momento de ${t.name} restaurado no feed. O aviso no canal oficial não foi gravado; avise a pessoa por outro caminho.`,
    );
  };

  const occupied = new Map((adminSlots ?? []).map((s) => [s.uid, s]));

  const promote = async () => {
    const t = needTarget();
    if (!t || acting || !(await ensureAccess('full'))) return;
    if (t.uid === '1' || t.uid === me.uid) {
      showNotice('Não dá para trocar o ID do UID 1 nem o seu próprio por aqui.');
      return;
    }
    if (adminSlots === null) {
      showNotice('Ainda não consegui carregar os IDs ocupados. Tente de novo antes de trocar.');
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
    setConfirmPromote(false);
    if (!result.ok) {
      releaseActing();
      if (result.needsGoogle) setGoogleEmail(null);
      showNotice(result.error);
      return;
    }
    const role = adminRoleLabel(newUid);
    const notified = await notifyOfficial(
      newUid,
      `Parabéns! Seu ID mudou para ${newUid} e agora você é ${role} da equipe Fallou. Feche e abra o app para o novo ID valer no seu aparelho.`,
    );
    releaseActing();
    setTarget({ ...t, uid: newUid, isAdmin: true });
    setResults((cur) => cur.map((c) => (c.uid === t.uid ? { ...c, uid: newUid, isAdmin: true } : c)));
    setNewUid('');
    void loadSlots();
    showNotice(
      notified
        ? `${t.name} agora é UID ${newUid} (${role}). O ID novo atualiza em até 1 minuto em todos os aparelhos (perfil, busca e conversas), sem perder a conta. A pessoa foi avisada no canal oficial.`
        : `${t.name} agora é UID ${newUid} (${role}). O ID novo atualiza em até 1 minuto em todos os aparelhos, sem perder a conta. O aviso no canal oficial não foi gravado; avise a pessoa por outro caminho.`,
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
    setConfirmPanel(false);
    if (!result.ok) {
      releaseActing();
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
    const notified = await notifyOfficial(
      t.uid,
      revoked
        ? `Seu acesso ao painel de administração do Fallou foi retirado.${result.state.reason ? ` Motivo: ${result.state.reason}` : ''} Sua conta, seu UID e sua TAG continuam os mesmos.`
        : 'Seu acesso ao painel de administração do Fallou foi devolvido. Digite /pn no canal oficial para abrir.',
    );
    releaseActing();
    showNotice(
      (revoked
        ? `Painel de ${t.name} (UID ${t.uid}) retirado. Ele mantém conta, UID e TAG; /pn não abre mais para ele.`
        : `Painel de ${t.name} (UID ${t.uid}) devolvido.`) +
        (notified
          ? ' A pessoa foi avisada no canal oficial.'
          : ' O aviso no canal oficial não foi gravado; avise a pessoa por outro caminho.'),
    );
  };

  const refreshPanelState = async () => {
    if (!target || isAppOwner(target.uid)) return;
    setPanelStateLoading(true);
    setPanelState(await getAdminPanelState(target.uid));
    setPanelStateLoading(false);
  };

  return (
    <div className="pn-root fixed inset-0 z-[80] flex flex-col">
      <header className="pn-header">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onClose}
            className="pn-back"
            aria-label="Fechar painel"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <span className="pn-shield">
            <Icon name="shield" size={22} />
          </span>
          <span className="min-w-0">
            <span className="pn-title">Painel de administração</span>
            <span className="pn-subtitle">
              {access === 'full'
                ? `Painel completo de dono — UID ${me.uid} (${adminRoleLabel(me.uid)})`
                : `Painel da staff — UID ${me.uid} (${adminRoleLabel(me.uid)}): só foto e momentos`}
            </span>
            <span
              className={`pn-session ${
                googleEmail ? 'pn-session-ok' : googleEmail === null ? 'pn-session-bad' : ''
              }`}
            >
              <span className="pn-session-dot" />
              {googleEmail
                ? 'Sessão Google verificada'
                : googleEmail === null
                  ? 'Sem sessão Google'
                  : 'Conferindo sessão...'}
            </span>
          </span>
        </div>
        <div className="pn-tabs ux-snap-x mx-auto flex max-w-3xl gap-2 overflow-x-auto px-4">
          {tabs.map((s) => (
            <button
              key={s.id}
              onClick={() => {
                setSection(s.id);
                setConfirmPhoto(false);
                setConfirmMomentId('');
                setConfirmBan(false);
                setConfirmPromote(false);
                setConfirmPanel(false);
              }}
              className={`pn-tab ${section === s.id ? 'pn-tab-active' : ''}`}
            >
              <Icon name={s.icon} size={15} />
              {s.label}
            </button>
          ))}
        </div>
      </header>

      <main className="pn-main mx-auto w-full max-w-3xl flex-1 overflow-y-auto px-4">
        {needsGoogle && access === 'full' && (
          <div className="pn-alert">
            <p className="text-sm font-medium leading-relaxed text-amber-200">
              Você está sem a sessão verificada do Google neste aparelho. Trocar ID, enviar
              diamantes/moldura e banir só funcionam com ela (trava de segurança do banco) —
              sem ela, essas ações são recusadas.
            </p>
            <button
              onClick={() => void signInWithGoogle()}
              className="pn-btn-secondary mt-3"
            >
              Entrar com o Google agora
            </button>
            <p className="mt-2 text-center text-xs text-amber-200/70">
              Depois de entrar, volte ao canal oficial e digite /pn de novo.
            </p>
          </div>
        )}
        {notice && (
          <p className="pn-notice">{notice}</p>
        )}

        {section !== 'banned' && (
          <div className="pn-card">
            <label className="pn-label">
              Usuário (UID, nome ou e-mail)
            </label>
            <div className="mt-2 flex gap-2">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value.slice(0, 60))}
                placeholder="Ex.: 10000001, Maria ou maria@email.com"
                className="pn-input"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void search();
                }}
              />
              <button
                onClick={() => void search()}
                disabled={searching}
                className="pn-btn-primary pn-search-btn"
              >
                <Icon name="search" size={16} />
                {searching ? 'Buscando...' : 'Buscar'}
              </button>
            </div>

            {searchState === 'loading' && results.length === 0 && (
              <p className="pn-hint mt-3">Buscando usuários...</p>
            )}
            {searchState === 'error' && (
              <p className="pn-hint mt-3" role="alert">
                Não consegui buscar agora. Confira a internet e toque em Buscar de novo.
              </p>
            )}
            {searchState === 'empty' && (
              <p className="pn-hint mt-3">
                Nenhum usuário encontrado para essa busca. Confira o UID, o nome ou o e-mail.
              </p>
            )}
            {!query.trim() && results.length > 0 && (
              <p className="pn-hint mt-3">Usuários mais recentes — toque para selecionar, ou busque por UID, nome ou e-mail.</p>
            )}
            {results.length > 0 && (
              <div className="mt-3 space-y-1">
                {results.map((c) => (
                  <button
                    key={c.uid}
                    onClick={() => pickTarget(c)}
                    className={`pn-item ${target?.uid === c.uid ? 'pn-item-active' : ''}`}
                  >
                    <AvatarBadge name={c.name} color={c.color} size={40} imageUrl={c.avatarUrl} frameId={c.frameId} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold text-paper">{c.name}</span>
                      <span className="block text-xs text-faint/70">
                        UID {c.uid}
                        {adminRoleLabel(c.uid) ? ` • ${adminRoleLabel(c.uid)}` : ''}
                        {c.panelRevokedAt ? ' • painel retirado' : ''}
                        {c.banned ? ' • banido' : ''}
                      </span>
                    </span>
                    {target?.uid === c.uid && <Icon name="check" size={18} />}
                  </button>
                ))}
              </div>
            )}

            {target && (
              <div className="pn-target">
                <AvatarBadge
                  name={target.name}
                  color={target.color}
                  size={44}
                  imageUrl={target.avatarUrl}
                  frameId={target.frameId}
                />
                <span className="min-w-0">
                  <span className="block truncate font-bold text-paper">{target.name}</span>
                  <span className="block text-xs text-faint/80">
                    UID {target.uid}
                    {adminRoleLabel(target.uid) ? ` • ${adminRoleLabel(target.uid)}` : ''}
                  </span>
                </span>
                <span className="pn-target-badge">
                  <Icon name="check" size={12} />
                  Selecionado
                </span>
              </div>
            )}
          </div>
        )}

        <div className="pn-section-head">
          <span className="pn-section-icon">
            <Icon name={tabs.find((t) => t.id === section)?.icon ?? 'shield'} size={20} />
          </span>
          <span className="min-w-0">
            <span className="pn-section-title">{SECTION_META[section].title}</span>
            <span className="pn-section-desc">{SECTION_META[section].desc}</span>
          </span>
        </div>

        {section === 'frame' && access === 'full' && (
          <div className="pn-card pn-section">
            <label className="pn-label">
              Moldura (miniatura de verdade, como fica no avatar)
            </label>
            <div className="ux-stagger mt-2 grid grid-cols-2 gap-2">
              {grantableFrames.map((item) => (
                <button
                  key={item.id}
                  onClick={() => setFrameId(item.id)}
                  className={`pn-frame-card ${frameId === item.id ? 'pn-frame-card-active' : ''}`}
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
                  {(item.id === 'frame-oficial' || item.unlock.type === 'panel' || item.unlock.type === 'welcome') && (
                    <span className="mt-1 inline-block rounded-full bg-paper/10 px-2 py-0.5 text-[11px] font-medium text-mist ring-1 ring-paper/20">
                      {item.id === 'frame-oficial'
                        ? 'Oficial — só você envia'
                        : item.unlock.type === 'welcome'
                          ? 'Única — Constelação do Pet'
                          : 'Só pelo painel'}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <label className="pn-label mt-5">
              Quantos dias?
            </label>
            <div className="mt-2 flex flex-wrap gap-1">
              {FRAME_DAYS.map((d) => (
                <button
                  key={d.label}
                  onClick={() => setFrameDays(d.days)}
                  className={`pn-chip ${frameDays === d.days ? 'pn-chip-active' : ''}`}
                >
                  {d.label}
                </button>
              ))}
            </div>
            <button
              onClick={() => void sendFrame()}
              disabled={acting}
              className="pn-btn-primary mt-6"
            >
              {acting ? 'Enviando...' : 'Enviar moldura'}
            </button>
            <p className="pn-hint text-center">
              A moldura entra na mochila da pessoa quando ela abrir o app.
            </p>
            {me.uid === '1' && (
              <div className="mt-6 border-t border-paper/10 pt-5">
                <p className="text-sm font-bold text-paper">Recompensa de primeiro usuário</p>
                <p className="pn-hint mt-1">
                  Se o baú de boas-vindas bugou, conceda aqui: moldura Constelação do pet
                  da pessoa (permanente, já vestida) + 1.000 cristais. Se ela já resgatou,
                  nada é creditado de novo. Só o UID 1 concede.
                </p>
                {!confirmWelcome ? (
                  <button
                    onClick={() => {
                      if (needTarget()) setConfirmWelcome(true);
                    }}
                    disabled={acting}
                    className="pn-btn-secondary mt-3"
                  >
                    Dar recompensa de primeiro usuário
                  </button>
                ) : (
                  <div className="mt-3 rounded-xl bg-paper/5 p-3 ring-1 ring-paper/15">
                    <p className="text-sm text-paper">
                      Conceder para <strong>{target?.name}</strong> (UID {target?.uid})
                      {target?.petId ? <> — pet <strong>{target.petId}</strong>, moldura{' '}
                      <strong>Constelação do {target.petId}</strong></> : ' — pet ainda não identificado na busca'}
                      {' '}+ <strong>1.000 cristais</strong>?
                    </p>
                    <div className="mt-3 flex gap-2">
                      <button onClick={() => void sendWelcomeReward()} disabled={acting} className="pn-btn-primary flex-1">
                        {acting ? 'Concedendo...' : 'Confirmar e conceder'}
                      </button>
                      <button onClick={() => setConfirmWelcome(false)} disabled={acting} className="pn-btn-secondary flex-1">
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {section === 'crystals' && access === 'full' && me.uid === '1' && (
          <div className="pn-card pn-section">
            <label className="pn-label">
              Quantidade de diamantes (cristais)
            </label>
            <input
              value={crystals}
              onChange={(e) => setCrystals(e.target.value.replace(/[^\d]/g, '').slice(0, 8))}
              inputMode="numeric"
              placeholder="Ex.: 500"
              className="pn-input mt-2"
            />
            <button
              onClick={() => void sendCrystals()}
              disabled={acting}
              className="pn-btn-primary mt-6"
            >
              <Icon name="gem" size={16} />
              {acting ? 'Enviando...' : 'Enviar diamantes'}
            </button>
            <p className="pn-hint text-center">
              Os diamantes somam no saldo de cristais quando a pessoa abrir o app. Só o UID 1
              distribui, até {MAX_WALLET_BALANCE.toLocaleString('pt-BR')} por envio (teto da
              carteira).
            </p>
          </div>
        )}

        {section === 'ban' && access === 'full' && (
          <div className="pn-card pn-section">
            <label className="pn-label">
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
              className="pn-input pn-textarea mt-2"
            />
            <label className="pn-label mt-5">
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
                  className={`pn-chip ${banDays === d.days ? 'pn-chip-active' : ''}`}
                >
                  {d.label}
                </button>
              ))}
            </div>
            <p className="pn-hint">
              Motivo, duração, UID e protocolo aparecem na tela da pessoa. Ela sai do app
              (inclusive da sala) em até 1 minuto. Suspensão com prazo vence sozinha — não
              precisa desbanir na mão.
            </p>
            {target && isAppOwner(target.uid) && (
              <p className="pn-info mt-4">
                O UID 1 é o dono do app e nunca pode ser banido.
              </p>
            )}
            <button
              onClick={() => void ban()}
              disabled={acting || Boolean(target && isAppOwner(target.uid))}
              className="pn-btn-danger mt-6"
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
          <div className="pn-section">
            {banned === null && !bannedFailed && (
              <p className="pn-empty">Carregando banidos...</p>
            )}
            {bannedFailed && (
              <div className="pn-empty">
                <p className="text-base font-semibold text-paper">
                  Não consegui carregar os banidos
                </p>
                <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-faint/70">
                  Confira a internet e tente de novo. Isso não quer dizer que ninguém está
                  banido.
                </p>
                <button
                  onClick={() => void loadBanned()}
                  className="pn-btn-secondary mt-4"
                  style={{ width: 'auto', marginInline: 'auto', paddingInline: 28 }}
                >
                  Tentar de novo
                </button>
              </div>
            )}
            {banned !== null && banned.length === 0 && (
              <div className="pn-empty">
                <p className="text-base font-semibold text-paper">Ninguém banido</p>
                <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-faint/70">
                  Suspensões vencidas somem daqui sozinhas. Quando você banir alguém na aba
                  Banir, a pessoa aparece aqui com motivo, duração e protocolo.
                </p>
              </div>
            )}
            {(banned ?? []).map((u) => (
              <div key={u.uid} className="pn-card mb-2" style={{ padding: 16 }}>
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
                    className="pn-btn-secondary shrink-0" style={{ width: 'auto', padding: '9px 16px' }}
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
          <div className="pn-card pn-section">
            {!target && (
              <p className="pn-empty">
                Busque o usuário acima para ver e remover a foto dele.
              </p>
            )}
            {target && (
              <>
                <div className="pn-item" style={{ cursor: 'default' }}>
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
                <p className="pn-hint">
                  Remove a foto de perfil E as fotos de capa, inclusive dos posts do Momento e
                  da lista de visitantes. A pessoa é avisada no canal oficial e pode enviar uma
                  foto nova depois.
                </p>
                <button
                  onClick={() => void removePhoto()}
                  disabled={acting}
                  className="pn-btn-danger mt-5"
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
          <div className="pn-card pn-section">
            {!target && (
              <p className="pn-empty">
                Busque o usuário acima para listar os momentos dele.
              </p>
            )}
            {target && momentsLoading && (
              <p className="pn-empty">Carregando momentos...</p>
            )}
            {target && !momentsLoading && moments === null && (
              <div className="pn-empty">
                <p>Não consegui carregar os momentos. Confira a internet e tente de novo.</p>
                <button
                  onClick={() => {
                    setMomentsLoading(true);
                    void listMomentsByUserOnCloud(target.uid)
                      .then(setMoments)
                      .catch(() => setMoments(null))
                      .finally(() => setMomentsLoading(false));
                  }}
                  className="pn-btn-secondary mt-4"
                  style={{ width: 'auto', marginInline: 'auto', paddingInline: 28 }}
                >
                  Tentar de novo
                </button>
              </div>
            )}
            {target && !momentsLoading && moments !== null && moments.length === 0 && (
              <p className="pn-empty">
                {target.name} ainda não postou nenhum momento.
              </p>
            )}
            {(moments ?? []).map((post) => (
              <div key={post.id} className="pn-card mb-2" style={{ padding: 16 }}>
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
                    className="pn-btn-secondary mt-3"
                  >
                    Restaurar momento
                  </button>
                ) : (
                  <button
                    onClick={() => void removeMoment(post)}
                    disabled={acting}
                    className="pn-btn-danger mt-3"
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
              <p className="pn-hint">
                Momento removido some do feed para todo mundo, com curtidas e comentários
                junto. Dá para restaurar aqui se foi engano.
              </p>
            )}
          </div>
        )}

        {section === 'room' && access === 'full' && (
          <div className="pn-card pn-section">
            <p className="text-sm leading-relaxed text-faint/80">
              Cada usuário tem somente uma sala e o ID dela é permanente, vinculado à
              conta: excluir a sala só reseta as configurações e, ao recriar, a sala
              volta com o mesmo ID. Por isso o painel não gera ID novo — trocar o código
              brigaria com o ID permanente guardado no perfil.
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <button
                disabled={!target || target.uid === '1' || acting}
                onClick={async () => {
                  if (!target || target.uid === '1' || !(await ensureAccess('full'))) return;
                  if (!window.confirm(`Resetar a sala de ${target.name} (UID ${target.uid})? A sala e as configurações são apagadas, mas o ID permanente continua vinculado à conta e a sala recriada usa o mesmo ID.`)) return;
                  if (!claimActing()) return;
                  try {
                    const r = await adminDeleteRoom(target.uid);
                    showNotice(r.ok ? `Sala de ${target.name} resetada. O ID permanente continua vinculado à conta.` : (r.error ?? 'Não consegui resetar a sala. Nada foi feito; tente de novo.'));
                  } finally {
                    releaseActing();
                  }
                }}
                className="pn-btn-danger"
              >
                Resetar sala do usuário (mantém o ID)
              </button>
              {!target && <p className="text-xs text-faint/60">Busque e escolha o usuário acima primeiro.</p>}
            </div>
          </div>
        )}

        {section === 'promote' && access === 'full' && (
          <div className="pn-card pn-section">
            <p className="text-sm leading-relaxed text-faint/80">
              Troca o ID do usuário escolhido para um ID administrativo livre. O cargo segue a
              hierarquia: 2–3 Super Admin, 4–10 Admin, 11–50 Moderador. Sala, mensagens,
              seguidores, momentos e histórico acompanham a pessoa; na próxima abertura do
              app, o aparelho dela adota o ID novo sem perder a conta.
            </p>
            {target && !target.hasEmail && (
              <p className="pn-alert pn-alert-inline mt-3 text-xs font-medium leading-relaxed text-amber-200">
                Atenção: {target.name} não tem e-mail na conta. A adoção do ID novo no aparelho
                dele vai pelo ID antigo — peça para ele fechar e abrir o app logo depois da
                troca. Se não adotar, ele deve sair e entrar de novo e avisar você.
              </p>
            )}
            <label className="pn-label mt-5">
              Novo ID administrativo
            </label>
            {adminSlots === null && !slotsFailed && (
              <p className="mt-2 text-sm text-faint/70">Carregando IDs ocupados...</p>
            )}
            {slotsFailed && (
              <div className="pn-alert pn-alert-inline mt-2">
                <p className="text-sm font-medium leading-relaxed text-amber-200">
                  Não consegui carregar os IDs ocupados. Não escolha um ID agora: ele pode já
                  estar em uso. Confira a internet e tente de novo.
                </p>
                <button onClick={() => void loadSlots()} className="pn-btn-secondary mt-3">
                  Tentar de novo
                </button>
              </div>
            )}
            <div className="mt-2 grid grid-cols-5 gap-2">
              {Array.from({ length: 49 }, (_, i) => String(i + 2)).map((uid) => {
                const slot = occupied.get(uid);
                const selected = newUid === uid;
                return (
                  <button
                    key={uid}
                    disabled={Boolean(slot) || adminSlots === null}
                    onClick={() => {
                      setNewUid(uid);
                      setConfirmPromote(false);
                    }}
                    title={slot ? `UID ${uid} — ${slot.name}` : `UID ${uid} livre — ${adminRoleLabel(uid)}`}
                    className={`pn-slot ${slot ? 'pn-slot-occupied' : selected ? 'pn-slot-selected' : ''}`}
                  >
                    <span className="block text-sm font-bold">{uid}</span>
                    <span className="block truncate text-[11px] text-faint/70">
                      {slot ? slot.name : adminRoleLabel(uid)}
                    </span>
                  </button>
                );
              })}
            </div>
            {target && newUid && (
              <p className="pn-info mt-4">
                {target.name}: UID {target.uid}
                {adminRoleLabel(target.uid) ? ` (${adminRoleLabel(target.uid)})` : ''} → UID {newUid} (
                {adminRoleLabel(newUid)})
              </p>
            )}
            <p className="pn-hint">
              Segurança: a troca só funciona com sessão Google verificada de UID 1–3 — conta
              só de e-mail local não consegue promover. ID ocupado nunca é reutilizado por
              cima de outra pessoa.
            </p>
            <button
              onClick={() => void promote()}
              disabled={acting || adminSlots === null}
              className="pn-btn-primary mt-5"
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
          <div className="pn-card pn-section">
            <p className="text-sm leading-relaxed text-faint/80">
              Tirar o painel de um ADM (UID 2–50): ele mantém conta, UID e TAG, mas o /pn não
              abre mais para ele e as ações de staff param. Dá para devolver quando quiser.
              UID 2/3 só mexem em UID 4–50; só o UID 1 mexe no painel do UID 2 e do UID 3;
              ninguém mexe no próprio painel. O painel do UID 1 nunca pode ser retirado.
            </p>

            <label className="pn-label mt-5">
              ADMs atuais
            </label>
            {adminSlots === null && !slotsFailed && (
              <p className="mt-2 text-sm text-faint/70">Carregando ADMs...</p>
            )}
            {slotsFailed && (
              <div className="pn-alert pn-alert-inline mt-2">
                <p className="text-sm font-medium leading-relaxed text-amber-200">
                  Não consegui carregar os ADMs. Confira a internet e tente de novo.
                </p>
                <button onClick={() => void loadSlots()} className="pn-btn-secondary mt-3">
                  Tentar de novo
                </button>
              </div>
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
                    className={`pn-item ${target?.uid === slot.uid ? 'pn-item-active' : ''}`}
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
              <p className="pn-empty">
                Escolha um ADM na lista ou busque pelo UID/nome acima.
              </p>
            )}

            {target && isAppOwner(target.uid) && (
              <p className="pn-info mt-5">
                O painel do UID 1 (dono do app) nunca pode ser retirado.
              </p>
            )}

            {target && !isAppOwner(target.uid) && (Number(target.uid) < 2 || Number(target.uid) > 50) && (
              <p className="pn-info mt-5">
                {target.name} (UID {target.uid}) não é ADM — não tem painel para tirar.
              </p>
            )}

            {target && !isAppOwner(target.uid) && Number(target.uid) >= 2 && Number(target.uid) <= 50 && target.uid === me.uid && (
              <p className="pn-info mt-5">
                Você não pode tirar o seu próprio painel.
              </p>
            )}

            {target &&
              !isAppOwner(target.uid) &&
              Number(target.uid) >= 2 &&
              Number(target.uid) <= 50 &&
              target.uid !== me.uid &&
              !canManageAdminPanel(me.uid, target.uid) && (
                <p className="pn-info mt-5">
                  Só o UID 1 mexe no painel do UID 2 e do UID 3.
                </p>
              )}

            {target && canManageAdminPanel(me.uid, target.uid) && (
              <div className="pn-card pn-section">
                {panelStateLoading && (
                  <p className="pn-empty">
                    Conferindo o estado do painel na nuvem...
                  </p>
                )}
                {!panelStateLoading && panelState && !panelState.known && (
                  <>
                    <p className="pn-alert pn-alert-inline text-sm font-medium leading-relaxed text-amber-200">
                      Não consegui confirmar o estado do painel de {target.name}. Confira a
                      internet e tente de novo. Nada foi mudado.
                    </p>
                    <button
                      onClick={() => void refreshPanelState()}
                      className="pn-btn-secondary mt-4"
                    >
                      Conferir de novo
                    </button>
                  </>
                )}
                {!panelStateLoading && panelState?.known && panelState.revoked && (
                  <>
                    <div className="pn-info">
                      <p className="font-semibold text-paper">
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
                      className="pn-btn-primary mt-5"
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
                    <div className="pn-info">
                      <p className="font-semibold text-paper">
                        Painel de {target.name} (UID {target.uid}): ATIVO
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-faint/60">
                        {Number(target.uid) <= 3
                          ? 'Painel completo de dono.'
                          : 'Painel limitado da staff (só foto e momentos).'}{' '}
                        Ao tirar, conta, UID e TAG ficam; /pn e as ações de staff param.
                      </p>
                    </div>
                    <label className="pn-label mt-5">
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
                      className="pn-input pn-textarea mt-2"
                    />
                    <button
                      onClick={() => void changePanel(true)}
                      disabled={acting}
                      className="pn-btn-danger mt-5"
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

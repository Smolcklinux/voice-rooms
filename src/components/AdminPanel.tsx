import { useEffect, useRef, useState } from 'react';
import type { Profile } from '../lib/types';
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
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
  adminBanRoom,
  adminNewRoomCode,
  adminUnbanRoom,
  adminClearRoomPin,
  getAdminTargetRoomState,
  getRoomPanelCapabilities,
  type AdminTargetRoomState,
  type RoomPanelCapabilities,
  removeUserPhotosOnCloud,
  restoreMomentOnCloud,
  grantWelcomeReward,
  searchUsersForPanel,
  diagnoseAccountLink,
  repairAccountLink,
  previewUidReset,
  resetOldUid,
  type AccountLinkDiagnosis,
  type UidResetPreview,
  getAdminUserSnapshots,
  listAdminAudit,
  recordAdminAction,
  listReportsOnCloud,
  createGlobalAnnouncement,
  listAdminAnnouncements,
  cancelGlobalAnnouncement,
  type AdminAuditEntry,
  type AdminUserSnapshot,
  type AnnouncementKind,
  type GlobalAnnouncement,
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
import { roomPanelDecision } from '../lib/roomPanelRules';
import { signInWithGoogle } from '../lib/auth';
import { GOOGLE_LAUNCH_LOCK_MS } from '../lib/oauthReturn';
import { purgeContactPhoto, type MomentPost } from '../lib/social';
import { MAX_WALLET_BALANCE } from '../lib/economy';
import {
  panelRewardDmText,
  panelRewardSentNote,
  panelRewardWalletState,
} from '../lib/panelReward';
import { notifyUser } from '../lib/push';
import { PETS } from '../lib/personality';
import {
  REPORT_REASONS,
  decideReport as decideReportShared,
  loadReportsLocal,
  mergePendingReports,
  type Report,
} from '../lib/reports';
import {
  ANNOUNCEMENT_KIND_LABEL,
  announcementSignature,
  expectedAnnouncementSignature,
  pingAnnouncementsChanged,
} from '../lib/announcements';
import { AvatarBadge, Icon, type IconName } from './icons';
import { AdminBadges } from './AdminBadge';
import { safeImageUrl } from '../lib/wireGuard';
import AdminFeedbackQueue from './AdminFeedbackQueue';
import AdminWalletQuarantine from './AdminWalletQuarantine';
import AdminShopFrames from './AdminShopFrames';
import OfficialRoomsPanel from './OfficialRoomsPanel';
import '../admin-panel.css';

type Section = 'ban' | 'banned' | 'photo' | 'moments' | 'promote' | 'panel' | 'room' | 'link' | 'official';
type PanelView = 'today' | 'reports' | 'feedback' | 'send' | 'people' | 'shop' | 'log' | 'announce';
type SearchMode = 'id' | 'name' | 'email' | 'recent';
type SendKind = 'frame' | 'crystals';

const petName = (petId?: string): string =>
  PETS.find((pet) => pet.id === petId)?.name ?? 'sem pet definido';
const fmtNum = (n: number): string => n.toLocaleString('pt-BR');
const newIdempotencyKey = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `pn-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;

/** Botão de segurar 2s com progresso (dupla confirmação do envio). */
function HoldButton({
  label, disabled, onHold, danger,
}: {
  label: string; disabled?: boolean; onHold: () => void; danger?: boolean;
}) {
  const [progress, setProgress] = useState(0);
  const rafRef = useRef<number | null>(null);
  const startRef = useRef(0);
  const doneRef = useRef(false);
  const stop = () => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    if (!doneRef.current) setProgress(0);
  };
  const start = () => {
    if (disabled || doneRef.current) return;
    startRef.current = performance.now();
    const tick = (now: number) => {
      const pct = Math.min(1, (now - startRef.current) / 2000);
      setProgress(pct);
      if (pct >= 1) {
        doneRef.current = true;
        onHold();
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  };
  useEffect(() => () => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
  }, []);
  return (
    <button
      type="button"
      disabled={disabled}
      data-testid="pn-hold-send"
      className={`pn-hold ${danger ? 'pn-hold-danger' : ''}`}
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) start();
      }}
      onKeyUp={stop}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="pn-hold-fill" style={{ width: `${progress * 100}%` }} />
      <span className="pn-hold-label">{progress > 0 && progress < 1 ? 'Segurando…' : label}</span>
    </button>
  );
}

/** Molduras que o painel pode entregar: todas do catálogo, incluindo
 * as 6 Constelações únicas do Pet (Gabriel, 2026-12-16; whitelist do
 * servidor na migração 058). A Oficial só aparece para o UID 1. */
const GRANTABLE_FRAMES =
  ACCESSORY_CATEGORIES.find((c) => c.id === 'frame')?.items ?? [];

/** Prazos da moldura entregue: os mesmos da loja + permanente (presente
 * do admin é a exceção à regra "toda moldura tem prazo"). */
// Sem 30 dias: o envio que existe em produção (058) aceita
// 1/3/7/31 ou permanente — 30 seria recusado até a ponte 091.
const FRAME_DAYS: { label: string; days?: number }[] = [
  { label: '7 dias', days: 7 },
  { label: '31 dias', days: 31 },
  { label: 'Permanente' },
];

const CRYSTAL_PRESETS = [100, 500, 1000, 5000];
const SEND_REASONS = ['Recompensa', 'Evento', 'Correção', 'Outro'];
const ANNOUNCE_DURATIONS: { label: string; minutes: number }[] = [
  { label: '15 min', minutes: 15 },
  { label: '1 hora', minutes: 60 },
  { label: '6 horas', minutes: 360 },
  { label: '24 horas', minutes: 1440 },
  { label: '3 dias', minutes: 4320 },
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
  { id: 'ban', label: 'Banir', icon: 'flag' },
  { id: 'banned', label: 'Banidos', icon: 'lock' },
  { id: 'photo', label: 'Remover foto', icon: 'image' },
  { id: 'moments', label: 'Remover momentos', icon: 'camera' },
  { id: 'promote', label: 'Trocar ID', icon: 'crown' },
  { id: 'panel', label: 'Tirar painel', icon: 'shield' },
  { id: 'room', label: 'Sala do usuário', icon: 'home' },
  { id: 'link', label: 'Vínculo', icon: 'shield' },
  { id: 'official', label: 'Salas oficiais', icon: 'home' },
];

/** Painel limitado da staff (UID 4–50): SÓ foto e momentos, nada além. */
const LIMITED_TABS: { id: Section; label: string; icon: IconName }[] = [
  { id: 'photo', label: 'Remover foto', icon: 'image' },
  { id: 'moments', label: 'Remover momentos', icon: 'camera' },
  // Atendimento do Suporte (ticket) é da staff 1–50; horário/escala
  // continua só UID 1–3 e o servidor esconde caso do acusado.
  { id: 'official', label: 'Suporte oficial', icon: 'chat' },
];

/** Título e explicação de cada aba, no topo da seção (design 2026-12-13). */
const SECTION_META: Record<Section, { title: string; desc: string }> = {
  ban: { title: 'Banir usuário', desc: 'Motivo, duração e protocolo aparecem na tela da pessoa.' },
  banned: { title: 'Banidos', desc: 'Suspensões ativas, com motivo e opção de desbanir.' },
  photo: { title: 'Remover foto', desc: 'Foto de perfil e fotos de capa do usuário selecionado.' },
  moments: { title: 'Remover momentos', desc: 'Posts do usuário selecionado no Momento.' },
  promote: { title: 'Trocar ID', desc: 'Promova o usuário para um ID administrativo livre.' },
  panel: { title: 'Tirar painel', desc: 'Controle o acesso dos ADMs ao painel /pn.' },
  room: { title: 'Sala do usuário', desc: 'ID numérico permanente da sala, banir só a sala e reset.' },
  link: { title: 'Vínculo da conta', desc: 'Identificar sessão, UID e e-mail e reparar sem deletar nem resetar.' },
  official: { title: 'Salas oficiais', desc: 'Bem-vindo ao Fallou, Sala de Jogos e Suporte Fallou: horários (Brasília), escala UID 1–50 e tickets privados. Só abre por comando no chat oficial; horário é do atendimento.' },
};

/**
 * Painel de administração — abre digitando /pn no canal oficial.
 * Hierarquia (Gabriel, 2026-12-12): UID 1–3 painel completo de dono;
 * UID 4–50 painel limitado (só remoção de foto e de momentos); usuário
 * comum não abre nada. Entregas viram linhas em admin_grants (migração
 * 020) e o destinatário resgata ao abrir o app; avisos chegam no canal
 * oficial da pessoa.
 */
interface PanelDraft {
  target?: CloudContact; sendKind?: SendKind; frameId?: string;
  crystals?: string; sendReason?: string;
}
function loadPanelDraft(uid: string): PanelDraft {
  try {
    const raw = window.sessionStorage.getItem(`fallou.pn.draft.${uid}`);
    return raw ? (JSON.parse(raw) as PanelDraft) : {};
  } catch {
    return {};
  }
}

export default function AdminPanel({ me, onClose }: { me: Profile; onClose: () => void }) {
  const [initialDraft] = useState<PanelDraft>(() => loadPanelDraft(me.uid));
  const [renderNow] = useState(() => Date.now());
  const baseAccess = adminPanelAccess(me.uid);
  // Acesso conferido na nuvem (migração 024): painel retirado não abre,
  // e se tirarem com ele aberto, fecha sozinho na reconferência.
  const panelAccess = useAdminPanelAccess(me.uid, Boolean(baseAccess));
  const access = panelAccess.access;
  const [section, setSection] = useState<Section>(baseAccess === 'limited' ? 'photo' : 'ban');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<CloudContact[]>([]);
  const [searchState, setSearchState] = useState<'idle' | 'loading' | 'error' | 'empty' | 'done'>('idle');
  const [confirmWelcome, setConfirmWelcome] = useState(false);
  // Re-login Google do painel: um disparo só, botão travado até o retorno
  // (no APK a página não descarrega) ou timeout — ver oauthReturn.ts.
  const [googleOpening, setGoogleOpening] = useState(false);
  const [target, setTarget] = useState<CloudContact | null>(initialDraft.target?.uid ? initialDraft.target : null);
  const [frameId, setFrameId] = useState(() => initialDraft.frameId ?? GRANTABLE_FRAMES.find((i) => (i.id !== 'frame-oficial' && i.id !== 'frame-selo-oficial') || me.uid === '1')?.id ?? '');
  const [frameDays, setFrameDays] = useState<number | undefined>(31);
  const [crystals, setCrystals] = useState(initialDraft.crystals ?? '1000');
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
  const roomSeqRef = useRef(0);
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
  // Painel refinado (84/100): navegação inferior + fluxo Enviar em passos.
  const [view, setView] = useState<PanelView>('today');
  const [searchMode, setSearchMode] = useState<SearchMode>('recent');
  const [sendStep, setSendStep] = useState<1 | 2 | 3>(1);
  const [sendKind, setSendKind] = useState<SendKind>(initialDraft.sendKind ?? 'frame');
  const [sendReason, setSendReason] = useState(initialDraft.sendReason ?? 'Recompensa');
  const [sendReasonOther, setSendReasonOther] = useState('');
  const [crystalConfirm, setCrystalConfirm] = useState('');
  const [sendError, setSendError] = useState('');
  const [sendDone, setSendDone] = useState('');
  const [exitSheet, setExitSheet] = useState(false);
  const [snapshots, setSnapshots] = useState<Map<string, AdminUserSnapshot>>(new Map());
  const [snapshotError, setSnapshotError] = useState('');
  // Snapshot ausente (069 fora de produção) não é erro permanente no
  // cartão: saldo fica desconhecido e o cristal destrava com
  // confirmação explícita, sem alerta vermelho a cada busca.
  const [snapshotMissing, setSnapshotMissing] = useState(false);
  const [crystalUnknownAck, setCrystalUnknownAck] = useState(false);
  const [selfPickError, setSelfPickError] = useState('');
  const [reports, setReports] = useState<Report[] | null>(null);
  const [reportsError, setReportsError] = useState(false);
  const [selectedReportId, setSelectedReportId] = useState('');
  const [reportDecisionReason, setReportDecisionReason] = useState('');
  const [reportBanDays, setReportBanDays] = useState<number | undefined>(7);
  const [confirmReport, setConfirmReport] = useState<'punish' | 'dismiss' | ''>('');
  const [reportProof, setReportProof] = useState<MomentPost | null>(null);
  const [audit, setAudit] = useState<AdminAuditEntry[] | null>(null);
  const [auditError, setAuditError] = useState('');
  const [annKind, setAnnKind] = useState<AnnouncementKind>('general');
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annScheduled, setAnnScheduled] = useState(false);
  const [annStart, setAnnStart] = useState('');
  const [annDuration, setAnnDuration] = useState(60);
  const [annConfirm, setAnnConfirm] = useState(false);
  const [announcements, setAnnouncements] = useState<GlobalAnnouncement[] | null>(null);
  const [announcementsError, setAnnouncementsError] = useState('');
  const [confirmCancelAnn, setConfirmCancelAnn] = useState('');
  const [linkDiagnosis, setLinkDiagnosis] = useState<AccountLinkDiagnosis | null>(null);
  const [linkLoading, setLinkLoading] = useState(false);
  const [linkError, setLinkError] = useState('');
  const [linkReason, setLinkReason] = useState('Reparo de vínculo pelo painel');
  const [confirmLinkRepair, setConfirmLinkRepair] = useState(false);
  const [linkConfirmUid, setLinkConfirmUid] = useState('');
  const [uidResetPreview, setUidResetPreview] = useState<UidResetPreview | null>(null);
  const [uidResetLoading, setUidResetLoading] = useState(false);
  const [uidResetReason, setUidResetReason] = useState('');
  const [confirmUidReset, setConfirmUidReset] = useState(false);
  const [uidResetConfirmUid, setUidResetConfirmUid] = useState('');
  const [roomCaps, setRoomCaps] = useState<RoomPanelCapabilities | null>(null);
  const [targetRoom, setTargetRoom] = useState<AdminTargetRoomState | null>(null);
  const [targetRoomLoading, setTargetRoomLoading] = useState(false);
  const grantKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const annKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const dirtyRef = useRef(false);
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

  // Sala do usuário: capacidades do servidor (ponte 086 / 074) e
  // código/estado reais da sala do alvo antes de habilitar botão.
  // Sem isso o painel liberava Desbanir fantasma e travava o
  // reset do UID 1 sem explicar (relato Gabriel, 2026-12-18).
  const loadTargetRoom = async (uid: string) => {
    const seq = ++roomSeqRef.current;
    setTargetRoomLoading(true);
    const [caps, state] = await Promise.all([
      getRoomPanelCapabilities().catch(() => null),
      getAdminTargetRoomState(uid).catch(() => null),
    ]);
    if (seq !== roomSeqRef.current) return; // trocou de pessoa no meio
    setRoomCaps(caps);
    setTargetRoom(state);
    setTargetRoomLoading(false);
  };
  useEffect(() => {
    if (section !== 'room' || access !== 'full' || !target) return;
    let alive = true;
    setTargetRoomLoading(true);
    void Promise.all([
      getRoomPanelCapabilities().catch(() => null),
      getAdminTargetRoomState(target.uid).catch(() => null),
    ]).then(([caps, state]) => {
      if (!alive) return;
      setRoomCaps(caps);
      setTargetRoom(state);
      setTargetRoomLoading(false);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, target?.uid, access]);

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
    // ID exato mostra só aquela pessoa (nada de parecidos embaixo);
    // nome filtra pelo nome; e-mail é achado no servidor sem expor.
    let visible = found.filter((c) => c.uid !== OFFICIAL_UID);
    if (/^\d+$/.test(q)) visible = visible.filter((c) => c.uid === q);
    else if (searchMode === 'name' && q) {
      const plain = (v: string) => v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      visible = visible.filter((c) => plain(c.name).includes(plain(q)));
    }
    setResults(visible);
    setSearchState(failed ? 'error' : visible.length === 0 ? 'empty' : 'done');
  };

  // Ao abrir, lista os usuários mais recentes; digitando, busca sozinho.
  useEffect(() => {
    if (!access) return;
    const t = window.setTimeout(() => void search(query), query ? 350 : 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, access, searchMode]);

  // Saldo/posse/baú de quem está na busca (069): uma chamada só.
  useEffect(() => {
    if (access !== 'full' || results.length === 0) return;
    let alive = true;
    void getAdminUserSnapshots(results.map((c) => c.uid), me.uid).then((r) => {
      if (!alive) return;
      if (r.ok) {
        setSnapshots((cur) => new Map([...cur, ...r.snapshots]));
        setSnapshotError('');
        setSnapshotMissing(false);
      } else if (r.missing) {
        setSnapshotMissing(true);
        setSnapshotError('');
      } else {
        setSnapshotMissing(false);
        setSnapshotError(r.error);
        if (r.needsGoogle) setGoogleEmail(null);
      }
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results, access]);

  const loadReports = async () => {
    const cloud = await listReportsOnCloud().catch(() => null);
    // Fila só de pendentes: decidida some e não ressuscita no reload.
    setReports(mergePendingReports(loadReportsLocal(), cloud));
    setReportsError(cloud === null);
  };
  useEffect(() => {
    if (access !== 'full') return;
    void loadReports();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [access]);
  // Recarrega ao entrar na fila: denúncia que chegou (ou foi decidida
  // na engrenagem) com o painel já aberto aparecia/sumia só na
  // engrenagem, que monta de novo a cada abertura — no /pn a fila
  // ficava velha e o Descartar "não aparecia".
  useEffect(() => {
    if (view !== 'reports' || access !== 'full') return;
    void loadReports();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, access]);

  const loadAudit = async () => {
    setAudit(null);
    setAuditError('');
    const r = await listAdminAudit(me.uid);
    if (r.ok) setAudit(r.entries);
    else {
      setAuditError(r.error);
      if (r.needsGoogle) setGoogleEmail(null);
    }
  };
  useEffect(() => {
    if (view === 'log' && access === 'full') void loadAudit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, access]);

  const loadAnnouncements = async () => {
    const r = await listAdminAnnouncements(me.uid);
    if (r.ok) {
      setAnnouncements(r.announcements);
      setAnnouncementsError('');
    } else {
      setAnnouncements([]);
      setAnnouncementsError(r.error);
      if (r.needsGoogle) setGoogleEmail(null);
    }
  };
  useEffect(() => {
    if (view === 'announce' && access === 'full') void loadAnnouncements();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, access]);

  // Prova da denúncia de Momento: o id do post viaja no detalhe.
  const selectedReport = (reports ?? []).find((r) => r.id === selectedReportId) ?? null;
  useEffect(() => {
    if (!selectedReport) return;
    const match = selectedReport.details.match(/post\s+(\S+)/);
    if (!match) return;
    let alive = true;
    void listMomentsByUserOnCloud(selectedReport.targetUid).then((list) => {
      if (!alive || !list) return;
      setReportProof(list.find((post) => post.id === match[1]) ?? null);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedReportId]);

  // Envio pela metade fica guardado neste aparelho (só o rascunho,
  // restaurado no estado inicial acima).
  const sendDirty = Boolean(
    target && view === 'send' && sendStep > 1,
  ) || Boolean(annTitle.trim() || annBody.trim());
  useEffect(() => {
    dirtyRef.current = sendDirty && !sendDone;
  }, [sendDirty, sendDone]);
  useEffect(() => {
    try {
      if (target && view === 'send' && !sendDone) {
        window.sessionStorage.setItem(
          `fallou.pn.draft.${me.uid}`,
          JSON.stringify({ target, sendKind, frameId, crystals, sendReason }),
        );
      }
    } catch { /* sem storage, segue sem rascunho */ }
  }, [target, view, sendKind, frameId, crystals, sendReason, sendDone, me.uid]);
  const clearDraft = () => {
    try { window.sessionStorage.removeItem(`fallou.pn.draft.${me.uid}`); } catch { /* ok */ }
  };

  // Voltar do celular: o painel é UMA camada da pilha comum
  // (backStack.ts) — sem entrada própria no histórico, sem entrada
  // morta ao fechar pelo X e sem duplicar com a conversa de trás.
  // Envio pela metade: voltar abre a folha de saída e veta o
  // fechamento; na folha, voltar = continuar aqui (cancelar).
  // Passo do fluxo Enviar e denúncia aberta são passos: voltam um
  // passo. As abas do painel (Hoje/Denúncias/Enviar/...) são sub-abas
  // e não empilham. Confirmação destrutiva aberta: voltar cancela.
  useBackClose(
    true,
    () => {
      if (dirtyRef.current) {
        setExitSheet(true);
        return false;
      }
      onClose();
    },
    BACK_PRIORITY.screen,
    'painel-pn',
  );
  useBackClose(exitSheet, () => setExitSheet(false), BACK_PRIORITY.modal, 'pn-sair-sem-enviar');
  useBackClose(
    view === 'send' && sendStep > 1,
    () => setSendStep((step) => (step > 1 ? ((step - 1) as 1 | 2 | 3) : step)),
    BACK_PRIORITY.step,
    'pn-enviar-passo',
  );
  useBackClose(
    !!selectedReportId,
    () => setSelectedReportId(''),
    BACK_PRIORITY.step,
    'pn-denuncia-aberta',
  );
  useBackClose(confirmBan, () => setConfirmBan(false), BACK_PRIORITY.modal, 'pn-confirmar-ban');
  useBackClose(confirmPhoto, () => setConfirmPhoto(false), BACK_PRIORITY.modal, 'pn-confirmar-foto');
  useBackClose(confirmPromote, () => setConfirmPromote(false), BACK_PRIORITY.modal, 'pn-confirmar-promover');
  useBackClose(confirmPanel, () => setConfirmPanel(false), BACK_PRIORITY.modal, 'pn-confirmar-painel');
  useBackClose(confirmWelcome, () => setConfirmWelcome(false), BACK_PRIORITY.modal, 'pn-confirmar-bau');
  useBackClose(!!confirmReport, () => setConfirmReport(''), BACK_PRIORITY.modal, 'pn-confirmar-denuncia');
  useBackClose(annConfirm, () => setAnnConfirm(false), BACK_PRIORITY.modal, 'pn-confirmar-aviso');
  useBackClose(!!confirmCancelAnn, () => setConfirmCancelAnn(''), BACK_PRIORITY.modal, 'pn-confirmar-cancelar-aviso');
  useBackClose(!!confirmMomentId, () => setConfirmMomentId(''), BACK_PRIORITY.modal, 'pn-confirmar-momento');

  const requestClose = () => {
    if (dirtyRef.current) {
      setExitSheet(true);
      return;
    }
    onClose();
  };
  const forceClose = () => {
    clearDraft();
    setExitSheet(false);
    dirtyRef.current = false;
    onClose();
  };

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
            onClick={requestClose}
            className="pn-btn-secondary mt-6" style={{ width: 'auto', marginInline: 'auto', paddingInline: 28 }}
          >
            ‹ Voltar ao app
          </button>
        </main>
      </div>
    );
  }
  // Distribuir diamantes é SÓ do UID 1 (Gabriel, 2026-12-12): UID 2/3
  // abrem o painel completo, mas sem essa aba — e o banco também trava.
  const tabs = access === 'full' ? FULL_TABS : LIMITED_TABS;
  // Oficial e Constelação primeiro na grade (são as do painel).
  const grantableFrames = [...GRANTABLE_FRAMES].sort((a, b) => {
    const rank = (id: string) =>
      id === 'frame-oficial' ? 0 : id === 'frame-constelacao' ? 1 : 2;
    // Únicas primeiro: só-painel, depois as 6 Constelações do Pet.
    const panelRank = (i: (typeof GRANTABLE_FRAMES)[number]) =>
      i.unlock.type === 'panel' ? 0 : i.unlock.type === 'welcome' ? 1 : 2;
    return rank(a.id) - rank(b.id) || panelRank(a) - panelRank(b);
  });

  const pickTarget = (c: CloudContact) => {
    setTarget(c);
    // Sala da pessoa anterior nunca fica na tela para a nova:
    // limpa estado/capacidades e invalida leitura em andamento.
    roomSeqRef.current += 1;
    setTargetRoom(null);
    setRoomCaps(null);
    setTargetRoomLoading(true);
    setPanelState(null);
    setCrystalUnknownAck(false);
    setSelfPickError('');
    setConfirmBan(false);
    setConfirmPhoto(false);
    setConfirmMomentId('');
    setConfirmPromote(false);
    setConfirmPanel(false);
    setConfirmWelcome(false);
    setPanelReason('');
    setMoments(null);
    setSendDone('');
    setSendError('');
    setCrystalConfirm('');
    setLinkDiagnosis(null);
    setLinkError('');
    setConfirmLinkRepair(false);
    setLinkConfirmUid('');
    setUidResetPreview(null);
    setConfirmUidReset(false);
    setUidResetConfirmUid('');
    grantKeyRef.current = null;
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

  const loadLinkDiagnosis = async () => {
    const t = needTarget();
    if (!t || linkLoading || !(await ensureAccess('full'))) return;
    setLinkLoading(true);
    setLinkError('');
    setConfirmLinkRepair(false);
    const result = await diagnoseAccountLink(t.uid, me.uid);
    setLinkLoading(false);
    if (!result.ok) {
      if (result.needsGoogle) setGoogleEmail(null);
      setLinkDiagnosis(null);
      setLinkError(result.error);
      return;
    }
    setLinkDiagnosis(result.diagnosis);
  };

  const repairLink = async () => {
    const t = needTarget();
    if (!t || acting || me.uid !== '1' || !linkDiagnosis?.canRepair) return;
    if (!confirmLinkRepair) {
      setConfirmLinkRepair(true);
      return;
    }
    if (!(await ensureAccess('full')) || !claimActing()) return;
    const result = await repairAccountLink({
      targetUid: t.uid,
      byUid: me.uid,
      reason: linkReason,
      confirmUid: linkConfirmUid,
    });
    releaseActing();
    setConfirmLinkRepair(false);
    if (!result.ok) {
      if (result.needsGoogle) setGoogleEmail(null);
      setLinkError(result.error);
      return;
    }
    setLinkError('');
    setLinkDiagnosis(result.diagnosis);
    showNotice(
      result.diagnosis.alreadyOk
        ? `Vínculo de ${t.name} (UID ${t.uid}) já estava certo. Nada foi alterado.`
        : `Vínculo de ${t.name} (UID ${t.uid}) reparado sem deletar nem resetar a conta. Está no Registro.`,
    );
  };

  const loadUidResetPreview = async () => {
    const t = needTarget();
    if (!t || uidResetLoading || me.uid !== '1' || !(await ensureAccess('full'))) return;
    setUidResetLoading(true);
    setLinkError('');
    setConfirmUidReset(false);
    const result = await previewUidReset(t.uid, me.uid);
    setUidResetLoading(false);
    if (!result.ok) {
      if (result.needsGoogle) setGoogleEmail(null);
      setUidResetPreview(null);
      setLinkError(result.error);
      return;
    }
    setUidResetPreview(result.preview);
  };

  const doUidReset = async () => {
    const t = needTarget();
    if (!t || acting || me.uid !== '1' || !uidResetPreview?.eligible) return;
    if (!confirmUidReset) {
      setConfirmUidReset(true);
      return;
    }
    if (!(await ensureAccess('full')) || !claimActing()) return;
    const result = await resetOldUid({
      targetUid: t.uid,
      byUid: me.uid,
      reason: uidResetReason,
      confirmUid: uidResetConfirmUid,
    });
    releaseActing();
    setConfirmUidReset(false);
    if (!result.ok) {
      if (result.needsGoogle) setGoogleEmail(null);
      setLinkError(result.error);
      return;
    }
    setLinkError('');
    setUidResetPreview(null);
    setUidResetConfirmUid('');
    setLinkDiagnosis(null);
    setTarget({ ...t, uid: result.reset.newUid });
    showNotice(
      `UID de ${t.name} resetado de ${result.reset.oldUid} para ${result.reset.newUid} sem deletar a conta (${result.reset.referencesMoved} referências migradas). Está no Registro.`,
    );
  };

  /** Aviso no canal oficial do destinatário (identidade Fallou Oficial).
   * Devolve se gravou: quem anuncia "a pessoa foi avisada" confere. */
  const notifyOfficial = async (toUid: string, text: string): Promise<boolean> => {
    const sent = await sendDirectMessage(OFFICIAL_UID, toUid, text, undefined, { official: true });
    return sent !== null;
  };


  const effectiveSendReason = (): string =>
    sendReason === 'Outro' ? sendReasonOther.trim() : sendReason;
  /** Mesma intenção = mesma chave (retry não duplica); mudou, chave nova. */
  const grantKey = (fingerprint: string): string => {
    if (grantKeyRef.current?.fingerprint !== fingerprint) {
      grantKeyRef.current = { fingerprint, key: newIdempotencyKey() };
    }
    return grantKeyRef.current.key;
  };
  /** Grava no Registro e devolve o aviso se não gravou (nunca silencia). */
  const auditNote = async (action: string, targetUid?: string, reason?: string): Promise<string> => {
    const recorded = await recordAdminAction({ action, targetUid, reason });
    if (recorded.ok) return '';
    return recorded.missing
      ? ' Registro aguardando a ponte 091: a ação valeu, mas não ficou registrada.'
      : ' A ação valeu, mas o Registro não gravou desta vez.';
  };
  const targetSnapshot = target ? snapshots.get(target.uid) : undefined;
  const sendBlockReason = !target
    ? 'Escolha a pessoa primeiro.'
    : target.uid === me.uid && me.uid !== '1'
      ? 'Autoenvio recusado: é só do UID 1. UID 2 e 3 não enviam para si mesmos.'
      : target.banned
        ? 'Esta pessoa está banida: o envio fica travado até desbanir.'
        : '';

  const sendFrame = async (): Promise<boolean> => {
    const t = needTarget();
    if (!t || acting || !(await ensureAccess('full'))) return false;
    const item = grantableFrames.find((i) => i.id === frameId);
    if (!item) return false;
    const permanentByRule =
      item.id === 'frame-oficial' || item.unlock.type === 'welcome';
    const days = permanentByRule ? undefined : frameDays;
    const reason = effectiveSendReason();
    if (!claimActing()) return false;
    const result = await createAdminGrant({
      toUid: t.uid,
      kind: 'frame',
      itemId: item.id,
      durationDays: days,
      createdBy: me.uid,
      reason,
      idempotencyKey: grantKey(`frame|${t.uid}|${item.id}|${days ?? 'perm'}|${reason}`),
    });
    if (!result.ok) {
      releaseActing();
      if (result.needsGoogle) setGoogleEmail(null);
      setSendError(result.error);
      return false;
    }
    if (result.already) {
      releaseActing();
      grantKeyRef.current = null;
      clearDraft();
      setSendDone(`Este envio já estava registrado para ${t.name} (UID ${t.uid}) — nada foi duplicado. Confira no Registro.`);
      return true;
    }
    // Prazo que vale é o que o servidor gravou (v1: 30 viraria 31).
    const grantedDays = result.grant.durationDays;
    const registroNote = result.fallback
      ? ' Enviado pelo caminho antigo: Registro e trava anti-duplicação aguardando a ponte 091 — não repita sem conferir com a pessoa.'
      : ' Está no Registro.';
    // Aviso aguardado e sem antecipar: a moldura só entra na mochila
    // quando a pessoa abrir o app e resgatar a entrega.
    const notified = await notifyOfficial(
      t.uid,
      `Uma moldura "${item.name}"${grantedDays ? ` por ${grantedDays} dias` : ' permanente'} foi enviada para você! Ela entra na sua mochila quando você abrir o app (Eu → Minha mochila).`,
    );
    releaseActing();
    grantKeyRef.current = null;
    clearDraft();
    setSendDone(
      (notified
        ? `Moldura "${item.name}" enviada para ${t.name} (UID ${t.uid})${grantedDays ? ` por ${grantedDays} dias` : ' permanente'}. Entra na mochila quando a pessoa abrir o app; ela foi avisada no canal oficial.`
        : `Moldura "${item.name}" enviada para ${t.name} (UID ${t.uid})${grantedDays ? ` por ${grantedDays} dias` : ' permanente'}. Entra na mochila quando a pessoa abrir o app. O aviso no canal oficial não foi gravado; avise por outro caminho.`)
      + registroNote,
    );
    return true;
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
    const audit = await auditNote('welcome_reward', t.uid, 'Recompensa de primeiro usuário pelo painel');
    const notified = await notifyOfficial(
      t.uid,
      `Sua recompensa de primeiro usuário foi concedida pela equipe: moldura "${item?.name ?? 'Constelação do seu pet'}" permanente e ${result.crystals.toLocaleString('pt-BR')} cristais já estão na sua conta!`,
    );
    releaseActing();
    showNotice(
      `Recompensa de primeiro usuário concedida para ${t.name} (UID ${t.uid}): ${item?.name ?? result.frameId} vestida e ${result.crystals.toLocaleString('pt-BR')} cristais creditados.${notified ? ' A pessoa foi avisada no canal oficial.' : ' O aviso no canal oficial não foi gravado.'}${audit}`,
    );
  };

  const sendCrystals = async (): Promise<boolean> => {
    if (me.uid !== '1') {
      setSendError('Distribuir diamantes é só do UID 1.');
      return false;
    }
    const t = needTarget();
    if (!t || acting || !(await ensureAccess('full'))) return false;
    const amount = Number(crystals);
    if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_WALLET_BALANCE) {
      setSendError(
        `Digite de 1 a ${MAX_WALLET_BALANCE.toLocaleString('pt-BR')} diamantes (teto da carteira).`,
      );
      return false;
    }
    const reason = effectiveSendReason();
    if (!claimActing()) return false;
    const result = await createAdminGrant({
      toUid: t.uid,
      kind: 'crystals',
      amount,
      createdBy: me.uid,
      reason,
      idempotencyKey: grantKey(`crystals|${t.uid}|${amount}|${reason}`),
    });
    if (!result.ok) {
      releaseActing();
      if (result.needsGoogle) setGoogleEmail(null);
      setSendError(result.error);
      return false;
    }
    if (result.already) {
      releaseActing();
      grantKeyRef.current = null;
      clearDraft();
      setSendDone(`Este envio já estava registrado para ${t.name} (UID ${t.uid}) — nada foi duplicado. Confira no Registro.`);
      return true;
    }
    // DM oficial com o motivo e o estado real do crédito (snapshot
    // que o painel já carrega): migrada já está no saldo, não
    // migrada entra ao abrir/sincronizar, teto fica guardado.
    // Antes a DM prometia "quando você abrir o app" para todo mundo
    // e o motivo sumia para quem recebia.
    const walletState = panelRewardWalletState({
      crystalsBalance: targetSnapshot?.crystalsBalance,
      walletStatus: targetSnapshot?.walletStatus,
      amount,
      maxBalance: MAX_WALLET_BALANCE,
    });
    const notified = await notifyOfficial(
      t.uid,
      panelRewardDmText({ amount, reason, state: walletState }),
    );
    // Push de recompensa (app fechado): fato provado no servidor a
    // partir desta entrega; falha de push não desfaz nem duplica a
    // entrega — DM + detecção no extrato são a rede de segurança.
    void notifyUser(t.uid, me.uid, 'reward', { grantId: result.grant.id });
    releaseActing();
    grantKeyRef.current = null;
    clearDraft();
    setSendDone(
      (notified
        ? `${amount.toLocaleString('pt-BR')} cristais enviados para ${t.name} (UID ${t.uid}). ${panelRewardSentNote(walletState)} Ela foi avisada no canal oficial com o motivo.`
        : `${amount.toLocaleString('pt-BR')} cristais enviados para ${t.name} (UID ${t.uid}). ${panelRewardSentNote(walletState)} O aviso no canal oficial não foi gravado; avise por outro caminho.`)
      + (result.fallback
        ? ' Enviado pelo caminho antigo: Registro e trava anti-duplicação aguardando a ponte 091 — não repita sem conferir com a pessoa.'
        : ' Está no Registro.'),
    );
    return true;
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
    const auditBan = await auditNote('ban', t.uid, reason);
    setBanReason('');
    showNotice(
      (banDays
        ? `${t.name} (UID ${t.uid}) foi suspenso por ${banDays} ${banDays === 1 ? 'dia' : 'dias'} (protocolo #${info.protocol}). Ele sai do app em até 1 minuto e volta sozinho quando vencer.`
        : `${t.name} (UID ${t.uid}) foi banido permanentemente (protocolo #${info.protocol}). Ele sai do app em até 1 minuto.`) + auditBan,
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
    const auditUnban = await auditNote('unban', u.uid);
    releaseActing();
    showNotice(
      (notified
        ? `${u.name} (UID ${u.uid}) foi desbanido. A pessoa foi avisada no canal oficial.`
        : `${u.name} (UID ${u.uid}) foi desbanido. O aviso no canal oficial não foi gravado; avise a pessoa por outro caminho.`) + auditUnban,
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
    const auditPhoto = await auditNote('photo_remove', t.uid);
    releaseActing();
    showNotice(
      (notified
        ? `Fotos de ${t.name} (UID ${t.uid}) removidas. A pessoa foi avisada no canal oficial.`
        : `Fotos de ${t.name} (UID ${t.uid}) removidas. O aviso no canal oficial não foi gravado; avise a pessoa por outro caminho.`) + auditPhoto,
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
    const auditMoment = await auditNote('moment_remove', t.uid);
    releaseActing();
    showNotice(
      (notified
        ? `Momento de ${t.name} removido do feed. A pessoa foi avisada no canal oficial.`
        : `Momento de ${t.name} removido do feed. O aviso no canal oficial não foi gravado; avise a pessoa por outro caminho.`) + auditMoment,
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
    const auditRestore = await auditNote('moment_restore', t.uid);
    releaseActing();
    showNotice(
      (notified
        ? `Momento de ${t.name} restaurado no feed. A pessoa foi avisada no canal oficial.`
        : `Momento de ${t.name} restaurado no feed. O aviso no canal oficial não foi gravado; avise a pessoa por outro caminho.`) + auditRestore,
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
    const auditPromote = await auditNote('promote', newUid, `UID ${t.uid} virou UID ${newUid}`);
    releaseActing();
    setTarget({ ...t, uid: newUid, isAdmin: true });
    setResults((cur) => cur.map((c) => (c.uid === t.uid ? { ...c, uid: newUid, isAdmin: true } : c)));
    setNewUid('');
    void loadSlots();
    showNotice(
      (notified
        ? `${t.name} agora é UID ${newUid} (${role}). O ID novo atualiza em até 1 minuto em todos os aparelhos (perfil, busca e conversas), sem perder a conta. A pessoa foi avisada no canal oficial.`
        : `${t.name} agora é UID ${newUid} (${role}). O ID novo atualiza em até 1 minuto em todos os aparelhos, sem perder a conta. O aviso no canal oficial não foi gravado; avise a pessoa por outro caminho.`) + auditPromote,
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
    const auditPanel = await auditNote(revoked ? 'panel_revoke' : 'panel_restore', t.uid, result.state.reason);
    releaseActing();
    showNotice(
      (revoked
        ? `Painel de ${t.name} (UID ${t.uid}) retirado. Ele mantém conta, UID e TAG; /pn não abre mais para ele.`
        : `Painel de ${t.name} (UID ${t.uid}) devolvido.`) +
        (notified
          ? ' A pessoa foi avisada no canal oficial.'
          : ' O aviso no canal oficial não foi gravado; avise a pessoa por outro caminho.') + auditPanel,
    );
  };

  const refreshPanelState = async () => {
    if (!target || isAppOwner(target.uid)) return;
    setPanelStateLoading(true);
    setPanelState(await getAdminPanelState(target.uid));
    setPanelStateLoading(false);
  };

  /** Punir/descartar denúncia com motivo (069): punição é ban de verdade. */
  const decideReport = async (decision: 'punish' | 'dismiss') => {
    const report = selectedReport;
    if (!report || acting || !(await ensureAccess('full'))) return;
    const reason = reportDecisionReason.trim();
    if (!reason) {
      showNotice('Digite o motivo da decisão — ele é obrigatório.');
      return;
    }
    if (confirmReport !== decision) {
      setConfirmReport(decision);
      return;
    }
    if (!claimActing()) return;
    const result = await decideReportShared({
      report,
      decision,
      reason,
      banDays: decision === 'punish' ? reportBanDays : undefined,
      byUid: me.uid,
    });
    releaseActing();
    setConfirmReport('');
    if (!result.ok) {
      if (result.needsGoogle) setGoogleEmail(null);
      showNotice(result.error);
      return;
    }
    // Sucesso confirmado: sai da fila na hora e o badge recalcula.
    // Erro cai no retorno acima e mantém a denúncia na fila.
    setReports((cur) => (cur ?? []).filter((r) => r.id !== report.id));
    setSelectedReportId('');
    setReportProof(null);
    setReportDecisionReason('');
    if (decision === 'punish') {
      const notified = await notifyOfficial(
        report.targetUid,
        `Sua conta foi ${reportBanDays ? `suspensa por ${reportBanDays} ${reportBanDays === 1 ? 'dia' : 'dias'}` : 'banida permanentemente'} pela moderação do Fallou. Motivo: ${reason}${result.protocol ? ` Protocolo #${result.protocol}.` : ''}`,
      );
      showNotice(
        `${report.targetName} (UID ${report.targetUid}) foi ${reportBanDays ? `suspenso por ${reportBanDays} dias` : 'banido permanentemente'}${result.protocol ? ` (protocolo #${result.protocol})` : ''}. A denúncia foi decidida${result.fallback ? ' pelo caminho antigo; o Registro aguardando a ponte 091' : ' e está no Registro'}.${result.warning ? ` ${result.warning}` : ''}${notified ? '' : ' O aviso no canal oficial não foi gravado.'}`,
      );
    } else {
      showNotice(result.fallback
        ? `Denúncia contra ${report.targetName} (UID ${report.targetUid}) descartada. O motivo e o Registro aguardando a ponte 091 — ainda não ficam gravados.`
        : `Denúncia contra ${report.targetName} (UID ${report.targetUid}) descartada com motivo. Está no Registro.`);
    }
  };

  const announcementWindow = (): { startsAt: number; expiresAt: number } => {
    const startsAt = annScheduled && annStart
      ? new Date(annStart).getTime()
      : Date.now();
    return { startsAt, expiresAt: startsAt + annDuration * 60_000 };
  };

  const sendAnnouncement = async () => {
    if (acting || !(await ensureAccess('full'))) return;
    const title = annTitle.trim();
    const body = annBody.trim();
    if (!title || !body) {
      showNotice('Aviso precisa de título e texto.');
      return;
    }
    const { startsAt, expiresAt } = announcementWindow();
    if (!Number.isFinite(startsAt) || expiresAt <= Date.now()) {
      showNotice('Horário do aviso inválido: confira o início e a duração.');
      return;
    }
    if (!claimActing()) return;
    const fingerprint = `ann|${annKind}|${title}|${body}|${annScheduled ? startsAt : 'now'}|${annDuration}`;
    if (annKeyRef.current?.fingerprint !== fingerprint) {
      annKeyRef.current = { fingerprint, key: newIdempotencyKey() };
    }
    const result = await createGlobalAnnouncement({
      kind: annKind, title, body, startsAt, expiresAt,
      idempotencyKey: annKeyRef.current.key, byUid: me.uid,
    });
    releaseActing();
    if (!result.ok) {
      if (result.needsGoogle) setGoogleEmail(null);
      showNotice(result.error);
      return;
    }
    annKeyRef.current = null;
    pingAnnouncementsChanged();
    setAnnConfirm(false);
    setAnnTitle('');
    setAnnBody('');
    await loadAnnouncements();
    showNotice(result.already
      ? 'Este aviso já estava registrado — nada foi duplicado.'
      : startsAt > Date.now()
        ? `Aviso agendado para ${new Date(startsAt).toLocaleString('pt-BR')}. Ele aparece como bolha para todo o app e some sozinho ao expirar. Está no Registro.`
        : 'Aviso global enviado: a bolha aparece para todo o app, em qualquer tela ou sala, e some sozinha ao expirar. Está no Registro.');
  };

  const cancelAnnouncement = async (ann: GlobalAnnouncement) => {
    if (acting || !(await ensureAccess('full'))) return;
    if (confirmCancelAnn !== ann.id) {
      setConfirmCancelAnn(ann.id);
      return;
    }
    if (!claimActing()) return;
    const result = await cancelGlobalAnnouncement(ann.id, me.uid);
    releaseActing();
    setConfirmCancelAnn('');
    if (!result.ok) {
      if (result.needsGoogle) setGoogleEmail(null);
      showNotice(result.error);
      return;
    }
    pingAnnouncementsChanged();
    await loadAnnouncements();
    showNotice(`Aviso "${ann.title}" cancelado: some para todo mundo na próxima conferência.`);
  };

  const pendingReports = (reports ?? []).filter((r) => r.status === 'pendente').length;
  const goView = (next: PanelView) => {
    setView(next);
    setSendError('');
    if (next === 'send' && !target) setSendStep(1);
  };

  const selectedFrame = grantableFrames.find((i) => i.id === frameId);
  const frameGroups: { title: string; hint: string; items: typeof grantableFrames }[] = [
    {
      title: 'Constelações do Pet',
      hint: 'permanentes',
      items: grantableFrames.filter((i) => i.unlock.type === 'welcome'),
    },
    {
      title: 'Só do painel',
      hint: 'não estão na loja',
      items: grantableFrames.filter((i) => i.unlock.type === 'panel' && i.id !== 'frame-selo-oficial'),
    },
    {
      title: 'Oficial',
      hint: 'só UID 1 envia',
      items: grantableFrames.filter((i) => i.id === 'frame-oficial' || i.id === 'frame-selo-oficial'),
    },
    {
      title: 'Outras molduras do catálogo',
      hint: 'antigas e da loja',
      items: grantableFrames.filter(
        (i) => i.unlock.type !== 'welcome' && i.unlock.type !== 'panel' && i.id !== 'frame-oficial' && i.id !== 'frame-selo-oficial',
      ),
    },
  ];
  const crystalAmount = Number(crystals);
  const crystalAmountValid =
    Number.isInteger(crystalAmount) && crystalAmount > 0 && crystalAmount <= MAX_WALLET_BALANCE;
  const balanceBefore = targetSnapshot?.crystalsBalance ?? null;
  const greetingHour = new Date(renderNow).getHours();
  const greeting = greetingHour < 6 ? 'Boa madrugada' : greetingHour < 12 ? 'Bom dia' : greetingHour < 18 ? 'Boa tarde' : 'Boa noite';
  const lockedCard = (title: string, text: string) => (
    <div className="pn-card pn-section" data-testid="pn-locked">
      <p className="flex items-center gap-2 text-base font-bold text-paper">
        <Icon name="lock" size={18} /> {title}
      </p>
      <p className="pn-hint">{text}</p>
    </div>
  );
  const searchCard = (
    <div className="pn-card">
      <label className="pn-label">Usuário (UID, nome ou e-mail)</label>
      <div className="mt-2 flex gap-2">
        <input
          value={query}
          onChange={(e) => { const v=e.target.value.slice(0,60); setQuery(v); setSearchMode(!v.trim()?'recent':/^\d+$/.test(v.trim())?'id':v.includes('@')?'email':'name'); }}
          placeholder={
            searchMode === 'id' ? 'Ex.: 10000018'
              : searchMode === 'email' ? 'Ex.: maria@email.com'
                : searchMode === 'name' ? 'Ex.: Maria'
                  : 'Ex.: 10000018, Maria ou maria@email.com'
          }
          inputMode={searchMode === 'id' ? 'numeric' : searchMode === 'email' ? 'email' : 'text'}
          className="pn-input"
          data-testid="pn-search-input"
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
      <div className="mt-3 flex flex-wrap gap-1" role="tablist" aria-label="Tipo de busca">
        {([
          { id: 'id', label: 'ID' },
          { id: 'name', label: 'Nome' },
          { id: 'email', label: 'E-mail' },
          { id: 'recent', label: 'Recentes' },
        ] as { id: SearchMode; label: string }[]).map((chip) => (
          <button
            key={chip.id}
            role="tab"
            aria-selected={searchMode === chip.id}
            data-testid={`pn-search-mode-${chip.id}`}
            onClick={() => {
              setSearchMode(chip.id);
              if (chip.id === 'recent') setQuery('');
            }}
            className={`pn-chip ${searchMode === chip.id ? 'pn-chip-active' : ''}`}
          >
            {chip.label}
          </button>
        ))}
      </div>
      {me.uid === '1' && (
        <button
          className="pn-chip mt-3"
          data-testid="pn-pick-self"
          onClick={() => {
            setSelfPickError('');
            void getProfileOnCloud('1', { allowIncomplete: true })
              .then((c) => {
                if (c) { pickTarget(c); setSendStep(2); }
                else setSelfPickError('Não consegui carregar seu perfil (UID 1) agora. Confira a internet e toque em "Eu mesmo" de novo — ninguém foi selecionado.');
              })
              .catch(() => setSelfPickError('Não consegui carregar seu perfil (UID 1) agora. Confira a internet e toque em "Eu mesmo" de novo — ninguém foi selecionado.'));
          }}
        >
          Eu mesmo (UID 1)
        </button>
      )}
      {selfPickError && (
        <p className="pn-hint mt-3" role="alert" data-testid="pn-pick-self-error">{selfPickError}</p>
      )}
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
        <p className="pn-hint mt-3">Usuários mais recentes — toque para selecionar, ou busque por UID, nome ou e-mail. A busca acha até quem está banido.</p>
      )}
      {snapshotError && !snapshotMissing && access === 'full' && (
        <p className="pn-hint mt-3" role="alert">{snapshotError}</p>
      )}
      {results.length > 0 && (
        <div className="mt-3 space-y-1">
          {results.map((c) => {
            const snap = snapshots.get(c.uid);
            const isOwnerCard = c.uid === '1';
            return (
              <button
                key={c.uid}
                onClick={() => pickTarget(c)}
                data-testid={`pn-result-${c.uid}`}
                className={`pn-item ${target?.uid === c.uid ? 'pn-item-active' : ''} ${isOwnerCard ? 'pn-item-immune' : ''}`}
              >
                <AvatarBadge name={c.name} color={c.color} size={40} imageUrl={safeImageUrl(c.avatarUrl)} frameId={c.frameId} ownerUid={c.uid} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5 font-bold text-paper">
                    <span className="min-w-0 truncate">{c.name}{c.uid === me.uid ? ' — você' : ''}</span>
                    <AdminBadges uid={c.uid} size={14} />
                  </span>
                  <span className="block text-xs leading-relaxed text-faint/80">
                    UID {c.uid} · pet {petName(c.petId)}
                    {adminRoleLabel(c.uid) ? ` · ${adminRoleLabel(c.uid)}` : ''}
                    {snap && snap.crystalsBalance !== null
                      ? ` · saldo ${fmtNum(snap.crystalsBalance)} cristais${snap.goldBalance !== null ? ` e ${fmtNum(snap.goldBalance)} ouros` : ''}`
                      : snap?.walletStatus === 'not_migrated'
                        ? ' · saldo ainda no aparelho'
                        : access === 'full' && me.uid !== '1'
                          ? ' · saldo só o UID 1 vê'
                          : ''}
                    {snap && (snap.quarantinedCrystals || snap.quarantinedGold)
                      ? ` · quarentena ${fmtNum(snap.quarantinedCrystals ?? 0)} cristais/${fmtNum(snap.quarantinedGold ?? 0)} ouros`
                      : ''}
                    {snap && snap.pendingCrystals > 0
                      ? ` (+${fmtNum(snap.pendingCrystals)} a resgatar)`
                      : ''}
                  </span>
                  {(c.banned || isOwnerCard || c.panelRevokedAt) && (
                    <span className="mt-1 flex flex-wrap gap-1">
                      {isOwnerCard && <span className="pn-badge pn-badge-immune">Imune — ninguém pune, silencia ou bloqueia</span>}
                      {c.banned && <span className="pn-badge pn-badge-banned">Banido — envio travado até desbanir</span>}
                      {c.panelRevokedAt && <span className="pn-badge">painel retirado</span>}
                    </span>
                  )}
                </span>
                {target?.uid === c.uid && <Icon name="check" size={18} />}
              </button>
            );
          })}
        </div>
      )}
      {target && (
        <div className="pn-target">
          <AvatarBadge
            name={target.name}
            color={target.color}
            size={44}
            imageUrl={safeImageUrl(target.avatarUrl)}
            frameId={target.frameId}
            ownerUid={target.uid}
          />
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-1.5 font-bold text-paper">
              <span className="min-w-0 truncate">{target.name}</span>
              <AdminBadges uid={target.uid} size={14} />
              {target.uid === '1' && <span className="pn-badge pn-badge-immune">Imune — ninguém pune, silencia ou bloqueia</span>}
            </span>
            <span className="block text-xs text-faint/80">
              UID {target.uid} · pet {petName(target.petId)}
              {targetSnapshot && targetSnapshot.crystalsBalance !== null
                ? ` · saldo ${fmtNum(targetSnapshot.crystalsBalance)} cristais${targetSnapshot.goldBalance !== null ? ` e ${fmtNum(targetSnapshot.goldBalance)} ouros` : ''}`
                : targetSnapshot?.walletStatus === 'not_migrated'
                  ? ' · saldo ainda no aparelho'
                  : ''}
              {target.banned ? ' · banido' : ''}
            </span>
          </span>
          <span className="pn-target-badge">
            <Icon name="check" size={12} />
            Selecionado
          </span>
        </div>
      )}
      <p className="pn-hint">
        Confira o <strong>UID</strong> antes de continuar: nome parecido não é a mesma pessoa.
      </p>
    </div>
  );
  const reasonChips = (
    <>
      <label className="pn-label mt-5">Motivo <span className="text-cyan-300">{snapshotMissing ? '· Registro aguardando a ponte 091' : '· vai para o Registro'}</span></label>
      <div className="mt-2 flex flex-wrap gap-1">
        {SEND_REASONS.map((r) => (
          <button
            key={r}
            onClick={() => setSendReason(r)}
            className={`pn-chip ${sendReason === r ? 'pn-chip-active' : ''}`}
          >
            {r}
          </button>
        ))}
      </div>
      {sendReason === 'Outro' && (
        <input
          value={sendReasonOther}
          onChange={(e) => setSendReasonOther(e.target.value.slice(0, 200))}
          placeholder="Escreva o motivo"
          className="pn-input mt-2"
        />
      )}
    </>
  );
  const welcomeCard = me.uid === '1' && (
    <div className="pn-card pn-section" data-testid="pn-welcome-reward">
      <p className="text-sm font-bold text-paper">Recompensa de primeiro usuário</p>
      <p className="pn-hint mt-1">
        Botão próprio: moldura Constelação do pet da pessoa (permanente, já vestida)
        + 1.000 cristais, uma vez por conta. Se o baú bugou, conceda aqui.
        {targetSnapshot?.welcomeClaimed ? ' Esta pessoa já resgatou — nada é creditado de novo.' : ''}
      </p>
      {!confirmWelcome ? (
        <button
          onClick={() => {
            if (needTarget()) setConfirmWelcome(true);
          }}
          disabled={acting || Boolean(sendBlockReason) || targetSnapshot?.welcomeClaimed}
          className="pn-btn-secondary mt-3"
        >
          {targetSnapshot?.welcomeClaimed ? 'Já resgatou a recompensa' : 'Dar recompensa de primeiro usuário'}
        </button>
      ) : (
        <div className="mt-3 rounded-xl bg-paper/5 p-3 ring-1 ring-paper/15">
          <p className="text-sm text-paper">
            Conceder para <strong>{target?.name}</strong> (UID {target?.uid})
            {target?.petId ? <> — pet <strong>{petName(target.petId)}</strong>, moldura{' '}
            <strong>Constelação do {petName(target.petId)}</strong></> : ' — pet ainda não identificado na busca'}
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
  );

  return (
    <div className="pn-root fixed inset-0 z-[80] flex flex-col">
      <header className="pn-header">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={requestClose}
            className="pn-exit-pill"
            aria-label="Voltar ao app"
            data-testid="pn-exit"
          >
            <Icon name="chevronLeft" size={17} />
            Voltar ao app
          </button>
          <span className="min-w-0 flex-1 text-right">
            <span className="flex flex-wrap items-center justify-end gap-1.5">
              <span className="pn-title min-w-0">{me.name} · UID {me.uid}</span>
              <AdminBadges uid={me.uid} size={14} />
            </span>
            <span className="pn-subtitle">
              {access === 'full'
                ? me.uid === '1' ? 'dono do Fallou · Painel de administração' : `Painel completo — ${adminRoleLabel(me.uid)}`
                : `Painel da staff — ${adminRoleLabel(me.uid)}: só foto e Momentos`}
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
      </header>

      <main className="pn-main mx-auto w-full max-w-3xl flex-1 overflow-y-auto px-4">
        {needsGoogle && (
          <div className="pn-alert" data-testid="pn-google-banner">
            <p className="text-sm font-medium leading-relaxed text-amber-200">
              {access === 'full'
                ? 'Você está sem a sessão verificada do Google neste aparelho. Trocar ID, enviar diamantes/moldura, banir, decidir denúncia e aviso global só funcionam com ela (trava de segurança do banco) — sem ela, essas ações são recusadas.'
                : 'Você está sem a sessão verificada do Google neste aparelho. Remover foto e remover Momentos só funcionam com ela (trava de segurança do banco) — sem ela, essas ações são recusadas.'}
            </p>
            <button
              disabled={googleOpening}
              onClick={() => {
                if (googleOpening) return;
                setGoogleOpening(true);
                void signInWithGoogle().then((res) => {
                  if (!res.ok) {
                    setGoogleOpening(false);
                    setNotice('Não consegui abrir o login com o Google. Tente de novo.');
                    return;
                  }
                  window.setTimeout(() => setGoogleOpening(false), GOOGLE_LAUNCH_LOCK_MS);
                });
              }}
              className="pn-btn-secondary mt-3"
            >
              {googleOpening ? 'Aguardando o Google...' : 'Entrar com o Google agora'}
            </button>
            <p className="mt-2 text-center text-xs text-amber-200/70">
              Depois de entrar, volte ao canal oficial e digite /pn de novo.
            </p>
          </div>
        )}
        {notice && (
          <p className="pn-notice" role="status">{notice}</p>
        )}

        {view === 'today' && (
          <div className="pn-section">
            <h1 className="pn-h1">{greeting}, {me.name}</h1>
            <p className="pn-lead">
              O painel inteiro na sua mão. <strong>Enviar</strong> fica sempre no meio
              da barra, em todas as telas — moldura e cristal a um toque.
            </p>
            {access === 'full' ? (
              <>
                <div className="pn-hero-card">
                  <p className="text-lg font-bold text-paper">Enviar moldura ou cristais</p>
                  <p className="mt-1 text-sm leading-relaxed text-violet-100/85">
                    Pesquise pelo ID, escolha a pessoa e o que vai para ela.
                    {me.uid === '1'
                      ? ' Só você, UID 1, distribui cristais e a Moldura Oficial.'
                      : ' Cristais e a Moldura Oficial são só do UID 1 — para você ficam trancados.'}
                  </p>
                  <button
                    className="pn-btn-primary mt-4"
                    data-testid="pn-today-send"
                    onClick={() => { setSendStep(target ? 2 : 1); goView('send'); }}
                  >
                    Começar um envio
                    <Icon name="arrowRight" size={16} />
                  </button>
                </div>
                <button className="pn-menu-card" onClick={() => goView('reports')}>
                  <span className="min-w-0 flex-1 text-left">
                    <span className="block font-bold text-paper">
                      {pendingReports > 0
                        ? `${pendingReports} ${pendingReports === 1 ? 'denúncia esperando' : 'denúncias esperando'}`
                        : 'Denúncias'}
                    </span>
                    <span className="block text-sm text-faint/80">Olhe a prova, escolha, confira. Uma de cada vez.</span>
                  </span>
                  {pendingReports > 0 && <span className="pn-badge pn-badge-banned">{pendingReports} novas</span>}
                </button>
                <button className="pn-menu-card" onClick={() => goView('feedback')} data-testid="pn-today-feedback">
                  <span className="min-w-0 flex-1 text-left">
                    <span className="block font-bold text-paper">Perguntas e feedback</span>
                    <span className="block text-sm text-faint/80">
                      Fila do marketing para encaminhar ao WhatsApp pessoal do Gabriel.
                    </span>
                  </span>
                  <span className="pn-badge pn-badge-cyan">Fila</span>
                </button>
                <button className="pn-menu-card" onClick={() => goView('shop')} data-testid="pn-today-shop">
                  <span className="min-w-0 flex-1 text-left">
                    <span className="block font-bold text-paper">Loja de molduras</span>
                    <span className="block text-sm text-faint/80">
                      {me.uid === '1'
                        ? 'Trocar arte, subir do celular, preço, prazos e arquivar — rascunho no servidor, com prévia.'
                        : 'Ver a vitrine e as prévias. Alterar é só do UID 1.'}
                    </span>
                  </span>
                  <span className="pn-badge pn-badge-cyan">Loja</span>
                </button>
                <button className="pn-menu-card" onClick={() => goView('announce')} data-testid="pn-today-announce">
                  <span className="min-w-0 flex-1 text-left">
                    <span className="block font-bold text-paper">Anúncios</span>
                    <span className="block text-sm text-faint/80">
                      Anúncio geral para todo o app: manutenção, atividade ou novidade.
                    </span>
                  </span>
                  <span className="pn-badge">Enviar</span>
                </button>
                <button className="pn-menu-card" onClick={() => { setSection('link'); goView('people'); }} data-testid="pn-today-link">
                  <span className="min-w-0 flex-1 text-left">
                    <span className="block font-bold text-paper">Vínculo da conta</span>
                    <span className="block text-sm text-faint/80">
                      Identificar sessão, UID e e-mail e reparar sem deletar nem resetar.
                    </span>
                  </span>
                  <span className="pn-badge pn-badge-cyan">Diagnosticar</span>
                </button>
              </>
            ) : (
              <div className="pn-hero-card">
                <p className="text-lg font-bold text-paper">Painel da staff</p>
                <p className="mt-1 text-sm leading-relaxed text-violet-100/85">
                  Seu painel é só remoção de foto e de Momentos. Enviar, denúncias,
                  aviso global e Registro são do painel completo (UID 1, 2 ou 3).
                </p>
                <button
                  className="pn-btn-primary mt-4"
                  onClick={() => { setSection('photo'); goView('people'); }}
                >
                  Remover foto ou Momento
                  <Icon name="arrowRight" size={16} />
                </button>
              </div>
            )}
            <button className="pn-menu-card" onClick={() => goView('people')}>
              <span className="min-w-0 flex-1 text-left">
                <span className="block font-bold text-paper">Pessoas</span>
                <span className="block text-sm text-faint/80">Buscar por ID, nome ou e-mail — inclusive banidos.</span>
              </span>
              <span className="pn-badge pn-badge-cyan">Buscar</span>
            </button>
            {access === 'full' && (
              <button className="pn-menu-card" onClick={() => goView('log')}>
                <span className="min-w-0 flex-1 text-left">
                  <span className="block font-bold text-paper">Registro</span>
                  <span className="block text-sm text-faint/80">Quem fez o quê, com antes e depois. Nada se apaga.</span>
                </span>
                <span className="pn-badge">Ver</span>
              </button>
            )}
            <p className="pn-never-trapped">
              Nunca preso aqui dentro: “Voltar ao app” fica no topo de toda tela, e o botão
              voltar do celular fecha o painel caindo onde você estava.
            </p>
          </div>
        )}

        {view === 'today' && me.uid === '1' && (
          <AdminWalletQuarantine meUid={me.uid} showNotice={showNotice} />
        )}

        {view === 'shop' && access !== 'full' && lockedCard(
          'Loja trancada para a staff',
          'A loja de molduras é do painel completo (UID 1, 2 ou 3) e alterar é só do UID 1. Seu painel (UID 4–50) é só remoção de foto e de Momentos, em Pessoas.',
        )}
        {view === 'shop' && access === 'full' && (
          <AdminShopFrames me={me} showNotice={showNotice} />
        )}

        {view === 'feedback' && access !== 'full' && lockedCard(
          'Feedback trancado para a staff',
          'A fila de perguntas e feedback é do painel completo (UID 1, 2 ou 3). Seu painel (UID 4–50) é só remoção de foto e de Momentos, em Pessoas.',
        )}
        {view === 'feedback' && access === 'full' && (
          <AdminFeedbackQueue showNotice={showNotice} />
        )}

        {view === 'reports' && access !== 'full' && lockedCard(
          'Denúncias trancadas para a staff',
          'A fila de denúncias é do painel completo (UID 1, 2 ou 3). Seu painel (UID 4–50) é só remoção de foto e de Momentos, em Pessoas.',
        )}
        {view === 'reports' && access === 'full' && (
          <div className="pn-section">
            <h1 className="pn-h1">Denúncias</h1>
            <p className="pn-lead">
              Fila dentro do painel: Punir e Descartar ficam no cartão de cada
              denúncia pendente. Toque num deles, confira a prova e confirme —
              sempre com motivo obrigatório.
            </p>
            {reportsError && (
              <p className="pn-alert pn-alert-inline text-sm text-amber-200" role="alert">
                Sem conexão com o banco — mostrando só denúncias guardadas neste aparelho.
                Decidir exige a denúncia no servidor.
              </p>
            )}
            {reports === null && <p className="pn-empty">Carregando denúncias...</p>}
            {reports !== null && reports.length === 0 && (
              <div className="pn-empty">
                <p className="text-base font-semibold text-paper">Nenhuma denúncia por aqui</p>
                <p className="mt-1">Quando alguém denunciar um usuário, a denúncia aparece nesta fila.</p>
              </div>
            )}
            <div className="mt-3 space-y-2">
              {(reports ?? []).map((r) => {
                const reason = REPORT_REASONS.find((x) => x.value === r.reason);
                const selected = selectedReportId === r.id;
                return (
                  <div key={r.id} className={`pn-card ${selected ? 'pn-card-selected' : ''}`} style={{ padding: 16 }}>
                    <button
                      className="flex w-full items-start gap-3 text-left"
                      onClick={() => {
                        setSelectedReportId(selected ? '' : r.id);
                        setReportProof(null);
                        setReportDecisionReason('');
                        setConfirmReport('');
                      }}
                      data-testid={`pn-report-${r.id}`}
                    >
                      <AvatarBadge name={r.targetName} color="#7C5CFF" size={44} />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-bold text-paper">{r.targetName}</span>
                          <AdminBadges uid={r.targetUid} size={14} />
                          <span className={`pn-badge ${r.status === 'pendente' ? 'pn-badge-banned' : ''}`}>
                            {r.status === 'pendente' ? 'Pendente' : r.status === 'analisada' ? 'Punida' : 'Descartada'}
                          </span>
                          {r.pendingSync && <span className="pn-badge">só neste aparelho</span>}
                          {r.targetUid === '1' && <span className="pn-badge pn-badge-immune">UID 1 imune</span>}
                        </span>
                        <span className="mt-0.5 block text-xs text-faint/75">
                          UID {r.targetUid} · {r.targetType === 'room' ? 'Sala' : 'Usuário'} ·{' '}
                          {formatBanDateTime(r.at)} · denunciado por UID {r.reporterUid}
                        </span>
                        <span className="mt-1 block text-sm text-paper">
                          <strong>{reason?.label ?? r.reason}</strong>
                          {r.details ? <span className="text-faint/85"> — {r.details}</span> : null}
                        </span>
                        {r.decisionReason && (
                          <span className="mt-1 block text-xs text-faint/75">
                            Decisão de UID {r.decidedBy}: {r.decisionReason}
                            {r.punishmentDays ? ` (${r.punishmentDays} dias)` : ''}
                          </span>
                        )}
                      </span>
                      <Icon name={selected ? 'check' : 'chevronLeft'} size={18} />
                    </button>
                    {!selected && r.status === 'pendente' && (
                      <div className="mt-3 flex gap-2">
                        <button
                          onClick={() => {
                            setSelectedReportId(r.id);
                            setReportProof(null);
                            setReportDecisionReason('');
                            setConfirmReport('');
                          }}
                          disabled={acting || r.targetUid === '1' || r.targetUid === me.uid || (me.uid !== '1' && Number(r.targetUid) <= 3) || r.pendingSync || r.targetType === 'room'}
                          className="pn-btn-danger flex-1"
                          data-testid={`pn-report-punish-open-${r.id}`}
                        >
                          Punir
                        </button>
                        <button
                          onClick={() => {
                            setSelectedReportId(r.id);
                            setReportProof(null);
                            setReportDecisionReason('');
                            setConfirmReport('');
                          }}
                          disabled={acting || r.targetUid === me.uid || (me.uid !== '1' && Number(r.targetUid) <= 3) || r.pendingSync}
                          className="pn-btn-secondary flex-1"
                          data-testid={`pn-report-dismiss-open-${r.id}`}
                        >
                          Descartar
                        </button>
                      </div>
                    )}
                    {selected && r.status === 'pendente' && (
                      <div className="mt-4 border-t border-paper/10 pt-4">
                        <p className="pn-label">Prova</p>
                        {reportProof ? (
                          <div className="mt-2 flex items-start gap-3">
                            {safeImageUrl(reportProof.imageUrl) && (
                              <img
                                src={safeImageUrl(reportProof.imageUrl)}
                                alt="Foto do Momento denunciado"
                                loading="lazy"
                                decoding="async"
                                className="h-20 w-20 shrink-0 rounded-xl object-cover ring-1 ring-paper/10"
                              />
                            )}
                            <span className="min-w-0 text-sm leading-relaxed text-paper">
                              {reportProof.text || '(Momento sem texto)'}
                              <span className="mt-1 block text-xs text-faint/70">
                                Momento de {formatBanDateTime(reportProof.at)}
                                {reportProof.hidden ? ' · já removido do feed' : ''}
                              </span>
                            </span>
                          </div>
                        ) : (
                          <p className="pn-hint">
                            {r.details
                              ? `Relato de quem denunciou: “${r.details}”`
                              : 'Sem detalhe escrito — a prova é o motivo acima. Confira a pessoa em Pessoas antes de punir.'}
                          </p>
                        )}
                        <label className="pn-label mt-4">Motivo da decisão (obrigatório)</label>
                        <textarea
                          value={reportDecisionReason}
                          onChange={(e) => {
                            setReportDecisionReason(e.target.value.slice(0, 500));
                            setConfirmReport('');
                          }}
                          rows={3}
                          placeholder="Ex.: Ofensas repetidas em sala, prova conferida."
                          className="pn-input pn-textarea mt-2"
                          data-testid="pn-report-reason"
                        />
                        <label className="pn-label mt-4">Se punir, por quanto tempo?</label>
                        <div className="mt-2 flex flex-wrap gap-1">
                          {BAN_DAYS.map((d) => (
                            <button
                              key={d.label}
                              onClick={() => { setReportBanDays(d.days); setConfirmReport(''); }}
                              className={`pn-chip ${reportBanDays === d.days ? 'pn-chip-active' : ''}`}
                            >
                              {d.label}
                            </button>
                          ))}
                        </div>
                        {r.targetUid === '1' && (
                          <p className="pn-info mt-4">O UID 1 é imune: esta denúncia só pode ser descartada com motivo, e só pelo próprio UID 1.</p>
                        )}
                        {me.uid !== '1' && Number(r.targetUid) >= 1 && Number(r.targetUid) <= 3 && (
                          <p className="pn-info mt-4">Só o UID 1 decide denúncia contra UID 1, 2 ou 3 — punir e descartar ficam travados para você.</p>
                        )}
                        {r.targetUid === me.uid && (
                          <p className="pn-info mt-4">Você não decide denúncia contra você mesmo.</p>
                        )}
                        {r.pendingSync && (
                          <p className="pn-info mt-4">Esta denúncia ainda não está no servidor: decidir fica travado até ela sincronizar.</p>
                        )}
                        <div className="mt-4 flex gap-2">
                          <button
                            onClick={() => void decideReport('punish')}
                            disabled={acting || r.targetUid === '1' || r.targetUid === me.uid || (me.uid !== '1' && Number(r.targetUid) <= 3) || r.pendingSync || r.targetType === 'room'}
                            className="pn-btn-danger flex-1"
                            data-testid="pn-report-punish"
                          >
                            {acting ? 'Aplicando...' : confirmReport === 'punish'
                              ? `Confirmar punição (${reportBanDays ? `${reportBanDays} dias` : 'permanente'})?`
                              : 'Punir'}
                          </button>
                          <button
                            onClick={() => void decideReport('dismiss')}
                            disabled={acting || r.targetUid === me.uid || (me.uid !== '1' && Number(r.targetUid) <= 3) || r.pendingSync}
                            className="pn-btn-secondary flex-1"
                            data-testid="pn-report-dismiss"
                          >
                            {confirmReport === 'dismiss' ? 'Confirmar descarte?' : 'Descartar'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {view === 'send' && access !== 'full' && lockedCard(
          'Enviar trancado para a staff',
          'Enviar moldura e cristais é do painel completo (UID 1, 2 ou 3); cristais e a Moldura Oficial, só do UID 1. Seu painel (UID 4–50) é só remoção de foto e de Momentos, em Pessoas.',
        )}
        {view === 'send' && access === 'full' && sendError && (
          <div className="pn-section" data-testid="pn-send-error">
            <h1 className="pn-h1">Não foi aplicado</h1>
            <div className="pn-card pn-section">
              <p className="text-sm leading-relaxed text-paper">{sendError}</p>
              <p className="pn-hint">
                Nada saiu{sendKind === 'crystals' && balanceBefore !== null
                  ? `: o saldo de ${target?.name ?? 'quem receberia'} continua ${fmtNum(balanceBefore)} cristais`
                  : ''}. Se a resposta se perdeu no caminho, confira com a pessoa antes de
                repetir — no caminho antigo, repetir pode duplicar.
              </p>
              <div className="mt-4 flex gap-2">
                <button className="pn-btn-secondary flex-1" onClick={() => goView('log')}>
                  Conferir o Registro
                </button>
                <button
                  className="pn-btn-primary flex-1"
                  onClick={() => setSendError('')}
                >
                  Voltar e corrigir
                </button>
              </div>
            </div>
          </div>
        )}
        {view === 'send' && access === 'full' && !sendError && sendDone && (
          <div className="pn-section" data-testid="pn-send-done">
            <h1 className="pn-h1">Envio registrado</h1>
            <div className="pn-card pn-section">
              <p className="text-sm leading-relaxed text-paper">{sendDone}</p>
              <div className="mt-4 flex gap-2">
                <button className="pn-btn-secondary flex-1" onClick={() => goView('log')}>
                  Ver no Registro
                </button>
                <button
                  className="pn-btn-primary flex-1"
                  onClick={() => {
                    setSendDone('');
                    setSendStep(1);
                    setCrystalConfirm('');
                  }}
                >
                  Novo envio
                </button>
              </div>
            </div>
          </div>
        )}
        {view === 'send' && access === 'full' && !sendError && !sendDone && (
          <div className="pn-section">
            <p className="pn-step-label">
              Enviar · passo {sendStep} de 3 —{' '}
              {sendStep === 1 ? 'para quem?' : sendStep === 2 ? `o que vai para ${target?.name ?? 'a pessoa'}?` : 'conferir antes de valer'}
            </p>
            <div className="pn-step-bars" aria-hidden="true">
              {[1, 2, 3].map((n) => (
                <span key={n} className={sendStep >= n ? 'pn-step-bar-on' : ''} />
              ))}
            </div>
            <p className="pn-hint mt-2">1 Pessoa · 2 Escolher · 3 Conferir</p>

            {sendStep === 1 && (
              <>
                <h1 className="pn-h1">Pesquisar a pessoa</h1>
                <p className="pn-lead">
                  Digite o <strong>ID</strong> dela — ou o nome, ou o e-mail. A busca acha até quem está banido.
                </p>
                {searchCard}
                {sendBlockReason && target && <p className="pn-info mt-3">{sendBlockReason}</p>}
                <button
                  className="pn-btn-primary mt-4"
                  disabled={!target || Boolean(sendBlockReason)}
                  data-testid="pn-send-continue-person"
                  onClick={() => setSendStep(2)}
                >
                  {target ? `Continuar com ${target.name}` : 'Escolha a pessoa'}
                  <Icon name="arrowRight" size={16} />
                </button>
              </>
            )}

            {sendStep > 1 && target && (
              <div className="pn-target" style={{ marginTop: 0 }}>
                <AvatarBadge name={target.name} color={target.color} size={44} imageUrl={safeImageUrl(target.avatarUrl)} frameId={target.frameId} ownerUid={target.uid} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5 font-bold text-paper">
                    <span className="min-w-0 truncate">{target.name}</span>
                    <AdminBadges uid={target.uid} size={14} />
                    {target.uid === '1' && <span className="pn-badge pn-badge-immune">Imune</span>}
                  </span>
                  <span className="block text-xs text-faint/80">
                    UID {target.uid} · pet {petName(target.petId)}
                    {balanceBefore !== null ? ` · saldo ${fmtNum(balanceBefore)} cristais` : ''}
                  </span>
                </span>
                <button className="pn-chip" onClick={() => setSendStep(1)}>Trocar</button>
              </div>
            )}

            {sendStep === 2 && (
              <>
                <div className="pn-kind-tabs" role="tablist" aria-label="Tipo de envio">
                  <button
                    role="tab"
                    aria-selected={sendKind === 'frame'}
                    data-testid="pn-kind-frame"
                    className={sendKind === 'frame' ? 'pn-kind-tab-on' : ''}
                    onClick={() => setSendKind('frame')}
                  >
                    <Icon name="sparkles" size={16} /> Moldura
                  </button>
                  <button
                    role="tab"
                    aria-selected={sendKind === 'crystals'}
                    data-testid="pn-kind-crystals"
                    className={sendKind === 'crystals' ? 'pn-kind-tab-on' : ''}
                    onClick={() => setSendKind('crystals')}
                  >
                    <Icon name="gem" size={16} /> Cristais
                    {me.uid !== '1' && <Icon name="lock" size={13} />}
                  </button>
                </div>

                {sendKind === 'frame' && (
                  <div className="pn-card pn-section">
                    <h2 className="text-base font-bold text-paper">Escolher a moldura</h2>
                    {frameGroups.map((group) => group.items.length > 0 && (
                      <div key={group.title} className="mt-4">
                        <p className="pn-group-head">
                          <span>{group.title}</span>
                          <span className="text-cyan-300">{group.hint}</span>
                        </p>
                        <div className="mt-2 grid grid-cols-3 gap-2">
                          {group.items.map((item) => {
                            const owned = targetSnapshot?.ownedFrameIds.includes(item.id);
                            const officialLocked = (item.id === 'frame-oficial' || item.id === 'frame-selo-oficial') && me.uid !== '1';
                            const selected = frameId === item.id;
                            return (
                              <button
                                key={item.id}
                                disabled={owned || officialLocked}
                                onClick={() => setFrameId(item.id)}
                                data-testid={`pn-frame-${item.id}`}
                                className={`pn-frame-card ${selected ? 'pn-frame-card-active' : ''} ${owned || officialLocked ? 'pn-frame-card-off' : ''}`}
                              >
                                <span className="mb-2 flex items-center justify-center py-1">
                                  <AvatarBadge
                                    name={target?.name ?? 'Você'}
                                    color={target?.color ?? item.bg}
                                    size={52}
                                    imageUrl={safeImageUrl(target?.avatarUrl)}
                                    frameId={item.id}
                                  />
                                </span>
                                <span className="block text-xs font-bold leading-tight text-paper">{item.name}</span>
                                <span className="pn-badge mt-1">
                                  {officialLocked
                                    ? 'Só UID 1'
                                    : owned
                                      ? 'Já possui'
                                      : selected
                                        ? 'Selecionada'
                                        : item.unlock.type === 'welcome'
                                          ? 'Única'
                                          : item.unlock.type === 'panel'
                                            ? 'Só do painel'
                                            : item.id === 'frame-oficial' || item.id === 'frame-selo-oficial'
                                              ? 'Só UID 1'
                                              : 'Catálogo'}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                    {selectedFrame?.unlock.type === 'welcome'
                      && target?.petId
                      && selectedFrame.id !== `frame-constelacao-${target.petId}` && (
                      <p className="pn-alert pn-alert-inline mt-4 text-sm text-amber-200" role="alert">
                        Atenção: {selectedFrame.name} é de outro pet. O pet de {target.name} é{' '}
                        {petName(target.petId)} — confira antes de enviar.
                      </p>
                    )}
                    {selectedFrame && selectedFrame.id !== 'frame-oficial' && selectedFrame.unlock.type !== 'welcome' ? (
                      <>
                        <label className="pn-label mt-5">Por quanto tempo?</label>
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
                        <p className="pn-hint">Padrão 31 dias. Permanente só por escolha consciente.</p>
                      </>
                    ) : (
                      <p className="pn-hint mt-4">Esta moldura é permanente por regra — sem seletor de prazo.</p>
                    )}
                    {reasonChips}
                    <button
                      className="pn-btn-primary mt-5"
                      disabled={!selectedFrame || Boolean(sendBlockReason)
                        || targetSnapshot?.ownedFrameIds.includes(selectedFrame.id)
                        || ((selectedFrame.id === 'frame-oficial' || selectedFrame.id === 'frame-selo-oficial') && me.uid !== '1')
                        || !effectiveSendReason()}
                      data-testid="pn-send-continue-frame"
                      onClick={() => setSendStep(3)}
                    >
                      Conferir: {selectedFrame?.name ?? 'moldura'}
                      <Icon name="arrowRight" size={16} />
                    </button>
                    <p className="pn-hint text-center">A moldura entra na mochila da pessoa quando ela abrir o app.</p>
                  </div>
                )}

                {sendKind === 'crystals' && me.uid !== '1' && lockedCard(
                  'Cristais trancados para UID 2 e 3',
                  'Só o UID 1 distribui cristais/diamantes pelo painel — e o servidor recusa. Você pode enviar molduras (menos a Oficial e o Selo Oficial) na aba Moldura.',
                )}
                {sendKind === 'crystals' && me.uid === '1' && (
                  <div className="pn-card pn-section">
                    <h2 className="text-base font-bold text-paper">Enviar cristais</h2>
                    <p className="pn-hint">Só o UID 1 distribui. UID 2/3 veem esta tela trancada; staff nem vê.</p>
                    <label className="pn-label mt-4">Quantidade de cristais (diamantes)</label>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {CRYSTAL_PRESETS.map((amount) => (
                        <button
                          key={amount}
                          onClick={() => { setCrystals(String(amount)); setCrystalUnknownAck(false); }}
                          className={`pn-chip ${crystals === String(amount) ? 'pn-chip-active' : ''}`}
                        >
                          {fmtNum(amount)}
                        </button>
                      ))}
                    </div>
                    <input
                      value={crystals}
                      onChange={(e) => { setCrystals(e.target.value.replace(/[^\d]/g, '').slice(0, 8)); setCrystalUnknownAck(false); }}
                      inputMode="numeric"
                      placeholder="Outro valor — ex.: 750"
                      className="pn-input mt-2"
                      data-testid="pn-crystals-amount"
                    />
                    {balanceBefore !== null && crystalAmountValid ? (
                      <div className="pn-balance mt-4">
                        <p><span>Saldo dela agora</span><strong>{fmtNum(balanceBefore)} cristais</strong></p>
                        <p><span>Saldo dela depois</span><strong className="text-emerald-300">{fmtNum(balanceBefore + crystalAmount)} cristais</strong></p>
                        {(targetSnapshot?.pendingCrystals ?? 0) > 0 && (
                          <p><span>A resgatar de envios anteriores</span><strong>+{fmtNum(targetSnapshot?.pendingCrystals ?? 0)}</strong></p>
                        )}
                        <p><span>No extrato dela aparece</span><strong>Fallou</strong></p>
                      </div>
                    ) : (
                      <div className="pn-alert pn-alert-inline mt-4 text-sm text-amber-200" role="alert">
                        <p>
                          Saldo atual desconhecido{snapshotMissing ? ' (saldo e posse aguardando a ponte 091)' : snapshotError ? ` (${snapshotError})` : ' (ainda não conferido no servidor)'}.
                          Você pode enviar mesmo assim, mas sem saber quanto ela já tem nem se o teto da carteira vai cortar parte no resgate.
                        </p>
                        <label className="mt-3 flex items-start gap-2 font-medium text-paper">
                          <input
                            type="checkbox"
                            checked={crystalUnknownAck}
                            onChange={(e) => setCrystalUnknownAck(e.target.checked)}
                            data-testid="pn-crystals-unknown-ack"
                          />
                          <span>Entendi: vou enviar sem saber o saldo atual dela.</span>
                        </label>
                      </div>
                    )}
                    {reasonChips}
                    <button
                      className="pn-btn-primary mt-5"
                      disabled={!crystalAmountValid || (balanceBefore === null && !crystalUnknownAck) || Boolean(sendBlockReason) || !effectiveSendReason()}
                      data-testid="pn-send-continue-crystals"
                      onClick={() => { setCrystalConfirm(''); setSendStep(3); }}
                    >
                      Conferir envio de {crystalAmountValid ? fmtNum(crystalAmount) : '—'} cristais
                      <Icon name="arrowRight" size={16} />
                    </button>
                  </div>
                )}
                {welcomeCard}
              </>
            )}

            {sendStep === 3 && sendKind === 'frame' && selectedFrame && (
              <div className="pn-card pn-section">
                <h2 className="text-base font-bold text-paper">Conferir antes de valer</h2>
                <div className="mt-3 flex items-center gap-3">
                  <AvatarBadge name={target?.name ?? ''} color={target?.color ?? selectedFrame.bg} size={64} imageUrl={safeImageUrl(target?.avatarUrl)} frameId={selectedFrame.id} />
                  <span className="min-w-0 text-sm leading-relaxed text-paper">
                    <strong>{selectedFrame.name}</strong>
                    {selectedFrame.id === 'frame-oficial' || selectedFrame.unlock.type === 'welcome'
                      ? ' permanente'
                      : frameDays ? ` por ${frameDays} dias` : ' permanente'}
                    {' '}para <strong>{target?.name}</strong> (UID {target?.uid}, pet {petName(target?.petId)}).
                    <span className="block text-faint/80">Motivo: {effectiveSendReason()}{snapshotMissing ? ' · Registro aguardando a ponte 091' : ' · vai para o Registro'}.</span>
                  </span>
                </div>
                {selectedFrame.unlock.type === 'welcome'
                  && target?.petId
                  && selectedFrame.id !== `frame-constelacao-${target.petId}` && (
                  <p className="pn-alert pn-alert-inline mt-4 text-sm text-amber-200" role="alert">
                    Atenção: esta Constelação é de outro pet (o dela é {petName(target.petId)}).
                  </p>
                )}
                <div className="mt-5">
                  <HoldButton
                    label={`Segurar para enviar ${selectedFrame.name}`}
                    disabled={acting || Boolean(sendBlockReason)}
                    onHold={() => void sendFrame()}
                  />
                </div>
                <button className="pn-btn-secondary mt-2" onClick={() => setSendStep(2)}>
                  Voltar e trocar
                </button>
                <p className="pn-hint text-center">
                  Não repita enquanto envia. Se a resposta se perder, confira com a pessoa
                  antes de repetir — no caminho antigo, repetir pode duplicar.
                </p>
              </div>
            )}

            {sendStep === 3 && sendKind === 'crystals' && (
              <div className="pn-card pn-section">
                <h2 className="text-base font-bold text-paper">Enviar cristais</h2>
                {balanceBefore !== null && crystalAmountValid && (
                  <div className="pn-balance mt-3">
                    <p><span>Agora {target?.name} tem</span><strong>{fmtNum(balanceBefore)} cristais</strong></p>
                    <p><span>Você envia</span><strong>+{fmtNum(crystalAmount)} cristais</strong></p>
                    <p><span>Depois ela fica com</span><strong className="text-emerald-300">{fmtNum(balanceBefore + crystalAmount)} cristais</strong></p>
                    <p><span>No extrato dela aparece</span><strong>Fallou</strong></p>
                    <p><span>Motivo</span><strong>{effectiveSendReason()}</strong></p>
                  </div>
                )}
                {balanceBefore === null && crystalAmountValid && (
                  <div className="pn-balance mt-3" data-testid="pn-crystals-unknown-balance">
                    <p><span>Saldo atual de {target?.name}</span><strong>desconhecido</strong></p>
                    <p><span>Você envia</span><strong>+{fmtNum(crystalAmount)} cristais</strong></p>
                    <p><span>Depois ela fica com</span><strong>saldo atual + {fmtNum(crystalAmount)} (teto da carteira pode cortar)</strong></p>
                    <p><span>Motivo</span><strong>{effectiveSendReason()}</strong></p>
                    {!crystalUnknownAck && (
                      <label className="mt-2 flex items-start gap-2 font-medium text-paper">
                        <input
                          type="checkbox"
                          checked={crystalUnknownAck}
                          onChange={(e) => setCrystalUnknownAck(e.target.checked)}
                          data-testid="pn-crystals-unknown-ack-confirm"
                        />
                        <span>Entendi: vou enviar sem saber o saldo atual dela.</span>
                      </label>
                    )}
                  </div>
                )}
                <div className="pn-confirm-box mt-4">
                  <p className="font-bold text-paper">Confirmação dupla</p>
                  <p className="pn-hint">
                    {balanceBefore === null
                      ? 'Você já conferiu pessoa e valor, e confirmou enviar sem saber o saldo atual. Para valer, digite o valor de novo e segure o botão por 2 segundos.'
                      : 'Você já conferiu pessoa, valor e saldo. Para valer, digite o valor de novo e segure o botão por 2 segundos.'}
                  </p>
                  <div className="relative mt-3">
                    <input
                      value={crystalConfirm}
                      onChange={(e) => setCrystalConfirm(e.target.value.replace(/[^\d]/g, '').slice(0, 8))}
                      inputMode="numeric"
                      placeholder="Digite o valor de novo"
                      className="pn-input"
                      data-testid="pn-crystals-confirm"
                    />
                    {crystalConfirm && Number(crystalConfirm) === crystalAmount && (
                      <span className="pn-confirm-ok">confere ✓</span>
                    )}
                  </div>
                  <div className="mt-3">
                    <HoldButton
                      label={`Segurar para enviar ${fmtNum(crystalAmount)} cristais`}
                      disabled={acting || Number(crystalConfirm) !== crystalAmount || (balanceBefore === null && !crystalUnknownAck) || Boolean(sendBlockReason)}
                      onHold={() => void sendCrystals()}
                    />
                  </div>
                </div>
                <button className="pn-btn-secondary mt-2" onClick={() => setSendStep(2)}>
                  Voltar e trocar
                </button>
                <p className="pn-hint text-center">
                  Não repita enquanto envia. Se a resposta se perder, confira com a pessoa
                  antes de repetir — no caminho antigo, repetir pode duplicar.
                </p>
              </div>
            )}
          </div>
        )}

        {view === 'announce' && access !== 'full' && lockedCard(
          'Aviso global trancado para a staff',
          'Aviso global é do painel completo (UID 1, 2 ou 3). Seu painel (UID 4–50) é só remoção de foto e de Momentos, em Pessoas.',
        )}
        {view === 'announce' && access === 'full' && announcementsError.includes('ponte 091') ? (
          <div className="pn-section" data-testid="pn-announce-unavailable">
            <h1 className="pn-h1">Anúncios</h1>
            <div className="pn-empty">
              <p className="font-semibold text-paper">{announcementsError}</p>
              <p className="mt-1">Sem formulário fantasma: nenhum aviso é enviado até a ponte entrar.</p>
              <button className="pn-btn-secondary mt-4" style={{ width: 'auto', marginInline: 'auto', paddingInline: 28 }} onClick={() => void loadAnnouncements()}>
                Tentar de novo
              </button>
            </div>
          </div>
        ) : view === 'announce' && access === 'full' && (
          <div className="pn-section">
            <h1 className="pn-h1">Anúncios</h1>
            <p className="pn-lead">
              Bolha para todo o app, em qualquer tela ou sala. Com prévia, horário,
              duração e confirmação — e registro de quem enviou.
            </p>
            <div className="pn-card pn-section">
              <label className="pn-label">Tipo de aviso</label>
              <div className="mt-2 flex flex-wrap gap-1">
                {(Object.keys(ANNOUNCEMENT_KIND_LABEL) as AnnouncementKind[]).map((kind) => (
                  <button
                    key={kind}
                    onClick={() => { setAnnKind(kind); setAnnConfirm(false); }}
                    className={`pn-chip ${annKind === kind ? 'pn-chip-active' : ''}`}
                  >
                    {ANNOUNCEMENT_KIND_LABEL[kind]}
                  </button>
                ))}
              </div>
              <label className="pn-label mt-4">Título</label>
              <input
                value={annTitle}
                onChange={(e) => { setAnnTitle(e.target.value.slice(0, 80)); setAnnConfirm(false); }}
                placeholder="Ex.: Manutenção hoje às 23h"
                className="pn-input mt-2"
                data-testid="pn-announce-title"
              />
              <label className="pn-label mt-4">Texto do aviso</label>
              <textarea
                value={annBody}
                onChange={(e) => { setAnnBody(e.target.value.slice(0, 280)); setAnnConfirm(false); }}
                rows={3}
                placeholder="Ex.: O Fallou fica fora do ar por 30 minutos para manutenção. Suas salas e cristais ficam guardados."
                className="pn-input pn-textarea mt-2"
                data-testid="pn-announce-body"
              />
              <label className="pn-label mt-4">Quando aparece?</label>
              <div className="mt-2 flex flex-wrap gap-1">
                <button
                  onClick={() => { setAnnScheduled(false); setAnnConfirm(false); }}
                  className={`pn-chip ${!annScheduled ? 'pn-chip-active' : ''}`}
                >
                  Agora
                </button>
                <button
                  onClick={() => { setAnnScheduled(true); setAnnConfirm(false); }}
                  className={`pn-chip ${annScheduled ? 'pn-chip-active' : ''}`}
                >
                  Agendar horário
                </button>
              </div>
              {annScheduled && (
                <input
                  type="datetime-local"
                  value={annStart}
                  onChange={(e) => { setAnnStart(e.target.value); setAnnConfirm(false); }}
                  className="pn-input mt-2"
                  data-testid="pn-announce-start"
                />
              )}
              <label className="pn-label mt-4">Duração da bolha</label>
              <div className="mt-2 flex flex-wrap gap-1">
                {ANNOUNCE_DURATIONS.map((d) => (
                  <button
                    key={d.minutes}
                    onClick={() => { setAnnDuration(d.minutes); setAnnConfirm(false); }}
                    className={`pn-chip ${annDuration === d.minutes ? 'pn-chip-active' : ''}`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
              <p className="pn-label mt-5">Prévia — é assim que todo mundo vê</p>
              <div className="pn-announce-preview mt-2">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-violet-500 text-white">
                  <Icon name="bell" size={20} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[11px] font-semibold uppercase tracking-wide text-violet-200/80">
                    {ANNOUNCEMENT_KIND_LABEL[annKind]} · {expectedAnnouncementSignature(me.uid) ?? `Equipe Fallou · UID ${me.uid}`}
                  </span>
                  <span className="block font-bold text-paper">{annTitle.trim() || 'Título do aviso'}</span>
                  <span className="block text-sm leading-relaxed text-mist">{annBody.trim() || 'Texto do aviso para todo o app.'}</span>
                </span>
              </div>
              <p className="pn-hint">
                {annScheduled && annStart
                  ? `Aparece em ${new Date(annStart).toLocaleString('pt-BR')} e some sozinho ${ANNOUNCE_DURATIONS.find((d) => d.minutes === annDuration)?.label} depois.`
                  : `Aparece agora e some sozinho ${ANNOUNCE_DURATIONS.find((d) => d.minutes === annDuration)?.label} depois.`}
                {' '}Quem fechar a bolha fecha só no aparelho dele — não apaga para os outros.
                Você pode cancelar antes da hora na lista abaixo.
              </p>
              {!annConfirm ? (
                <button
                  className="pn-btn-primary mt-4"
                  disabled={!annTitle.trim() || !annBody.trim() || (annScheduled && !annStart)}
                  data-testid="pn-announce-review"
                  onClick={() => setAnnConfirm(true)}
                >
                  Revisar antes de enviar
                </button>
              ) : (
                <div className="pn-confirm-box mt-4">
                  <p className="font-bold text-paper">Confirmar aviso para todo o app?</p>
                  <p className="pn-hint">
                    “{annTitle.trim()}” — {ANNOUNCEMENT_KIND_LABEL[annKind]},{' '}
                    {annScheduled && annStart
                      ? `a partir de ${new Date(annStart).toLocaleString('pt-BR')}`
                      : 'agora'}
                    , por {ANNOUNCE_DURATIONS.find((d) => d.minutes === annDuration)?.label}.
                    Enviado por {me.name} (UID {me.uid}); fica no Registro.
                  </p>
                  <div className="mt-3 flex gap-2">
                    <button
                      className="pn-btn-primary flex-1"
                      disabled={acting}
                      data-testid="pn-announce-send"
                      onClick={() => void sendAnnouncement()}
                    >
                      {acting ? 'Enviando...' : 'Confirmar e enviar'}
                    </button>
                    <button className="pn-btn-secondary flex-1" disabled={acting} onClick={() => setAnnConfirm(false)}>
                      Voltar
                    </button>
                  </div>
                </div>
              )}
            </div>

            <h2 className="mt-6 text-base font-bold text-paper">Avisos recentes</h2>
            {announcementsError && (
              <p className="pn-alert pn-alert-inline mt-2 text-sm text-amber-200" role="alert">{announcementsError}</p>
            )}
            {announcements === null && <p className="pn-empty mt-2">Carregando avisos...</p>}
            {announcements !== null && announcements.length === 0 && !announcementsError && (
              <p className="pn-empty mt-2">Nenhum aviso enviado ainda.</p>
            )}
            <div className="mt-2 space-y-2">
              {(announcements ?? []).map((ann) => {
                const now = renderNow;
                const status = ann.cancelledAt
                  ? 'Cancelado'
                  : ann.expiresAt <= now
                    ? 'Expirado'
                    : ann.startsAt > now
                      ? 'Agendado'
                      : 'Ativo agora';
                return (
                  <div key={ann.id} className="pn-card" style={{ padding: 16 }}>
                    <p className="flex flex-wrap items-center gap-2 font-bold text-paper">
                      {ann.title}
                      <span className={`pn-badge ${status === 'Ativo agora' ? 'pn-badge-immune' : ''}`}>{status}</span>
                    </p>
                    <p className="mt-1 text-sm leading-relaxed text-faint/85">{ann.body}</p>
                    <p className="mt-1 text-xs text-faint/70">
                      {ANNOUNCEMENT_KIND_LABEL[ann.kind]} · {announcementSignature(ann)} · enviado por UID {ann.createdBy}
                      {' '}· {new Date(ann.startsAt).toLocaleString('pt-BR')} até {new Date(ann.expiresAt).toLocaleString('pt-BR')}
                      {ann.cancelledBy ? ` · cancelado por UID ${ann.cancelledBy}` : ''}
                    </p>
                    {(status === 'Ativo agora' || status === 'Agendado') && (
                      <button
                        className="pn-btn-danger mt-3"
                        disabled={acting}
                        onClick={() => void cancelAnnouncement(ann)}
                      >
                        {confirmCancelAnn === ann.id ? 'Confirmar cancelamento para todo mundo?' : 'Cancelar aviso'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {view === 'log' && access !== 'full' && lockedCard(
          'Registro trancado para a staff',
          'O Registro é do painel completo (UID 1, 2 ou 3). Seu painel (UID 4–50) é só remoção de foto e de Momentos, em Pessoas.',
        )}
        {view === 'log' && access === 'full' && (
          <div className="pn-section">
            <h1 className="pn-h1">Registro</h1>
            <p className="pn-lead">Quem fez o quê, com motivo. Nada se apaga.</p>
            {auditError && (
              <div className="pn-empty">
                <p className="font-semibold text-paper">{auditError}</p>
                <button className="pn-btn-secondary mt-4" style={{ width: 'auto', marginInline: 'auto', paddingInline: 28 }} onClick={() => void loadAudit()}>
                  Tentar de novo
                </button>
              </div>
            )}
            {audit === null && !auditError && <p className="pn-empty">Carregando o Registro...</p>}
            {audit !== null && audit.length === 0 && (
              <p className="pn-empty">Nada registrado ainda. Envios, decisões e avisos aparecem aqui.</p>
            )}
            <div className="mt-2 space-y-2">
              {(audit ?? []).map((entry) => (
                <div key={entry.id} className="pn-card" style={{ padding: 16 }}>
                  <p className="text-sm font-semibold leading-relaxed text-paper">{entry.summary}</p>
                  <p className="mt-1 text-xs text-faint/70">
                    {formatBanDateTime(entry.at)}
                    {entry.reason ? ` · motivo: ${entry.reason}` : ''}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {view === 'people' && (
          <>
            <h1 className="pn-h1">Pessoas</h1>
            <p className="pn-lead">
              {access === 'full'
                ? 'Buscar, banir, foto, Momentos, ID, painel e sala — na pessoa escolhida.'
                : 'Seu painel é só remoção de foto e de Momentos.'}
            </p>
            {section !== 'banned' && section !== 'official' && searchCard}
            <div className="pn-tabs ux-snap-x mt-4 flex gap-2 overflow-x-auto">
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
                    setConfirmLinkRepair(false);
                  }}
                  className={`pn-tab ${section === s.id ? 'pn-tab-active' : ''}`}
                >
                  <Icon name={s.icon} size={15} />
                  {s.label}
                </button>
              ))}
            </div>
            <div className="pn-section-head">
              <span className="pn-section-icon">
                <Icon name={tabs.find((t) => t.id === section)?.icon ?? 'shield'} size={20} />
              </span>
              <span className="min-w-0">
                <span className="pn-section-title">{SECTION_META[section].title}</span>
                <span className="pn-section-desc">{SECTION_META[section].desc}</span>
              </span>
            </div>
          </>
        )}

        {view === 'people' && (<>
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

        {section === 'official' && (
          <div className="pn-card pn-section">
            <OfficialRoomsPanel meUid={me.uid} />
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
                  <AvatarBadge name={u.name} color={u.color} size={44} imageUrl={safeImageUrl(u.avatarUrl)} />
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
                    imageUrl={safeImageUrl(target.avatarUrl)}
                    frameId={target.frameId}
                    ownerUid={target.uid}
                  />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5 font-bold text-paper">
                      <span className="min-w-0 truncate">{target.name}</span>
                      <AdminBadges uid={target.uid} size={14} />
                      {target.uid === '1' && <span className="pn-badge pn-badge-immune">Imune</span>}
                    </span>
                    <span className="block text-xs text-faint/70">
                      {safeImageUrl(target.avatarUrl) ? 'Foto de perfil atual' : 'Sem foto de perfil'}
                      {target.coverPhotos && target.coverPhotos.length > 0
                        ? ` • ${target.coverPhotos.length} foto(s) de capa`
                        : ' • sem foto de capa'}
                    </span>
                  </span>
                </div>
                {target.coverPhotos && target.coverPhotos.length > 0 && (
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    {target.coverPhotos.map((url) => safeImageUrl(url)).filter((url): url is string => Boolean(url)).map((url) => (
                      <img
                        key={url}
                        src={safeImageUrl(url)}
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
                  {safeImageUrl(post.imageUrl) && (
                    <img
                      src={safeImageUrl(post.imageUrl)}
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

        {section === 'room' && access === 'full' && (() => {
          const roomCtx = {
            meUid: me.uid,
            targetUid: target?.uid ?? '',
            numericIdReady: roomCaps ? roomCaps.numericIdReady : null,
            roomBanReady: roomCaps ? roomCaps.roomBanReady : null,
            targetRoomBanned:
              targetRoom?.known && targetRoom.exists
                ? targetRoom.banned
                : targetRoom?.known && !targetRoom.exists
                  ? false
                  : null,
            targetRoomExists: targetRoom?.known
              ? targetRoom.exists
              : null,
          };
          const resetId = roomPanelDecision('reset-id', roomCtx);
          const deleteRoom = roomPanelDecision('delete-room', roomCtx);
          const banRoom = roomPanelDecision('ban-room', roomCtx);
          const unbanRoom = roomPanelDecision('unban-room', roomCtx);
          const reason = (d: { allowed: boolean; reason: string }) =>
            !d.allowed && target ? (
              <p className="text-xs leading-relaxed text-faint/70">{d.reason}</p>
            ) : null;
          return (
          <div className="pn-card pn-section">
            <p className="text-sm leading-relaxed text-faint/80">
              Cada usuário tem somente uma sala, com ID só de números, separado do UID.
              Salas antigas com letras só ganham ID numérico aqui no painel, pelo botão
              Resetar ID — o usuário não troca o próprio ID nas configurações nem ao
              criar/resetar a sala. Sala, configurações e privacidade são preservadas e
              o código antigo continua achando a sala na transição.
            </p>
            {target && (
              <div className="pn-alert pn-alert-inline mt-3 text-xs leading-relaxed">
                {targetRoomLoading || !targetRoom ? (
                  <p>Conferindo a sala de {target.name} (UID {target.uid}) no servidor…</p>
                ) : !targetRoom.known ? (
                  <p>
                    Não consegui confirmar o estado da sala de {target.name}:{' '}
                    {targetRoom.unknownReason ?? 'leitura indisponível.'}{' '}
                    Botões que dependem desse estado ficam indisponíveis até conferir.
                  </p>
                ) : !targetRoom.exists ? (
                  <p>
                    {target.name} (UID {target.uid}) não tem sala no servidor.
                    {target.uid === '1'
                      ? ' Resetar ID recria a sala do UID 1 privada, com ID numérico novo.'
                      : ' Resetar ID não cria sala de outra pessoa.'}
                  </p>
                ) : (
                  <p>
                    Sala de {target.name} (UID {target.uid}): ID atual{' '}
                    <strong>{targetRoom.code}</strong>
                    {targetRoom.legacyCode
                      ? ` · código antigo ${targetRoom.legacyCode} ainda acha a sala`
                      : ''}
                    {' · '}{targetRoom.isPublic ? 'pública' : 'privada'}
                    {targetRoom.hasPassword ? ' · com senha' : ' · sem senha'}
                    {targetRoom.banned === true
                      ? ` · SUSPENSA${targetRoom.banReason ? `: ${targetRoom.banReason}` : ''}`
                      : targetRoom.banned === false
                        ? ' · não suspensa'
                        : ' · suspensão não conferida neste servidor'}
                  </p>
                )}
              </div>
            )}
            <div className="mt-4 flex flex-col gap-2">
              <button
                disabled={!target || !resetId.allowed || acting}
                onClick={async () => {
                  if (!target || !resetId.allowed || !(await ensureAccess('full'))) return;
                  // Preflight do UID 1: só a sessão Google confirmada
                  // trava aqui. O diagnóstico de vínculo NÃO trava o
                  // reset da sala: quem decide é o servidor (086) na
                  // chamada — se ele recusar, o erro real aparece.
                  if (target.uid === '1') {
                    const email = await verifiedSessionEmail();
                    setGoogleEmail(email);
                    if (!email) {
                      showNotice('Falta a sessão verificada do dono: entre com o Google da sua conta para resetar o ID da sua sala. Nada foi feito.');
                      return;
                    }
                  }
                  if (!window.confirm(`Resetar o ID da sala de ${target.name} (UID ${target.uid})? Gera um ID novo só com números, separado do UID. Sala, configurações e privacidade ficam iguais; o código antigo continua achando a sala na transição.${target.uid === '1' && targetRoom?.known && !targetRoom.exists ? ' A sala não existe no servidor e será recriada privada.' : ''}`)) return;
                  if (!claimActing()) return;
                  try {
                    const r = await adminNewRoomCode(target.uid, me.uid);
                    showNotice(r.ok ? `Novo ID da sala de ${target.name}: ${r.code} (só números).${await auditNote('room_id_reset', target.uid)}` : (r.error ?? 'Não consegui resetar o ID da sala. Nada foi feito.'));
                    if (r.ok) await loadTargetRoom(target.uid);
                  } finally { releaseActing(); }
                }}
                className="pn-btn-secondary"
              >
                Resetar ID da sala (só números)
              </button>
              {reason(resetId)}
              <button
                disabled={!target || !deleteRoom.allowed || acting}
                onClick={async () => {
                  if (!target || !deleteRoom.allowed || !(await ensureAccess('full'))) return;
                  if (!window.confirm(`Apagar a sala de ${target.name} (UID ${target.uid})? A sala, as configurações, a senha e os convites são apagados e o ID NÃO fica vinculado à conta — ao recriar, nasce um ID numérico novo.`)) return;
                  if (!claimActing()) return;
                  try {
                    const r = await adminDeleteRoom(target.uid, me.uid);
                    showNotice(r.ok ? `Sala de ${target.name} apagada. O ID antigo foi aposentado.${await auditNote('room_delete', target.uid)}` : (r.error ?? 'Não consegui apagar a sala. Nada foi feito; tente de novo.'));
                    if (r.ok) await loadTargetRoom(target.uid);
                  } finally {
                    releaseActing();
                  }
                }}
                className="pn-btn-danger"
              >
                Apagar sala do usuário
              </button>
              {reason(deleteRoom)}
              <button
                disabled={!target || !banRoom.allowed || acting}
                onClick={async () => {
                  if (!target || !banRoom.allowed || !(await ensureAccess('full'))) return;
                  if (!window.confirm(`Banir SÓ a sala de ${target.name} (UID ${target.uid}) por 7 dias? O usuário continua normal no app; só a sala fica suspensa.`)) return;
                  if (!claimActing()) return;
                  try {
                    const r = await adminBanRoom(target.uid, 7, 'Sala suspensa pela moderação', me.uid);
                    showNotice(r.ok ? `Sala de ${target.name} banida por 7 dias. O usuário não foi banido. A auditoria é do servidor (Registro), sem gravar em dobro pelo cliente.` : (r.error ?? 'Não consegui banir a sala. Nada foi feito.'));
                    if (r.ok) await loadTargetRoom(target.uid);
                  } finally { releaseActing(); }
                }}
                className="pn-btn-danger"
              >
                Banir só a sala (7 dias)
              </button>
              {reason(banRoom)}
              <button
                disabled={!target || !unbanRoom.allowed || acting}
                onClick={async () => {
                  if (!target || !unbanRoom.allowed || !(await ensureAccess('full'))) return;
                  if (!claimActing()) return;
                  try {
                    const r = await adminUnbanRoom(target.uid, me.uid);
                    showNotice(r.ok ? `Sala de ${target.name} desbanida. A auditoria é do servidor (Registro), sem gravar em dobro pelo cliente.` : (r.error ?? 'Não consegui desbanir a sala. Nada foi feito.'));
                    if (r.ok) await loadTargetRoom(target.uid);
                  } finally { releaseActing(); }
                }}
                className="pn-btn-secondary"
              >
                Desbanir a sala
              </button>
              {reason(unbanRoom)}
              <button
                disabled={!target || acting || !(targetRoom?.known && targetRoom.exists && targetRoom.hasPassword && targetRoom.code)}
                data-testid="pn-clear-room-pin"
                onClick={async () => {
                  if (!target || !targetRoom?.code || !(await ensureAccess('full'))) return;
                  const reasonText = window.prompt(`Motivo para remover o PIN da sala de ${target.name} (UID ${target.uid})? Fica na auditoria do servidor. O PIN não aparece para ninguém.`);
                  if (!reasonText || reasonText.trim().length < 3) {
                    if (reasonText !== null) showNotice('Motivo obrigatório (mínimo 3 letras) para remover o PIN. Nada foi feito.');
                    return;
                  }
                  if (!window.confirm(`Remover o PIN da sala ID ${targetRoom.code} de ${target.name}? A sala volta a abrir sem PIN.`)) return;
                  if (!claimActing()) return;
                  try {
                    const r = await adminClearRoomPin(targetRoom.code, reasonText, me.uid);
                    showNotice(r.ok ? `PIN da sala de ${target.name} removido. A auditoria é do servidor (Registro).` : (r.error ?? 'Não consegui remover o PIN. Nada foi feito.'));
                    if (r.ok) await loadTargetRoom(target.uid);
                  } finally { releaseActing(); }
                }}
                className="pn-btn-secondary"
              >
                Remover PIN da sala
              </button>
              {target && !(targetRoom?.known && targetRoom.exists && targetRoom.hasPassword) && (
                <p className="text-xs leading-relaxed text-faint/70">Remover PIN só libera quando a sala conferida no servidor está com PIN.</p>
              )}
              {!target && <p className="text-xs text-faint/60">Busque e escolha o usuário acima primeiro.</p>}
            </div>
          </div>
          );
        })()}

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
                        avatarUrl: safeImageUrl(slot.avatarUrl),
                        isAdmin: true,
                        panelRevokedAt: slot.panelRevokedAt,
                        panelRevokedBy: slot.panelRevokedBy,
                        panelRevokedReason: slot.panelRevokedReason,
                      })
                    }
                    className={`pn-item ${target?.uid === slot.uid ? 'pn-item-active' : ''}`}
                  >
                    <AvatarBadge name={slot.name} color={slot.color} size={40} imageUrl={safeImageUrl(slot.avatarUrl)} />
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

        {section === 'link' && access === 'full' && (
          <div className="pn-card pn-section" data-testid="pn-link-section">
            <p className="pn-hint">
              Busque a pessoa acima, diagnostique e, se houver prova segura,
              repare o vínculo. UID antigo fora do piso pode ser resetado pelo
              UID 1. Nada aqui deleta conta, reseta cadastro ou apaga dados.
            </p>
            {!target && (
              <p className="pn-empty mt-4">
                Busque por UID, nome ou e-mail e escolha a pessoa para diagnosticar.
              </p>
            )}
            {target && (
              <>
                <div className="pn-target mt-4">
                  <AvatarBadge name={target.name} color={target.color} size={44} imageUrl={safeImageUrl(target.avatarUrl)} frameId={target.frameId} ownerUid={target.uid} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold text-paper">{target.name}</span>
                    <span className="block text-xs text-faint/70">UID {target.uid} · pet {petName(target.petId)}</span>
                  </span>
                </div>
                <button
                  onClick={() => void loadLinkDiagnosis()}
                  disabled={linkLoading || acting}
                  className="pn-btn-primary mt-4"
                  data-testid="pn-link-diagnose"
                >
                  <Icon name="search" size={16} />
                  {linkLoading ? 'Diagnosticando...' : 'Diagnosticar vínculo'}
                </button>
                {linkError && (
                  <p className="pn-alert pn-alert-inline mt-4 text-sm text-amber-200" role="alert">
                    {linkError}
                  </p>
                )}
                {linkDiagnosis && linkDiagnosis.uid === target.uid && (
                  <div className="pn-info mt-4" data-testid="pn-link-result">
                    <p className="flex flex-wrap items-center gap-2 font-semibold text-paper">
                      {linkDiagnosis.status === 'ok' ? 'Vínculo certo' : 'Vínculo precisa de atenção'}
                      <span className={`pn-badge ${linkDiagnosis.status === 'ok' ? 'pn-badge-cyan' : 'pn-badge-banned'}`}>
                        {linkDiagnosis.status}
                      </span>
                      {linkDiagnosis.banned && <span className="pn-badge pn-badge-banned">banido</span>}
                      {linkDiagnosis.panelRevoked && <span className="pn-badge">painel retirado</span>}
                    </p>
                    <p className="mt-2 text-sm leading-relaxed text-faint/85">{linkDiagnosis.explanation}</p>
                    <dl className="mt-3 space-y-1 text-sm leading-relaxed text-faint/80">
                      <div>UID: <strong className="text-paper">{linkDiagnosis.uid}</strong>{linkDiagnosis.provider ? ` · entrada ${linkDiagnosis.provider}` : ''}</div>
                      <div>E-mail do perfil: <strong className="text-paper">{linkDiagnosis.profileEmailMasked ?? 'vazio'}</strong></div>
                      <div>Sessão gravada: <strong className="text-paper">{linkDiagnosis.authLinked ? `sim · final ${linkDiagnosis.authIdSuffix ?? '—'}` : 'não'}</strong></div>
                      <div>E-mail da sessão gravada: <strong className="text-paper">{linkDiagnosis.linkedAuthExists ? `${linkDiagnosis.linkedAuthEmailMasked ?? 'sem e-mail'} · ${linkDiagnosis.linkedAuthConfirmed ? 'confirmado' : 'não confirmado'}` : 'sessão não existe mais'}</strong></div>
                      <div>Login com o e-mail esperado: <strong className="text-paper">{linkDiagnosis.authMatchCount} encontrado(s), {linkDiagnosis.authConfirmedCount} confirmado(s)</strong></div>
                      {linkDiagnosis.duplicateProfileCount > 0 && <div>Outro perfil com mesmo e-mail: <strong className="text-paper">{linkDiagnosis.duplicateProfileCount}</strong></div>}
                      {me.uid === '1' && linkDiagnosis.authIdHolderUid && <div>Sessão presa em outro perfil: <strong className="text-paper">UID {linkDiagnosis.authIdHolderUid}</strong></div>}
                      <div>Sua sessão agora: <strong className="text-paper">{linkDiagnosis.sessionEmailMasked ?? 'sem sessão verificada'}{linkDiagnosis.sessionAuthSuffix ? ` · final ${linkDiagnosis.sessionAuthSuffix}` : ''}</strong></div>
                    </dl>
                    {linkDiagnosis.repaired && (
                      <p className="mt-3 text-sm font-semibold text-cyan-200">
                        Reparado e conferido no servidor, sem deletar nem resetar a conta.
                      </p>
                    )}
                    {linkDiagnosis.canRepair && me.uid === '1' && (
                      <>
                        <label className="pn-label mt-5">Motivo do reparo · vai para o Registro</label>
                        <textarea
                          value={linkReason}
                          onChange={(e) => { setLinkReason(e.target.value.slice(0, 500)); setConfirmLinkRepair(false); }}
                          rows={2}
                          className="pn-input pn-textarea mt-2"
                          data-testid="pn-link-reason"
                        />
                        <label className="pn-label mt-4">Digite o UID alvo para confirmar</label>
                        <input
                          value={linkConfirmUid}
                          onChange={(e) => { setLinkConfirmUid(e.target.value.replace(/\D/g, '').slice(0, 12)); setConfirmLinkRepair(false); }}
                          inputMode="numeric"
                          placeholder={target.uid}
                          className="pn-input mt-2"
                          data-testid="pn-link-confirm-uid"
                        />
                        <button
                          onClick={() => void repairLink()}
                          disabled={acting || linkConfirmUid !== target.uid || linkReason.trim().length < 3}
                          className="pn-btn-primary mt-4"
                          data-testid="pn-link-repair"
                        >
                          <Icon name="shield" size={16} />
                          {acting
                            ? 'Reparando...'
                            : confirmLinkRepair
                              ? `Confirmar reparo do UID ${target.uid} sem deletar/resetar?`
                              : 'Reparar vínculo com segurança'}
                        </button>
                      </>
                    )}
                    {linkDiagnosis.repairSafe && me.uid !== '1' && (
                      <p className="pn-hint mt-3">Diagnóstico feito. O reparo é só do UID 1 dono confirmado.</p>
                    )}
                  </div>
                )}
                {me.uid === '1' && Number(target.uid) > 9999999 && (
                  <div className="pn-info mt-4" data-testid="pn-uid-reset">
                    <p className="font-semibold text-paper">Resetar UID antigo</p>
                    <p className="mt-2 text-sm leading-relaxed text-faint/85">
                      Este UID está fora do piso novo. O reset migra a conta para o
                      próximo UID 100000+ sem deletar perfil, login, sala, saldo ou
                      referências. O UID antigo é aposentado e não volta para ninguém. Faça com a pessoa offline; depois ela fecha e reabre o app.
                    </p>
                    <button
                      onClick={() => void loadUidResetPreview()}
                      disabled={uidResetLoading || acting}
                      className="pn-btn-primary mt-4"
                      data-testid="pn-uid-reset-preview"
                    >
                      <Icon name="search" size={16} />
                      {uidResetLoading ? 'Conferindo...' : 'Ver prévia do reset de UID'}
                    </button>
                    {uidResetPreview && uidResetPreview.oldUid === target.uid && (
                      <>
                        <p className="mt-3 text-sm leading-relaxed text-faint/85">
                          {uidResetPreview.explanation}
                        </p>
                        {uidResetPreview.eligible && (
                          <>
                            <p className="mt-2 text-sm text-faint/85">
                              UID atual: <strong className="text-paper">{uidResetPreview.oldUid}</strong>
                              {' → próximo livre: '}
                              <strong className="text-paper">{uidResetPreview.newUidCandidate}</strong>
                              {' · referências para migrar: '}
                              <strong className="text-paper">{uidResetPreview.referenceCount}</strong>
                            </p>
                            <label className="pn-label mt-5">Motivo do reset · vai para o Registro</label>
                            <textarea
                              value={uidResetReason}
                              onChange={(e) => { setUidResetReason(e.target.value.slice(0, 500)); setConfirmUidReset(false); }}
                              rows={2}
                              className="pn-input pn-textarea mt-2"
                              data-testid="pn-uid-reset-reason"
                            />
                            <label className="pn-label mt-4">Digite o UID antigo para confirmar</label>
                            <input
                              value={uidResetConfirmUid}
                              onChange={(e) => { setUidResetConfirmUid(e.target.value.replace(/\D/g, '').slice(0, 12)); setConfirmUidReset(false); }}
                              inputMode="numeric"
                              placeholder={target.uid}
                              className="pn-input mt-2"
                              data-testid="pn-uid-reset-confirm-uid"
                            />
                            <button
                              onClick={() => void doUidReset()}
                              disabled={acting || uidResetConfirmUid !== target.uid || uidResetReason.trim().length < 3}
                              className="pn-btn-primary mt-4"
                              data-testid="pn-uid-reset-do"
                            >
                              <Icon name="shield" size={16} />
                              {acting
                                ? 'Resetando UID...'
                                : confirmUidReset
                                  ? `Confirmar reset ${target.uid} para o próximo 100000+ sem deletar a conta?`
                                  : 'Resetar UID antigo com segurança'}
                            </button>
                          </>
                        )}
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}
        </>)}
      </main>

      <nav className="pn-bottom-nav" aria-label="Navegação do painel">
        <button
          className={`pn-nav-item ${view === 'today' ? 'pn-nav-on' : ''}`}
          onClick={() => goView('today')}
          data-testid="pn-nav-today"
        >
          <Icon name="home" size={21} />
          <span>Hoje</span>
        </button>
        <button
          className={`pn-nav-item ${view === 'reports' ? 'pn-nav-on' : ''}`}
          onClick={() => goView('reports')}
          data-testid="pn-nav-reports"
        >
          <span className="relative">
            <Icon name="flag" size={21} />
            {access === 'full' && pendingReports > 0 && (
              <span className="pn-nav-badge">{pendingReports}</span>
            )}
            {access !== 'full' && <span className="pn-nav-lock"><Icon name="lock" size={10} /></span>}
          </span>
          <span>Denúncias</span>
        </button>
        <button
          className={`pn-nav-send ${view === 'send' ? 'pn-nav-send-on' : ''}`}
          onClick={() => goView('send')}
          data-testid="pn-nav-send"
          aria-label="Enviar moldura ou cristais"
        >
          <span className="pn-nav-send-circle">
            <Icon name="gem" size={24} />
            {access !== 'full' && <span className="pn-nav-lock"><Icon name="lock" size={10} /></span>}
          </span>
          <span>Enviar</span>
        </button>
        <button
          className={`pn-nav-item ${view === 'people' ? 'pn-nav-on' : ''}`}
          onClick={() => goView('people')}
          data-testid="pn-nav-people"
        >
          <Icon name="users" size={21} />
          <span>Pessoas</span>
        </button>
        <button
          className={`pn-nav-item ${view === 'shop' ? 'pn-nav-on' : ''}`}
          onClick={() => goView('shop')}
          data-testid="pn-nav-shop"
        >
          <span className="relative">
            <Icon name="store" size={21} />
            {access !== 'full' && <span className="pn-nav-lock"><Icon name="lock" size={10} /></span>}
          </span>
          <span>Loja</span>
        </button>
        <button
          className={`pn-nav-item ${view === 'log' ? 'pn-nav-on' : ''}`}
          onClick={() => goView('log')}
          data-testid="pn-nav-log"
        >
          <span className="relative">
            <Icon name="chatText" size={21} />
            {access !== 'full' && <span className="pn-nav-lock"><Icon name="lock" size={10} /></span>}
          </span>
          <span>Registro</span>
        </button>
      </nav>

      {exitSheet && (
        <div className="pn-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Sair sem enviar?">
          <div className="pn-sheet">
            <p className="text-lg font-bold text-paper">Sair sem enviar?</p>
            <p className="pn-hint">
              Nada foi enviado ainda. O rascunho fica guardado neste aparelho se você
              continuar aqui; sair descarta o envio começado. Sair não pede senha para voltar.
            </p>
            <button className="pn-btn-primary mt-4" onClick={() => setExitSheet(false)}>
              Continuar aqui
            </button>
            <button className="pn-btn-secondary mt-2" onClick={forceClose} data-testid="pn-exit-confirm">
              Sair e descartar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

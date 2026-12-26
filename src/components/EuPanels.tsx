import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { useToast } from '../lib/useToast';
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import type { Profile } from '../lib/types';
import { levelFromXp } from '../lib/level';
import {
  addGold,
  createFamily,
  familyRank,
  isFriend,
  isOwned,
  loadAccessories,
  loadDayProgress,
  loadFamily,
  loadFollows,
  loadMomentsLocal,
  loadReceivedGifts,
  loadWallet,
  ownAccessory,
  spendCrystals,
  spendGold,
  toggleEquip,
  type Family,
} from '../lib/social';
import {
  ACCESSORY_CATEGORIES,
  bubbleClassFor,
  bubbleStyleFor,
  defaultDaysFor,
  durationsFor,
  frameCatalogItems,
  framePriceFor,
  isTimedCategory,
  onDynamicShopFramesChange,
  validityLabel,
  type AccessoryItem,
} from '../lib/accessories';
import { refreshShopFrames, shopFrameVisibleInStore } from '../lib/shopFrames';
import { loadMyRoom } from '../lib/profile';
import { KEYS, store } from '../lib/store';
import { AvatarBadge, Icon } from './icons';
import Pet, { myDisplayPetId, myPetAuraId } from './Pet';
import { syncEquippedLook, syncPetLook } from '../lib/db';
import CurrencyIcon from './CurrencyIcon';
import { FallouStarMedal } from './InvitePanel';
import { loadStarUntil } from '../lib/invite';
import { cappedGoldReward, crystalsSpentTodayCount, goldEarnRemaining, localDateKey } from '../lib/economy';
import Celebration, { celebration, type CelebrationData } from './Celebration';
import { claimGoldOnServer, shopBuyOnServer, spendCrystalsOnServer, syncOwnedFromServer } from '../lib/walletServer';
import EntryPoster from './EntryPoster';
import { AdminBadges, SealBadge } from './AdminBadge';
import { canonicalUid } from '../lib/staff';

/** Prévia animada do efeito de entrada — lazy para as imagens/CSS dos
 * efeitos não pesarem no carregamento inicial. */
const EntryEffectPreview = lazy(() =>
  import('./EntryEffect').then((m) => ({ default: m.EntryEffectPreview })),
);

/** Moldura comum dos painéis pequenos do Eu (tela cheia com voltar). */
function PanelShell({
  title,
  onClose,
  children,
  testId,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  testId: string;
}) {
  useBackClose(true, onClose, BACK_PRIORITY.screen, 'painel-eu');
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink pb-24">
      <header className="sticky top-0 z-10 border-b border-paper/10 bg-ink">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Voltar"
            data-testid={testId}
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <h1 className="min-w-0 flex-1 text-lg font-semibold text-paper">{title}</h1>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 pt-4">{children}</main>
    </div>
  );
}

function TierRow({
  name,
  desc,
  reached,
  current,
}: {
  name: string;
  desc: string;
  reached: boolean;
  current: boolean;
}) {
  return (
    <div
      className={`flex items-center gap-3 rounded-2xl bg-panel p-4 ring-1 ${
        current ? 'ring-brand' : 'ring-paper/10'
      } ${reached ? '' : 'opacity-60'}`}
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-mist">
        <Icon name={reached ? 'crown' : 'lock'} size={20} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold text-paper">
          {name}
          {current && <span className="ml-2 rounded-full bg-brand px-2 py-0.5 text-[11px] font-medium">Atual</span>}
        </span>
        <span className="block text-sm text-faint/80">{desc}</span>
      </span>
    </div>
  );
}

/**
 * SVIP: progressão por atividade (nível), só marco de status nesta tela.
 * Sem cobrança real e sem prometer item: moldura, efeito e selo vêm da
 * loja, dos itens de nível, do Convide e Ganhe ou do painel — não do SVIP.
 */
export function SvipPanel({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const level = levelFromXp(profile.xp ?? 0).level;
  const tiers = [
    { tier: 1, need: 2, desc: 'Marco de atividade SVIP 1.' },
    { tier: 2, need: 5, desc: 'Marco de atividade SVIP 2.' },
    { tier: 3, need: 10, desc: 'Marco de atividade SVIP 3.' },
    { tier: 4, need: 15, desc: 'Marco de atividade SVIP 4.' },
  ];
  const current = tiers.filter((t) => level >= t.need).length;
  return (
    <PanelShell title="SVIP" onClose={onClose} testId="svip-back">
      <p className="text-sm leading-relaxed text-faint/80">
        Seu tier SVIP sobe com o seu nível: quanto mais você participa das salas,
        maior ele fica. Molduras, efeitos e selos você conquista na loja, subindo
        de nível e no Convide e Ganhe.
      </p>
      <p className="mt-3 text-sm font-medium text-paper">
        Seu nível: {level} • Tier atual: SVIP {current}
      </p>
      <div className="mt-4 space-y-3">
        {tiers.map((t) => (
          <TierRow
            key={t.tier}
            name={`SVIP ${t.tier}`}
            desc={`Nível ${t.need} — ${t.desc}`}
            reached={level >= t.need}
            current={current === t.tier}
          />
        ))}
      </div>
    </PanelShell>
  );
}

/** Aristocracia: ranks por Nível de Riqueza (presentes enviados). */
export function AristocracyPanel({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const wallet = loadWallet();
  void profile;
  const wealth = levelFromXp(wallet.totalGiftSpent).level;
  const ranks = [
    { name: 'Barão', need: 2 },
    { name: 'Visconde', need: 5 },
    { name: 'Conde', need: 10 },
    { name: 'Duque', need: 15 },
    { name: 'Rei', need: 20 },
  ];
  const current = ranks.filter((r) => wealth >= r.need).length;
  return (
    <PanelShell title="Aristocracia" onClose={onClose} testId="aristocracy-back">
      <p className="text-sm leading-relaxed text-faint/80">
        Seu título de aristocracia sobe com o Nível de Riqueza — ou seja, com os
        presentes que você envia nas salas. Títulos maiores liberam os presentes
        exclusivos da galeria.
      </p>
      <p className="mt-3 text-sm font-medium text-paper">
        Nível de Riqueza: {wealth} • Título atual: {current > 0 ? ranks[current - 1].name : 'Nenhum ainda'}
      </p>
      <div className="mt-4 space-y-3">
        {ranks.map((r, i) => (
          <TierRow
            key={r.name}
            name={r.name}
            desc={`Nível de Riqueza ${r.need}`}
            reached={wealth >= r.need}
            current={current === i + 1}
          />
        ))}
      </div>
    </PanelShell>
  );
}

/** Família: crie a sua ou veja o rank (membros + presentes recebidos). */
export function FamilyPanel({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const [family, setFamily] = useState<Family | null>(() => loadFamily());
  const [name, setName] = useState('');
  const [rename, setRename] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  useBackClose(confirmDelete, () => setConfirmDelete(false), BACK_PRIORITY.modal, 'confirmar-apagar-familia');
  const giftsValue = loadReceivedGifts().reduce((s, g) => s + g.price, 0);
  const rank = family ? familyRank(1, giftsValue) : '—';

  if (!family) {
    return (
      <PanelShell title="Família" onClose={onClose} testId="family-back">
        <p className="text-sm leading-relaxed text-faint/80">
          Crie sua família: o rank sobe com os presentes que você recebe e as
          tarefas diárias da família pagam ouros. Por enquanto ela começa só com
          você e fica só neste aparelho.
        </p>
        <label className="mt-5 block text-xs font-medium text-faint/70">Nome da família</label>
        <input
          value={name}
          onChange={(e) => setName(e.target.value.slice(0, 30))}
          placeholder="Ex.: Família Pudim"
          maxLength={30}
          className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
        />
        <button
          onClick={() => {
            if (name.trim().length < 2) return;
            setFamily(createFamily(name));
          }}
          disabled={name.trim().length < 2}
          className="mt-4 min-h-11 w-full rounded-xl bg-brand py-3 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
        >
          Criar família
        </button>
        <p className="mt-3 text-xs leading-relaxed text-faint/60">
          Por enquanto a família tem só você como membro e fica só neste aparelho — ainda não dá para
          convidar amigos para ela.
        </p>
      </PanelShell>
    );
  }

  return (
    <PanelShell title="Família" onClose={onClose} testId="family-back">
      <div className="rounded-2xl bg-panel p-5 text-center ring-1 ring-paper/10">
        <p className="text-xl font-bold text-paper">{family.name}</p>
        <p className="mt-1 text-sm text-faint/70">
          Rank: <span className="font-medium text-paper">{rank}</span> • 1 membro
        </p>
        <p className="mt-1 text-xs text-faint/60">
          Presentes recebidos: {giftsValue.toLocaleString('pt-BR')} cristais em valor
        </p>
        <p className="mt-2 text-xs leading-relaxed text-faint/70">
          Por enquanto só neste aparelho — a família ainda não aparece entre
          aparelhos nem dá para convidar amigos para ela.
        </p>
      </div>
      <div className="mt-4 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
        <p className="font-medium text-paper">Membros</p>
        <p className="mt-2 flex flex-wrap items-center gap-1.5 text-sm text-mist">
          <span>{profile.name} (você) — UID {profile.uid}</span>
          <AdminBadges uid={profile.uid} isAdmin={profile.isAdmin} size={14} />
        </p>
      </div>
      <FamilyExtras uid={profile.uid} />
      <div className="mt-4 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
        <p className="font-medium text-paper">Gerenciar família</p>
        <label className="mt-3 block text-xs font-medium text-faint/70">Novo nome</label>
        <div className="mt-1 flex gap-2">
          <input
            value={rename}
            onChange={(e) => setRename(e.target.value.slice(0, 30))}
            placeholder={family.name}
            maxLength={30}
            className="min-w-0 flex-1 rounded-xl bg-panel2 px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/10 placeholder:text-faint/40"
          />
          <button
            disabled={rename.trim().length < 2}
            onClick={() => {
              setFamily(createFamily(rename));
              setRename('');
            }}
            className="shrink-0 rounded-xl bg-brand px-4 py-3 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
          >
            Renomear
          </button>
        </div>
        {confirmDelete ? (
          <div className="mt-4 rounded-xl bg-red-500/10 p-3 ring-1 ring-red-500/30">
            <p className="text-sm font-medium text-paper">Excluir a família deste celular?</p>
            <p className="mt-1 text-xs leading-relaxed text-faint/70">
              O nome e o anúncio somem daqui. Seus ouros e presentes não mudam.
            </p>
            <div className="mt-3 flex gap-2">
              <button
                onClick={() => setConfirmDelete(false)}
                className="flex-1 rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95"
              >
                Manter família
              </button>
              <button
                onClick={() => {
                  store.remove(KEYS.family);
                  setFamily(null);
                  setConfirmDelete(false);
                }}
                className="flex-1 rounded-xl bg-red-500/20 py-3 text-sm font-semibold text-red-300 ring-1 ring-red-400/40 active:scale-95"
              >
                Excluir mesmo
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={() => setConfirmDelete(true)}
            className="mt-4 w-full rounded-xl bg-red-500/10 py-3 text-sm font-semibold text-red-400 ring-1 ring-red-500/30 active:scale-95"
          >
            Excluir família
          </button>
        )}
      </div>
    </PanelShell>
  );
}

/**
 * Família neste aparelho: anúncio local, tarefas medidas de verdade no
 * progresso do dia (nada de marcar na mão) e baú que paga ouros de
 * verdade, dentro do teto diário de 300, uma vez por dia.
 */
function FamilyExtras({ uid }: { uid: string }) {
  const [announce, setAnnounce] = useState(() => { try { return localStorage.getItem(`fallou.family.announce:${uid}`) ?? ''; } catch { return ''; } });
  const today = localDateKey();
  const [claimed, setClaimed] = useState(() => { try { return localStorage.getItem(`fallou.family.treasure:${uid}`) === today; } catch { return false; } });
  const [feedback, setFeedback] = useState('');
  const [party, setParty] = useState<CelebrationData | null>(null);
  const day = loadDayProgress();
  const tasks = [
    { label: 'Ficar 1 minuto numa sala ao vivo', done: day.liveSeconds >= 60 || day.stageSeconds >= 60, hint: `${Math.min(60, Math.max(day.liveSeconds, day.stageSeconds))}s de 60s` },
    { label: 'Gastar cristais hoje (presente ou loja)', done: crystalsSpentTodayCount() > 0, hint: `${crystalsSpentTodayCount().toLocaleString('pt-BR')} cristais gastos hoje` },
    { label: 'Resgatar 1 tarefa diária', done: Object.keys(day.claimed).length > 0, hint: `${Object.keys(day.claimed).length} resgatada(s) hoje` },
  ];
  const doneCount = tasks.filter((t) => t.done).length;
  const claimingRef = useRef(false);
  const openChest = async () => {
    // Item 58: grava o resgate ANTES de creditar e confere a gravação —
    // reabrir o painel (ou tocar duas vezes) não credita de novo.
    if (claimed || claimingRef.current || doneCount < tasks.length) return;
    try {
      if (localStorage.getItem(`fallou.family.treasure:${uid}`) === today) {
        setClaimed(true);
        return;
      }
    } catch { /* segue para a tentativa de gravar abaixo */ }
    // Baú da família no servidor (055): 30 ouros, uma vez por dia,
    // dentro do teto de 300. Sem a 055, fluxo local abaixo.
    const server = await claimGoldOnServer(uid, 'family_chest', '', 'Baú da família', {
      kind: 'family_chest',
      tasksDone: doneCount,
      tasksTotal: tasks.length,
      date: today,
    });
    if (server.status === 'failed') {
      setFeedback(server.message);
      return;
    }
    if (server.status === 'server') {
      const { proof } = server;
      if (proof.status === 'capped') {
        setFeedback('Teto de 300 ouros de hoje já atingido — o baú fica guardado para amanhã.');
        return;
      }
      try { localStorage.setItem(`fallou.family.treasure:${uid}`, today); } catch { /* espelho */ }
      setClaimed(true);
      setFeedback(
        proof.status === 'already'
          ? 'Baú da família já aberto hoje.'
          : proof.credited < 30
            ? `Baú aberto: +${proof.credited} ouros (o teto diário cortou ${30 - proof.credited}).`
            : `Baú aberto: +${proof.credited} ouros na sua carteira.`,
      );
      if (proof.status === 'claimed' && proof.credited > 0) {
        setParty(celebration('gold', `+${proof.credited} ouros`, 'Baú da família aberto.'));
      }
      return;
    }
    const gold = Math.min(30, goldEarnRemaining());
    if (gold <= 0) {
      setFeedback('Teto de 300 ouros de hoje já atingido — o baú fica guardado para amanhã.');
      return;
    }
    claimingRef.current = true;
    try {
      localStorage.setItem(`fallou.family.treasure:${uid}`, today);
      if (localStorage.getItem(`fallou.family.treasure:${uid}`) !== today) {
        setFeedback('Não consegui salvar o resgate neste aparelho — nada foi creditado. Tente de novo.');
        return;
      }
    } catch {
      setFeedback('Não consegui salvar o resgate neste aparelho — nada foi creditado. Tente de novo.');
      return;
    } finally {
      claimingRef.current = false;
    }
    setClaimed(true);
    const credited = addGold(cappedGoldReward(30), 'Baú da família');
    setFeedback(
      credited < 30
        ? `Baú aberto: +${credited} ouros (o teto diário cortou ${30 - credited}).`
        : `Baú aberto: +${credited} ouros na sua carteira.`,
    );
    setParty(celebration('gold', `+${credited} ouros`, 'Baú da família aberto.'));
  };
  return (
    <>
      <div className="mt-4 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
        <p className="font-semibold text-paper">Anúncio da família</p>
        <input value={announce} onChange={(e) => { setAnnounce(e.target.value.slice(0, 120)); try { localStorage.setItem(`fallou.family.announce:${uid}`, e.target.value.slice(0, 120)); } catch { /* ignora */ } }} placeholder="Escreva o anúncio da família" className="mt-2 w-full rounded-xl bg-panel2 px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/10 placeholder:text-faint/40" />
        <p className="mt-1 text-xs text-faint/60">Por enquanto o anúncio fica só neste aparelho — ainda não aparece para a família.</p>
      </div>
      <div className="mt-4 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
        <p className="font-medium text-paper">Tarefas da família de hoje</p>
        <p className="mt-1 text-xs text-faint/70">Medidas pelo seu uso real de hoje — complete as 3 e abra o baú de 30 ouros.</p>
        {tasks.map((t) => (
          <div key={t.label} className="mt-2 flex w-full items-center gap-3 rounded-xl bg-panel2 px-3 py-2.5 ring-1 ring-paper/10">
            <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${t.done ? 'bg-brand text-paper' : 'bg-paper/10 text-faint'}`}>{t.done && <Icon name="check" size={13} />}</span>
            <span className="min-w-0 flex-1">
              <span className={`block text-sm font-medium ${t.done ? 'text-faint line-through' : 'text-paper'}`}>{t.label}</span>
              <span className="block text-xs text-faint/70">{t.hint}</span>
            </span>
          </div>
        ))}
        <button disabled={doneCount < tasks.length || claimed} onClick={() => void openChest()} className="mt-3 min-h-11 w-full rounded-xl bg-brand py-3 text-sm font-semibold text-paper disabled:opacity-40 active:scale-95">
          {claimed ? 'Baú da família aberto hoje' : `Abrir baú da família: 30 ouros (${doneCount}/${tasks.length})`}
        </button>
        {feedback && <p role="status" className="mt-2 text-sm font-bold text-emerald-300">{feedback}</p>}
      </div>
      <Celebration data={party} onDone={() => setParty(null)} />
    </>
  );
}

/**
 * Selo grande da equipe (20px, teto do SealBadge) + rótulo da faixa,
 * derivado SÓ do UID canônico: UID 1 Dono do Fallou, 2–3 Super Admin,
 * 4–10 Admin, 11–50 Moderador. Comum/UID não canônico: nada.
 * `isAdmin={false}` explícito esconde, igual ao AdminBadges.
 */
export function StaffSealLarge({
  uid,
  isAdmin,
  className = '',
}: {
  uid: string;
  isAdmin?: boolean;
  className?: string;
}) {
  const n = canonicalUid(uid);
  if (n === null || n < 1 || n > 50 || isAdmin === false) return null;
  const tier =
    n === 1
      ? { kind: 'dono' as const, label: 'Dono do Fallou', cls: 'bg-[#3b1470] text-[#ddd6fe] ring-[#22d3ee]/70' }
      : n <= 3
        ? { kind: 'equipe' as const, label: 'Super Admin', cls: 'bg-[#4c1d95] text-[#ddd6fe] ring-[#8b5cf6]/60' }
        : {
            kind: 'staff' as const,
            label: n <= 10 ? 'Admin' : 'Moderador',
            cls: 'bg-[#1e3a5f] text-[#bfdbfe] ring-[#3b82f6]/50',
          };
  return (
    <SealBadge
      kind={tier.kind}
      label={tier.label}
      aria={`${tier.label} verificado`}
      size={n === 1 ? 30 : n <= 3 ? 24 : 20}
      labelClassName={tier.cls}
      className={`em-selo-palco ${className}`}
    />
  );
}

/** Medalhas: conquistas reais medidas no app. */
export function MedalsPanel({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const level = levelFromXp(profile.xp ?? 0).level;
  const wallet = loadWallet();
  const follows = loadFollows();
  const hasFriend = follows.following.some((c) => isFriend(c.uid));
  const day = loadDayProgress();
  const medals = [
    { name: 'Primeira sala', desc: 'Criou a sua primeira sala.', earned: loadMyRoom() !== null },
    { name: 'Primeiro presente', desc: 'Enviou o primeiro presente.', earned: wallet.totalGiftSpent > 0 },
    { name: 'Primeiro momento', desc: 'Publicou o primeiro momento.', earned: loadMomentsLocal().some((m) => m.uid === profile.uid) },
    { name: 'Amigo de verdade', desc: 'Tem um amigo (seguem um ao outro).', earned: hasFriend },
    { name: 'Ciclo completo', desc: 'Completou o ciclo de 60 corações.', earned: day.rewardsGranted },
    { name: 'Nível 5', desc: 'Chegou ao nível 5.', earned: level >= 5 },
  ];
  const earnedCount = medals.filter((m) => m.earned).length;
  const starUntil = loadStarUntil();
  // Selo real da equipe (Gabriel: selo em tudo), só UID canônico
  // 1–50; usuário comum não vê este cartão. A explicação diz a faixa
  // da pessoa e onde ela fica na hierarquia.
  const uidNum = canonicalUid(profile.uid);
  const isTeam = uidNum !== null && uidNum >= 1 && uidNum <= 50;
  const faixaTexto =
    uidNum === 1
      ? 'Sua faixa: UID 1, dono do Fallou — acima de Super Admin (UID 2–3) e da equipe (UID 4–50).'
      : uidNum !== null && uidNum <= 3
        ? 'Sua faixa: UID 2–3, Super Admin com painel completo — abaixo só do dono (UID 1) e acima da equipe (UID 4–50).'
        : uidNum !== null && uidNum <= 10
          ? 'Sua faixa: UID 4–10, Admin da equipe — abaixo do dono (UID 1) e dos Super Admins (UID 2–3); Moderadores são UID 11–50.'
          : 'Sua faixa: UID 11–50, Moderador da equipe — abaixo do dono (UID 1), dos Super Admins (UID 2–3) e dos Admins (UID 4–10).';
  return (
    <PanelShell title="Medalha" onClose={onClose} testId="medals-back">
      <p className="text-sm text-faint/80">
        {earnedCount} de {medals.length} medalhas conquistadas.
      </p>
      {isTeam && (
        <div className="mt-4 rounded-2xl bg-panel p-4 ring-1 ring-paper/10" data-testid="medals-staff-seal">
          <StaffSealLarge uid={profile.uid} />
          <p className="mt-2 text-xs leading-relaxed text-faint/80">
            {faixaTexto} O selo vem do servidor pelo UID e ninguém compra
            nem copia por nome ou bio.
          </p>
        </div>
      )}
      <div className={`mt-4 flex items-center gap-3 rounded-2xl p-4 ring-1 ${starUntil ? 'bg-brand/15 ring-brand/50' : 'bg-panel ring-paper/10 opacity-70'}`}>
        <FallouStarMedal size={52} />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-paper">Fallou Star</p>
          <p className="text-xs leading-tight text-faint">
            {starUntil
              ? `Selo e medalha ativos até ${new Date(starUntil).toLocaleDateString('pt-BR')}.`
              : 'Convide 100 amigos pelo Convide e Ganhe para conquistar por 90 dias.'}
          </p>
        </div>
      </div>
      <div className="ux-stagger mt-4 grid auto-rows-fr grid-cols-2 items-stretch gap-3">
        {medals.map((m) => (
          <div
            key={m.name}
            className={`flex flex-col items-center rounded-2xl bg-panel p-4 text-center ring-1 ring-paper/10 ${
              m.earned ? '' : 'opacity-55'
            }`}
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-paper/10 text-mist">
              <Icon name={m.earned ? 'medal' : 'lock'} size={22} />
            </span>
            <p className="mt-2 text-sm font-bold text-paper">{m.name}</p>
            <p className="mt-0.5 text-xs leading-tight text-faint/70">{m.desc}</p>
            <p className="mt-2 text-xs font-medium text-faint">{m.earned ? 'Conquistada' : 'Bloqueada'}</p>
          </div>
        ))}
      </div>
    </PanelShell>
  );
}

/**
 * Loja na direção Mochila-Casa (aprovada 83/100): busca, abas iguais
 * às da mochila, prévia com a foto real + pet, item que a pessoa já
 * tem aparece como "Você já tem" com a data e estende somando dias,
 * e toda compra passa pela folha de confirmação (prazo 1/3/7/31,
 * preço, saldo antes → depois e data de validade) com "Comprar e
 * equipar" ou "Só comprar". Moldura, entrada e bolha têm prazo;
 * pet é permanente em ouros; onda/assento/cartão permanentes em
 * cristais. Preço, débito e validade são do servidor (055/065/071).
 */
const SHOP_ORDER = ['frame', 'wave', 'bubble', 'entry', 'seat', 'card', 'pet'];
const SHOP_LABEL: Record<string, string> = {
  frame: 'Molduras', wave: 'Ondas', bubble: 'Bolhas', entry: 'Entradas',
  seat: 'Assentos', card: 'Cartões', pet: 'Acessórios do Pet',
};

export function ShopPanel({ onClose, profile, initialTab = 'frame', onOpenWallet }: { onClose: () => void; profile?: Profile; initialTab?: string; onOpenWallet?: () => void }) {
  const [, setShopFramesTick] = useState(0);
  useEffect(() => {
    void refreshShopFrames(profile?.uid ?? null);
    return onDynamicShopFramesChange(() => setShopFramesTick((n) => n + 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid]);
  const shopCategories = ACCESSORY_CATEGORIES
    .map((c) => (c.id === 'frame' ? { ...c, items: frameCatalogItems() } : c))
    .filter((c) => SHOP_ORDER.includes(c.id) && c.items.some((i) => i.unlock.type === 'shop'))
    .sort((a, b) => SHOP_ORDER.indexOf(a.id) - SHOP_ORDER.indexOf(b.id));
  // Aba inicial inválida (ex.: categoria sem loja) cai em Molduras
  // no estado também — comprar nunca usa categoria errada.
  const [tab, setTab] = useState(SHOP_ORDER.includes(initialTab) ? initialTab : 'frame');
  const [wallet, setWallet] = useState(() => loadWallet());
  const [expires, setExpires] = useState<Record<string, number>>(() => loadAccessories().expires ?? {});
  const [equipped, setEquipped] = useState<Record<string, string>>(() => loadAccessories().equipped);
  const [bought, setBought] = useState<string[]>(() =>
    [
      ...ACCESSORY_CATEGORIES.flatMap((c) =>
        c.items.filter((i) => i.unlock.type === 'shop' && isOwned(c.id, i.id)).map((i) => i.id),
      ),
      ...frameCatalogItems().filter((i) => isOwned('frame', i.id)).map((i) => i.id),
    ],
  );
  const [selectedId, setSelectedId] = useState<string>('frame-luxo-dourada');
  const [daysByItem, setDaysByItem] = useState<Record<string, number>>({});
  const [search, setSearch] = useState('');
  const [confirmItem, setConfirmItem] = useState<AccessoryItem | null>(null);
  const [buying, setBuying] = useState(false);
  const [buyError, setBuyError] = useState('');
  const [syncError, setSyncError] = useState('');
  const [, showToast] = useToast();
  const [party, setParty] = useState<CelebrationData | null>(null);
  const [glowId, setGlowId] = useState('');
  const buyingRef = useRef(false);

  // Posse de loja do servidor (055) manda na mochila ao abrir a loja.
  useEffect(() => {
    if (!profile) return;
    void syncOwnedFromServer(profile.uid).then((res) => {
      if (res.status === 'failed') {
        // Sem fingir saldo/posse frescos: avisa na tela da loja.
        setSyncError('Não consegui conferir saldo e mochila no servidor agora. O que está aqui é a última cópia deste aparelho — confira a internet e abra a loja de novo antes de comprar.');
        return;
      }
      if (res.status !== 'server') return;
      setSyncError('');
      setExpires(loadAccessories().expires ?? {});
      setEquipped(loadAccessories().equipped);
      setBought([
        ...ACCESSORY_CATEGORIES.flatMap((c) =>
          c.items.filter((i) => i.unlock.type === 'shop' && isOwned(c.id, i.id)).map((i) => i.id),
        ),
        ...frameCatalogItems().filter((i) => isOwned('frame', i.id)).map((i) => i.id),
      ]);
      setWallet(loadWallet());
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid]);

  const category = shopCategories.find((c) => c.id === tab) ?? shopCategories[0];
  const query = search.trim().toLocaleLowerCase('pt-BR');
  const items = (category?.items ?? []).filter((i) => i.unlock.type === 'shop'
    // Arquivada (hidden) só aparece para quem já comprou — e renova.
    && (tab !== 'frame' ? !i.shopHidden : shopFrameVisibleInStore(i, bought)))
    .filter((i) => !query || `${i.name} ${i.desc}`.toLocaleLowerCase('pt-BR').includes(query))
    .slice()
    .sort((a, b) => (a.unlock.type === 'shop' ? a.unlock.price : 0) - (b.unlock.type === 'shop' ? b.unlock.price : 0));
  const selected = items.find((i) => i.id === selectedId) ?? items[0];

  // Comprar/vestir na loja sincroniza na hora: moldura/balão e pet
  // vestido aparecem para os outros sem precisar reabrir o app.
  const syncLook = (next: ReturnType<typeof toggleEquip>) => {
    if (!profile) return;
    // Vestiu neste aparelho na hora; se a nuvem recusar, avisa que
    // os outros ainda veem o visual antigo (nunca sucesso silencioso).
    void Promise.all([
      syncEquippedLook(profile.uid, next.equipped['frame'], next.equipped['bubble']),
      syncPetLook(
        profile.uid,
        next.petEquipped ?? [],
        myPetAuraId() ?? undefined,
        myDisplayPetId() ?? undefined,
      ),
    ]).then(([lookOk, petOk]) => {
      if (!lookOk || !petOk) {
        showToast(
          'Visual vestido neste aparelho, mas não foi salvo no servidor — os outros podem ver o visual antigo. Tente de novo.',
          { kind: 'warning' },
        );
      }
    });
  };

  const buy = async (item: AccessoryItem, equipAfter = true) => {
    if (item.unlock.type !== 'shop' || buyingRef.current) return;
    const timed = isTimedCategory(tab);
    const days = durationsFor(item).some((d) => d.days === daysByItem[item.id]) ? daysByItem[item.id] : defaultDaysFor(item);
    const price = timed ? framePriceFor(item, days) : item.unlock.price;
    // Loja do pet é em OUROS; o resto da loja continua em cristais
    // (Gabriel, 2026-12-14).
    const petGold = tab === 'pet';
    const alreadyOwned = bought.includes(item.id);
    if (!timed && alreadyOwned) {
      equip(item);
      return;
    }
    if ((petGold ? wallet.gold : wallet.crystals) < price) {
      const msg = petGold
        ? `Ouros insuficientes: você tem ${wallet.gold.toLocaleString('pt-BR')} e custa ${price.toLocaleString('pt-BR')}. Nada foi cobrado. Ganhe ouros nas tarefas e metas da sala.`
        : `Cristais insuficientes: você tem ${wallet.crystals.toLocaleString('pt-BR')} e custa ${price.toLocaleString('pt-BR')}. Nada foi cobrado. Recarregue na carteira (aba Eu > Carteira).`;
      setBuyError(msg);
      showToast(msg, { kind: 'warning' });
      return;
    }
    const label = `${alreadyOwned ? 'Renovação' : 'Loja'}: ${item.name}`;
    buyingRef.current = true;
    setBuying(true);
    setBuyError('');
    let serverExpiry: number | null | undefined;
    try {
      if (profile) {
        // Compra/posse no servidor (055): preço, moeda, débito e
        // validade validados lá. Sem a 055, cai para o fluxo local.
        const boughtServer = await shopBuyOnServer(
          profile.uid, tab, item.id, timed ? days : null, label,
        );
        if (boughtServer.status === 'insufficient') {
          const msg = petGold ? 'Ouros insuficientes — ganhe ouros nas tarefas e metas da sala. Nada foi cobrado.' : 'Cristais insuficientes — recarregue na carteira (aba Eu > Carteira). Nada foi cobrado.';
          setBuyError(msg);
          showToast(msg, { kind: 'warning' });
          return;
        }
        if (boughtServer.status === 'failed') {
          setBuyError(`${boughtServer.message} Nada foi cobrado.`);
          showToast(boughtServer.message, { kind: 'error' });
          return;
        }
        if (boughtServer.status === 'server') {
          serverExpiry = boughtServer.proof.expiresAt;
        } else if (petGold) {
          if (!spendGold(price, label)) {
            setBuyError('Ouros insuficientes — ganhe ouros nas tarefas e metas da sala. Nada foi cobrado.');
            showToast('Ouros insuficientes — ganhe ouros nas tarefas e metas da sala.', { kind: 'warning' });
            return;
          }
        } else {
          const spent = await spendCrystalsOnServer(
            profile.uid, price, label, `shop:${tab}:${item.id}:${days}:${price}`,
          );
          if (spent.status === 'insufficient') {
            setBuyError('Cristais insuficientes — recarregue na carteira (aba Eu > Carteira). Nada foi cobrado.');
            showToast('Cristais insuficientes — recarregue na carteira (aba Eu > Carteira).', { kind: 'warning' });
            return;
          }
          if (spent.status === 'failed') {
            setBuyError('Não consegui confirmar a compra agora — nada foi cobrado nem entregue. Confira a internet e tente de novo.');
            showToast('Não consegui confirmar a compra agora — nada foi entregue. Tente de novo.', { kind: 'error' });
            return;
          }
          if (spent.status === 'local' && !spendCrystals(price, label)) {
            setBuyError('Cristais insuficientes — recarregue na carteira (aba Eu > Carteira). Nada foi cobrado.');
            showToast('Cristais insuficientes — recarregue na carteira (aba Eu > Carteira).', { kind: 'warning' });
            return;
          }
        }
      } else if (petGold) {
        if (!spendGold(price, label)) {
          setBuyError('Ouros insuficientes — ganhe ouros nas tarefas e metas da sala. Nada foi cobrado.');
          showToast('Ouros insuficientes — ganhe ouros nas tarefas e metas da sala.', { kind: 'warning' });
          return;
        }
      } else if (!spendCrystals(price, label)) {
        setBuyError('Cristais insuficientes — recarregue na carteira (aba Eu > Carteira). Nada foi cobrado.');
        showToast('Cristais insuficientes — recarregue na carteira (aba Eu > Carteira).', { kind: 'warning' });
        return;
      }
    } finally {
      buyingRef.current = false;
      setBuying(false);
    }
    // Item com prazo que a pessoa já tem: os dias SOMAM na validade
    // atual (renovação de verdade), nunca substituem nem encurtam.
    // No servidor, a validade da prova é a verdade.
    const currentExpiry = expires[`${tab}:${item.id}`] ?? 0;
    const newExpiry = serverExpiry !== undefined
      ? (serverExpiry ?? undefined)
      : timed
        ? Math.max(Date.now(), currentExpiry) + days * 86_400_000
        : undefined;
    if (newExpiry !== undefined) ownAccessory(tab, item.id, { expiresAt: newExpiry });
    else ownAccessory(tab, item.id, { permanent: true });
    // "Comprar e equipar" veste sem desligar quem já estava vestido;
    // "Só comprar" guarda na mochila sem mexer no vestido atual.
    const wearingNow =
      tab === 'pet'
        ? (loadAccessories().petEquipped ?? []).includes(item.id)
        : equipped[tab] === item.id;
    const next = !equipAfter || wearingNow ? loadAccessories() : toggleEquip(tab, item.id);
    setConfirmItem(null);
    syncLook(next);
    setEquipped(next.equipped);
    setWallet(loadWallet());
    setExpires(loadAccessories().expires ?? {});
    setBought((cur) => (cur.includes(item.id) ? cur : [...cur, item.id]));
    setGlowId(item.id);
    window.setTimeout(() => setGlowId(''), 1000);
    const until = newExpiry ? new Date(newExpiry).toLocaleDateString('pt-BR') : '';
    showToast(
      timed
        ? alreadyOwned
          ? `${item.name} estendido: +${days} ${days === 1 ? 'dia' : 'dias'}, válido até ${until}${equipAfter ? ' e equipado' : ' — está na sua mochila'}.`
          : `${item.name} comprado por ${days} ${days === 1 ? 'dia' : 'dias'} (até ${until})${equipAfter ? ' e já equipado' : ' — está na sua mochila'}.`
        : equipAfter
          ? `${item.name} comprado e já equipado.`
          : `${item.name} comprado — está na sua mochila.`,
      { kind: 'success' },
    );
    setParty(
      celebration(
        petGold ? 'gold' : 'crystal',
        alreadyOwned && timed ? 'Estendido!' : equipAfter ? 'Comprado e equipado!' : 'Comprado!',
        timed ? `${item.name} válido até ${until}.` : `${item.name} na sua mochila.`,
      ),
    );
  };

  const equip = (item: AccessoryItem) => {
    const exp = expires[`${tab}:${item.id}`];
    if (isTimedCategory(tab) && exp !== undefined && exp <= Date.now()) {
      // Expirado (moldura, entrada ou bolha) não equipa; se ainda constava
      // vestido, retira na hora e sincroniza.
      if (equipped[tab] === item.id) {
        const cleaned = toggleEquip(tab, item.id);
        syncLook(cleaned);
        setEquipped(cleaned.equipped);
        showToast(`${item.name} expirou e foi removido. Renove na loja ou na mochila para vestir de novo.`, { kind: 'warning' });
      } else {
        showToast(`${item.name} expirou. Renove na loja ou na mochila para vestir de novo.`, { kind: 'warning' });
      }
      return;
    }
    const next = toggleEquip(tab, item.id);
    syncLook(next);
    setEquipped(next.equipped);
    const wearing = tab === 'pet'
      ? (next.petEquipped ?? []).includes(item.id)
      : next.equipped[tab] === item.id;
    showToast(wearing ? `${item.name} vestido.` : `${item.name} removido.`, { kind: 'success' });
    if (wearing) {
      setGlowId(item.id);
      window.setTimeout(() => setGlowId(''), 1000);
    }
  };

  return (
    <PanelShell title="Loja de Acessórios" onClose={onClose} testId="shop-back">
      {/* saldo + recarregar */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="shop-balance">
          <CurrencyIcon kind="crystal" size={20} />
          {wallet.crystals.toLocaleString('pt-BR')}
          <span className="text-[11px] font-semibold text-faint">Cristais</span>
        </span>
        <span className="shop-balance">
          <CurrencyIcon kind="gold" size={20} />
          {wallet.gold.toLocaleString('pt-BR')}
          <span className="text-[11px] font-semibold text-faint">Ouros</span>
        </span>
        <button
          onClick={() => {
            // Botão de verdade: leva à carteira (Eu). Na sala, sem
            // carteira no caminho, avisa onde recarregar.
            if (onOpenWallet) onOpenWallet();
            else showToast('Recarga simulada: abra Eu > Carteira para recarregar cristais e ouros.', { kind: 'info' });
          }}
          data-testid="shop-recharge"
          className="ml-auto min-h-11 rounded-full bg-brand px-4 py-2 text-sm font-semibold text-white active:scale-95"
        >
          + Recarregar
        </button>
      </div>
      {syncError && (
        <p className="mt-3 rounded-2xl bg-rose-500/15 p-3 text-sm font-medium text-rose-200 ring-1 ring-rose-400/40" role="alert">
          {syncError}
        </p>
      )}

      {/* abas */}
      <div className="shop-scroll mt-4 flex gap-2 overflow-x-auto pb-1">
        {shopCategories.map((c) => (
          <button
            key={c.id}
            onClick={() => { setTab(c.id); setSelectedId(''); }}
            data-testid={`shop-tab-${c.id}`}
            className={`shop-tab ${tab === c.id ? 'shop-tab-active' : ''}`}
          >
            {c.id === 'pet' && <Icon name="paw" size={15} />}
            {SHOP_LABEL[c.id] ?? c.label}
          </button>
        ))}
      </div>

      {/* busca na aba atual */}
      <label className="mt-3 block">
        <span className="sr-only">Buscar na loja</span>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={`Buscar em ${SHOP_LABEL[tab] ?? 'loja'}…`}
          data-testid="shop-search"
          className="min-h-11 w-full rounded-2xl bg-panel px-4 py-2.5 text-sm text-paper ring-1 ring-paper/15 placeholder:text-faint/60"
        />
      </label>

      {/* prévia em tempo real */}
      <section className="tab-card mt-4 rounded-[24px] p-4 ring-1 ring-[var(--fallou-border)]">
        <p className="text-sm font-semibold text-mist">Prévia em Tempo Real{selected ? <> — <span className="font-bold text-paper">{selected.name}</span></> : null}</p>
        <div className="mt-2 grid grid-cols-2 gap-3 text-center">
          <div>
            <div className="shop-pedestal flex h-32 items-center justify-center">
              {profile ? (
                <AvatarBadge
                  key={`previa:${selected?.id ?? ''}:${selected?.sourceFrameId ?? ''}:${selected?.dynamicImage ?? ''}`}
                  name={profile.name}
                  color={profile.color}
                  size={88}
                  fontSize={34}
                  imageUrl={profile.avatarUrl}
                  frameId={tab === 'frame' ? (selected && bought.includes(selected.id) ? (selected.ownedArtFrameId ?? selected.id) : selected?.id) : (frameCatalogItems().find((i) => i.id === equipped['frame'])?.ownedArtFrameId ?? equipped['frame'])} petId={profile.petId}
                />
              ) : (
                <span className="text-sm font-medium text-faint">Seu avatar</span>
              )}
            </div>
            <p className="mt-1 font-semibold text-paper">Seu Avatar</p>
            <p className="text-xs text-faint">{profile ? `${profile.name} • UID ${profile.uid}` : ''}</p>
          </div>
          <div>
            <div className="shop-pedestal shop-pedestal-violet flex h-32 items-center justify-center">
              <Pet size={96} accessoryId={tab === 'pet' ? selected?.id : undefined} />
            </div>
            <p className="mt-1 font-semibold text-paper">Manequim do Pet</p>
            <p className="text-xs text-faint">Seu mascote, vestido na hora</p>
          </div>
        </div>
        {tab === 'bubble' && selected && (
          <p className="mt-3 flex flex-wrap items-center gap-2">
            <span
              className={`inline-block rounded-xl px-3 py-1.5 text-sm ${bubbleClassFor(selected.id)}`}
              style={bubbleStyleFor(selected.id) ?? { background: selected.bg, color: selected.fg ?? '#eef1f6' }}
            >
              Oi, cheguei na sala!
            </span>
            <span className="text-xs text-faint">É assim que sua mensagem aparece no chat.</span>
          </p>
        )}
      </section>

      {/* grade */}
      {items.length === 0 && (
        <p className="mt-4 rounded-2xl bg-panel p-5 text-center text-sm text-faint ring-1 ring-paper/10" role="status">
          Nada encontrado para “{search}” em {SHOP_LABEL[tab] ?? 'loja'}. Tente outro nome ou limpe a busca.
        </p>
      )}
      <div className="ux-stagger mt-4 grid grid-cols-2 gap-3">
        {items.map((item) => {
          const owned = bought.includes(item.id);
          const isEquipped = equipped[tab] === item.id;
          const timed = isTimedCategory(tab);
          const days = durationsFor(item).some((d) => d.days === daysByItem[item.id]) ? daysByItem[item.id] : defaultDaysFor(item);
          const price = item.unlock.type === 'shop'
            ? (timed ? framePriceFor(item, days) : item.unlock.price)
            : 0;
          const exp = expires[`${tab}:${item.id}`];
          const expired = timed && exp !== undefined && exp <= Date.now();
          return (
            <div
              key={item.id}
              className={`shop-card relative p-3 ring-1 ${
                selected?.id === item.id ? 'ring-brand' : 'ring-[var(--fallou-border)]'
              } ${glowId === item.id ? 'celebration-glow' : ''}`}
            >
              {owned && (
                <span className="shop-badge shop-badge-owned">{item.shopHidden ? 'Arquivada · sua' : expired ? 'Expirado' : isEquipped ? 'Vestido' : 'Comprado'}</span>
              )}
              <button
                type="button"
                onClick={() => setSelectedId(item.id)}
                aria-pressed={selected?.id === item.id}
                aria-label={`Ver prévia de ${item.name}`}
                className="flex w-full flex-col items-center text-center active:scale-[0.98]"
              >
              {tab === 'entry' ? (
                // Item 25: prévia de verdade só no cartão selecionado;
                // os demais mostram o pôster parado (sem montar cena,
                // imagens e vídeo de todos os cartões de uma vez).
                selected?.id === item.id ? (
                  <Suspense fallback={<span className="flex h-24 w-full items-center justify-center text-xs font-medium text-faint">Carregando prévia...</span>}>
                    <EntryEffectPreview effectId={item.id} />
                  </Suspense>
                ) : (
                  <EntryPoster item={item} />
                )
              ) : tab === 'pet' && item.image ? (
                <span className="shop-pedestal shop-pedestal-violet relative flex h-28 w-full items-center justify-center">
                  <Pet size={82} accessoryId={item.id} />
                </span>
              ) : tab === 'frame' && profile ? (
                <span className="shop-pedestal flex h-28 w-full items-center justify-center">
                  <AvatarBadge key={`${item.id}:${item.sourceFrameId ?? ''}:${item.dynamicImage ?? ''}:${item.ownedArtFrameId ?? ''}`} name={profile.name} color={profile.color} size={72} fontSize={28} imageUrl={profile.avatarUrl} frameId={owned ? (item.ownedArtFrameId ?? item.id) : item.id} petId={profile.petId} />
                </span>
              ) : tab === 'wave' ? (
                <span className="relative flex h-28 w-full items-center justify-center">
                  <span className="flex h-12 w-12 items-center justify-center rounded-full bg-panel2 text-xs font-medium text-paper">Você</span>
                  <span className={`wave-preview pointer-events-none absolute h-20 w-20 rounded-full ${item.animClass ?? ''}`} />
                </span>
              ) : (
                <span
                  className={`flex h-28 w-full items-center justify-center rounded-2xl px-2 text-sm font-medium ${tab === 'bubble' ? (item.animClass ?? '') : ''}`}
                  style={{ background: item.bg, color: item.fg ?? '#eef1f6' }}
                >
                  {item.badge}
                </span>
              )}
              <span className="shop-name mt-2 line-clamp-2 flex min-h-[28px] w-full items-start justify-center !text-[13px]">{item.name}</span>
              <span className="shop-desc mt-0.5 line-clamp-2 block min-h-[28px] w-full">{item.desc}</span>
              </button>
              {owned && timed && exp !== undefined && (
                <p className={`mt-1 text-[11px] font-semibold ${expired ? 'text-rose-300' : 'text-mist'}`} role="status">
                  Você já tem · {validityLabel(exp)}
                </p>
              )}
              {owned && item.shopHidden && (
                <p className="mt-1 text-[11px] font-semibold text-mist" role="status">
                  Saiu da vitrine, mas é sua: continua usando e pode renovar.
                </p>
              )}
              {owned && !timed && (
                <p className="mt-1 text-[11px] font-semibold text-mist" role="status">Você já tem · Permanente</p>
              )}
              {timed && (
                <div className="shop-duration mt-2.5">
                  {durationsFor(item).map((d) => (
                    <button
                      key={d.days}
                      type="button"
                      aria-pressed={days === d.days}
                      aria-label={`${item.name} por ${d.days} ${d.days === 1 ? 'dia' : 'dias'}`}
                      onClick={() => { setDaysByItem((cur) => ({ ...cur, [item.id]: d.days })); setSelectedId(item.id); }}
                      className={days === d.days ? 'shop-duration-on' : ''}
                    >
                      {d.days}d
                    </button>
                  ))}
                </div>
              )}
              {(!owned || timed) && (
                <p className={`shop-price mt-2 ${tab === 'pet' ? '' : 'shop-price-crystal'}`} role="status">
                  <CurrencyIcon kind={tab === 'pet' ? 'gold' : 'crystal'} size={17} />
                  Total: {price.toLocaleString('pt-BR')} {tab === 'pet' ? 'ouros' : 'cristais'}
                  <span className="text-[11px] font-medium text-faint">
                    {timed
                      ? `por ${days} ${days === 1 ? 'dia' : 'dias'}`
                      : 'permanente'}
                  </span>
                </p>
              )}
              {owned && !timed ? (
                <button
                  onClick={() => equip(item)}
                  className={`shop-buy mt-2.5 ${isEquipped ? 'shop-buy-worn' : ''}`}
                  style={{ marginTop: 'auto' }}
                >
                  {isEquipped ? 'Equipado — tirar' : 'Equipar agora'}
                </button>
              ) : (
                <button
                  onClick={() => { setSelectedId(item.id); setBuyError(''); setConfirmItem(item); }}
                  data-testid={owned ? `shop-renew-${item.id}` : `shop-buy-${item.id}`}
                  className="shop-buy mt-2"
                  style={{ marginTop: 'auto' }}
                >
                  {owned
                    ? expired
                      ? `Renovar por ${price.toLocaleString('pt-BR')} cristais`
                      : `Estender validade · +${days} ${days === 1 ? 'dia' : 'dias'}`
                    : `Comprar por ${price.toLocaleString('pt-BR')} ${tab === 'pet' ? 'ouros' : 'cristais'}`}
                </button>
              )}
              {owned && timed && !expired && (
                <button
                  onClick={() => equip(item)}
                  className={`shop-buy mt-2 ${isEquipped ? 'shop-buy-worn' : ''}`}
                >
                  {isEquipped ? 'Equipado — tirar' : 'Equipar agora'}
                </button>
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-4 text-center text-xs leading-relaxed text-faint/60">
        Molduras, entradas e bolhas têm prazo (1, 3, 7 ou 31 dias) e renovam
        na mochila com ouros pela metade do preço. Acessórios do pet são
        permanentes e custam ouros. Nesta fase de teste não há pagamento real.
      </p>
      {confirmItem && (() => {
        const item = confirmItem;
        const timed = isTimedCategory(tab);
        const days = durationsFor(item).some((d) => d.days === daysByItem[item.id]) ? daysByItem[item.id] : defaultDaysFor(item);
        const price = item.unlock.type === 'shop'
          ? (timed ? framePriceFor(item, days) : item.unlock.price)
          : 0;
        const petGold = tab === 'pet';
        const balance = petGold ? wallet.gold : wallet.crystals;
        const currency = petGold ? 'ouros' : 'cristais';
        const currentExpiry = expires[`${tab}:${item.id}`] ?? 0;
        const newExpiry = Math.max(Date.now(), currentExpiry) + days * 86_400_000;
        const already = bought.includes(item.id);
        return (
          <div className="fixed inset-0 z-[60] flex items-end justify-center bg-ink/70 p-3" role="dialog" aria-modal="true" aria-label={`Confirmar compra de ${item.name}`}>
            <div className="w-full max-w-md rounded-[24px] bg-panel p-5 ring-1 ring-paper/15">
              <h2 className="text-lg font-semibold text-paper">
                {already && timed ? `Estender ${item.name}` : `Comprar ${item.name}`}
              </h2>
              {already && timed && currentExpiry > 0 && (
                <p className="mt-1 text-sm text-faint" role="status">
                  Você já tem · {validityLabel(currentExpiry)}. Os dias somam, nunca encurtam.
                  {item.shopHidden ? ' Moldura arquivada: só quem já tem renova, pelo preço do servidor.' : ''}
                </p>
              )}
              {timed && (
                <div className="shop-duration mt-4" role="group" aria-label="Prazo da compra">
                  {durationsFor(item).map((d) => (
                    <button
                      key={d.days}
                      type="button"
                      aria-pressed={days === d.days}
                      onClick={() => { setDaysByItem((cur) => ({ ...cur, [item.id]: d.days })); setBuyError(''); }}
                      className={days === d.days ? 'shop-duration-on' : ''}
                    >
                      {d.days} {d.days === 1 ? 'dia' : 'dias'}
                      <span className="block text-[11px] font-semibold">
                        {framePriceFor(item, d.days).toLocaleString('pt-BR')} cristais
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <p className="mt-3 text-sm text-faint" role="status">
                {timed
                  ? <>Custa {price.toLocaleString('pt-BR')} cristais por {days} {days === 1 ? 'dia' : 'dias'}, válido até {new Date(newExpiry).toLocaleDateString('pt-BR')}.</>
                  : <>Custa {price.toLocaleString('pt-BR')} {currency} e é permanente.</>}
                {' '}Saldo: {balance.toLocaleString('pt-BR')} → {(balance - price).toLocaleString('pt-BR')} {currency}.
              </p>
              {balance < price && (
                <p className="mt-3 rounded-xl bg-rose-500/15 p-3 text-sm font-medium text-rose-200 ring-1 ring-rose-400/40" role="alert">
                  Saldo insuficiente: faltam {(price - balance).toLocaleString('pt-BR')} {currency}. Nada será cobrado — {petGold ? 'ganhe ouros nas tarefas e metas da sala' : 'recarregue na carteira'} ou escolha um prazo menor.
                </p>
              )}
              {buyError && (
                <p className="mt-3 rounded-xl bg-rose-500/15 p-3 text-sm font-medium text-rose-200 ring-1 ring-rose-400/40" role="alert">
                  {buyError}
                </p>
              )}
              <button
                type="button"
                disabled={buying || balance < price}
                onClick={() => void buy(item, true)}
                data-testid="shop-confirm-equip"
                className="mt-4 min-h-12 w-full rounded-xl bg-brand py-3 text-base font-semibold text-white active:scale-95 disabled:opacity-60"
              >
                {buying ? 'Processando…' : already && timed ? 'Estender e equipar' : 'Comprar e equipar'}
              </button>
              <button
                type="button"
                disabled={buying || balance < price}
                onClick={() => void buy(item, false)}
                data-testid="shop-confirm-only"
                className="mt-2 min-h-11 w-full rounded-xl bg-paper/10 py-2.5 text-sm font-semibold text-paper ring-1 ring-paper/20 active:scale-95 disabled:opacity-60"
              >
                {already && timed ? 'Só estender, equipar depois' : 'Só comprar, equipar depois'}
              </button>
              <button
                type="button"
                disabled={buying}
                onClick={() => setConfirmItem(null)}
                className="mt-2 min-h-11 w-full rounded-xl py-2.5 text-sm font-semibold text-faint active:scale-95 disabled:opacity-60"
              >
                Cancelar
              </button>
            </div>
          </div>
        );
      })()}
      <Celebration data={party} onDone={() => setParty(null)} />
    </PanelShell>
  );
}

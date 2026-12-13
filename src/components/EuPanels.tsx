import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import type { Profile } from '../lib/types';
import { levelFromXp } from '../lib/level';
import {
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
  type Family,
} from '../lib/social';
import {
  ACCESSORY_CATEGORIES,
  FRAME_DURATIONS,
  framePriceFor,
  isTimedCategory,
  remainingLabel,
  type AccessoryItem,
} from '../lib/accessories';
import { loadMyRoom } from '../lib/profile';
import {
  DAILY_GIFT_GOAL,
  DAILY_REWARD_GOLD,
  claimDailyReward,
  dailyRewardClaimed,
  roomLevelFromTotals,
} from '../lib/roomExtras';
import { roomGiftTotals } from '../lib/db';
import { AvatarBadge, Icon } from './icons';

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
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink pb-24">
      <header className="sticky top-0 z-10 border-b border-paper/10 bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Voltar"
            data-testid={testId}
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <h1 className="min-w-0 flex-1 text-lg font-bold text-paper">{title}</h1>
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
          {current && <span className="ml-2 rounded-full bg-brand px-2 py-0.5 text-[11px] font-bold">Atual</span>}
        </span>
        <span className="block text-sm text-faint/80">{desc}</span>
      </span>
    </div>
  );
}

/**
 * SVIP: progressão por atividade (nível). Sem cobrança real e sem prometer
 * benefícios pagos — os tiers desbloqueiam molduras e selos no app.
 */
export function SvipPanel({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const level = levelFromXp(profile.xp ?? 0).level;
  const tiers = [
    { tier: 1, need: 2, desc: 'Moldura roxa e selo SVIP 1 no perfil.' },
    { tier: 2, need: 5, desc: 'Moldura dourada e efeito de microfone dourado.' },
    { tier: 3, need: 10, desc: 'Moldura arco-íris e trono dourado no palco.' },
    { tier: 4, need: 15, desc: 'Efeito de entrada exclusivo e selo SVIP 4.' },
  ];
  const current = tiers.filter((t) => level >= t.need).length;
  return (
    <PanelShell title="SVIP" onClose={onClose} testId="svip-back">
      <p className="text-sm leading-relaxed text-faint/80">
        SVIP é progressão por atividade: quanto mais você participa, maior o tier. Não há cobrança real nem
        benefícios pagos nesta versão.
      </p>
      <p className="mt-3 text-sm font-bold text-paper">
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
        Seu título de aristocracia sobe com o Nível de Riqueza — ou seja, com os presentes que você envia nas
        salas. Sem cobrança real.
      </p>
      <p className="mt-3 text-sm font-bold text-paper">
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
  const giftsValue = loadReceivedGifts().reduce((s, g) => s + g.price, 0);
  const rank = family ? familyRank(1, giftsValue) : '—';

  if (!family) {
    return (
      <PanelShell title="Família" onClose={onClose} testId="family-back">
        <p className="text-sm leading-relaxed text-faint/80">
          Crie uma família para reunir seus amigos: o rank da família sobe com os membros e os presentes que
          vocês recebem juntos.
        </p>
        <label className="mt-5 block text-xs font-bold text-faint/70">Nome da família</label>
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
          className="mt-4 w-full rounded-xl bg-brand py-3 text-sm font-bold text-paper disabled:opacity-50 active:scale-95"
        >
          Criar família
        </button>
        <p className="mt-3 text-xs leading-relaxed text-faint/60">
          Por enquanto a família fica neste aparelho e tem só você como membro. Convide amigos pelas salas.
        </p>
      </PanelShell>
    );
  }

  return (
    <PanelShell title="Família" onClose={onClose} testId="family-back">
      <div className="rounded-2xl bg-panel p-5 text-center ring-1 ring-paper/10">
        <p className="text-xl font-bold text-paper">{family.name}</p>
        <p className="mt-1 text-sm text-faint/70">
          Rank: <span className="font-bold text-paper">{rank}</span> • 1 membro
        </p>
        <p className="mt-1 text-xs text-faint/60">
          Presentes recebidos: {giftsValue.toLocaleString('pt-BR')} ouros em valor
        </p>
      </div>
      <div className="mt-4 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
        <p className="font-bold text-paper">Membros</p>
        <p className="mt-2 text-sm text-mist">
          {profile.name} (você) — UID {profile.uid}
        </p>
      </div>
      <FamilyExtras />
    </PanelShell>
  );
}

function FamilyExtras() {
  const [announce, setAnnounce] = useState(() => { try { return localStorage.getItem('fallou.family.announce') ?? ''; } catch { return ''; } });
  const today = new Date().toISOString().slice(0, 10);
  const [tasks, setTasks] = useState<string[]>(() => { try { const r = JSON.parse(localStorage.getItem('fallou.family.tasks') ?? '{}'); return r.day === today ? r.done ?? [] : []; } catch { return []; } });
  const [claimed, setClaimed] = useState(() => { try { return localStorage.getItem('fallou.family.treasure') === today; } catch { return false; } });
  const FAMILY_TASKS = ['Entrar numa sala de voz', 'Mandar um presente', 'Convidar um amigo para a família'];
  const toggle = (t: string) => {
    const next = tasks.includes(t) ? tasks.filter((x) => x !== t) : [...tasks, t];
    setTasks(next);
    try { localStorage.setItem('fallou.family.tasks', JSON.stringify({ day: today, done: next })); } catch { /* ignora */ }
  };
  return (
    <>
      <div className="mt-4 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
        <p className="font-bold text-paper">Anúncio da família</p>
        <input value={announce} onChange={(e) => { setAnnounce(e.target.value.slice(0, 120)); try { localStorage.setItem('fallou.family.announce', e.target.value.slice(0, 120)); } catch { /* ignora */ } }} placeholder="Escreva o anúncio da família" className="mt-2 w-full rounded-xl bg-panel2 px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/10 placeholder:text-faint/40" />
      </div>
      <div className="mt-4 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
        <p className="font-bold text-paper">Tarefas da família de hoje</p>
        {FAMILY_TASKS.map((t) => (
          <button key={t} onClick={() => toggle(t)} className="mt-2 flex w-full items-center gap-3 rounded-xl bg-panel2 px-3 py-2.5 text-left ring-1 ring-paper/10 active:scale-[0.99]">
            <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-black ${tasks.includes(t) ? 'bg-brand text-paper' : 'bg-paper/10 text-faint'}`}>{tasks.includes(t) ? '✓' : ''}</span>
            <span className={`text-sm font-bold ${tasks.includes(t) ? 'text-faint line-through' : 'text-paper'}`}>{t}</span>
          </button>
        ))}
        <button disabled={tasks.length < 3 || claimed} onClick={() => { setClaimed(true); try { localStorage.setItem('fallou.family.treasure', today); } catch { /* ignora */ } }} className="mt-3 w-full rounded-xl bg-brand py-3 text-sm font-bold text-paper disabled:opacity-40 active:scale-95">
          {claimed ? 'Baú da família aberto hoje' : 'Abrir baú da família (complete as tarefas)'}
        </button>
      </div>
    </>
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
  return (
    <PanelShell title="Medalha" onClose={onClose} testId="medals-back">
      <p className="text-sm text-faint/80">
        {earnedCount} de {medals.length} medalhas conquistadas.
      </p>
      <div className="ux-stagger mt-4 grid grid-cols-2 gap-3">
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
            <p className="mt-2 text-xs font-bold text-faint">{m.earned ? 'Conquistada' : 'Bloqueada'}</p>
          </div>
        ))}
      </div>
    </PanelShell>
  );
}

/**
 * Loja: acessórios à venda por CRISTAIS (simulada, sem pagamento real).
 * Abas por categoria (Molduras, Ondas sonoras, Efeitos de Entrada,
 * Bolhas, Assentos, Cartões). Moldura e efeito de entrada têm prazo: na
 * hora da compra, escolhe 1, 3, 7 ou 31 dias — acabou o tempo, some da
 * mochila e compra de novo. O resto é permanente. Efeito de entrada tem
 * prévia animada: tocar na prévia toca a animação com o som.
 */
export function ShopPanel({ onClose, profile }: { onClose: () => void; profile?: Profile }) {
  const shopCategories = ACCESSORY_CATEGORIES.filter((c) =>
    c.items.some((i) => i.unlock.type === 'shop'),
  );
  const [tab, setTab] = useState(shopCategories[0]?.id ?? 'frame');
  const [crystals, setCrystals] = useState(() => loadWallet().crystals);
  const [expires, setExpires] = useState<Record<string, number>>(() => loadAccessories().expires ?? {});
  const [bought, setBought] = useState<string[]>(() =>
    ACCESSORY_CATEGORIES.flatMap((c) =>
      c.items.filter((i) => i.unlock.type === 'shop' && isOwned(c.id, i.id)).map((i) => i.id),
    ),
  );
  // Item com prazo escolhido aguardando a escolha da duração.
  const [durationItem, setDurationItem] = useState<(AccessoryItem & { category: string }) | null>(null);
  const [toast, setToast] = useState('');

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 3000);
  };

  const category = shopCategories.find((c) => c.id === tab) ?? shopCategories[0];
  const items = (category?.items ?? []).filter((i) => i.unlock.type === 'shop');

  const confirmBuy = (item: AccessoryItem & { category: string }, days?: number) => {
    if (item.unlock.type !== 'shop') return;
    if (isOwned(item.category, item.id) || bought.includes(item.id)) {
      showToast('Você já tem este item — vista em Meus acessórios.');
      return;
    }
    const timed = isTimedCategory(item.category);
    const price = timed && days !== undefined ? framePriceFor(item, days) : item.unlock.price;
    if (crystals < price) {
      showToast('Cristais insuficientes — recarregue na carteira (aba Eu > Carteira).');
      return;
    }
    if (!spendCrystals(price)) {
      showToast('Cristais insuficientes — recarregue na carteira (aba Eu > Carteira).');
      return;
    }
    const expiresAt = timed && days !== undefined ? Date.now() + days * 86_400_000 : undefined;
    ownAccessory(item.category, item.id, expiresAt);
    setCrystals(loadWallet().crystals);
    setExpires(loadAccessories().expires ?? {});
    setBought((cur) => [...cur, item.id]);
    setDurationItem(null);
    showToast(
      timed && days !== undefined
        ? `${item.name} comprado por ${days} ${days === 1 ? 'dia' : 'dias'} — vista em Meus acessórios.`
        : `${item.name} comprado — veja em Meus acessórios.`,
    );
  };

  const buy = (item: AccessoryItem & { category: string }) => {
    if (isTimedCategory(item.category)) {
      setDurationItem(item);
      return;
    }
    confirmBuy(item);
  };

  return (
    <PanelShell title="Loja" onClose={onClose} testId="shop-back">
      <p className="text-sm leading-relaxed text-faint/80">
        Loja simulada: compre acessórios com cristais. Nenhum pagamento real acontece.
      </p>
      <p className="mt-2 flex items-center gap-1.5 text-sm font-bold text-paper">
        <Icon name="gem" size={16} className="text-mist" />
        Seus cristais: {crystals.toLocaleString('pt-BR')}
      </p>
      <div className="mt-3 flex gap-1 overflow-x-auto pb-1">
        {shopCategories.map((c) => (
          <button
            key={c.id}
            onClick={() => setTab(c.id)}
            data-testid={`shop-tab-${c.id}`}
            className={`shrink-0 rounded-full px-3 py-2 text-sm font-bold active:scale-95 ${
              tab === c.id ? 'bg-paper/15 text-paper ring-1 ring-paper/30' : 'text-faint/70'
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div className="ux-stagger mt-3 grid grid-cols-2 gap-3">
        {items.map((item) => {
          const owned = bought.includes(item.id);
          const exp = expires[`${tab}:${item.id}`];
          return (
            <div key={item.id} className="flex flex-col items-center rounded-2xl bg-panel p-4 text-center ring-1 ring-paper/10">
              {tab === 'entry' ? (
                <Suspense
                  fallback={<span className="flex h-24 w-full items-center justify-center rounded-xl bg-ink/40 text-xs font-bold text-faint/70">Carregando prévia...</span>}
                >
                  <EntryEffectPreview effectId={item.id} />
                </Suspense>
              ) : tab === 'wave' ? (
                <span className="relative flex h-20 w-full items-center justify-center rounded-xl bg-ink/40">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-panel text-xs font-bold text-paper">
                    Você
                  </span>
                  <span className={`wave-preview pointer-events-none absolute h-14 w-14 rounded-full ${item.animClass ?? ''}`} />
                </span>
              ) : tab === 'frame' && profile ? (
                <span className="flex h-20 w-full items-center justify-center rounded-xl bg-ink/40">
                  <AvatarBadge
                    name={profile.name}
                    color={profile.color}
                    size={56}
                    imageUrl={profile.avatarUrl}
                    frameId={item.id}
                  />
                </span>
              ) : (
                <span
                  className={`flex h-20 w-full items-center justify-center rounded-xl text-sm font-bold ${
                    tab === 'bubble' ? (item.animClass ?? '') : ''
                  }`}
                  style={{ background: item.bg, color: item.fg ?? '#eef1f6' }}
                >
                  {item.badge}
                </span>
              )}
              <p className="mt-3 text-sm font-bold text-paper">{item.name}</p>
              <p className="mt-0.5 text-xs leading-tight text-faint/70">{item.desc}</p>
              {owned && exp !== undefined && (
                <p className="mt-1 text-xs font-bold text-mist">{remainingLabel(exp)}</p>
              )}
              <button
                onClick={() => buy({ ...item, category: tab })}
                disabled={owned}
                className="mt-3 w-full rounded-full bg-brand py-2 text-sm font-bold text-paper disabled:opacity-50 active:scale-95"
              >
                {owned
                  ? 'Comprado'
                  : isTimedCategory(tab)
                    ? `Comprar • a partir de ${item.unlock.type === 'shop' ? item.unlock.price : ''} cristais`
                    : `Comprar • ${item.unlock.type === 'shop' ? item.unlock.price : ''} cristais`}
              </button>
            </div>
          );
        })}
      </div>
      {tab === 'frame' && (
        <p className="mt-3 text-xs leading-relaxed text-faint/60">
          Molduras têm prazo: na compra você escolhe 1, 3, 7 ou 31 dias. Quando expira, a moldura some da
          mochila. Só a Moldura Fallou Oficial (ID 1) é permanente.
        </p>
      )}
      {tab === 'entry' && (
        <p className="mt-3 text-xs leading-relaxed text-faint/60">
          Toque na prévia para ver e ouvir o efeito. Efeitos de entrada têm prazo: na compra você escolhe 1,
          3, 7 ou 31 dias. Quando expira, o efeito some da mochila e você compra de novo se quiser. Vista o
          efeito em Meus acessórios para ele tocar quando você entrar numa sala.
        </p>
      )}
      {durationItem && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <h3 className="text-lg font-bold text-paper">{durationItem.name}</h3>
            <p className="mt-1 text-sm text-faint/80">
              Por quanto tempo você quer {durationItem.category === 'entry' ? 'o efeito' : 'a moldura'}?
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              {FRAME_DURATIONS.map((d) => (
                <button
                  key={d.days}
                  onClick={() => confirmBuy(durationItem, d.days)}
                  className="rounded-xl bg-panel px-4 py-3 text-center ring-1 ring-paper/10 active:scale-95"
                >
                  <span className="block text-base font-bold text-paper">
                    {d.days} {d.days === 1 ? 'dia' : 'dias'}
                  </span>
                  <span className="mt-0.5 flex items-center justify-center gap-1 text-sm font-bold text-mist">
                    <Icon name="gem" size={13} />
                    {durationItem.unlock.type === 'shop' ? framePriceFor(durationItem, d.days) : ''} cristais
                  </span>
                </button>
              ))}
            </div>
            <button
              onClick={() => setDurationItem(null)}
              className="mt-4 w-full rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-bold text-ink shadow-xl">
          {toast}
        </div>
      )}
    </PanelShell>
  );
}

/** Dinâmica: nível da sala e meta diária de presentes. */
export function DynamicsPanel({
  gold,
  onGoldChange,
  onClose,
}: {
  gold: number;
  onGoldChange: (n: number) => void;
  onClose: () => void;
}) {
  const [total, setTotal] = useState(() =>
    loadReceivedGifts().reduce((s, g) => s + g.price, 0),
  );
  const [toast, setToast] = useState('');
  const myCode = loadMyRoom();

  useEffect(() => {
    void roomGiftTotals().then((map) => {
      if (!map || !myCode) return;
      // Totais por sala (dbId) — sem o dbId local, soma tudo como aproximação.
      let sum = 0;
      for (const v of map.values()) sum += v.total;
      if (sum > 0) setTotal(sum);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const level = roomLevelFromTotals(total);
  const claimed = myCode ? dailyRewardClaimed(myCode) : true;
  const goalMet = total >= DAILY_GIFT_GOAL;

  const claim = () => {
    if (!myCode || !goalMet || claimed) return;
    claimDailyReward(myCode);
    onGoldChange(gold + DAILY_REWARD_GOLD);
    setToast(`Meta batida! +${DAILY_REWARD_GOLD} ouros.`);
    window.setTimeout(() => setToast(''), 2600);
  };

  return (
    <PanelShell title="Dinâmica" onClose={onClose} testId="dynamics-back">
      <div className="rounded-2xl bg-panel p-5 text-center ring-1 ring-paper/10">
        <p className="text-4xl font-bold text-paper">Nv. {level.level}</p>
        <p className="mt-1 text-sm font-bold text-faint">Nível da sua sala</p>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-paper/10">
          <div className="h-full rounded-full bg-paper/70" style={{ width: `${level.pct}%` }} />
        </div>
        <p className="mt-2 text-xs text-mist">
          {level.into} / {level.needed} ouros em presentes para o próximo nível
        </p>
      </div>

      <div className="mt-4 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
        <p className="font-bold text-paper">Meta diária da sala</p>
        <p className="mt-1 text-sm text-faint/80">
          Receba {DAILY_GIFT_GOAL} ouros em presentes e ganhe {DAILY_REWARD_GOLD} ouros.
        </p>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-paper/10">
          <div
            className="h-full rounded-full bg-brand"
            style={{ width: `${Math.min(100, Math.round((total / DAILY_GIFT_GOAL) * 100))}%` }}
          />
        </div>
        <p className="mt-2 text-xs text-mist">
          {Math.min(total, DAILY_GIFT_GOAL)} / {DAILY_GIFT_GOAL} ouros
        </p>
        <button
          onClick={claim}
          disabled={!goalMet || claimed || !myCode}
          className="mt-3 w-full rounded-xl bg-brand py-3 text-sm font-bold text-paper disabled:opacity-50 active:scale-95"
        >
          {!myCode
            ? 'Crie uma sala para participar'
            : claimed
              ? 'Recompensa de hoje já resgatada'
              : goalMet
                ? `Resgatar +${DAILY_REWARD_GOLD} ouros`
                : 'Meta ainda não batida'}
        </button>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-faint/60">
        Os valores vêm dos presentes registrados no app (locais e do Supabase quando configurado).
      </p>
      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-bold text-ink shadow-xl">
          {toast}
        </div>
      )}
    </PanelShell>
  );
}

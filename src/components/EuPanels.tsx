import { lazy, Suspense, useState, type ReactNode } from 'react';
import { useToast } from '../lib/useToast';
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
  spendGold,
  toggleEquip,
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
import { AvatarBadge, Icon } from './icons';
import Pet from './Pet';
import CurrencyIcon from './CurrencyIcon';
import { FallouStarMedal } from './InvitePanel';
import { loadStarUntil } from '../lib/invite';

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
          Presentes recebidos: {giftsValue.toLocaleString('pt-BR')} cristais em valor
        </p>
      </div>
      <div className="mt-4 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
        <p className="font-bold text-paper">Membros</p>
        <p className="mt-2 text-sm text-mist">
          {profile.name} (você) — UID {profile.uid}
        </p>
      </div>
      <FamilyExtras uid={profile.uid} />
    </PanelShell>
  );
}

function FamilyExtras({ uid }: { uid: string }) {
  const [announce, setAnnounce] = useState(() => { try { return localStorage.getItem(`fallou.family.announce:${uid}`) ?? ''; } catch { return ''; } });
  const today = new Date().toISOString().slice(0, 10);
  const [tasks, setTasks] = useState<string[]>(() => { try { const r = JSON.parse(localStorage.getItem(`fallou.family.tasks:${uid}`) ?? '{}'); return r.day === today ? r.done ?? [] : []; } catch { return []; } });
  const [claimed, setClaimed] = useState(() => { try { return localStorage.getItem(`fallou.family.treasure:${uid}`) === today; } catch { return false; } });
  const FAMILY_TASKS = ['Entrar numa sala de voz', 'Mandar um presente', 'Convidar um amigo para a família'];
  const toggle = (t: string) => {
    const next = tasks.includes(t) ? tasks.filter((x) => x !== t) : [...tasks, t];
    setTasks(next);
    try { localStorage.setItem(`fallou.family.tasks:${uid}`, JSON.stringify({ day: today, done: next })); } catch { /* ignora */ }
  };
  return (
    <>
      <div className="mt-4 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
        <p className="font-bold text-paper">Anúncio da família</p>
        <input value={announce} onChange={(e) => { setAnnounce(e.target.value.slice(0, 120)); try { localStorage.setItem(`fallou.family.announce:${uid}`, e.target.value.slice(0, 120)); } catch { /* ignora */ } }} placeholder="Escreva o anúncio da família" className="mt-2 w-full rounded-xl bg-panel2 px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/10 placeholder:text-faint/40" />
      </div>
      <div className="mt-4 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
        <p className="font-bold text-paper">Tarefas da família de hoje</p>
        {FAMILY_TASKS.map((t) => (
          <button key={t} onClick={() => toggle(t)} className="mt-2 flex w-full items-center gap-3 rounded-xl bg-panel2 px-3 py-2.5 text-left ring-1 ring-paper/10 active:scale-[0.99]">
            <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-black ${tasks.includes(t) ? 'bg-brand text-paper' : 'bg-paper/10 text-faint'}`}>{tasks.includes(t) ? '✓' : ''}</span>
            <span className={`text-sm font-bold ${tasks.includes(t) ? 'text-faint line-through' : 'text-paper'}`}>{t}</span>
          </button>
        ))}
        <button disabled={tasks.length < 3 || claimed} onClick={() => { setClaimed(true); try { localStorage.setItem(`fallou.family.treasure:${uid}`, today); } catch { /* ignora */ } }} className="mt-3 w-full rounded-xl bg-brand py-3 text-sm font-bold text-paper disabled:opacity-40 active:scale-95">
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
  const starUntil = loadStarUntil();
  return (
    <PanelShell title="Medalha" onClose={onClose} testId="medals-back">
      <p className="text-sm text-faint/80">
        {earnedCount} de {medals.length} medalhas conquistadas.
      </p>
      <div className={`mt-4 flex items-center gap-3 rounded-2xl p-4 ring-1 ${starUntil ? 'bg-amber-500/10 ring-amber-400/50' : 'bg-panel ring-paper/10 opacity-70'}`}>
        <FallouStarMedal size={52} />
        <div className="min-w-0 flex-1">
          <p className="font-black text-paper">Fallou Star</p>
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
            <p className="mt-2 text-xs font-bold text-faint">{m.earned ? 'Conquistada' : 'Bloqueada'}</p>
          </div>
        ))}
      </div>
    </PanelShell>
  );
}

/**
 * Loja Fallou 2026 (layout aprovado): saldo cristais/ouros, abas
 * Molduras/Ondas/Bolhas/Entradas/Assentos/Cartões/Acessórios do Pet,
 * prévia em tempo real com a foto real + manequim do pet,
 * durações 1/3/7/31 dias no cartão; compra com cristais, exceto a loja do pet, em ouros (simulada).
 */
const SHOP_ORDER = ['frame', 'wave', 'bubble', 'entry', 'seat', 'card', 'pet'];
const SHOP_LABEL: Record<string, string> = {
  frame: 'Molduras', wave: 'Ondas', bubble: 'Bolhas', entry: 'Entradas',
  seat: 'Assentos', card: 'Cartões', pet: 'Acessórios do Pet',
};

export function ShopPanel({ onClose, profile }: { onClose: () => void; profile?: Profile }) {
  const shopCategories = ACCESSORY_CATEGORIES
    .filter((c) => SHOP_ORDER.includes(c.id) && c.items.some((i) => i.unlock.type === 'shop'))
    .sort((a, b) => SHOP_ORDER.indexOf(a.id) - SHOP_ORDER.indexOf(b.id));
  const [tab, setTab] = useState('frame');
  const [wallet, setWallet] = useState(() => loadWallet());
  const [expires, setExpires] = useState<Record<string, number>>(() => loadAccessories().expires ?? {});
  const [equipped, setEquipped] = useState<Record<string, string>>(() => loadAccessories().equipped);
  const [bought, setBought] = useState<string[]>(() =>
    ACCESSORY_CATEGORIES.flatMap((c) =>
      c.items.filter((i) => i.unlock.type === 'shop' && isOwned(c.id, i.id)).map((i) => i.id),
    ),
  );
  const [selectedId, setSelectedId] = useState<string>('frame-luxo-dourada');
  const [daysByItem, setDaysByItem] = useState<Record<string, number>>({});
  const [toast, showToast] = useToast(3000);

  const category = shopCategories.find((c) => c.id === tab) ?? shopCategories[0];
  const items = (category?.items ?? []).filter((i) => i.unlock.type === 'shop')
    .slice()
    .sort((a, b) => (a.unlock.type === 'shop' ? a.unlock.price : 0) - (b.unlock.type === 'shop' ? b.unlock.price : 0));
  const selected = items.find((i) => i.id === selectedId) ?? items[0];

  const buy = (item: AccessoryItem) => {
    if (item.unlock.type !== 'shop') return;
    const timed = isTimedCategory(tab);
    const days = daysByItem[item.id] ?? 7;
    const price = timed ? framePriceFor(item, days) : item.unlock.price;
    // Loja do pet é em OUROS; o resto da loja continua em cristais
    // (Gabriel, 2026-12-14).
    const petGold = tab === 'pet';
    if ((petGold ? wallet.gold : wallet.crystals) < price) {
      showToast(petGold ? 'Ouros insuficientes — ganhe ouros nas tarefas e metas da sala.' : 'Cristais insuficientes — recarregue na carteira (aba Eu > Carteira).');
      return;
    }
    if (!(petGold ? spendGold(price) : spendCrystals(price))) {
      showToast(petGold ? 'Ouros insuficientes — ganhe ouros nas tarefas e metas da sala.' : 'Cristais insuficientes — recarregue na carteira (aba Eu > Carteira).');
      return;
    }
    ownAccessory(tab, item.id, timed ? Date.now() + days * 86_400_000 : undefined);
    // Compra já veste: recompensa imediata na prévia e no perfil.
    const next = toggleEquip(tab, item.id);
    setEquipped(next.equipped);
    setWallet(loadWallet());
    setExpires(loadAccessories().expires ?? {});
    setBought((cur) => [...cur, item.id]);
    showToast(
      timed
        ? `${item.name} comprado por ${days} ${days === 1 ? 'dia' : 'dias'} e já vestido.`
        : `${item.name} comprado e já vestido no seu pet.`,
    );
  };

  const equip = (item: AccessoryItem) => {
    const next = toggleEquip(tab, item.id);
    setEquipped(next.equipped);
    const wearing = tab === 'pet'
      ? (next.petEquipped ?? []).includes(item.id)
      : next.equipped[tab] === item.id;
    showToast(wearing ? `${item.name} vestido.` : `${item.name} removido.`);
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
          onClick={() => showToast('Recarga simulada: abra Eu > Carteira para recarregar cristais e ouros.')}
          className="ml-auto rounded-full bg-gradient-to-r from-brand to-branddeep px-4 py-2 text-sm font-black text-white shadow-[0_8px_24px_rgba(124,58,237,0.45)] active:scale-95"
        >
          + Recarregar
        </button>
      </div>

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

      {/* prévia em tempo real */}
      <section className="tab-card mt-4 rounded-[24px] p-4 ring-1 ring-[var(--fallou-border)]">
        <p className="text-sm font-semibold text-mist">Prévia em Tempo Real{selected ? <> — <span className="font-black text-paper">{selected.name}</span></> : null}</p>
        <div className="mt-2 grid grid-cols-2 gap-3 text-center">
          <div>
            <div className="shop-pedestal flex h-32 items-center justify-center">
              {profile ? (
                <AvatarBadge
                  name={profile.name}
                  color={profile.color}
                  size={88}
                  fontSize={34}
                  imageUrl={profile.avatarUrl}
                  frameId={tab === 'frame' ? selected?.id : equipped['frame']}
                />
              ) : (
                <span className="text-sm font-bold text-faint">Seu avatar</span>
              )}
            </div>
            <p className="mt-1 font-black text-paper">Seu Avatar</p>
            <p className="text-xs text-faint">{profile ? `${profile.name} • UID ${profile.uid}` : ''}</p>
          </div>
          <div>
            <div className="shop-pedestal shop-pedestal-violet flex h-32 items-center justify-center">
              <Pet size={96} accessoryId={tab === 'pet' ? selected?.id : undefined} />
            </div>
            <p className="mt-1 font-black text-paper">Manequim do Pet</p>
            <p className="text-xs text-faint">Seu mascote, vestido na hora</p>
          </div>
        </div>
      </section>

      {/* grade */}
      <div className="ux-stagger mt-4 grid grid-cols-2 gap-3">
        {items.map((item) => {
          const owned = bought.includes(item.id);
          const isEquipped = equipped[tab] === item.id;
          const timed = isTimedCategory(tab);
          const days = daysByItem[item.id] ?? 7;
          const price = item.unlock.type === 'shop'
            ? (timed ? framePriceFor(item, days) : item.unlock.price)
            : 0;
          const exp = expires[`${tab}:${item.id}`];
          return (
            <div
              key={item.id}
              onClick={() => setSelectedId(item.id)}
              className={`shop-card relative cursor-pointer p-3 ring-1 active:scale-[0.98] ${
                selected?.id === item.id ? 'shop-card-selected ring-solargold' : 'ring-[var(--fallou-border)]'
              }`}
            >
              {owned && (
                <span className="shop-badge shop-badge-owned">{isEquipped ? 'Vestido' : 'Comprado'}</span>
              )}
              {tab === 'entry' ? (
                <Suspense fallback={<span className="flex h-28 w-full items-center justify-center text-xs font-bold text-faint">Carregando prévia...</span>}>
                  <EntryEffectPreview effectId={item.id} />
                </Suspense>
              ) : tab === 'pet' && item.image ? (
                <span className="shop-pedestal shop-pedestal-violet relative flex h-28 w-full items-center justify-center">
                  <Pet size={82} accessoryId={item.id} />
                </span>
              ) : tab === 'frame' && profile ? (
                <span className="shop-pedestal flex h-28 w-full items-center justify-center">
                  <AvatarBadge name={profile.name} color={profile.color} size={72} fontSize={28} imageUrl={profile.avatarUrl} frameId={item.id} />
                </span>
              ) : tab === 'wave' ? (
                <span className="relative flex h-28 w-full items-center justify-center">
                  <span className="flex h-12 w-12 items-center justify-center rounded-full bg-panel2 text-xs font-bold text-paper">Você</span>
                  <span className={`wave-preview pointer-events-none absolute h-20 w-20 rounded-full ${item.animClass ?? ''}`} />
                </span>
              ) : (
                <span
                  className={`flex h-28 w-full items-center justify-center rounded-2xl px-2 text-sm font-bold ${tab === 'bubble' ? (item.animClass ?? '') : ''}`}
                  style={{ background: item.bg, color: item.fg ?? '#eef1f6' }}
                >
                  {item.badge}
                </span>
              )}
              <p className="shop-name mt-2 line-clamp-2 flex min-h-[29px] w-full items-start justify-center !text-[13px]">{item.name}</p>
              <p className="shop-desc mt-0.5 line-clamp-2 min-h-[29px] w-full">{item.desc}</p>
              {owned && exp !== undefined && (
                <p className="mt-1 text-[11px] font-bold text-mist">{remainingLabel(exp)}</p>
              )}
              {timed && (
                <div className="shop-duration mt-2.5">
                  {FRAME_DURATIONS.map((d) => (
                    <button
                      key={d.days}
                      onClick={(e) => { e.stopPropagation(); setDaysByItem((cur) => ({ ...cur, [item.id]: d.days })); setSelectedId(item.id); }}
                      className={days === d.days ? 'shop-duration-on' : ''}
                    >
                      {d.days}d
                    </button>
                  ))}
                </div>
              )}
              {!owned && (
                <p className={`shop-price mt-2 ${tab === 'pet' ? '' : 'shop-price-crystal'}`}>
                  <CurrencyIcon kind={tab === 'pet' ? 'gold' : 'crystal'} size={17} />
                  {price.toLocaleString('pt-BR')} {tab === 'pet' ? 'Ouros' : 'Cristais'}
                  {timed ? <span className="text-[11px] font-bold text-faint">/ {days} {days === 1 ? 'dia' : 'dias'}</span> : null}
                </p>
              )}
              <button
                onClick={(e) => { e.stopPropagation(); owned ? equip(item) : buy(item); }}
                className={`shop-buy ${owned ? 'mt-2.5' : 'mt-2'} ${isEquipped ? 'shop-buy-worn' : ''}`}
                style={{ marginTop: 'auto' }}
              >
                {owned ? (isEquipped ? 'Vestido — remover' : 'Vestir agora') : 'Comprar e vestir'}
              </button>
            </div>
          );
        })}
      </div>
      <p className="mt-4 text-center text-xs leading-relaxed text-faint/60">
        Loja simulada, sem pagamento real. Molduras e entradas têm prazo
        (1, 3, 7 ou 31 dias); acessórios do pet são permanentes, custam ouros e vestem na hora.
      </p>
      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-bold text-ink shadow-xl">
          {toast}
        </div>
      )}
    </PanelShell>
  );
}

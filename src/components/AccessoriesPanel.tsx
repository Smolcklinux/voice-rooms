import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useToast } from '../lib/useToast';
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import type { Profile } from '../lib/types';
import {
  ACCESSORY_CATEGORIES,
  bubbleClassFor,
  bubbleStyleFor,
  defaultDaysFor,
  durationsFor,
  findAccessory,
  frameCatalogItems,
  onDynamicShopFramesChange,
  isExpiringSoon,
  isNeverExpiringBubble,
  isTimedCategory,
  refreshUnlockedAccessories,
  renewalGoldFor,
  seatFrameCenter,
  seatFrameScaleFactor,
  validityLabel,
  type AccessoryItem,
} from '../lib/accessories';
import {
  expiryKey,
  loadAccessories,
  loadWallet,
  migrateLegacyBubbleOwnership,
  ownAccessory,
  spendGold,
  loadDayProgress,
  saveAccessories,
  toggleEquip,
  type AccessoriesState,
} from '../lib/social';
import { levelFromXp } from '../lib/level';
import { syncEquippedLook, syncPetLook } from '../lib/db';
import { AvatarBadge, Icon } from './icons';
import Pet, { myDisplayPetId, myPetAuraId } from './Pet';
import CurrencyIcon from './CurrencyIcon';
import Celebration, { celebration, type CelebrationData } from './Celebration';
import EntryPoster from './EntryPoster';
import { extendProvenOwnedItem, shopRenewGoldOnServer, syncOwnedFromServer } from '../lib/walletServer';

/** Prévia do efeito de entrada — lazy para as imagens/CSS dos efeitos
 * não pesarem no carregamento inicial. */
const EntryEffectPreview = lazy(() =>
  import('./EntryEffect').then((m) => ({ default: m.EntryEffectPreview })),
);

/** Abas da Mochila-Casa (direção aprovada 83/100, Gabriel 2026-12-16):
 * Molduras · Entradas · Bolhas · Pet · Mais. "Mais" agrupa luz do
 * nome, onda da voz, assento e cartão da sala, mesma regra de vestir. */
const TABS: { id: string; label: string; categories: string[] }[] = [
  { id: 'frame', label: 'Molduras', categories: ['frame'] },
  { id: 'entry', label: 'Entradas', categories: ['entry'] },
  { id: 'bubble', label: 'Bolhas', categories: ['bubble'] },
  { id: 'pet', label: 'Pet', categories: ['pet'] },
  { id: 'mais', label: 'Mais', categories: ['backlight', 'wave', 'seat', 'card'] },
];

const KIND_LABEL: Record<string, string> = {
  frame: 'Moldura', entry: 'Entrada', bubble: 'Bolha',
};

/**
 * Minha mochila (Mochila-Casa): palco fixo com a pessoa vestida
 * (cadeira da sala com a foto preenchendo e a moldura em volta,
 * perfil ao lado, bolha com frase de verdade e entrada equipada),
 * abas abrindo em Molduras, equipar/desequipar em 1 toque no BOTÃO
 * do cartão (tocar no cartão só mostra a prévia no palco — rolar a
 * tela não equipa sem querer), validade sempre com data e renovação
 * com ouros pela metade, antes ou depois de vencer, somando dias.
 * Comprar é na Loja; aqui só o que a pessoa já tem.
 */
export default function AccessoriesPanel({
  profile,
  onClose,
  onOpenShop,
}: {
  profile: Profile;
  onClose: () => void;
  /** Abre a loja já na aba da categoria (comprar é na loja). */
  onOpenShop?: (tab?: string) => void;
}) {
  useBackClose(true, onClose, BACK_PRIORITY.screen, 'acessorios-mochila');
  const [tab, setTab] = useState('frame');
  const [state, setState] = useState<AccessoriesState>(() => loadAccessories());
  const [showFaq, setShowFaq] = useState(false);
  const [, showToast] = useToast();
  const [syncError, setSyncError] = useState('');
  const [gold, setGold] = useState(() => loadWallet().gold);
  const [nowMs] = useState(() => Date.now());
  const level = levelFromXp(profile.xp ?? 0).level;

  useEffect(() => {
    const day = loadDayProgress();
    const cycleDone = day.rewardsGranted || day.hearts >= 60;
    const current = loadAccessories();
    const next = refreshUnlockedAccessories(cycleDone, current, profile.uid);
    if (next !== current) {
      saveAccessories(next);
    }
    // Bolha permanente antiga vira 31 dias sem custo (transição 071),
    // com a data escrita no cartão — ninguém perde de repente.
    migrateLegacyBubbleOwnership();
    // Item com prazo vencido não fica vestido: a carga já desequipa.
    setState(loadAccessories());
    // Posse de loja do servidor (055) atualiza a mochila ao abrir.
    void syncOwnedFromServer(profile.uid).then((res) => {
      if (res.status === 'server') {
        migrateLegacyBubbleOwnership();
        setState(loadAccessories());
        setGold(loadWallet().gold);
        setSyncError('');
      } else if (res.status === 'failed') {
        setSyncError('Não consegui conferir sua mochila no servidor agora. O que está aqui é a última cópia deste aparelho — confira a internet e abra de novo.');
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tabDef = TABS.find((t) => t.id === tab) ?? TABS[0];
  const [selected, setSelected] = useState<{ category: string; id: string } | null>(null);
  const [party, setParty] = useState<CelebrationData | null>(null);
  const [glowId, setGlowId] = useState('');
  const [renewTarget, setRenewTarget] = useState<{ category: string; item: AccessoryItem } | null>(null);
  const [renewDays, setRenewDays] = useState(7);
  const [renewBusy, setRenewBusy] = useState(false);
  const [renewError, setRenewError] = useState('');
  const renewingRef = useRef(false);

  const [, setShopFramesTick] = useState(0);
  useEffect(() => onDynamicShopFramesChange(() => setShopFramesTick((n) => n + 1)), []);
  const ownedIn = (category: string) =>
    (category === 'frame'
      ? frameCatalogItems()
      : ACCESSORY_CATEGORIES.find((c) => c.id === category)?.items ?? [])
      .filter((item) => (state.owned[category] ?? []).includes(item.id));
  const countIn = (categories: string[]) =>
    categories.reduce((n, c) => n + ownedIn(c).length, 0);

  // Palco: mostra o selecionado (prévia) ou o vestido.
  const stageFrameRawId =
    (selected?.category === 'frame' ? selected.id : state.equipped['frame']) || undefined;
  // Minha arte congelada da compra manda no meu palco (arte nova do
  // slot é só para compra nova).
  const stageFrameId = stageFrameRawId
    ? (frameCatalogItems().find((i) => i.id === stageFrameRawId)?.ownedArtFrameId ?? stageFrameRawId)
    : undefined;
  const stageBubbleId =
    (selected?.category === 'bubble' ? selected.id : state.equipped['bubble']) || undefined;
  const stageEntryId =
    (selected?.category === 'entry' ? selected.id : state.equipped['entry']) || undefined;
  const stageEntry = stageEntryId ? findAccessory('entry', stageEntryId) : null;

  const syncLook = (next: AccessoriesState) => {
    void syncEquippedLook(profile.uid, next.equipped['frame'], next.equipped['bubble']);
    void syncPetLook(
      profile.uid,
      next.petEquipped ?? [],
      myPetAuraId() ?? undefined,
      myDisplayPetId() ?? undefined,
    );
  };

  /** Renova item com prazo (moldura, entrada ou bolha) pagando OURO,
   * metade do preço da mesma duração. Pode renovar ANTES de vencer:
   * os dias somam na validade atual, nunca encurtam. */
  const renew = async () => {
    if (!renewTarget || renewingRef.current) return;
    const { category, item } = renewTarget;
    const days = renewDays;
    const price = renewalGoldFor(item, days);
    renewingRef.current = true;
    setRenewBusy(true);
    setRenewError('');
    try {
      const server = await shopRenewGoldOnServer(
        profile.uid, category, item.id, days, `Renovação: ${item.name}`,
      );
      if (server.status === 'insufficient') {
        setRenewError(`Ouros insuficientes: você tem ${loadWallet().gold.toLocaleString('pt-BR')} ouros e a renovação custa ${price.toLocaleString('pt-BR')}. Nada foi cobrado. Ganhe ouros nas tarefas e metas da sala.`);
        return;
      }
      if (server.status === 'failed') {
        setRenewError(`${server.message} Nada foi cobrado.`);
        return;
      }
      let newExpiry: number;
      if (server.status === 'server') {
        if (server.proof.permanent || server.proof.expiresAt === null) {
          setRenewError('O servidor não confirmou a nova validade — nada foi alterado aqui. Tente de novo.');
          return;
        }
        newExpiry = server.proof.expiresAt;
      } else {
        // Sem servidor (fluxo local): debita e soma os dias.
        if (!spendGold(price, `Renovação: ${item.name}`)) {
          setRenewError(`Ouros insuficientes: você tem ${loadWallet().gold.toLocaleString('pt-BR')} ouros e a renovação custa ${price.toLocaleString('pt-BR')}. Nada foi cobrado.`);
          return;
        }
        const current = loadAccessories().expires?.[expiryKey(category, item.id)] ?? 0;
        newExpiry = Math.max(Date.now(), current) + days * 86_400_000;
      }
      ownAccessory(category, item.id, { expiresAt: newExpiry });
      extendProvenOwnedItem(profile.uid, category, item.id, newExpiry);
      setGold(loadWallet().gold);
      setState(loadAccessories());
      setGlowId(item.id);
      window.setTimeout(() => setGlowId(''), 1000);
      const kindLabel = KIND_LABEL[category] ?? 'Item';
      setRenewTarget(null);
      showToast(`${kindLabel} renovada: ${item.name} por +${days} ${days === 1 ? 'dia' : 'dias'} com ${price.toLocaleString('pt-BR')} ouros, válida até ${new Date(newExpiry).toLocaleDateString('pt-BR')}.`, { kind: 'success' });
      setParty(celebration('gold', `${kindLabel} renovada!`, `${item.name} válida até ${new Date(newExpiry).toLocaleDateString('pt-BR')}.`));
    } finally {
      renewingRef.current = false;
      setRenewBusy(false);
    }
  };

  const equip = (category: string, item: AccessoryItem) => {
    const expAt = state.expires?.[expiryKey(category, item.id)];
    if (isTimedCategory(category) && expAt !== undefined && expAt <= nowMs) {
      if (state.equipped[category] === item.id) {
        const cleaned = toggleEquip(category, item.id);
        setState((cur) => ({ ...cur, equipped: cleaned.equipped }));
        syncLook(cleaned);
      }
      showToast(`${item.name} venceu em ${new Date(expAt).toLocaleDateString('pt-BR')}. Renove com ouros para vestir de novo.`, { kind: 'warning' });
      return;
    }
    const next = toggleEquip(category, item.id);
    setState(next);
    syncLook(next);
    const wearing = category === 'pet'
      ? (next.petEquipped ?? []).includes(item.id)
      : next.equipped[category] === item.id;
    const kindLabel = KIND_LABEL[category];
    showToast(
      wearing
        ? kindLabel && (category === 'frame' || category === 'bubble')
          ? `${item.name} equipada. Já aparece para todo mundo.`
          : `${item.name} equipado.`
        : `${item.name} retirado.`,
      { kind: 'success' },
    );
    if (wearing) {
      setGlowId(item.id);
      window.setTimeout(() => setGlowId(''), 1000);
    }
  };

  const validityOf = (category: string, item: AccessoryItem) => {
    if (category === 'bubble' && isNeverExpiringBubble(item)) {
      return { text: 'Grátis · nunca expira', tone: 'text-mist' };
    }
    const expAt = state.expires?.[expiryKey(category, item.id)];
    if (!isTimedCategory(category) || expAt === undefined) {
      // Permanente só nas exceções: Oficial, Constelação do baú,
      // painel sem prazo e categorias sem prazo (pet, onda etc.).
      return { text: 'Permanente', tone: 'text-mist' };
    }
    if (expAt <= nowMs) return { text: validityLabel(expAt, nowMs), tone: 'text-rose-300' };
    if (isExpiringSoon(expAt, nowMs)) return { text: validityLabel(expAt, nowMs), tone: 'text-amber-300' };
    return { text: validityLabel(expAt, nowMs), tone: 'text-mist' };
  };

  // Arquivada (shopHidden) renova para quem já tem (Gabriel
  // 2026-12-23): a mochila só lista item possuído, então aqui pode.
  const canRenew = (category: string, item: AccessoryItem) =>
    isTimedCategory(category) &&
    !(category === 'bubble' && isNeverExpiringBubble(item)) &&
    state.expires?.[expiryKey(category, item.id)] !== undefined;

  const renderCard = (category: string, item: AccessoryItem) => {
    const equipped = category === 'pet'
      ? (state.petEquipped ?? []).includes(item.id)
      : state.equipped[category] === item.id;
    const expAt = state.expires?.[expiryKey(category, item.id)];
    const expired = isTimedCategory(category) && expAt !== undefined && expAt <= nowMs;
    const validity = validityOf(category, item);
    const isSelected = selected?.category === category && selected.id === item.id;
    return (
      <div
        key={`${category}:${item.id}`}
        data-testid={`accessory-${item.id}`}
        className={`shop-card relative p-4 ring-1 ${
          equipped ? 'ring-cyan-300' : isSelected ? 'shop-card-selected ring-solargold' : 'ring-paper/10'
        } ${glowId === item.id ? 'celebration-glow' : ''}`}
      >
        <button
          type="button"
          onClick={() => setSelected({ category, id: item.id })}
          aria-pressed={isSelected}
          aria-label={`Ver prévia de ${item.name} no palco`}
          className="flex w-full flex-col items-center text-center active:scale-[0.98]"
        >
          {category === 'entry' ? (
            isSelected ? (
              <Suspense
                fallback={<span className="flex h-24 w-full items-center justify-center rounded-xl bg-ink/40 text-xs font-medium text-faint/70">Carregando prévia...</span>}
              >
                <EntryEffectPreview effectId={item.id} interactive={false} />
              </Suspense>
            ) : (
              <EntryPoster item={item} hint="Toque para ver a prévia" />
            )
          ) : category === 'pet' ? (
            <span className="shop-pedestal shop-pedestal-violet relative flex h-24 w-full items-center justify-center rounded-xl bg-ink/40">
              <Pet size={72} accessoryId={item.id} />
            </span>
          ) : category === 'frame' ? (
            <span className="flex h-24 w-full items-center justify-center rounded-xl bg-ink/40">
              <AvatarBadge
                key={`${item.id}:${item.sourceFrameId ?? ''}:${item.dynamicImage ?? ''}:${item.ownedArtFrameId ?? ''}`}
                name={profile.name}
                color={profile.color}
                size={52}
                fontSize={22}
                imageUrl={profile.avatarUrl}
                frameId={item.ownedArtFrameId ?? item.id}
                petId={profile.petId}
              />
            </span>
          ) : category === 'wave' ? (
            <span className="relative flex h-24 w-full items-center justify-center rounded-xl bg-ink/40">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-panel text-xs font-medium text-paper">
                Você
              </span>
              <span className={`wave-preview pointer-events-none absolute h-14 w-14 rounded-full ${item.animClass ?? ''}`} />
            </span>
          ) : (
            <span
              className={`flex h-24 w-full items-center justify-center rounded-xl px-2 text-sm font-medium ${item.animClass ?? ''}`}
              style={{ background: item.bg, color: item.fg ?? '#eef1f6' }}
            >
              {item.badge}
            </span>
          )}
          <span className="shop-name mt-2 line-clamp-2 flex min-h-[28px] w-full items-start justify-center !text-[13px]">{item.name}</span>
          <span className="shop-desc mt-0.5 line-clamp-2 min-h-[28px] w-full">{item.desc}</span>
        </button>
        {equipped && <span className="shop-check"><Icon name="check" size={12} /></span>}
        <span className={`mt-1 block text-center text-xs font-semibold ${validity.tone}`} role="status">
          {validity.text}
        </span>
        {item.shopHidden && (
          <span className="mt-0.5 block text-center text-[11px] font-semibold text-faint" role="status">
            Arquivada na loja — sua, pode renovar
          </span>
        )}
        {expired ? (
          <button
            type="button"
            onClick={() => { setRenewTarget({ category, item }); setRenewDays(defaultDaysFor(item)); setRenewError(''); }}
            data-testid={`renew-${item.id}`}
            className="mt-2 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-solargold px-2 py-2.5 text-sm font-semibold text-inkdeep active:scale-95"
          >
            <CurrencyIcon kind="gold" size={17} />
            Renovar · {renewalGoldFor(item, defaultDaysFor(item)).toLocaleString('pt-BR')} ouros / {defaultDaysFor(item)} dias
          </button>
        ) : (
          <button
            type="button"
            onClick={() => equip(category, item)}
            data-testid={`equip-${item.id}`}
            className={`shop-buy mt-2.5 ${equipped ? 'shop-buy-worn' : ''}`}
            style={{ marginTop: 'auto' }}
          >
            {equipped ? 'Equipado — tirar' : 'Equipar'}
          </button>
        )}
        {!expired && canRenew(category, item) && (
          <button
            type="button"
            onClick={() => { setRenewTarget({ category, item }); setRenewDays(defaultDaysFor(item)); setRenewError(''); }}
            data-testid={`renew-early-${item.id}`}
            className="mt-2 min-h-11 w-full rounded-xl bg-paper/10 px-2 py-2 text-xs font-semibold text-paper ring-1 ring-paper/20 active:scale-95"
          >
            Renovar antes de vencer (soma dias)
          </button>
        )}
      </div>
    );
  };

  const renewPrice = renewTarget ? renewalGoldFor(renewTarget.item, renewDays) : 0;
  const renewCurrentExpiry = renewTarget
    ? state.expires?.[expiryKey(renewTarget.category, renewTarget.item.id)] ?? 0
    : 0;
  const renewNewExpiry = Math.max(nowMs, renewCurrentExpiry) + renewDays * 86_400_000;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink pb-24">
      <header className="sticky top-0 z-10 border-b border-paper/10 bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Voltar"
            data-testid="accessories-back"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <h1 className="min-w-0 flex-1 text-lg font-semibold text-paper">Minha mochila</h1>
          <span className="shop-balance" role="status" aria-label={`Saldo de ${gold.toLocaleString('pt-BR')} ouros`}>
            <CurrencyIcon kind="gold" size={18} />
            {gold.toLocaleString('pt-BR')}
          </span>
          <button
            onClick={() => setShowFaq((v) => !v)}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Ajuda"
            data-testid="accessories-faq"
          >
            <span className="text-base font-semibold">?</span>
          </button>
        </div>
        <div className="shop-scroll mx-auto flex max-w-3xl gap-2 overflow-x-auto px-4 pb-3">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => { setTab(t.id); setSelected(null); }}
              data-testid={`accessories-tab-${t.id}`}
              aria-pressed={tab === t.id}
              className={`shop-tab ${tab === t.id ? 'shop-tab-active' : ''}`}
            >
              {t.label} · {countIn(t.categories)}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-4">
        {/* Palco: como os outros veem você */}
        <section className="tab-card rounded-[24px] p-4 ring-1 ring-[var(--fallou-border)]" aria-label="Como os outros veem você">
          <p className="text-sm font-semibold text-paper">Vestido agora{selected ? ' · prévia do item tocado' : ''}</p>
          <div className="mt-3 flex items-start gap-4">
            <div className="text-center">
              <div className="flex h-[104px] w-[104px] items-center justify-center">
                <AvatarBadge
                  name={profile.name}
                  color={profile.color}
                  size={74}
                  fontSize={30}
                  imageUrl={profile.avatarUrl}
                  frameId={stageFrameId}
                  petId={profile.petId}
                  frameScaleFactor={seatFrameScaleFactor(stageFrameId)}
                  frameCenterOverride={seatFrameCenter(stageFrameId)}
                />
              </div>
              <p className="text-xs font-semibold text-paper">Cadeira da sala</p>
              <p className="max-w-[104px] truncate text-[11px] text-faint">
                {stageFrameId ? findAccessory('frame', stageFrameId)?.name : 'Sem moldura'}
              </p>
            </div>
            <div className="text-center">
              <div className="flex h-[104px] w-[104px] items-center justify-center">
                <AvatarBadge
                  name={profile.name}
                  color={profile.color}
                  size={64}
                  fontSize={26}
                  imageUrl={profile.avatarUrl}
                  frameId={stageFrameId}
                  petId={profile.petId}
                />
              </div>
              <p className="text-xs font-semibold text-paper">Seu perfil</p>
              <p className="max-w-[104px] truncate text-[11px] text-faint">{profile.name}</p>
            </div>
            <div className="min-w-0 flex-1">
              <Pet size={56} />
              <p className="mt-1 text-[11px] font-medium text-faint">Seu pet</p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span
              className={`inline-block rounded-xl px-3 py-1.5 text-sm ${bubbleClassFor(stageBubbleId)}`}
              style={bubbleStyleFor(stageBubbleId) ?? { background: '#232f42', color: '#eef1f6' }}
            >
              Oi, cheguei na sala!
            </span>
            <span className="text-xs text-faint">
              {stageBubbleId ? findAccessory('bubble', stageBubbleId)?.name : 'Bolha padrão'}
            </span>
          </div>
          <p className="mt-2 text-xs text-faint" role="status">
            Entrada: {stageEntry ? stageEntry.name : 'nenhuma equipada'}
            {stageEntry && ' — toque nela na aba Entradas para ver a prévia.'}
          </p>
        </section>

        {syncError && (
          <p className="mt-3 rounded-2xl bg-rose-500/15 p-3 text-sm font-medium text-rose-200 ring-1 ring-rose-400/40" role="alert">
            {syncError}
          </p>
        )}

        {showFaq && (
          <div className="mt-4 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
            <h2 className="font-semibold text-paper">Como funciona a mochila?</h2>
            <p className="mt-2 text-sm leading-relaxed text-faint/80">
              Aqui ficam os itens que você já tem. Toque num cartão para ver a prévia no palco e no botão
              Equipar para vestir (um por categoria; itens do pet combinam). Molduras, entradas e bolhas
              têm prazo de 1, 3, 7 ou 31 dias; a bolha padrão é grátis e nunca expira, e a moldura do seu
              pet, do baú de boas-vindas, é permanente.
            </p>
            <h2 className="mt-4 font-semibold text-paper">Venceu, e agora?</h2>
            <p className="mt-2 text-sm leading-relaxed text-faint/80">
              O item sai do vestido, mas continua na mochila. Renove com ouros pela metade do preço —
              pode renovar antes de vencer, os dias somam — ou estenda com cristais na Loja. Moldura
              arquivada da loja continua sua e também renova. Quem já
              tinha bolha permanente ganhou 31 dias sem custo na mudança da regra, com a data no cartão.
            </p>
            <h2 className="mt-4 font-semibold text-paper">Onde consigo mais?</h2>
            <p className="mt-2 text-sm leading-relaxed text-faint/80">
              Na Loja (aba Eu), coletando itens de nível (moldura e bolha coletadas valem 7 dias) e
              completando o ciclo de tarefas.
            </p>
          </div>
        )}

        {tabDef.categories.map((category) => {
          const cat = ACCESSORY_CATEGORIES.find((c) => c.id === category);
          const ownedItems = ownedIn(category);
          return (
            <section key={category} className="mt-5">
              {tab === 'mais' && <h2 className="text-base font-semibold text-paper">{cat?.label}</h2>}
              <p className="mt-1 text-sm text-faint/70">{cat?.hint}</p>
              {ownedItems.length === 0 ? (
                <div className="mt-3 rounded-2xl bg-panel p-6 text-center ring-1 ring-paper/10">
                  <div className="flex justify-center"><Pet size={72} /></div>
                  <p className="mt-2 font-medium text-paper">
                    {category === 'frame'
                      ? 'Sua moldura do pet, do baú de boas-vindas, aparece aqui quando você resgatar o baú.'
                      : 'Nada aqui ainda — seu pet está esperando um visual novo.'}
                  </p>
                  {onOpenShop && cat?.items.some((i) => i.unlock.type === 'shop') && (
                    <button
                      type="button"
                      onClick={() => onOpenShop(category)}
                      className="mt-3 min-h-11 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-white active:scale-95"
                    >
                      Ir para a Loja
                    </button>
                  )}
                </div>
              ) : (
                <div className="ux-stagger mt-3 grid auto-rows-fr grid-cols-2 items-stretch gap-3">
                  {ownedItems.map((item) => renderCard(category, item))}
                </div>
              )}
            </section>
          );
        })}
        <p className="mt-4 text-center text-xs text-faint/50">Seu nível: {level}</p>
      </main>

      {/* Folha de renovação: prazos, preço, saldo depois e nova data */}
      {renewTarget && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-ink/70 p-3" role="dialog" aria-modal="true" aria-label={`Renovar ${renewTarget.item.name}`}>
          <div className="w-full max-w-md rounded-[24px] bg-panel p-5 ring-1 ring-paper/15">
            <h2 className="text-lg font-semibold text-paper">Renovar {renewTarget.item.name}</h2>
            <p className="mt-1 text-sm text-faint" role="status">
              {renewCurrentExpiry > nowMs
                ? `Válida até ${new Date(renewCurrentExpiry).toLocaleDateString('pt-BR')} — renovar agora soma os dias.`
                : `Vencida em ${new Date(renewCurrentExpiry).toLocaleDateString('pt-BR')}.`}
            </p>
            <div className="shop-duration mt-4" role="group" aria-label="Prazo da renovação">
              {(renewTarget ? durationsFor(renewTarget.item) : []).map((d) => (
                <button
                  key={d.days}
                  type="button"
                  aria-pressed={renewDays === d.days}
                  onClick={() => { setRenewDays(d.days); setRenewError(''); }}
                  className={renewDays === d.days ? 'shop-duration-on' : ''}
                >
                  {d.days} {d.days === 1 ? 'dia' : 'dias'}
                  <span className="block text-[11px] font-semibold">
                    {renewalGoldFor(renewTarget.item, d.days).toLocaleString('pt-BR')} ouros
                  </span>
                </button>
              ))}
            </div>
            {renewTarget.item.shopHidden && (
              <p className="mt-2 text-sm text-faint" role="status">
                Moldura arquivada: só quem já tem renova, pelo preço do servidor.
              </p>
            )}
            <p className="mt-3 text-sm text-faint" role="status">
              Custa {renewPrice.toLocaleString('pt-BR')} ouros (metade do preço em cristais).
              Seu saldo: {gold.toLocaleString('pt-BR')} → {(gold - renewPrice).toLocaleString('pt-BR')} ouros.
              Nova validade: {new Date(renewNewExpiry).toLocaleDateString('pt-BR')}.
            </p>
            {renewError && (
              <p className="mt-3 rounded-xl bg-rose-500/15 p-3 text-sm font-medium text-rose-200 ring-1 ring-rose-400/40" role="alert">
                {renewError}
              </p>
            )}
            <button
              type="button"
              disabled={renewBusy}
              onClick={() => void renew()}
              data-testid="renew-confirm"
              className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-solargold py-3 text-base font-semibold text-inkdeep active:scale-95 disabled:opacity-60"
            >
              <CurrencyIcon kind="gold" size={19} />
              {renewBusy ? 'Processando…' : `Renovar por ${renewPrice.toLocaleString('pt-BR')} ouros`}
            </button>
            <button
              type="button"
              disabled={renewBusy}
              onClick={() => setRenewTarget(null)}
              className="mt-2 min-h-11 w-full rounded-xl bg-paper/10 py-2.5 text-sm font-semibold text-paper ring-1 ring-paper/20 active:scale-95 disabled:opacity-60"
            >
              Agora não
            </button>
            {onOpenShop ? (
              <button
                type="button"
                disabled={renewBusy}
                onClick={() => onOpenShop(renewTarget.category)}
                className="mt-2 min-h-11 w-full rounded-xl py-2.5 text-sm font-semibold text-[#c4b5fd] active:scale-95 disabled:opacity-60"
              >
                Prefere cristais? Estenda na Loja pelo preço cheio
              </button>
            ) : (
              <p className="mt-2 text-center text-xs text-faint/70">
                Prefere cristais? Estenda na Loja pelo preço cheio.
              </p>
            )}
          </div>
        </div>
      )}

      <Celebration data={party} onDone={() => setParty(null)} />
    </div>
  );
}

import { lazy, Suspense, useEffect, useState } from 'react';
import { useToast } from '../lib/useToast';
import type { Profile } from '../lib/types';
import {
  ACCESSORY_CATEGORIES,
  FRAME_DURATIONS,
  frameRenewalGoldFor,
  isTimedCategory,
  refreshUnlockedAccessories,
  remainingLabel,
  type AccessoryItem,
} from '../lib/accessories';
import {
  expiryKey,
  loadAccessories,
  loadWallet,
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
import { shopRenewGoldOnServer, syncOwnedFromServer } from '../lib/walletServer';

/** Prévia do efeito de entrada — lazy para as imagens/CSS dos efeitos
 * não pesarem no carregamento inicial. */
const EntryEffectPreview = lazy(() =>
  import('./EntryEffect').then((m) => ({ default: m.EntryEffectPreview })),
);

/**
 * Meus acessórios: a mochila do usuário. Mostra SÓ os acessórios que ele
 * já tem (ganhos subindo de nível, completando o ciclo de tarefas ou
 * comprados na Loja) para vestir ou remover. Nada à venda aqui: comprar
 * é só na Loja (ShopPanel). Regras: um acessório por categoria por vez;
 * tocar veste, tocar de novo remove.
 */
export default function AccessoriesPanel({
  profile,
  onClose,
}: {
  profile: Profile;
  onClose: () => void;
}) {
  const [tab, setTab] = useState(ACCESSORY_CATEGORIES[0].id);
  const [state, setState] = useState<AccessoriesState>(() => loadAccessories());
  const [showFaq, setShowFaq] = useState(false);
  const [toast, showToast] = useToast();
  const level = levelFromXp(profile.xp ?? 0).level;

  useEffect(() => {
    const day = loadDayProgress();
    const cycleDone = day.rewardsGranted || day.hearts >= 60;
    const current = loadAccessories();
    const next = refreshUnlockedAccessories(cycleDone, current, profile.uid);
    if (next !== current) {
      saveAccessories(next);
    }
    // Item com prazo vencido (moldura ou entrada) não fica vestido:
    // a carga já desequipa o vencido, então a tela relê o estado.
    setState(loadAccessories());
    // Posse de loja do servidor (055) atualiza a mochila ao abrir.
    void syncOwnedFromServer(profile.uid).then((res) => {
      if (res.status === 'server') {
        setState(loadAccessories());
        setGold(loadWallet().gold);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  const category = ACCESSORY_CATEGORIES.find((c) => c.id === tab) ?? ACCESSORY_CATEGORIES[0];

  // Mochila: só o que o usuário já tem. O que ele não tem fica na Loja.
  // Posse vem do estado do painel (não relê a carga a cada render):
  // assim o item que vence com a mochila aberta continua no cartão
  // como expirado, com o renovar, igual à moldura.
  const ownedItems = category.items.filter((item) => (state.owned[tab] ?? []).includes(item.id));

  const [renewDays, setRenewDays] = useState<Record<string, number>>({});
  // Item 25 do check-up 2026-12-16: prévia de entrada só no cartão
  // selecionado (hover/foco/toque); sem seleção, a do item vestido.
  // Os demais mostram pôster parado, sem montar todas as cenas.
  const [selectedId, setSelectedId] = useState('');
  const selectedEntryId = selectedId || state.equipped['entry'] || '';
  const [gold, setGold] = useState(() => loadWallet().gold);
  const [party, setParty] = useState<CelebrationData | null>(null);
  const [glowId, setGlowId] = useState('');

  /** Renova item com prazo expirado (moldura ou entrada) pagando OURO
   * (regra da moldura, Gabriel, 2026-12-14, aplicada à entrada). */
  const renew = async (item: AccessoryItem) => {
    const days = renewDays[item.id] ?? 7;
    const price = frameRenewalGoldFor(item, days);
    // Renovação com ouro no servidor (055): metade do preço e posse
    // anterior conferidos lá. Sem a 055, fluxo local.
    const server = await shopRenewGoldOnServer(
      profile.uid, tab, item.id, days, `Renovação: ${item.name}`,
    );
    if (server.status === 'insufficient') {
      showToast(`Ouros insuficientes para renovar ${item.name} (${price} ouros). Ganhe ouros nas tarefas e metas da sala.`);
      return;
    }
    if (server.status === 'failed') {
      showToast(server.message);
      return;
    }
    let newExpiry: number;
    if (server.status === 'server') {
      newExpiry = server.proof.expiresAt ?? Date.now() + days * 86_400_000;
      ownAccessory(tab, item.id, { expiresAt: newExpiry });
    } else {
      if (!spendGold(price, `Renovação: ${item.name}`)) {
        showToast(`Ouros insuficientes para renovar ${item.name} (${price} ouros). Ganhe ouros nas tarefas e metas da sala.`);
        return;
      }
      const current = state.expires?.[expiryKey(tab, item.id)] ?? 0;
      newExpiry = Math.max(Date.now(), current) + days * 86_400_000;
      ownAccessory(tab, item.id, { expiresAt: newExpiry });
    }
    setGold(loadWallet().gold);
    setState(loadAccessories());
    setGlowId(item.id);
    window.setTimeout(() => setGlowId(''), 1000);
    const kindLabel = tab === 'entry' ? 'Entrada' : 'Moldura';
    showToast(`${kindLabel} renovada: ${item.name} por ${days} ${days === 1 ? 'dia' : 'dias'} com ${price} ouros, válida até ${new Date(newExpiry).toLocaleDateString('pt-BR')}. Toque para vestir.`);
    setParty(celebration('gold', `${kindLabel} renovada!`, `${item.name} válida até ${new Date(newExpiry).toLocaleDateString('pt-BR')}.`));
  };

  const tap = (item: AccessoryItem) => {
    const expAt = state.expires?.[expiryKey(tab, item.id)];
    if (isTimedCategory(tab) && expAt !== undefined && expAt <= Date.now()) {
      if (state.equipped[tab] === item.id) {
        // Expirou vestido: retira na hora (a carga já desequipa o
        // vencido; aqui a tela acompanha sem apagar o cartão, para
        // a pessoa poder renovar logo abaixo).
        const cleaned = toggleEquip(tab, item.id);
        setState((cur) => ({ ...cur, equipped: cleaned.equipped }));
        void syncEquippedLook(profile.uid, cleaned.equipped['frame'], cleaned.equipped['bubble']);
        showToast(`${item.name} expirou e foi removido. Renove com ouros para vestir de novo.`);
      } else {
        showToast(`${item.name} expirou. Renove com ouros para vestir de novo.`);
      }
      return;
    }
    const next = toggleEquip(tab, item.id);
    setState(next);
    // Nuvem: moldura/balão (015) e pet vestido (040) aparecem nos
    // outros aparelhos — vestir item do pet na mochila também sobe.
    void syncEquippedLook(profile.uid, next.equipped['frame'], next.equipped['bubble']);
    void syncPetLook(
      profile.uid,
      next.petEquipped ?? [],
      myPetAuraId() ?? undefined,
      myDisplayPetId() ?? undefined,
    );
    const wearing = tab === 'pet'
      ? (next.petEquipped ?? []).includes(item.id)
      : next.equipped[tab] === item.id;
    showToast(wearing ? `${item.name} vestido.` : `${item.name} removido.`);
    if (wearing) {
      setGlowId(item.id);
      window.setTimeout(() => setGlowId(''), 1000);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink pb-24">
      <header className="sticky top-0 z-10 border-b border-paper/10 bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Voltar"
            data-testid="accessories-back"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <h1 className="min-w-0 flex-1 text-lg font-semibold text-paper">Meus acessórios</h1>
          <button
            onClick={() => setShowFaq((v) => !v)}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Ajuda"
            data-testid="accessories-faq"
          >
            <span className="text-base font-semibold">?</span>
          </button>
        </div>
        <div className="shop-scroll mx-auto flex max-w-3xl gap-2 overflow-x-auto px-4 pb-3">
          {ACCESSORY_CATEGORIES.map((c) => (
            <button
              key={c.id}
              onClick={() => { setTab(c.id); setSelectedId(''); }}
              data-testid={`accessories-tab-${c.id}`}
              className={`shop-tab ${tab === c.id ? 'shop-tab-active' : ''}`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-4">
        {showFaq && (
          <div className="mb-4 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
            <h2 className="font-semibold text-paper">O que são os acessórios?</h2>
            <p className="mt-2 text-sm leading-relaxed text-faint/80">
              Acessórios são itens visuais do seu perfil e das salas: selos atrás do nome, molduras do avatar,
              animações de entrada, molduras do assento no palco, faixas da sala e bolhas de chat. Eles não
              mudam o áudio nem dão vantagem no jogo — são só estilo.
            </p>
            <h2 className="mt-4 font-semibold text-paper">Onde consigo?</h2>
            <p className="mt-2 text-sm leading-relaxed text-faint/80">
              Itens de nível se coletam na aba de Nível; completando o ciclo de tarefas (60 corações em 3
              dias) ou comprando na loja com cristais. A loja é simulada: nenhum pagamento real acontece.
              Molduras e efeitos de entrada têm prazo. Item expirado não pode ser vestido até ser renovado com ouros aqui na mochila ou comprado de novo na loja.
            </p>
            <h2 className="mt-4 font-semibold text-paper">Como visto e removo?</h2>
            <p className="mt-2 text-sm leading-relaxed text-faint/80">
              Toque num acessório que você já tem para vestir. Toque de novo para remover. Só dá para vestir
              um acessório por categoria por vez.
            </p>
          </div>
        )}

        <p className="text-sm text-faint/70">{category.hint}</p>
        {ownedItems.length === 0 ? (
          <div className="mt-6 rounded-2xl bg-panel p-6 text-center ring-1 ring-paper/10">
            <p className="font-medium text-paper">Você ainda não tem nada aqui.</p>
            <p className="mt-2 text-sm leading-relaxed text-faint/70">
              Colete itens de nível na aba de Nível, complete o ciclo de tarefas ou compre na Loja.
            </p>
          </div>
        ) : (
          <div className="ux-stagger mt-3 grid auto-rows-fr grid-cols-2 items-stretch gap-3">
            {ownedItems.map((item) => {
              const equipped = tab === 'pet'
                ? (state.petEquipped ?? []).includes(item.id)
                : state.equipped[tab] === item.id;
              const expAt = state.expires?.[expiryKey(tab, item.id)];
              const expired = isTimedCategory(tab) && expAt !== undefined && expAt <= Date.now();
              const days = renewDays[item.id] ?? 7;
              return (
                <div
                  key={item.id}
                  onClick={() => { setSelectedId(item.id); tap(item); }}
                  onMouseEnter={() => setSelectedId(item.id)}
                  onFocus={() => setSelectedId(item.id)}
                  tabIndex={tab === 'entry' ? 0 : undefined}
                  data-testid={`accessory-${item.id}`}
                  className={`shop-card relative cursor-pointer p-4 ring-1 active:scale-95 ${
                    equipped ? 'shop-card-selected ring-solargold' : 'ring-paper/10'
                  } ${glowId === item.id ? 'celebration-glow' : ''}`}
                >
                  {/* Prévia: moldura mostra o anel no avatar de verdade;
                      onda mostra o anel pulsando; efeito de entrada mostra
                      a cena congelada no meio da animação; balão mostra o
                      texto dentro do balão; o resto usa o fundo. */}
                  {tab === 'entry' ? (
                    selectedEntryId === item.id ? (
                      <Suspense
                        fallback={<span className="flex h-24 w-full items-center justify-center rounded-xl bg-ink/40 text-xs font-medium text-faint/70">Carregando prévia...</span>}
                      >
                        <EntryEffectPreview effectId={item.id} interactive={false} />
                      </Suspense>
                    ) : (
                      <EntryPoster item={item} hint="Toque para vestir e ver a prévia" />
                    )
                  ) : tab === 'pet' ? (
                    <span className="shop-pedestal shop-pedestal-violet relative flex h-24 w-full items-center justify-center rounded-xl bg-ink/40">
                      <Pet size={72} accessoryId={item.id} />
                    </span>
                  ) : tab === 'frame' ? (
                    <span className="flex h-24 w-full items-center justify-center rounded-xl bg-ink/40">
                      <AvatarBadge
                        name={profile.name}
                        color={profile.color}
                        size={52}
                        fontSize={22}
                        imageUrl={profile.avatarUrl}
                        frameId={item.id}
                      />
                    </span>
                  ) : tab === 'wave' ? (
                    <span className="relative flex h-24 w-full items-center justify-center rounded-xl bg-ink/40">
                      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-panel text-xs font-medium text-paper">
                        Você
                      </span>
                      <span className={`wave-preview pointer-events-none absolute h-14 w-14 rounded-full ${item.animClass ?? ''}`} />
                    </span>
                  ) : (
                    <span
                      className={`flex h-24 w-full items-center justify-center rounded-xl text-sm font-medium ${item.animClass ?? ''}`}
                      style={{ background: item.bg, color: item.fg ?? '#eef1f6' }}
                    >
                      {item.badge}
                    </span>
                  )}
                  {equipped && <span className="shop-check"><Icon name="check" size={12} /></span>}
                  <span className="shop-name mt-2 line-clamp-2 flex min-h-[28px] w-full items-start justify-center !text-[13px]">{item.name}</span>
                  <span className="shop-desc mt-0.5 line-clamp-2 min-h-[28px] w-full">{item.desc}</span>
                  {isTimedCategory(tab) && state.expires?.[expiryKey(tab, item.id)] !== undefined && (
                    <span className="mt-1 text-xs font-medium text-mist">
                      {remainingLabel(state.expires[expiryKey(tab, item.id)])}
                    </span>
                  )}
                  {tab === 'frame' && item.id === 'frame-oficial' && (
                    <span className="mt-1 text-xs font-medium text-mist">Permanente</span>
                  )}
                  {expired ? (
                    <span className="mt-2 w-full" onClick={(e) => e.stopPropagation()}>
                      <span className="flex w-full overflow-hidden rounded-xl bg-inkdeep/70 p-1 ring-1 ring-paper/15">
                        {FRAME_DURATIONS.map((d) => (
                          <button
                            key={d.days}
                            onClick={() => setRenewDays((cur) => ({ ...cur, [item.id]: d.days }))}
                            className={`flex-1 rounded-lg py-1.5 text-xs font-medium active:scale-95 ${days === d.days ? 'bg-panel2 text-white shadow' : 'text-faint'}`}
                          >
                            {d.days}d
                          </button>
                        ))}
                      </span>
                      <button
                        onClick={() => void renew(item)}
                        data-testid={`renew-${item.id}`}
                        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl bg-solargold py-2.5 text-sm font-semibold text-inkdeep active:scale-95"
                      >
                        <CurrencyIcon kind="gold" size={17} />
                        Renovar • {frameRenewalGoldFor(item, days).toLocaleString('pt-BR')} Ouros
                      </button>
                      <span className="mt-1 block text-[11px] font-semibold text-faint">Seu saldo: {gold.toLocaleString('pt-BR')} ouros</span>
                    </span>
                  ) : (
                    <span className={`shop-buy mt-2.5 ${equipped ? 'shop-buy-worn' : ''}`} style={{ marginTop: 'auto' }}>
                      {equipped ? 'Vestido — toque para remover' : 'Vestir'}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
        <p className="mt-4 text-center text-xs text-faint/50">Seu nível: {level}</p>
        {tab === 'frame' && (
          <p className="mt-2 text-center text-xs text-faint/50">
            Molduras animadas por artistas do LottieFiles, licença gratuita.
          </p>
        )}
      </main>

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 animate-pop-in rounded-2xl bg-paper px-4 py-3 text-center text-sm font-semibold text-ink shadow-xl">
          {toast}
        </div>
      )}
      <Celebration data={party} onDone={() => setParty(null)} />
    </div>
  );
}

import { useMemo, useRef, useState } from 'react';
import type { Profile } from '../lib/types';
import { ACCESSORY_CATEGORIES, type AccessoryItem, type PetSlot } from '../lib/accessories';
import { PETS } from '../lib/personality';
import {
  isOwned,
  loadAccessories,
  loadWallet,
  ownAccessory,
  savePetEquipped,
  spendCrystals,
} from '../lib/social';
import { useToast } from '../lib/useToast';
import { Icon } from './icons';
import Pet, { PET_AURAS } from './Pet';

/**
 * Estúdio do Pet (design Gemini aprovado por Gabriel, 2026-12-14):
 * clicar no pet na aba Eu abre esta página. O pet grande fica no
 * pedestal iluminado; tocar num item faz ele VOAR até o pet e pousar
 * com brilho e comemoração. Dá para combinar vários itens (um por
 * lugar do corpo). Salvar grava a combinação e reflete no app inteiro
 * (aba Eu, perfil, sala e Planeta leem o mesmo visual vestido).
 *
 * Chips de humor têm função real: mudam a aura (anel/brilho) do pet,
 * salva junto no botão Salvar e Equipar.
 */

const TABS: { id: string; label: string; slots: PetSlot[] | null }[] = [
  { id: 'todos', label: 'Todos', slots: null },
  { id: 'cabeca', label: 'Cabeça', slots: ['coroa', 'capuz', 'fone'] },
  { id: 'oculos', label: 'Óculos', slots: ['oculos'] },
  { id: 'asas', label: 'Asas', slots: ['asas'] },
  { id: 'roupas', label: 'Roupas', slots: ['capa', 'cachecol'] },
];

const MOODS: { id: string; label: string; icon: 'sparkles' | 'heart' | 'zap' | 'eye' }[] = [
  { id: 'carismatico', label: 'Carismático', icon: 'sparkles' },
  { id: 'apaixonado', label: 'Apaixonado', icon: 'heart' },
  { id: 'energetico', label: 'Energético', icon: 'zap' },
  { id: 'calmo', label: 'Calmo', icon: 'eye' },
];

const PET_ITEMS = ACCESSORY_CATEGORIES.find((c) => c.id === 'pet')?.items ?? [];

export default function PetStudio({
  profile,
  onClose,
  onOpenShop,
}: {
  profile: Profile;
  onClose: () => void;
  onOpenShop: () => void;
}) {
  const [tab, setTab] = useState('todos');
  const [draft, setDraft] = useState<string[]>(() => loadAccessories().petEquipped ?? []);
  const [owned, setOwned] = useState<string[]>(() => loadAccessories().owned['pet'] ?? []);
  const [crystals, setCrystals] = useState(() => loadWallet().crystals);
  const [mood, setMood] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('fallou.petAura');
      return saved && PET_AURAS[saved] ? saved : 'carismatico';
    } catch {
      return 'carismatico';
    }
  });
  const [celebrating, setCelebrating] = useState(0);
  const [burst, setBurst] = useState(0);
  const [equippedBadge, setEquippedBadge] = useState(0);
  const [toast, showToast] = useToast(3000);
  const petRef = useRef<HTMLDivElement>(null);
  const flyingRef = useRef(false);

  const myPet = PETS.find((p) => p.id === profile.petId);
  const aura = PET_AURAS[mood];
  const items = useMemo(() => {
    const slots = TABS.find((t) => t.id === tab)?.slots;
    return slots ? PET_ITEMS.filter((i) => i.petSlot && slots.includes(i.petSlot)) : PET_ITEMS;
  }, [tab]);

  /**
   * Equipagem nos tempos do storyboard do Gemini (~1,5s no total):
   * 0,0–0,3s decolagem e trajetória em arco; 0,4–0,6s aproximação e
   * brilho sobre o pet; 0,7s pouso/encaixe com explosão de luz;
   * 1,0–1,5s comemoração do pet e selo "Equipado!".
   * Só transform/opacity; movimento reduzido equipa na hora.
   */
  const flyToPet = (item: AccessoryItem, fromEl: HTMLElement, done: () => void) => {
    const petEl = petRef.current;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!petEl || !item.image || flyingRef.current || reduced) {
      done();
      if (!reduced) {
        setBurst((n) => n + 1);
        setCelebrating((n) => n + 1);
        setEquippedBadge((n) => n + 1);
      }
      return;
    }
    flyingRef.current = true;
    const from = fromEl.getBoundingClientRect();
    const to = petEl.getBoundingClientRect();
    const img = document.createElement('img');
    img.src = item.image;
    img.alt = '';
    img.style.cssText = `position:fixed;left:${from.left}px;top:${from.top}px;width:${from.width}px;height:${from.height}px;object-fit:contain;z-index:90;pointer-events:none;filter:drop-shadow(0 10px 22px rgba(168,85,247,.65))`;
    document.body.appendChild(img);
    const dx = to.left + to.width / 2 - (from.left + from.width / 2);
    const dy = to.top + to.height * 0.42 - (from.top + from.height / 2);
    const anim = img.animate(
      [
        // 0,0s seleção: sai do cartão
        { transform: 'translate(0,0) scale(1) rotate(0deg)', opacity: 1, offset: 0 },
        // 0,3s decolagem/trajetória: arco curvo subindo
        { transform: `translate(${dx * 0.45}px,${dy * 0.45 - 90}px) scale(1.15) rotate(-8deg)`, opacity: 1, offset: 0.43 },
        // 0,6s aproximação: alinhado sobre o pet, brilhando
        { transform: `translate(${dx}px,${dy - 26}px) scale(1.05) rotate(0deg)`, opacity: 1, offset: 0.86 },
        // 0,7s pouso e encaixe
        { transform: `translate(${dx}px,${dy}px) scale(0.9) rotate(0deg)`, opacity: 0.95, offset: 1 },
      ],
      { duration: 700, easing: 'cubic-bezier(.34,1.2,.64,1)' },
    );
    anim.onfinish = () => {
      img.remove();
      flyingRef.current = false;
      done();
      setBurst((n) => n + 1);
      setCelebrating((n) => n + 1);
      setEquippedBadge((n) => n + 1);
    };
  };

  const toggleDraft = (item: AccessoryItem) => {
    setDraft((cur) =>
      cur.includes(item.id)
        ? cur.filter((x) => x !== item.id)
        : [...cur.filter((x) => PET_ITEMS.find((i) => i.id === x)?.petSlot !== item.petSlot), item.id],
    );
  };

  const tapItem = (item: AccessoryItem, el: HTMLElement) => {
    if (draft.includes(item.id)) {
      toggleDraft(item);
      showToast(`${item.name} retirado do pet.`);
      return;
    }
    if (!owned.includes(item.id)) {
      // Não tem: compra pelo fluxo existente (cristais) e já veste.
      const price = item.unlock.type === 'shop' ? item.unlock.price : 0;
      if (crystals < price || !spendCrystals(price)) {
        showToast(`Cristais insuficientes para ${item.name} (${price}). Recarregue na carteira.`);
        return;
      }
      ownAccessory('pet', item.id);
      setOwned(loadAccessories().owned['pet'] ?? []);
      setCrystals(loadWallet().crystals);
      showToast(`${item.name} comprado por ${price} cristais.`);
    }
    flyToPet(item, el, () => toggleDraft(item));
  };

  const save = () => {
    savePetEquipped(draft);
    try {
      localStorage.setItem('fallou.petAura', mood);
    } catch { /* ignora */ }
    window.dispatchEvent(new CustomEvent('fallou:equipped-changed'));
    setBurst((n) => n + 1);
    setCelebrating((n) => n + 1);
    showToast('Pet salvo e equipado. Ele já aparece assim no app inteiro.');
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink pb-8" data-testid="pet-studio">
      <div className="mx-auto max-w-md px-4 pt-4">
        {/* cabeçalho */}
        <header className="relative flex items-start justify-between">
          <button
            onClick={onClose}
            aria-label="Voltar"
            data-testid="pet-studio-back"
            className="flex h-10 w-10 items-center justify-center rounded-full text-paper active:scale-90"
          >
            <Icon name="chevronLeft" size={26} />
          </button>
          <div className="text-center">
            <h1 className="text-2xl font-black text-paper">Editar Pet</h1>
            <p className="mt-0.5 text-sm text-faint">Personalize o seu mascote oficial</p>
          </div>
          <button
            onClick={onOpenShop}
            data-testid="pet-studio-shop"
            className="flex items-center gap-1.5 rounded-full bg-solargold/15 px-3.5 py-2 text-sm font-black text-solargoldsoft ring-1 ring-solargold/50 active:scale-95"
          >
            <Icon name="store" size={16} /> Loja
          </button>
        </header>

        {/* palco do pet */}
        <section className="pet-studio-stage mt-2 flex flex-col items-center pt-4">
          <div
            className="pointer-events-none absolute inset-x-6 top-0 h-56 rounded-full opacity-70 blur-3xl"
            style={{ background: `radial-gradient(circle, ${aura}55, transparent 70%)` }}
          />
          {[12, 26, 70, 84, 45].map((left, i) => (
            <span
              key={left}
              className="pet-studio-spark"
              style={{ left: `${left}%`, top: `${18 + (i % 3) * 16}%`, animationDelay: `${i * 0.55}s` }}
            />
          ))}
          <div ref={petRef} className="relative">
            {burst > 0 && <span key={burst} className="pet-land-burst" />}
            {equippedBadge > 0 && (
              <span key={equippedBadge} className="pet-equipped-badge">Equipado!</span>
            )}
            <div key={celebrating} className={celebrating ? 'pet-celebrate' : ''}>
              <Pet size={216} accessoryIds={draft} aura={aura} fullBody petId={profile.petId} />
            </div>
          </div>
          <div className="pet-studio-ring" />
          <div className="pet-studio-pedestal" />
          <p className="relative z-[1] mt-7 rounded-full bg-panel/90 px-4 py-1.5 text-sm font-bold text-paper ring-1 ring-paper/15">
            Mascote Oficial{myPet ? <> • <span style={{ color: myPet.color }}>{myPet.name}</span></> : null}
          </p>
        </section>

        {/* humor/aura */}
        <div className="ux-snap-x mt-4 flex gap-2 overflow-x-auto pb-1">
          {MOODS.map((m) => (
            <button
              key={m.id}
              onClick={() => setMood(m.id)}
              data-testid={`pet-mood-${m.id}`}
              className={`flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-bold ring-1 active:scale-95 ${
                mood === m.id ? 'text-white ring-white/40' : 'bg-panel text-mist ring-paper/10'
              }`}
              style={mood === m.id ? { background: PET_AURAS[m.id] } : undefined}
            >
              <Icon name={m.icon} size={15} /> {m.label}
              {mood === m.id && <Icon name="check" size={14} />}
            </button>
          ))}
        </div>

        {/* guarda-roupa */}
        <section className="mt-3 rounded-[24px] bg-panel/70 ring-1 ring-paper/10">
          <div className="flex border-b border-paper/10">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                data-testid={`pet-studio-tab-${t.id}`}
                className={`relative flex-1 py-3 text-sm font-bold active:scale-95 ${
                  tab === t.id ? 'text-paper' : 'text-faint/70'
                }`}
              >
                {t.label}
                {tab === t.id && (
                  <span className="absolute inset-x-4 bottom-0 h-0.5 rounded-full bg-brand" />
                )}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-4 gap-2.5 p-3">
            {items.map((item) => {
              const equipped = draft.includes(item.id);
              const has = owned.includes(item.id) || isOwned('pet', item.id);
              const price = item.unlock.type === 'shop' ? item.unlock.price : 0;
              return (
                <button
                  key={item.id}
                  onClick={(e) => tapItem(item, e.currentTarget)}
                  data-testid={`pet-studio-item-${item.id}`}
                  className={`relative rounded-2xl bg-inkdeep/70 px-1.5 pb-2 pt-2.5 ring-1 transition active:scale-95 ${
                    equipped ? 'ring-2 ring-solargold shadow-[0_0_16px_rgba(245,158,11,0.45)]' : 'ring-paper/10'
                  }`}
                >
                  {equipped && (
                    <span className="absolute right-1 top-1 z-[1] rounded-full bg-solargold px-1.5 py-0.5 text-[9px] font-black text-inkdeep">
                      Equipado
                    </span>
                  )}
                  <img
                    src={item.image}
                    alt=""
                    draggable={false}
                    loading="lazy"
                    decoding="async"
                    className={`mx-auto h-14 w-14 object-contain ${item.animClass ?? ''}`}
                  />
                  <span className="mt-1 block truncate text-[11px] font-bold text-paper">{item.name}</span>
                  {!has && (
                    <span className="mt-0.5 flex items-center justify-center gap-1 text-[11px] font-black text-voicecyan">
                      <Icon name="gem" size={11} /> {price}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <p className="flex items-center gap-1.5 px-4 pb-3 text-xs font-semibold text-faint">
            <Icon name="gem" size={13} className="text-voicecyan" />
            {crystals.toLocaleString('pt-BR')} Cristais — item sem preço já é seu; tocar veste, tocar de novo retira.
          </p>
        </section>

        {/* onde aparece */}
        <section className="mt-3 flex items-center gap-3 rounded-2xl bg-panel/70 px-4 py-3 ring-1 ring-paper/10">
          <p className="text-xs font-semibold text-faint">Onde seu pet aparece:</p>
          {(['Perfil', 'Sala', 'Planeta'] as const).map((where) => (
            <span key={where} className="flex items-center gap-1.5 text-sm font-bold text-paper">
              <Pet size={30} accessoryIds={draft} aura={aura} /> {where}
            </span>
          ))}
        </section>

        <button
          onClick={save}
          data-testid="pet-studio-save"
          className="mt-4 w-full rounded-2xl bg-gradient-to-r from-solargold to-[#d97706] py-4 text-base font-black text-white shadow-[0_12px_30px_rgba(245,158,11,0.45)] active:scale-[0.98]"
        >
          Salvar e Equipar
        </button>
      </div>
      {toast && (
        <p className="fixed inset-x-4 bottom-6 z-[60] mx-auto max-w-md rounded-2xl bg-panel px-4 py-3 text-center text-sm font-bold text-paper shadow-2xl ring-1 ring-brand/40">
          {toast}
        </p>
      )}
    </div>
  );
}

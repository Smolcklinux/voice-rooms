import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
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
  spendGold,
} from '../lib/social';
import { useToast } from '../lib/useToast';
import { syncPetLook } from '../lib/db';
import { KEYS, store } from '../lib/store';
import { Icon } from './icons';
import CurrencyIcon from './CurrencyIcon';
import Pet, { PET_AURAS, myDisplayPetId, petSlotLanding } from './Pet';
import { PET_IMAGES } from '../assets/pets';
import { shopBuyOnServer } from '../lib/walletServer';

/**
 * Estúdio do Pet (design Gemini aprovado por Gabriel, 2026-12-14):
 * clicar no pet na aba Eu abre esta página. O pet oficial grande e
 * limpo fica sobre fundo escuro elegante, com pedestal discreto de
 * brilho dourado estático (sem anel girando roxo/ciano — Gabriel
 * pediu para tirar em 2026-12-14); tocar num item faz ele VOAR até
 * o pet e pousar com brilho e comemoração. Dá para combinar vários
 * itens (um por lugar do corpo). Salvar grava a combinação e reflete
 * no app inteiro (aba Eu, perfil, sala e Planeta leem o mesmo visual).
 *
 * A fileira de pets mostra os 6 pets oficiais: clicar troca o pet do
 * pedestal na hora, com entrada animada e os itens voando e pousando
 * nele de novo. Salvar grava o pet de EXIBIÇÃO (separado do pet de
 * personalidade do teste, que nunca é apagado), itens e aura.
 */

const TABS: { id: string; label: string; slots: PetSlot[] | null }[] = [
  { id: 'todos', label: 'Todos', slots: null },
  { id: 'cabeca', label: 'Cabeça', slots: ['coroa', 'capuz', 'fone'] },
  { id: 'oculos', label: 'Óculos', slots: ['oculos'] },
  { id: 'asas', label: 'Asas', slots: ['asas'] },
  { id: 'roupas', label: 'Roupas', slots: ['capa', 'cachecol'] },
];

const PET_ORDER = ['carismatico', 'astuto', 'apaixonado', 'energetico', 'misterioso', 'ousado'];
const STUDIO_PETS = PET_ORDER
  .map((id) => PETS.find((pet) => pet.id === id))
  .filter((pet): pet is (typeof PETS)[number] => Boolean(pet));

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
  useBackClose(true, onClose, BACK_PRIORITY.screen, 'estudio-pet');
  const [tab, setTab] = useState('todos');
  const [draft, setDraft] = useState<string[]>(() => loadAccessories().petEquipped ?? []);
  const [owned, setOwned] = useState<string[]>(() => loadAccessories().owned['pet'] ?? []);
  const [gold, setGold] = useState(() => loadWallet().gold);
  const [displayPet, setDisplayPet] = useState<string>(
    () => myDisplayPetId() ?? profile.petId ?? 'carismatico',
  );
  const [petEntrance, setPetEntrance] = useState(0);
  const [celebrating, setCelebrating] = useState(0);
  // Explosões do Quadro 3 nos pontos de encaixe (% do palco). Lista,
  // não uma só: na troca de pet vários itens pousam em sequência e um
  // pouso não pode apagar as partículas do anterior.
  const [bursts, setBursts] = useState<{ n: number; x: number; y: number }[]>([]);
  // Halos do Quadro 2 esperando nos encaixes durante a aproximação.
  const [halos, setHalos] = useState<{ n: number; x: number; y: number }[]>([]);
  // Itens revoando na troca de pet: escondidos do pedestal até pousar,
  // senão aparecem vestidos E voando ao mesmo tempo (duplicados).
  const [reflying, setReflying] = useState<string[]>([]);
  const [equippedBadge, setEquippedBadge] = useState(0);
  const [, showToast] = useToast();
  // Item não possuído tocado, aguardando confirmação de compra:
  // nenhum ouro sai antes de a pessoa confirmar com o preço na tela.
  const [pendingBuy, setPendingBuy] = useState<AccessoryItem | null>(null);
  const pendingBuyElRef = useRef<HTMLElement | null>(null);
  const petRef = useRef<HTMLDivElement>(null);
  // Fila de voos: tocar em outro item durante um voo espera a vez e
  // voa também (antes equipava na hora, sem animação nenhuma).
  const flightQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingRef = useRef<Set<string>>(new Set());
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const displayPetRef = useRef(displayPet);
  // Geração dos revoos da troca de pet: trocar de pet duas vezes
  // rápido fazia o pouso da primeira troca revelar o item enquanto o
  // voo da segunda ainda estava no ar (item vestido E voando).
  const reflyGenRef = useRef(0);

  const shownPet = PETS.find((p) => p.id === displayPet) ?? PETS[0];
  const aura = PET_AURAS[displayPet] ?? shownPet.color;
  const items = useMemo(() => {
    const slots = TABS.find((t) => t.id === tab)?.slots;
    return slots ? PET_ITEMS.filter((i) => i.petSlot && slots.includes(i.petSlot)) : PET_ITEMS;
  }, [tab]);

  /**
   * Equipagem IGUAL ao storyboard do Gemini, para CADA equipamento e
   * para CADA pet (Gabriel, 2026-12-14): Quadro 1 (0,0–0,3s) o item
   * decola do cartão em arco curvo com rastro de partículas douradas;
   * Quadro 2 (0,4–0,6s) ele se aproxima e se alinha ao ponto de encaixe
   * DELE neste pet, com halo de brilho esperando no encaixe; Quadro 3
   * (0,7–0,9s) pouso com explosão de partículas e anel de luz no
   * encaixe; Quadro 4 (1,0–1,5s) o pet comemora com pulo, faíscas na
   * cor do universo dele e selo "Equipado!". Só transform/opacity;
   * movimento reduzido equipa na hora, sem voo nem partículas.
   */
  const burstSeq = useRef(0);
  const landBurst = (x: number, y: number) => {
    const n = ++burstSeq.current;
    setBursts((cur) => [...cur, { n, x, y }]);
    window.setTimeout(() => setBursts((cur) => cur.filter((b) => b.n !== n)), 650);
  };

  const spawnTrail = (x: number, y: number, color: string) => {
    const spark = document.createElement('span');
    spark.className = 'pet-trail-spark';
    const size = 7 + Math.random() * 9;
    spark.style.cssText = `left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px;box-shadow:0 0 12px ${color}`;
    document.body.appendChild(spark);
    const anim = spark.animate(
      [
        { transform: 'scale(1)', opacity: 0.95 },
        { transform: `translate(${(Math.random() - 0.5) * 26}px,${14 + Math.random() * 18}px) scale(0.15)`, opacity: 0 },
      ],
      { duration: 420, easing: 'ease-out' },
    );
    anim.onfinish = () => spark.remove();
  };

  /** Voo de UM item até o encaixe dele NESTE pet, com rastro e halo. */
  const flyItemToSlot = (
    item: AccessoryItem,
    petId: string,
    from: { left: number; top: number; width: number; height: number },
    delay: number,
    onLand: () => void,
  ) => {
    const petEl = petRef.current;
    if (!petEl || !item.image || !item.petSlot) { onLand(); return; }
    const to = petEl.getBoundingClientRect();
    const hasCapuz = PET_ITEMS.some(
      (i) => i.petSlot === 'capuz' && (draftRef.current.includes(i.id) || i.id === item.id),
    );
    const landing = petSlotLanding(petId, item.petSlot, item.id, hasCapuz);
    const targetX = to.left + (landing.x / 100) * to.width;
    const targetY = to.top + (landing.y / 100) * to.height;
    const finalW = (landing.width / 100) * to.width;
    const img = document.createElement('img');
    img.src = item.image;
    img.alt = '';
    img.style.cssText = `position:fixed;left:${from.left}px;top:${from.top}px;width:${from.width}px;height:${from.height}px;object-fit:contain;z-index:90;pointer-events:none;filter:drop-shadow(0 10px 22px rgba(245,158,11,.65))`;
    document.body.appendChild(img);
    const dx = targetX - (from.left + from.width / 2);
    const dy = targetY - (from.top + from.height / 2);
    const endScale = Math.max(0.35, finalW / from.width);
    // Cachecol pousa achatado igual ao vestido (scaleY), sem salto.
    const endScaleY = endScale * landing.squash;
    // Quadro 2: halo esperando no encaixe a partir da aproximação.
    const haloN = ++burstSeq.current;
    const haloTimer = window.setTimeout(
      () => setHalos((cur) => [...cur, { n: haloN, x: landing.x, y: landing.y }]),
      delay + 380,
    );
    // Quadro 1: rastro DOURADO seguindo o arco do item (storyboard).
    let trailTimer = 0;
    const startTrail = window.setTimeout(() => {
      trailTimer = window.setInterval(() => {
        const rect = img.getBoundingClientRect();
        spawnTrail(rect.left + rect.width / 2, rect.top + rect.height / 2, '#f59e0b');
      }, 45);
    }, delay);
    const anim = img.animate(
      [
        // 0,0s seleção e voo do item: sai do cartão
        { transform: 'translate(0,0) scale(1) rotate(0deg)', opacity: 1, offset: 0 },
        // 0,3s decolagem e trajetória: arco curvo com rastro dourado
        { transform: `translate(${dx * 0.45}px,${dy * 0.45 - 96}px) scale(${1.18}) rotate(-10deg)`, opacity: 1, offset: 0.43 },
        // 0,6s aproximação e brilho: alinhado sobre o encaixe dele
        { transform: `translate(${dx}px,${dy - 30}px) scale(${endScale * 1.08},${endScaleY * 1.08}) rotate(0deg)`, opacity: 1, offset: 0.86 },
        // 0,7s pouso e explosão de luz: encaixa no tamanho final
        { transform: `translate(${dx}px,${dy}px) scale(${endScale},${endScaleY}) rotate(0deg)`, opacity: 1, offset: 1 },
      ],
      { duration: 700, delay, easing: 'cubic-bezier(.34,1.2,.64,1)', fill: 'backwards' },
    );
    anim.onfinish = () => {
      window.clearTimeout(haloTimer);
      window.clearTimeout(startTrail);
      window.clearInterval(trailTimer);
      img.remove();
      setHalos((cur) => cur.filter((h) => h.n !== haloN));
      landBurst(landing.x, landing.y);
      onLand();
    };
  };

  /** Retirar também anima: o item sai do encaixe e voa de volta ao
   * cartão, encolhendo — antes sumia na hora, sem animação nenhuma. */
  const flyItemBack = (item: AccessoryItem, toEl: HTMLElement) => {
    const petEl = petRef.current;
    if (!petEl || !item.image || !item.petSlot) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const stage = petEl.getBoundingClientRect();
    const hasCapuz = PET_ITEMS.some((i) => i.petSlot === 'capuz' && draftRef.current.includes(i.id));
    const landing = petSlotLanding(displayPet, item.petSlot, item.id, hasCapuz);
    const w = (landing.width / 100) * stage.width;
    const img = document.createElement('img');
    img.src = item.image;
    img.alt = '';
    img.style.cssText = `position:fixed;left:${stage.left + stage.width / 2 - w / 2}px;top:${stage.top + (landing.y / 100) * stage.height}px;width:${w}px;height:auto;object-fit:contain;z-index:90;pointer-events:none;filter:drop-shadow(0 10px 22px rgba(245,158,11,.65));transform:translateY(-50%) scaleY(${landing.squash})`;
    document.body.appendChild(img);
    const card = (toEl.querySelector('img') ?? toEl).getBoundingClientRect();
    const dx = card.left + card.width / 2 - (stage.left + stage.width / 2);
    const dy = card.top + card.height / 2 - (stage.top + (landing.y / 100) * stage.height);
    const endScale = Math.max(0.2, card.width / w);
    const anim = img.animate(
      [
        { transform: `translate(0,0) translateY(-50%) scale(1,${landing.squash}) rotate(0deg)`, opacity: 1, offset: 0 },
        { transform: `translate(${dx * 0.55}px,${dy * 0.55 - 70}px) translateY(-50%) scale(${endScale * 1.6}) rotate(10deg)`, opacity: 1, offset: 0.55 },
        { transform: `translate(${dx}px,${dy}px) translateY(-50%) scale(${endScale}) rotate(0deg)`, opacity: 0.25, offset: 1 },
      ],
      { duration: 520, easing: 'cubic-bezier(.34,1.1,.64,1)' },
    );
    anim.onfinish = () => img.remove();
  };

  const flyToPet = (item: AccessoryItem, fromEl: HTMLElement, done: () => void) => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Voa a partir da IMAGEM do cartão, não do cartão inteiro: do
    // cartão inteiro o item nascia maior e deslocado para baixo.
    const from = (fromEl.querySelector('img') ?? fromEl).getBoundingClientRect();
    if (!petRef.current || !item.image || reduced) {
      done();
      if (!reduced) {
        const hasCapuz = PET_ITEMS.some((i) => i.petSlot === 'capuz' && draftRef.current.includes(i.id));
        const landing = item.petSlot
          ? petSlotLanding(displayPet, item.petSlot, item.id, hasCapuz)
          : { x: 50, y: 42 };
        landBurst(landing.x, landing.y);
        setCelebrating((n) => n + 1);
        setEquippedBadge((n) => n + 1);
      }
      return;
    }
    // Fila: um voo de cada vez, todos animados (storyboard inteiro).
    // O pet do pouso é o ATUAL quando o voo começa, não o de quando
    // tocou: trocar de pet com voo na fila pousava no encaixe do pet
    // antigo e dava um salto ao vestir no novo.
    flightQueueRef.current = flightQueueRef.current.then(
      () =>
        new Promise<void>((resolve) => {
          flyItemToSlot(item, displayPetRef.current, from, 0, () => {
            done();
            // Quadro 4: comemoração e pose final com selo.
            setCelebrating((n) => n + 1);
            setEquippedBadge((n) => n + 1);
            resolve();
          });
        }),
    );
  };

  /**
   * Trocar de pet: o novo pet surge no pedestal e CADA item equipado
   * voa e pousa no encaixe dele NESTE pet, um a um, com rastro, halo e
   * explosão — a equipagem do storyboard vale para cada pet também.
   */
  const choosePet = (petId: string) => {
    if (petId === displayPet) {
      setPetEntrance((n) => n + 1);
      landBurst(50, 42);
      setCelebrating((n) => n + 1);
      return;
    }
    displayPetRef.current = petId;
    setDisplayPet(petId);
    setPetEntrance((n) => n + 1);
    landBurst(50, 42);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const petEl = petRef.current;
    const worn = PET_ITEMS.filter((i) => draft.includes(i.id) && i.image);
    if (reduced || !petEl || worn.length === 0) {
      if (!reduced) setCelebrating((n) => n + 1);
      return;
    }
    const to = petEl.getBoundingClientRect();
    // Esconde os vestidos até cada um pousar: sem duplicar na tela.
    // Só o pouso da troca MAIS RECENTE revela o item (geração).
    const gen = ++reflyGenRef.current;
    setReflying(worn.map((i) => i.id));
    worn.forEach((item, idx) => {
      const size = 64;
      const fromLeft = idx % 2 === 0;
      flyItemToSlot(
        item,
        petId,
        { left: fromLeft ? to.left - 90 : to.right + 26, top: to.top + 30 + idx * 34, width: size, height: size },
        180 + idx * 160,
        () => {
          if (gen !== reflyGenRef.current) return;
          setReflying((cur) => cur.filter((id) => id !== item.id));
          if (idx === worn.length - 1) {
            setCelebrating((n) => n + 1);
            setEquippedBadge((n) => n + 1);
          }
        },
      );
    });
  };

  const toggleDraft = (item: AccessoryItem) => {
    setDraft((cur) =>
      cur.includes(item.id)
        ? cur.filter((x) => x !== item.id)
        : [...cur.filter((x) => PET_ITEMS.find((i) => i.id === x)?.petSlot !== item.petSlot), item.id],
    );
  };

  /** Veste um item que a pessoa já tem (ou acabou de comprar
   * confirmado): voo até o pet e pouso no encaixe. */
  const equipItem = (item: AccessoryItem, el: HTMLElement) => {
    pendingRef.current.add(item.id);
    // Troca no mesmo lugar do corpo: o antigo sai na decolagem, não
    // fica vestido por baixo do voo até o novo pousar.
    setDraft((cur) => cur.filter((x) => PET_ITEMS.find((i) => i.id === x)?.petSlot !== item.petSlot));
    flyToPet(item, el, () => {
      pendingRef.current.delete(item.id);
      setDraft((cur) => (cur.includes(item.id) ? cur : [...cur, item.id]));
    });
  };

  const tapItem = (item: AccessoryItem, el: HTMLElement) => {
    if (pendingRef.current.has(item.id)) return; // já está voando
    if (draft.includes(item.id)) {
      flyItemBack(item, el);
      toggleDraft(item);
      showToast(`${item.name} retirado do pet.`, { kind: 'success' });
      return;
    }
    if (!owned.includes(item.id) && !isOwned('pet', item.id)) {
      // Não tem: loja do pet é em OUROS (Gabriel, 2026-12-14), mas
      // tocar NÃO compra na hora — pede confirmação com o preço
      // antes de gastar. Cancelar ou fechar não gasta nada.
      const price = item.unlock.type === 'shop' ? item.unlock.price : 0;
      if (price > 0 && gold < price) {
        showToast(`Ouros insuficientes para ${item.name} (${price}). Ganhe ouros nas tarefas e metas da sala.`, { kind: 'warning' });
        return;
      }
      if (price > 0) {
        pendingBuyElRef.current = el;
        setPendingBuy(item);
        return;
      }
      ownAccessory('pet', item.id, { permanent: true });
      setOwned(loadAccessories().owned['pet'] ?? []);
    }
    equipItem(item, el);
  };

  /** Compra confirmada na folha: só aqui o ouro sai. Depois veste. */
  const confirmBuy = async () => {
    const item = pendingBuy;
    const el = pendingBuyElRef.current;
    setPendingBuy(null);
    pendingBuyElRef.current = null;
    if (!item || !el) return;
    const price = item.unlock.type === 'shop' ? item.unlock.price : 0;
    // Loja do pet no servidor (055): ouro e posse validados lá.
    const server = await shopBuyOnServer(
      profile.uid, 'pet', item.id, null, `Loja do pet: ${item.name}`,
    );
    if (server.status === 'insufficient') {
      showToast(`Ouros insuficientes para ${item.name} (${price}). Ganhe ouros nas tarefas e metas da sala.`, { kind: 'warning' });
      setGold(loadWallet().gold);
      return;
    }
    if (server.status === 'failed') {
      showToast(server.message, { kind: 'error' });
      setGold(loadWallet().gold);
      return;
    }
    if (server.status === 'local' && !spendGold(price, `Loja do pet: ${item.name}`)) {
      showToast(`Ouros insuficientes para ${item.name} (${price}). Ganhe ouros nas tarefas e metas da sala.`, { kind: 'warning' });
      setGold(loadWallet().gold);
      return;
    }
    ownAccessory('pet', item.id, { permanent: true });
    setOwned(loadAccessories().owned['pet'] ?? []);
    setGold(loadWallet().gold);
    showToast(`${item.name} comprado por ${price} ouros.`, { kind: 'success' });
    equipItem(item, el);
  };

  const cancelBuy = () => {
    setPendingBuy(null);
    pendingBuyElRef.current = null;
  };
  useBackClose(!!pendingBuy, cancelBuy, BACK_PRIORITY.modal, 'confirmar-compra-pet');

  const save = () => {
    // Salvar no meio de um voo gravava sem o item que ainda estava
    // voando (ele só entra no draft ao pousar) — a pessoa via o item
    // vestido no Estúdio, mas ele não ia para o app.
    if (pendingRef.current.size > 0 || reflying.length > 0) {
      showToast('Espera o item pousar no pet para salvar.', { kind: 'warning' });
      return;
    }
    savePetEquipped(draft);
    // Por conta (chave com UID da sessão): não vaza para outra conta
    // no mesmo aparelho.
    store.setString(KEYS.petDisplay, displayPet);
    store.setString(KEYS.petAura, displayPet);
    window.dispatchEvent(new CustomEvent('fallou:equipped-changed'));
    // Nuvem (migração 040): os outros passam a ver o pet vestido assim
    // no perfil dela e no Planeta. Sem a migração, fica só neste aparelho.
    landBurst(50, 42);
    setCelebrating((n) => n + 1);
    // "App inteiro" só com a nuvem confirmando; sem confirmação, o
    // visual vale neste aparelho e o aviso diz isso.
    void syncPetLook(profile.uid, draft, displayPet, displayPet).then((ok) => {
      showToast(
        ok
          ? `${shownPet.name} salvo e equipado. Ele já aparece assim no app inteiro.`
          : `${shownPet.name} salvo neste aparelho. Ainda não foi salvo no servidor — os outros podem ver o visual antigo.`,
        { kind: ok ? 'success' : 'warning' },
      );
    });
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
            <h1 className="text-2xl font-bold text-paper">Editar Pet</h1>
            <p className="mt-0.5 text-sm text-faint">Personalize o seu mascote oficial</p>
          </div>
          <button
            onClick={onOpenShop}
            data-testid="pet-studio-shop"
            className="flex items-center gap-1.5 rounded-full bg-solargold/15 px-3.5 py-2 text-sm font-semibold text-solargoldsoft ring-1 ring-solargold/50 active:scale-95"
          >
            <Icon name="store" size={16} /> Loja
          </button>
        </header>

        {/* palco do pet: limpo, igual à grade aprovada — fundo escuro
            elegante, só um brilho discreto e estático atrás do pet */}
        <section className="pet-studio-stage mt-3 flex flex-col items-center overflow-hidden rounded-3xl px-4 pb-5 pt-6 ring-1 ring-paper/10">
          <div
            className="pointer-events-none absolute inset-x-10 top-2 h-48 rounded-full opacity-40 blur-3xl"
            style={{ background: `radial-gradient(circle, ${aura}2e, transparent 70%)` }}
          />
          <div ref={petRef} className="relative">
            {halos.map((halo) => (
              <span key={halo.n} className="pet-approach-halo" style={{ left: `${halo.x}%`, top: `${halo.y}%` }} />
            ))}
            {bursts.map((burst) => (
              <span key={burst.n}>
                <span className="pet-land-burst" style={{ left: `${burst.x}%`, top: `${burst.y}%` }} />
                {Array.from({ length: 12 }).map((_, i) => {
                  const angle = (i / 12) * Math.PI * 2;
                  return (
                    <span
                      key={i}
                      className="pet-land-spark"
                      ref={(el) => {
                        el?.animate(
                          [
                            { transform: 'translate(-50%,-50%) scale(1)', opacity: 1 },
                            {
                              transform: `translate(calc(-50% + ${Math.cos(angle) * 74}px), calc(-50% + ${Math.sin(angle) * 74}px)) scale(0.2)`,
                              opacity: 0,
                            },
                          ],
                          { duration: 380, easing: 'ease-out', fill: 'forwards' },
                        );
                      }}
                      style={{ left: `${burst.x}%`, top: `${burst.y}%` }}
                    />
                  );
                })}
              </span>
            ))}
            {celebrating > 0 && (
              <span key={`victory-${celebrating}`}>
                {Array.from({ length: 10 }).map((_, i) => {
                  const angle = (i / 10) * Math.PI * 2 + 0.3;
                  return (
                    <span
                      key={i}
                      className="pet-victory-spark"
                      ref={(el) => {
                        el?.animate(
                          [
                            { transform: 'translate(-50%,-50%) scale(0.4)', opacity: 0 },
                            { transform: 'translate(-50%,-50%) scale(1.2)', opacity: 1, offset: 0.35 },
                            {
                              transform: `translate(calc(-50% + ${Math.cos(angle) * 96}px), calc(-50% + ${Math.sin(angle) * 82 - 26}px)) scale(0.2)`,
                              opacity: 0,
                            },
                          ],
                          { duration: 560, delay: 300, easing: 'ease-out', fill: 'both' },
                        );
                      }}
                      style={{
                        left: '50%',
                        top: '42%',
                        background: `radial-gradient(circle, #fff7d6 0%, ${aura} 55%, transparent 75%)`,
                        boxShadow: `0 0 14px ${aura}`,
                      }}
                    />
                  );
                })}
              </span>
            )}
            {equippedBadge > 0 && (
              <span key={equippedBadge} className="pet-equipped-badge">Equipado!</span>
            )}
            <div key={`${displayPet}-${petEntrance}`} className={petEntrance ? 'pet-enter' : ''}>
              <div key={celebrating} className={celebrating ? 'pet-celebrate' : ''}>
                <Pet size={216} accessoryIds={draft.filter((id) => !reflying.includes(id))} aura={aura} fullBody petId={displayPet} />
              </div>
            </div>
          </div>
          <div className="pet-studio-pedestal" />
          <p className="relative z-[1] mt-6 rounded-full bg-panel/90 px-4 py-1.5 text-sm font-semibold text-paper ring-1 ring-paper/15">
            Mascote Oficial • <span style={{ color: shownPet.color }}>{shownPet.name}</span>
          </p>
        </section>

        {/* os 6 pets oficiais: clicar troca o pet do pedestal na hora */}
        <div className="shop-scroll mt-4 flex gap-2 overflow-x-auto pb-1" data-testid="pet-studio-pets">
          {STUDIO_PETS.map((pet) => {
            const active = displayPet === pet.id;
            return (
              <button
                key={pet.id}
                onClick={() => choosePet(pet.id)}
                data-testid={`pet-studio-pet-${pet.id}`}
                aria-pressed={active}
                className={`flex w-[76px] shrink-0 flex-col items-center gap-1 rounded-2xl px-2 py-2.5 ring-1 transition active:scale-95 ${
                  active ? 'bg-panel ring-2' : 'bg-panel/60 ring-paper/10'
                }`}
                style={active ? { ['--tw-ring-color' as string]: pet.color, boxShadow: `0 0 16px ${pet.color}55` } : undefined}
              >
                <span
                  className="block h-12 w-12 overflow-hidden rounded-full"
                  style={{ boxShadow: `0 0 0 2px ${pet.color}88, 0 0 12px ${pet.color}44` }}
                >
                  <img src={PET_IMAGES[pet.id]} alt="" draggable={false} className="h-full w-full object-cover" />
                </span>
                <span className={`text-[11px] font-semibold ${active ? 'text-paper' : 'text-mist'}`}>{pet.name}</span>
                {active && <Icon name="check" size={13} style={{ color: pet.color }} />}
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-center text-xs font-semibold text-faint">
          Toque num pet para ele entrar no pedestal vestido com seus itens.
        </p>

        {/* guarda-roupa */}
        <section className="mt-3 rounded-[24px] bg-panel/70 ring-1 ring-paper/10">
          <div className="shop-scroll flex gap-2 overflow-x-auto p-3 pb-1">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                data-testid={`pet-studio-tab-${t.id}`}
                className={`shop-tab ${tab === t.id ? 'shop-tab-active' : ''}`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="grid auto-rows-fr grid-cols-4 items-stretch gap-2.5 p-3">
            {items.map((item) => {
              const equipped = draft.includes(item.id);
              const has = owned.includes(item.id) || isOwned('pet', item.id);
              const price = item.unlock.type === 'shop' ? item.unlock.price : 0;
              return (
                <button
                  key={item.id}
                  onClick={(e) => tapItem(item, e.currentTarget)}
                  data-testid={`pet-studio-item-${item.id}`}
                  className={`shop-card relative px-1.5 pb-2 pt-2.5 ring-1 active:scale-95 ${
                    equipped ? 'shop-card-selected ring-solargold' : 'ring-paper/10'
                  }`}
                >
                  {equipped ? (
                    <span className="shop-check"><Icon name="check" size={12} /></span>
                  ) : has ? (
                    <span className="shop-badge shop-badge-owned">Seu</span>
                  ) : null}
                  <img
                    src={item.image}
                    alt=""
                    draggable={false}
                    loading="lazy"
                    decoding="async"
                    className={`mx-auto h-14 w-14 object-contain ${item.animClass ?? ''}`}
                  />
                  <span className="shop-name mt-1 line-clamp-2 flex min-h-[28px] w-full items-start justify-center">{item.name}</span>
                  <span className="shop-price mt-auto pt-1">
                    {has ? (
                      <span className="text-[11px] font-semibold text-faint">{equipped ? 'Equipado' : 'Toque para vestir'}</span>
                    ) : (
                      <><CurrencyIcon kind="gold" size={16} /> {price.toLocaleString('pt-BR')}</>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2 px-3 pb-3">
            <span className="shop-balance">
              <CurrencyIcon kind="gold" size={20} />
              {gold.toLocaleString('pt-BR')}
              <span className="text-[11px] font-semibold text-faint">Ouros</span>
            </span>
            <span className="text-xs font-semibold text-faint">Tocar veste, tocar de novo retira. Item que você ainda não tem pede confirmação antes de comprar.</span>
          </div>
        </section>

        {/* onde aparece */}
        <section className="mt-3 flex items-center gap-3 rounded-2xl bg-panel/70 px-4 py-3 ring-1 ring-paper/10">
          <p className="text-xs font-semibold text-faint">Onde seu pet aparece:</p>
          {(['Perfil', 'Sala', 'Planeta'] as const).map((where) => (
            <span key={where} className="flex items-center gap-1.5 text-sm font-medium text-paper">
              <Pet size={30} accessoryIds={draft} aura={aura} petId={displayPet} /> {where}
            </span>
          ))}
        </section>

        <button
          onClick={save}
          data-testid="pet-studio-save"
          className="mt-4 w-full rounded-2xl bg-solargold py-4 text-base font-semibold text-white active:scale-[0.98]"
        >
          Salvar e Equipar
        </button>
      </div>
      {pendingBuy && (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70"
          onClick={cancelBuy}
          data-testid="pet-studio-buy-sheet"
        >
          <div
            className="w-full max-w-lg rounded-t-3xl bg-panel p-5 pb-8"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={`Comprar ${pendingBuy.name}`}
          >
            <p className="text-base font-semibold text-paper">Comprar {pendingBuy.name}?</p>
            <p className="mt-2 flex items-center gap-1.5 text-sm leading-relaxed text-mist/80">
              Custa
              <CurrencyIcon kind="gold" size={17} />
              <span className="font-semibold text-paper">
                {(pendingBuy.unlock.type === 'shop' ? pendingBuy.unlock.price : 0).toLocaleString('pt-BR')} ouros
              </span>
              — seu saldo é {gold.toLocaleString('pt-BR')} ouros.
            </p>
            <p className="mt-2 text-sm leading-relaxed text-mist/80">
              A compra é feita agora e o item fica seu para sempre. Ele veste no pet aqui no
              Estúdio; para o visual valer no app inteiro, toque em Salvar e Equipar.
            </p>
            <button
              onClick={() => void confirmBuy()}
              data-testid="pet-studio-buy-confirm"
              className="mt-5 flex w-full items-center justify-center gap-1.5 rounded-xl bg-solargold py-3 text-sm font-semibold text-inkdeep active:scale-95"
            >
              <CurrencyIcon kind="gold" size={17} />
              Comprar por {(pendingBuy.unlock.type === 'shop' ? pendingBuy.unlock.price : 0).toLocaleString('pt-BR')} ouros
            </button>
            <button
              onClick={cancelBuy}
              data-testid="pet-studio-buy-cancel"
              className="mt-2 w-full rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95"
            >
              Cancelar, não comprar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

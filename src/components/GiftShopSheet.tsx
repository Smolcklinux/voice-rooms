import { useEffect, useMemo, useRef, useState } from 'react';
import {
  GIFT_CATALOG,
  giftLockLevel,
  isGiftLocked,
  loadGiftBag,
  loadGiftSendCounts,
  sortByPopularity,
} from '../lib/gifts';
import { GIFT_ART } from '../assets/giftArt';
import { loadGiftVideo } from '../lib/giftVideo';
import { loadWallet } from '../lib/social';
import { levelFromXp } from '../lib/level';
import type { GiftDef } from '../lib/types';
import { AvatarBadge, Icon } from './icons';
import Pet from './Pet';
import CurrencyIcon from './CurrencyIcon';

/**
 * Galeria de presentes Fallou (design aprovado do Gemini, 2026-12-14):
 * abre na metade de baixo com a sala visível em cima, seletor "Para" com
 * fotos e seleção de várias pessoas, barra de nível real, abas Popular
 * (todos, mais mandados primeiro)/Exclusivo (só exclusivos)/Sorte/
 * Interação/VIP/Fã-Clube/Mochila, mini prévia silenciosa, grade de
 * 4 por linha com a foto bonita de cada presente, rodapé com saldo,
 * Recarregar, quantidade x1/x10/x100 e Enviar. Combo tocando (anel de
 * 3s) só em presente SEM vídeo — presente com vídeo envia uma vez e
 * roda completo em tela cheia limpa, sem combo atrapalhando (Gabriel,
 * 2026-12-14).
 */
export interface GiftTarget {
  peerId: string;
  name: string;
  color: string;
  avatarUrl?: string;
}

interface GiftShopSheetProps {
  crystals: number;
  myUid: string;
  /** XP real do usuário (barra de nível). */
  xp: number;
  stagePeers: GiftTarget[];
  selectedIds: string[];
  onToggleTarget: (peerId: string) => void;
  onSelectAllTargets: () => void;
  /** Devolve true se enviou (false = saldo/banco recusou, nada debitado). */
  onSend: (giftId: string, qty: number, fromBag: boolean, comboTap: boolean) => Promise<boolean>;
  onRecharge: () => void;
  onClose: () => void;
}

type TabId = 'popular' | 'exclusivo' | 'sorte' | 'interacao' | 'vip' | 'fa-clube' | 'mochila';

const TABS: { id: TabId; label: string; match: (g: GiftDef) => boolean }[] = [
  // Popular (Gabriel, 2026-12-14): TODOS os presentes, mais mandados
  // primeiro pelo histórico local; sem histórico, escada de preço.
  { id: 'popular', label: 'Popular', match: () => true },
  // Exclusivo: SÓ os exclusivos (antes mostrava todos).
  { id: 'exclusivo', label: 'Exclusivo', match: (g) => g.categories.includes('exclusivos') },
  { id: 'sorte', label: 'Sorte', match: (g) => g.lucky === true },
  { id: 'interacao', label: 'Interação', match: (g) => g.categories.includes('casal') },
  {
    id: 'vip',
    label: 'VIP',
    match: (g) => g.categories.includes('vip') || g.categories.includes('aristocracia'),
  },
  { id: 'fa-clube', label: 'Fã-Clube', match: (g) => g.categories.includes('pet') },
  { id: 'mochila', label: 'Mochila', match: () => false },
];

const QUANTITIES = [1, 10, 100];
const COMBO_WINDOW_MS = 3000;

function badgeCls(badge: string): string {
  if (badge === 'Novo') return 'bg-emerald-500 text-white';
  if (badge === 'VIP') return 'bg-gradient-to-r from-solargold to-solargoldsoft text-inkdeep';
  if (badge === 'Casal') return 'bg-pink-500 text-white';
  if (badge === 'Lucky') return 'bg-gradient-to-r from-voicecyan to-solargold text-inkdeep';
  return 'bg-panel2 text-mist';
}

export default function GiftShopSheet({
  crystals,
  myUid,
  xp,
  stagePeers,
  selectedIds,
  onToggleTarget,
  onSelectAllTargets,
  onSend,
  onRecharge,
  onClose,
}: GiftShopSheetProps) {
  const [tab, setTab] = useState<TabId>('popular');
  // Gabriel (2026-12-14): a mini prévia só aparece quando o usuário
  // seleciona um presente — nada de faixa fixa atrapalhando a loja.
  // Sem seleção, a galeria abre com a grade limpa.
  const [selectedGift, setSelectedGift] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const [combo, setCombo] = useState<{ count: number; endsAt: number } | null>(null);
  const [comboLeft, setComboLeft] = useState(0);
  const [previewVideo, setPreviewVideo] = useState('');
  const comboRef = useRef(combo);
  comboRef.current = combo;

  const bag = loadGiftBag(myUid);
  const bagTotal = bag.reduce((a, b) => a + b.qty, 0);
  const level = levelFromXp(xp);
  const wealthLevel = levelFromXp(loadWallet().totalGiftSpent).level;
  const fromBag = tab === 'mochila';
  const gift = GIFT_CATALOG.find((g) => g.id === selectedGift) ?? null;
  const bagQty = gift ? (bag.find((b) => b.giftId === gift.id)?.qty ?? 0) : 0;
  const recipients = Math.max(0, selectedIds.length);
  const locked = !!gift && !fromBag && isGiftLocked(gift, wealthLevel);
  const total = gift && !fromBag ? gift.price * qty * Math.max(1, recipients) : 0;
  const canSend =
    !!gift && recipients > 0 && !locked && !sending &&
    (fromBag ? bagQty >= recipients : crystals >= total);

  const shown = useMemo(() => {
    if (tab === 'mochila') {
      return bag
        .map((b) => ({ def: GIFT_CATALOG.find((g) => g.id === b.giftId), bagQty: b.qty }))
        .filter((b): b is { def: GiftDef; bagQty: number } => !!b.def);
    }
    const def = TABS.find((t) => t.id === tab);
    const inTab = GIFT_CATALOG.filter((g) => def?.match(g));
    const ordered =
      tab === 'popular'
        ? sortByPopularity(inTab, loadGiftSendCounts(myUid))
        : inTab.sort((a, b) => a.price - b.price);
    return ordered.map((g) => ({ def: g, bagQty: 0 }));
    // crystals entra nas dependências: mandar um presente muda o saldo
    // e a Popular reordena na hora (mais mandados primeiro), sem
    // precisar fechar e reabrir a galeria.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, myUid, bagTotal, crystals]);

  // Mini prévia silenciosa: vídeo mudo em loop nos premium.
  useEffect(() => {
    setPreviewVideo('');
    if (!gift?.video) return;
    const load = loadGiftVideo(gift.id);
    if (!load) return;
    let alive = true;
    void load.then((src) => {
      if (alive) setPreviewVideo(src);
    });
    return () => {
      alive = false;
    };
  }, [gift?.id, gift?.video]);

  // Anel do Combo: conta 3s; zerar volta o botão para Enviar.
  useEffect(() => {
    if (!combo) return;
    const tick = () => {
      const left = comboRef.current ? comboRef.current.endsAt - Date.now() : 0;
      setComboLeft(Math.max(0, left));
      if (left <= 0) setCombo(null);
    };
    tick();
    const t = window.setInterval(tick, 80);
    return () => window.clearInterval(t);
  }, [combo?.endsAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const resetCombo = () => setCombo(null);

  const doSend = async (comboTap: boolean) => {
    if (!gift || sending) return;
    // Presente com vídeo não tem combo: nenhum caminho da galeria
    // oferece toque repetido nele.
    if (comboTap && gift.video) return;
    if (recipients === 0) {
      setNotice('Escolha quem vai receber o presente.');
      return;
    }
    if (locked) {
      setNotice(`Presente exclusivo: libera na Aristocracia nível ${giftLockLevel(gift)} (você está no nível ${wealthLevel}). Envie presentes para subir de nível e desbloquear — ele aparece para todo mundo, só o envio é travado.`);
      return;
    }
    if (!fromBag && crystals < total) {
      setNotice(`Cristais insuficientes: precisa de ${total.toLocaleString('pt-BR')} e você tem ${crystals.toLocaleString('pt-BR')}.`);
      return;
    }
    if (fromBag && bagQty < recipients) {
      setNotice(`Sua mochila tem ${bagQty} deste presente e você escolheu ${recipients} pessoas.`);
      return;
    }
    setSending(true);
    try {
      const ok = await onSend(gift.id, fromBag ? 1 : qty, fromBag, comboTap);
      if (ok) {
        setNotice('');
        // Gabriel (2026-12-14): presente com vídeo roda completo em
        // tela cheia limpa, SEM combo — a galeria recolhe e nada fica
        // na frente. Presente grande sem vídeo também recolhe, mas
        // mantém o combo no botão flutuante da sala.
        if (gift.video || gift.price * (fromBag ? 1 : qty) >= 499) {
          onClose();
          return;
        }
        setCombo((cur) => ({
          count: (comboTap && cur ? cur.count : 0) + (fromBag ? 1 : qty),
          endsAt: Date.now() + COMBO_WINDOW_MS,
        }));
      } else if (!comboTap) {
        setNotice('Não consegui enviar agora — nada foi debitado.');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-label="Galeria de presentes">
      {/* topo transparente: a sala continua visível; tocar fecha */}
      <button className="absolute inset-x-0 top-0 h-[42dvh] cursor-default" onClick={onClose} aria-label="Fechar galeria" />
      <div className="relative flex h-[58dvh] w-full max-w-md animate-pop-in flex-col rounded-t-[24px] bg-[#0d1220]/97 shadow-[0_-18px_50px_rgba(0,0,0,0.65)] ring-1 ring-[var(--fallou-border)] backdrop-blur">
        <div className="mx-auto mt-2 h-1.5 w-12 shrink-0 rounded-full bg-paper/25" aria-hidden="true" />
        <div className="flex shrink-0 items-center gap-2 px-4 pb-1 pt-1.5">
          <Pet size={30} />
          <h2 className="text-[17px] font-black text-paper">Presentes Fallou</h2>
          <button
            onClick={onClose}
            className="ml-auto flex h-8 w-8 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Fechar"
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        {/* Para: fotos + seleção de várias pessoas */}
        <div className="shop-scroll flex shrink-0 items-center gap-2 overflow-x-auto px-4 py-1.5">
          <span className="shrink-0 text-xs font-bold text-mist">Para</span>
          {stagePeers.length === 0 && (
            <span className="text-xs font-bold text-paper">Ninguém no palco ainda.</span>
          )}
          {stagePeers.map((p) => {
            const on = selectedIds.includes(p.peerId);
            return (
              <button
                key={p.peerId}
                onClick={() => {
                  onToggleTarget(p.peerId);
                  resetCombo();
                }}
                aria-pressed={on}
                className={`flex shrink-0 items-center gap-1.5 rounded-xl py-1 pl-1 pr-2.5 text-xs font-bold ring-1 active:scale-95 ${
                  on
                    ? 'bg-solargold/15 text-paper ring-solargold shadow-[0_0_14px_rgba(245,158,11,0.35)]'
                    : 'bg-panel text-mist ring-[var(--fallou-border)]'
                }`}
              >
                <span className={`flex h-4 w-4 items-center justify-center rounded-[5px] ${on ? 'bg-solargold text-inkdeep' : 'ring-1 ring-paper/35'}`}>
                  {on && <Icon name="check" size={11} />}
                </span>
                <AvatarBadge name={p.name} color={p.color} size={22} fontSize={10} imageUrl={p.avatarUrl} />
                <span className="max-w-[92px] truncate">{p.name}</span>
              </button>
            );
          })}
          {stagePeers.length > 1 && (
            <button
              onClick={() => {
                onSelectAllTargets();
                resetCombo();
              }}
              className="flex shrink-0 items-center gap-1 rounded-xl bg-panel px-2.5 py-1.5 text-xs font-bold text-paper ring-1 ring-[var(--fallou-border)] active:scale-95"
            >
              <Icon name="plus" size={13} /> Selecionar Todos
            </button>
          )}
        </div>

        {/* barra de nível real */}
        <div className="mx-4 flex shrink-0 items-center gap-2 rounded-xl bg-panel/80 px-2.5 py-1.5 ring-1 ring-[var(--fallou-border)]">
          <span className="shrink-0 rounded-full bg-gradient-to-r from-brand to-voicecyan px-2 py-0.5 text-[10px] font-black text-white">
            Nív. {level.level}
          </span>
          <span className="min-w-0 truncate text-[11px] font-bold text-mist">
            {level.xpInto.toLocaleString('pt-BR')} / {level.xpNeeded.toLocaleString('pt-BR')} EXP para Nív. {level.level + 1}
          </span>
          <span className="h-2 min-w-8 flex-1 overflow-hidden rounded-full bg-inkdeep">
            <span
              className="block h-full rounded-full bg-gradient-to-r from-brand via-[#a855f7] to-voicecyan transition-all"
              style={{ width: `${level.pct}%` }}
            />
          </span>
        </div>

        {/* abas */}
        <div className="shop-scroll flex shrink-0 items-center gap-4 overflow-x-auto border-b border-[var(--fallou-border)] px-4 pt-2">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setTab(t.id);
                setSelectedGift(null);
                resetCombo();
                setNotice('');
              }}
              className={`relative flex shrink-0 items-center gap-1.5 pb-2 text-[13px] font-bold active:scale-95 ${
                tab === t.id ? 'text-paper' : 'text-mist'
              }`}
            >
              {t.id === 'mochila' && <Icon name="gift" size={15} />}
              {t.label}
              {t.id === 'mochila' && bagTotal > 0 && (
                <span className="rounded-full bg-solargold px-1.5 py-px text-[10px] font-black text-inkdeep">{bagTotal}</span>
              )}
              {tab === t.id && (
                <span className="absolute inset-x-0 -bottom-px h-[3px] rounded-full bg-gradient-to-r from-solargold to-solargoldsoft" />
              )}
            </button>
          ))}
        </div>

        {/* mini prévia silenciosa: só com presente selecionado */}
        {gift && (
          <div className="relative mx-4 mt-2 flex h-[68px] shrink-0 animate-pop-in items-center overflow-hidden rounded-2xl bg-gradient-to-r from-panel via-[#1a1430] to-solargold/20 ring-1 ring-solargold/35">
            <span className="z-10 flex items-center gap-2 px-3">
              <Icon name="volumeOff" size={18} className="text-mist" />
              <span>
                <span className="block text-[13px] font-black leading-tight text-paper">Mini Prévia (Silenciosa)</span>
                <span className="block text-[11px] leading-tight text-mist">
                  {locked
                    ? `Exclusivo da Aristocracia nível ${giftLockLevel(gift)} — você está no nível ${wealthLevel}`
                    : gift.lucky
                      ? 'Manda em combo e o retorno cai de surpresa'
                      : `${gift.name} voa até quem receber`}
                </span>
              </span>
            </span>
            <span className="gift-preview-stage absolute inset-y-0 right-8 flex items-center">
              {gift.video && previewVideo ? (
                <video
                  src={previewVideo}
                  autoPlay
                  muted
                  loop
                  playsInline
                  className="h-[64px] w-[64px] rounded-xl object-cover ring-1 ring-paper/20"
                  aria-label={`Prévia silenciosa de ${gift.name}`}
                />
              ) : (
                <img
                  src={GIFT_ART[gift.id]}
                  alt={gift.name}
                  className="gift-preview-float h-[62px] w-[62px] rounded-xl object-cover"
                />
              )}
              <span className="gift-preview-sparkles" aria-hidden="true" />
            </span>
            <button
              onClick={() => {
                setSelectedGift(null);
                resetCombo();
              }}
              className="absolute right-2 top-2 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
              aria-label="Fechar prévia"
            >
              <Icon name="close" size={12} />
            </button>
          </div>
        )}

        {tab === 'sorte' && (
          <p className="mx-4 mt-2 shrink-0 rounded-xl bg-solargold/10 px-3 py-2 text-center text-[11px] font-bold leading-relaxed text-solargoldsoft ring-1 ring-solargold/30">
            Presentes Lucky: manda em combo e, de surpresa, cristais voltam para você
            com explosão de moedas e o pet comemorando. Retorno garantido, sem sorte.
          </p>
        )}

        {/* grade 4 por linha */}
        <div className="shop-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-2 pt-2">
          {shown.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center">
              <Pet size={72} />
              <p className="max-w-[260px] text-sm font-bold leading-relaxed text-mist">
                {tab === 'mochila'
                  ? 'Sua mochila está vazia. Presentes que você ganhar em eventos do app caem aqui — e enviar da mochila é de graça.'
                  : 'Nenhum presente nesta aba ainda. O pet está preparando novidades.'}
              </p>
            </div>
          ) : (
            <div className="grid auto-rows-fr grid-cols-4 items-stretch gap-2">
              {shown.map(({ def: g, bagQty: bq }) => {
                const selected = selectedGift === g.id;
                const isLocked = !fromBag && isGiftLocked(g, wealthLevel);
                return (
                  <button
                    key={g.id}
                    onClick={() => {
                      // Tocar de novo no mesmo presente desseleciona e a
                      // prévia some, voltando a visão limpa da loja.
                      setSelectedGift(selected ? null : g.id);
                      resetCombo();
                      setNotice('');
                    }}
                    aria-pressed={selected}
                    aria-label={`${g.name}, ${g.price.toLocaleString('pt-BR')} cristais${isLocked ? `, exclusivo da Aristocracia nível ${giftLockLevel(g)}` : ''}`}
                    className={`shop-card relative px-1 pb-2 pt-1.5 ring-1 active:scale-95 ${
                      selected
                        ? 'shop-card-selected ring-solargold'
                        : g.lucky
                          ? 'ring-solargold/50'
                          : 'ring-[var(--fallou-border)]'
                    }`}
                  >
                    {selected ? (
                      <span className="shop-check"><Icon name="check" size={12} /></span>
                    ) : g.badge ? (
                      <span className={`shop-badge ${badgeCls(g.badge)}`}>{g.badge}</span>
                    ) : null}
                    <img
                      src={GIFT_ART[g.id]}
                      alt={g.name}
                      loading="lazy"
                      className={`h-14 w-14 rounded-xl object-cover ${isLocked ? 'opacity-55' : ''}`}
                    />
                    <span className="shop-name mt-1 line-clamp-2 flex min-h-[29px] w-full items-start justify-center">
                      {g.name}
                    </span>
                    <span className="shop-price shop-price-crystal mt-auto pt-1">
                      {fromBag ? (
                        <>×{bq} na mochila</>
                      ) : isLocked ? (
                        <span className="flex items-center gap-1 text-[11px] font-black text-amber-300">
                          <Icon name="lock" size={11} /> Lv.{giftLockLevel(g)}+
                        </span>
                      ) : (
                        <>
                          <CurrencyIcon kind="crystal" size={16} />
                          {g.price.toLocaleString('pt-BR')}
                        </>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* aviso fora da grade rolável: dentro dela, o motivo (saldo,
            trava, mochila) nascia abaixo da dobra e ninguém via */}
        {notice && (
          <p className="mx-4 mb-2 shrink-0 rounded-xl bg-red-500/15 px-3 py-2 text-center text-xs font-bold text-red-200 ring-1 ring-red-400/30">
            {notice}
          </p>
        )}

        {/* rodapé: saldo + Recarregar + quantidade + Combo/Enviar */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[var(--fallou-border)] px-4 py-2.5">
          <span className="shop-balance">
            <CurrencyIcon kind="crystal" size={20} />
            {crystals.toLocaleString('pt-BR')}
            <span className="text-[11px] font-semibold text-faint">Cristais</span>
          </span>
          <button onClick={onRecharge} className="flex items-center gap-0.5 text-sm font-bold text-solargoldsoft active:scale-95">
            Recarregar <Icon name="chevronLeft" size={14} className="rotate-180" />
          </button>
          {!fromBag && (
            <span className="ml-auto flex items-center gap-0.5 rounded-xl bg-inkdeep/80 p-0.5 ring-1 ring-[var(--fallou-border)]">
              {QUANTITIES.map((q) => (
                <button
                  key={q}
                  onClick={() => {
                    setQty(q);
                    resetCombo();
                  }}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-black active:scale-95 ${
                    qty === q ? 'bg-gradient-to-r from-brand to-branddeep text-white' : 'text-mist'
                  }`}
                >
                  x{q}
                </button>
              ))}
            </span>
          )}
          {combo && gift && !gift.video ? (
            <button
              onClick={() => void doSend(true)}
              disabled={sending}
              className="gift-combo-btn relative flex items-center gap-1.5 overflow-hidden rounded-2xl px-4 py-2.5 text-sm font-black text-solargoldsoft ring-1 ring-solargold/70 active:scale-95 disabled:opacity-60"
              style={{
                background: `conic-gradient(rgba(245,158,11,0.35) ${(comboLeft / COMBO_WINDOW_MS) * 360}deg, rgba(245,158,11,0.08) 0deg)`,
              }}
              aria-label={`Combo, já foram ${combo.count}`}
            >
              <Icon name="gift" size={16} />
              Combo x{combo.count}
            </button>
          ) : (
            <button
              onClick={() => void doSend(false)}
              // Desabilitado só sem seleção (ou enviando): com presente
              // selecionado, tocar explica o motivo no aviso (saldo,
              // trava de nível, mochila, ninguém escolhido) em vez de
              // um botão cinza mudo no celular.
              disabled={!gift || sending}
              className={`rounded-2xl bg-gradient-to-r from-brand via-[#a855f7] to-solargold px-6 py-2.5 text-[15px] font-black text-white shadow-[0_8px_22px_rgba(168,85,247,0.45)] active:scale-95 disabled:opacity-40 ${canSend ? '' : 'opacity-70'}`}
            >
              {sending ? 'Enviando…' : 'Enviar'}
            </button>
          )}
          {gift && !fromBag && recipients > 0 && (
            <span className="w-full text-center text-[11px] font-bold text-faint">
              Total: {total.toLocaleString('pt-BR')} cristais
              {recipients > 1 ? ` para ${recipients} pessoas` : ''}
              {qty > 1 ? ` (${qty}× ${gift.name})` : ''}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useEffect, useMemo, useState } from 'react';
import {
  GIFT_CATALOG,
  giftLockLevel,
  isGiftLocked,
  loadGiftBag,
  loadGiftSendCounts,
  sortByPopularity,
  visibleGiftBadge,
} from '../lib/gifts';
import { GIFT_ART } from '../assets/giftArt';
import { loadGiftVideo } from '../lib/giftVideo';
import { loadWallet } from '../lib/social';
import { levelFromXp } from '../lib/level';
import type { GiftDef } from '../lib/types';
import { AvatarBadge, GiftIcon, Icon } from './icons';
import Pet from './Pet';
import CurrencyIcon from './CurrencyIcon';
import {
  GIFT_SEND_SLOW_NOTICE,
  checkGiftRecipients,
  giftSendFailureNotice,
  normalizeGiftSendOutcome,
  type GiftSendOutcome,
} from '../lib/giftGuard';

/**
 * Galeria de presentes Fallou (design aprovado do Gemini, 2026-12-14):
 * abre na metade de baixo com a sala visível em cima, seletor "Para" com
 * fotos e seleção de várias pessoas, barra de nível real, abas Popular
 * (todos, mais mandados primeiro)/Exclusivo (só exclusivos)/Sorte/
 * Interação/VIP/Fã-Clube/Mochila, mini prévia silenciosa, grade de
 * 4 por linha com a foto bonita de cada presente, rodapé com saldo,
 * Recarregar, quantidade x1/x10/x100 e Enviar. Ao enviar, a loja
 * FECHA sozinha sempre (Gabriel, 2026-12-15): presente sem vídeo
 * deixa o botão flutuante de combo na sala para mandar vários;
 * presente com vídeo fecha e roda completo em tela cheia limpa, sem
 * combo. Combo só em presente SEM vídeo (Gabriel, 2026-12-14).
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
  /**
   * Devolve o resultado do envio: ok, ou falha definitiva, ou
   * incerto (débito pode ter acontecido sem confirmação). Boolean
   * antigo continua aceito (true = enviou, false = recusou).
   */
  onSend: (giftId: string, qty: number, fromBag: boolean, comboTap: boolean) => Promise<GiftSendOutcome>;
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

function badgeCls(badge: string): string {
  if (badge === 'Novo') return 'bg-emerald-500 text-white';
  if (badge === 'VIP') return 'bg-solargold text-inkdeep';
  if (badge === 'Casal') return 'bg-pink-500 text-white';
  if (badge === 'Lucky') return 'bg-voicecyan text-inkdeep';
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
  // Enviando: voltar veta, igual ao X desabilitado durante o envio.
  useBackClose(true, () => (sending ? false : onClose()), BACK_PRIORITY.sheet, 'loja-presentes');
  const [previewVideo, setPreviewVideo] = useState('');
  const [failedArt, setFailedArt] = useState<ReadonlySet<string>>(new Set());
  const markArtFailed = (id: string) =>
    setFailedArt((cur) => (cur.has(id) ? cur : new Set(cur).add(id)));

  const bag = loadGiftBag(myUid);
  const bagTotal = bag.reduce((a, b) => a + b.qty, 0);
  const level = levelFromXp(xp);
  const wealthLevel = levelFromXp(loadWallet().totalGiftSpent).level;
  const fromBag = tab === 'mochila';
  const gift = GIFT_CATALOG.find((g) => g.id === selectedGift) ?? null;
  const bagQty = gift ? (bag.find((b) => b.giftId === gift.id)?.qty ?? 0) : 0;
  // Quem saiu da sala com a loja aberta não recebe nem é cobrado:
  // seleção com ausente barra o envio antes de qualquer débito.
  const recipientCheck = checkGiftRecipients(selectedIds, stagePeers.map((p) => p.peerId));
  const recipients = recipientCheck.presentIds.length;
  const locked = !!gift && !fromBag && isGiftLocked(gift, wealthLevel);
  const total = gift && !fromBag ? gift.price * qty * Math.max(1, recipients) : 0;
  const canSend =
    !!gift && recipientCheck.ok && !locked && !sending &&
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
    void load
      .then((src) => {
        if (alive) setPreviewVideo(src);
      })
      .catch(() => {
        // Sem prévia em vídeo, fica a arte do presente — nunca um
        // quadrado preto na loja.
        if (alive) setPreviewVideo('');
      });
    return () => {
      alive = false;
    };
  }, [gift?.id, gift?.video]);

  const doSend = async () => {
    if (!gift || sending) return;
    if (recipientCheck.missingIds.length > 0) {
      setNotice('Alguém selecionado saiu da sala — nada foi debitado. Confira quem vai receber e tente de novo.');
      return;
    }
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
    // Timeout NÃO abandona o envio: a trava continua até o servidor
    // responder, com aviso honesto. Antes, aos 15s a loja dizia
    // "nada foi debitado" e liberava reenvio enquanto o primeiro
    // envio ainda podia debitar depois (A10).
    const slowTimer = window.setTimeout(() => setNotice(GIFT_SEND_SLOW_NOTICE), 15000);
    try {
      const outcome = normalizeGiftSendOutcome(
        await onSend(gift.id, fromBag ? 1 : qty, fromBag, false),
      );
      const ok = outcome.ok;
      if (ok) {
        setNotice('');
        // Gabriel (2026-12-15): enviou, a loja FECHA sozinha — sempre,
        // qualquer presente. Sem vídeo, o combo continua no botão
        // flutuante da sala (RoomView); com vídeo, o vídeo roda
        // completo em tela cheia limpa, sem combo e sem nada na
        // frente. Antes só presente grande/vídeo recolhia e o resto
        // só fechava tocando fora.
        onClose();
      } else {
        setNotice(giftSendFailureNotice(outcome.uncertain, outcome.message));
      }
    } catch {
      setNotice(giftSendFailureNotice(true));
    } finally {
      window.clearTimeout(slowTimer);
      setSending(false);
    }
  };

  return (
    // Item 43: z-[66] fica acima da entrada em vídeo (z-[65]) e abaixo
    // do presente grande limpo (z-[70]) — a loja nunca cobre o vídeo
    // de presente grande, que continua só com o balão no topo.
    <div className="fixed inset-0 z-[66] flex items-end justify-center" role="dialog" aria-label="Galeria de presentes">
      {/* topo transparente: a sala continua visível; tocar fecha */}
      <button className="absolute inset-x-0 top-0 h-[42dvh] cursor-default" onClick={() => { if (!sending) onClose(); }} aria-label="Fechar galeria" />
      <div className="relative flex h-[58dvh] w-full max-w-md animate-pop-in flex-col rounded-t-[24px] bg-[#0d1220] shadow-[0_-10px_28px_rgba(0,0,0,0.5)] ring-1 ring-[var(--fallou-border)]">
        <div className="mx-auto mt-2 h-1.5 w-12 shrink-0 rounded-full bg-paper/25" aria-hidden="true" />
        <div className="flex shrink-0 items-center gap-2 px-4 pb-1 pt-1.5">
          <Pet size={30} />
          <h2 className="text-[17px] font-semibold text-paper">Presentes Fallou</h2>
          <button
            onClick={() => { if (!sending) onClose(); }}
            disabled={sending}
            className="ml-auto flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90 disabled:opacity-40"
            aria-label="Fechar"
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        {/* Para: fotos + seleção de várias pessoas */}
        <div className="shop-scroll flex shrink-0 items-center gap-2 overflow-x-auto px-4 py-1.5">
          <span className="shrink-0 text-xs font-semibold text-mist">Para</span>
          {stagePeers.length === 0 && (
            <span className="text-xs font-medium text-paper">Ninguém mais na sala ainda.</span>
          )}
          {stagePeers.map((p) => {
            const on = selectedIds.includes(p.peerId);
            return (
              <button
                key={p.peerId}
                onClick={() => {
                  onToggleTarget(p.peerId);
                }}
                aria-pressed={on}
                className={`flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl py-1 pl-1 pr-2.5 text-xs font-medium ring-1 active:scale-95 ${
                  on
                    ? 'bg-solargold/15 text-paper ring-solargold'
                    : 'bg-panel text-mist ring-[var(--fallou-border)]'
                }`}
              >
                <span className={`flex h-4 w-4 items-center justify-center rounded ${on ? 'bg-solargold text-inkdeep' : 'ring-1 ring-paper/35'}`}>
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
              }}
              className="flex min-h-11 shrink-0 items-center gap-1 rounded-xl bg-panel px-3 py-1.5 text-xs font-medium text-paper ring-1 ring-[var(--fallou-border)] active:scale-95"
            >
              <Icon name="plus" size={13} /> Selecionar Todos
            </button>
          )}
        </div>

        {/* barra de nível real */}
        <div className="mx-4 flex shrink-0 items-center gap-2 rounded-xl bg-panel/80 px-2.5 py-1.5 ring-1 ring-[var(--fallou-border)]">
          <span className="shrink-0 rounded-full bg-brand px-2 py-0.5 text-[11px] font-bold text-white">
            Nív. {level.level}
          </span>
          <span className="min-w-0 truncate text-[11px] font-semibold text-mist">
            {level.xpInto.toLocaleString('pt-BR')} / {level.xpNeeded.toLocaleString('pt-BR')} EXP para Nív. {level.level + 1}
          </span>
          <span className="h-2 min-w-8 flex-1 overflow-hidden rounded-full bg-inkdeep">
            <span
              className="block h-full rounded-full bg-brand transition-[background-color,border-color,color,opacity,transform]"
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
                setNotice('');
              }}
              className={`relative flex min-h-11 shrink-0 items-center gap-1.5 pb-2 text-[13px] font-medium active:scale-95 ${
                tab === t.id ? 'text-paper' : 'text-mist'
              }`}
            >
              {t.id === 'mochila' && <Icon name="gift" size={15} />}
              {t.label}
              {t.id === 'mochila' && bagTotal > 0 && (
                <span className="rounded-full bg-solargold px-1.5 py-px text-[11px] font-bold text-inkdeep">{bagTotal}</span>
              )}
              {tab === t.id && (
                <span className="absolute inset-x-0 -bottom-px h-[3px] rounded-full bg-solargold" />
              )}
            </button>
          ))}
        </div>

        {/* mini prévia silenciosa: só com presente selecionado */}
        {gift && (
          <div className="relative mx-4 mt-2 flex h-[68px] shrink-0 animate-pop-in items-center overflow-hidden rounded-2xl bg-panel ring-1 ring-solargold/35">
            <span className="z-10 flex items-center gap-2 px-3">
              <Icon name="volumeOff" size={18} className="text-mist" />
              <span>
                <span className="block text-[13px] font-semibold leading-tight text-paper">Mini Prévia (Silenciosa)</span>
                <span className="block text-[11px] leading-tight text-mist">
                  {locked
                    ? `Exclusivo da Aristocracia nível ${giftLockLevel(gift)} — você está no nível ${wealthLevel}`
                    : gift.lucky
                      ? 'Manda em combo e o retorno cai de surpresa'
                      : `${gift.name} voa até quem receber`}
                </span>
              </span>
            </span>
            <span className="gift-preview-stage absolute inset-y-0 right-14 flex items-center">
              {gift.video && previewVideo ? (
                <video
                  src={previewVideo}
                  poster={GIFT_ART[gift.id]}
                  autoPlay
                  muted
                  loop
                  playsInline
                  onError={() => setPreviewVideo('')}
                  className="h-[64px] w-[64px] rounded-xl object-cover ring-1 ring-paper/20"
                  aria-label={`Prévia silenciosa de ${gift.name}`}
                />
              ) : GIFT_ART[gift.id] && !failedArt.has(gift.id) ? (
                <img
                  src={GIFT_ART[gift.id]}
                  alt={gift.name}
                  onError={() => markArtFailed(gift.id)}
                  className="gift-preview-float h-[60px] w-[60px] rounded-xl object-cover"
                />
              ) : (
                <span className="gift-preview-float flex h-[60px] w-[60px] items-center justify-center rounded-xl bg-panel2">
                  <GiftIcon icon={gift.icon} color={gift.color} size={44} />
                </span>
              )}
              <span className="gift-preview-sparkles" aria-hidden="true" />
            </span>
            <button
              onClick={() => {
                setSelectedGift(null);
              }}
              className="absolute right-1 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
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
              <p className="max-w-[260px] text-sm font-medium leading-relaxed text-mist">
                {tab === 'mochila'
                  ? 'Sua mochila está vazia por enquanto — nenhum evento está entregando presentes nela agora. Quando houver, enviar da mochila é de graça.'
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
                    {selected && (
                      <span className="shop-check"><Icon name="check" size={12} /></span>
                    )}
                    {visibleGiftBadge(g) && (
                      <span className={`shop-badge ${badgeCls(visibleGiftBadge(g) ?? '')}`}>{visibleGiftBadge(g)}</span>
                    )}
                    {GIFT_ART[g.id] && !failedArt.has(g.id) ? (
                      <img
                        src={GIFT_ART[g.id]}
                        alt={g.name}
                        loading="lazy"
                        onError={() => markArtFailed(g.id)}
                        className={`h-14 w-14 rounded-xl object-cover ${isLocked ? 'opacity-55' : ''}`}
                      />
                    ) : (
                      <span className={`flex h-14 w-14 items-center justify-center rounded-xl bg-panel2 ${isLocked ? 'opacity-55' : ''}`}>
                        <GiftIcon icon={g.icon} color={g.color} size={40} />
                      </span>
                    )}
                    <span className="shop-name mt-1 line-clamp-2 flex min-h-[28px] w-full items-start justify-center">
                      {g.name}
                    </span>
                    <span className="shop-price shop-price-crystal mt-auto pt-1">
                      {fromBag ? (
                        <>×{bq} na mochila</>
                      ) : isLocked ? (
                        <span className="flex items-center gap-1 text-[11px] font-semibold text-amber-300">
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
        {!notice && recipientCheck.missingIds.length > 0 && (
          <p className="mx-4 mb-2 shrink-0 rounded-xl bg-red-500/15 px-3 py-2 text-center text-xs font-medium text-red-200 ring-1 ring-red-400/30" role="alert">
            Alguém selecionado saiu da sala. Confira quem vai receber antes de enviar — nada foi debitado.
          </p>
        )}
        {notice && (
          <p className="mx-4 mb-2 shrink-0 rounded-xl bg-red-500/15 px-3 py-2 text-center text-xs font-medium text-red-200 ring-1 ring-red-400/30">
            {notice}
          </p>
        )}

        {/* rodapé: saldo + Recarregar + quantidade + Enviar (combo fica no botão flutuante da sala) */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[var(--fallou-border)] px-4 py-2.5">
          <span className="shop-balance">
            <CurrencyIcon kind="crystal" size={20} />
            {crystals.toLocaleString('pt-BR')}
            <span className="text-[11px] font-semibold text-faint">Cristais</span>
          </span>
          <button onClick={onRecharge} className="flex min-h-11 items-center gap-0.5 px-1 text-sm font-medium text-solargoldsoft active:scale-95">
            Recarregar <Icon name="chevronLeft" size={14} className="rotate-180" />
          </button>
          {!fromBag && (
            <span className="ml-auto flex items-center gap-0.5 rounded-xl bg-inkdeep/80 p-0.5 ring-1 ring-[var(--fallou-border)]">
              {QUANTITIES.map((q) => (
                <button
                  key={q}
                  onClick={() => {
                    setQty(q);
                  }}
                  className={`flex min-h-11 min-w-11 items-center justify-center rounded-lg px-2.5 py-1.5 text-xs font-bold active:scale-95 ${
                    qty === q ? 'bg-brand text-white' : 'text-mist'
                  }`}
                >
                  x{q}
                </button>
              ))}
            </span>
          )}
          <button
            onClick={() => void doSend()}
            // Desabilitado só sem seleção (ou enviando): com presente
            // selecionado, tocar explica o motivo no aviso (saldo,
            // trava de nível, mochila, ninguém escolhido) em vez de
            // um botão cinza mudo no celular.
            disabled={!gift || sending}
            className={`min-h-11 rounded-2xl bg-brand px-6 py-2.5 text-[15px] font-semibold text-white active:scale-95 disabled:opacity-40 ${canSend ? '' : 'opacity-70'}`}
          >
            {sending ? 'Enviando…' : 'Enviar'}
          </button>
          {gift && (
            <span className="w-full text-center text-xs font-semibold text-mist" role="status">
              {fromBag
                ? recipients > 0
                  ? `Da mochila: sem custo — usa 1 ${gift.name} para cada uma das ${recipients} ${recipients === 1 ? 'pessoa' : 'pessoas'}.`
                  : `Da mochila: sem custo — escolha quem recebe.`
                : recipients > 0
                  ? `Total antes de enviar: ${gift.price.toLocaleString('pt-BR')} × ${qty} × ${recipients} ${recipients === 1 ? 'pessoa' : 'pessoas'} = ${total.toLocaleString('pt-BR')} cristais.`
                  : `${gift.price.toLocaleString('pt-BR')} cristais cada — escolha quem recebe para ver o total.`}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

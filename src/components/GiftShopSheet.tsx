import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useEffect, useMemo, useState } from 'react';
import {
  GIFT_CATALOG,
  giftLockLevel,
  isGiftLocked,
  loadGiftSendCounts,
  sortByPopularity,
  visibleGiftBadge,
} from '../lib/gifts';
import { GIFT_ART } from '../assets/giftArt';
import { loadGiftVideo, preloadGiftVideos } from '../lib/giftVideo';
import { giftScenePlan } from '../lib/giftScene';
import { GiftAnimation } from './GiftAnimation';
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
import './gift-refinado.css';

/**
 * Galeria de presentes Fallou (Refinado A, 2026-12-17, local):
 * folha alta com a sala visível em cima, destinatários nas cadeiras
 * (foto + nome, seleção de várias pessoas), barra de nível real, abas
 * Popular (todos, mais mandados primeiro)/Exclusivo/Sorte/Interação/
 * VIP/Fã-Clube, prévia fiel em miniatura ao selecionar (a cena de
 * verdade em tamanho pequeno: vídeo mudo ou cena animada, nunca
 * arte parada fingindo o efeito; nome, descrição honesta da faixa
 * e preço) antes da
 * grade de 3 por linha, rodapé com saldo,
 * Recarregar, quantidade x1/x10/x100 e Enviar. Ao enviar, a loja
 * FECHA sozinha sempre (Gabriel, 2026-12-15): presente sem vídeo
 * deixa o botão flutuante de combo na sala para mandar vários;
 * presente com vídeo fecha e roda completo em tela cheia limpa, sem
 * combo. Combo só em presente SEM vídeo (Gabriel, 2026-12-14).
 *
 * Sem aba Mochila (frente presentes, 2026-12-26): a bolsa de
 * presentes era fantasma — ninguém ganha presente nela e a bolsa
 * local editada enviaria sem débito no servidor. A aba saiu e o
 * envio de bolsa é bloqueado na porta única (RoomView, fail-closed)
 * até existir bolsa de verdade no servidor.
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

type TabId = 'popular' | 'exclusivo' | 'sorte' | 'interacao' | 'vip' | 'fa-clube';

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
];

const QUANTITIES = [1, 10, 100];

function badgeCls(badge: string): string {
  // Acentos violeta/ciano do app (Refinado A): sem dourado/laranja.
  if (badge === 'Novo') return 'bg-voicecyan text-inkdeep';
  if (badge === 'VIP') return 'bg-brand text-white';
  if (badge === 'Casal') return 'bg-violet-400 text-inkdeep';
  if (badge === 'Lucky') return 'bg-cyan-300 text-inkdeep';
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

  const level = levelFromXp(xp);
  const wealthLevel = levelFromXp(loadWallet().totalGiftSpent).level;
  const gift = GIFT_CATALOG.find((g) => g.id === selectedGift) ?? null;
  // Quem saiu da sala com a loja aberta não recebe nem é cobrado:
  // seleção com ausente barra o envio antes de qualquer débito.
  const recipientCheck = checkGiftRecipients(selectedIds, stagePeers.map((p) => p.peerId));
  const recipients = recipientCheck.presentIds.length;
  const locked = !!gift && isGiftLocked(gift, wealthLevel);
  const total = gift ? gift.price * qty * Math.max(1, recipients) : 0;
  const canSend =
    !!gift && recipientCheck.ok && !locked && !sending && crystals >= total;
  const recipientNames = stagePeers
    .filter((p) => selectedIds.includes(p.peerId))
    .map((p) => p.name);
  const destLabel =
    recipientNames.length === 0
      ? 'quem você escolher'
      : recipientNames.length === 1
        ? recipientNames[0]
        : `${recipientNames[0]} e mais ${recipientNames.length - 1}`;
  // Descrição fiel da prévia: o que acontece na sala ao enviar,
  // pela escada cena x preço (quantidade conta: x10 de presente
  // barato sobe de faixa). Sem selo de vídeo, sem raridade.
  const previewPlan = gift
    ? giftScenePlan({ price: gift.price, qty, video: gift.video })
    : null;
  const previewDesc = !gift || !previewPlan
    ? ''
    : locked
      ? `Exclusivo da Aristocracia nível ${giftLockLevel(gift)} — você está no nível ${wealthLevel}. Envie presentes para subir e desbloquear.`
      : gift.lucky
        ? `Voa até ${destLabel} e, no combo, o retorno cai de surpresa para você.`
        : previewPlan.fullscreenVideo
          ? `Voa até ${destLabel} e abre em tela cheia na sala, com o som original completo.`
          : previewPlan.miniVideo
            ? `Voa até ${destLabel} e abre numa mini-cena na sala, sem tomar a tela — som curto na chegada.`
            : previewPlan.tier === 'topo'
              ? `Voa até ${destLabel} e toma a tela cheia da sala com a cena completa, a mais longa.`
              : previewPlan.tier === 'grande'
                ? `Voa até ${destLabel} e abre a cena em tela cheia na sala.`
                : previewPlan.tier === 'palco'
                  ? `Voa até ${destLabel} e abre a cena num cartão no centro da sala.`
                  : `Voa de você até ${destLabel} com luz e impacto na cadeira.`;

  const shown = useMemo(() => {
    const def = TABS.find((t) => t.id === tab);
    const inTab = GIFT_CATALOG.filter((g) => def?.match(g));
    const ordered =
      tab === 'popular'
        ? sortByPopularity(inTab, loadGiftSendCounts(myUid))
        : inTab.sort((a, b) => a.price - b.price);
    return ordered.map((g) => ({ def: g }));
    // crystals entra nas dependências: mandar um presente muda o saldo
    // e a Popular reordena na hora (mais mandados primeiro), sem
    // precisar fechar e reabrir a galeria.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, myUid, crystals]);

  // Pré-download ao abrir o painel: os vídeos aquecem em segundo
  // plano (escalonado, fora do toque) para a cena paga abrir
  // tocando, sem esperar download depois do envio.
  useEffect(() => preloadGiftVideos(), []);

  // Prévia grande abre empurrando a grade: mantém o cartão selecionado
  // visível (rolagem mínima dentro da grade, sem mexer na sala).
  useEffect(() => {
    if (!selectedGift) return;
    const t = window.setTimeout(() => {
      document
        .querySelector(`[data-gift-card="${selectedGift}"]`)
        ?.scrollIntoView({ block: 'nearest' });
    }, 60);
    return () => window.clearTimeout(t);
  }, [selectedGift]);

  // Prévia grande: vídeo mudo em loop nos premium.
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
    if (crystals < total) {
      setNotice(`Cristais insuficientes: precisa de ${total.toLocaleString('pt-BR')} e você tem ${crystals.toLocaleString('pt-BR')}.`);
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
        await onSend(gift.id, qty, false, false),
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
      <button className="absolute inset-x-0 top-0 h-[14dvh] cursor-default" onClick={() => { if (!sending) onClose(); }} aria-label="Fechar galeria" />
      <div className="gift-sheet-bg relative flex h-[86dvh] w-full max-w-md animate-pop-in flex-col rounded-t-[24px] shadow-[0_-10px_28px_rgba(0,0,0,0.5)] ring-1 ring-brand/30">
        <div className="mx-auto mt-2 h-1.5 w-12 shrink-0 rounded-full bg-paper/25" aria-hidden="true" />
        <div className="flex shrink-0 items-center gap-2 px-4 pb-1 pt-1.5">
          <Pet size={30} />
          <span className="min-w-0">
            <h2 className="text-[17px] font-semibold leading-tight text-paper">Presentes Fallou</h2>
            <span className="block truncate text-[11px] font-medium text-mist">Popular primeiro · mais mandados na frente</span>
          </span>
          <button
            onClick={() => { if (!sending) onClose(); }}
            disabled={sending}
            className="ml-auto flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90 disabled:opacity-40"
            aria-label="Fechar"
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        {/* Para quem? Destinatários nas cadeiras: foto grande, nome e
            "recebendo" em ciano em quem está selecionado (Refinado A). */}
        <div className="shrink-0 px-4 pt-1.5">
          <p className="text-xs font-bold text-paper">Para quem?</p>
          <div className="shop-scroll flex items-start gap-2 overflow-x-auto pb-1 pt-1.5">
            {stagePeers.length === 0 && (
              <span className="py-3 text-xs font-medium text-paper">Ninguém mais na sala ainda.</span>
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
                  aria-label={`${p.name}${on ? ', recebendo' : ''}`}
                  className="flex w-16 shrink-0 flex-col items-center gap-0.5 active:scale-95"
                >
                  <span className={`relative rounded-full p-[2.5px] ${on ? 'ring-2 ring-voicecyan' : 'ring-1 ring-paper/15'}`}>
                    <AvatarBadge name={p.name} color={p.color} size={42} fontSize={16} imageUrl={p.avatarUrl} />
                    {on && (
                      <span className="absolute -bottom-0.5 -right-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-voicecyan text-inkdeep ring-2 ring-[#0d1220]">
                        <Icon name="check" size={11} />
                      </span>
                    )}
                  </span>
                  <span className={`w-full truncate text-center text-xs ${on ? 'font-bold text-paper' : 'font-medium text-mist'}`}>{p.name}</span>
                  <span className={`text-[10px] font-bold leading-none ${on ? 'text-cyan-300' : 'text-transparent'}`}>recebendo</span>
                </button>
              );
            })}
            {stagePeers.length > 1 && (
              <button
                onClick={() => {
                  onSelectAllTargets();
                }}
                className="flex w-16 shrink-0 flex-col items-center gap-0.5 active:scale-95"
                aria-label="Selecionar todos"
              >
                <span className="flex h-[47px] w-[47px] items-center justify-center rounded-full bg-panel text-paper ring-1 ring-dashed ring-brand/60">
                  <Icon name="plus" size={18} />
                </span>
                <span className="w-full truncate text-center text-xs font-medium text-mist">Todos</span>
                <span className="text-[10px] font-bold leading-none text-transparent">recebendo</span>
              </button>
            )}
          </div>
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
              className="block h-full rounded-full bg-gradient-to-r from-brand to-voicecyan transition-[background-color,border-color,color,opacity,transform]"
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
              {t.label}
              {tab === t.id && (
                <span className="absolute inset-x-0 -bottom-px h-[3px] rounded-full bg-gradient-to-r from-brand to-voicecyan" />
              )}
            </button>
          ))}
        </div>

        {/* Prévia GRANDE fiel ao selecionar, antes da grade (Refinado A):
            arte sem quadrado sobre pedestal com luz, nome, descrição do
            que acontece na sala e preço. Vídeo toca mudo em loop aqui;
            o som é só no envio, em tela cheia limpa. */}
        {gift && (
          <div className="gift-preview-card relative mx-4 mt-2 grid shrink-0 animate-pop-in grid-cols-[116px_minmax(0,1fr)] items-center gap-2 overflow-hidden rounded-[20px] py-2 pl-1 pr-3">
            <span className="gift-pedestal h-[116px] w-[116px]">
              {gift.video && previewVideo ? (
                // Vídeo em miniatura muda, na forma da faixa: topo
                // preenche o quadro (tela cheia na sala); barato
                // fica em cartão menor (mini-cena na sala). O som
                // nunca toca na prévia.
                <video
                  src={previewVideo}
                  poster={GIFT_ART[gift.id]}
                  autoPlay
                  muted
                  loop
                  playsInline
                  onError={() => setPreviewVideo('')}
                  className={
                    previewPlan?.fullscreenVideo
                      ? 'h-[110px] w-[110px] rounded-2xl object-cover'
                      : 'h-[82px] w-[104px] rounded-2xl object-cover ring-1 ring-white/20'
                  }
                  aria-label={`Prévia silenciosa de ${gift.name}`}
                />
              ) : !gift.video ? (
                // Sem vídeo: a cena animada de verdade em miniatura
                // (partículas/órbita/arte do GiftAnimation), não arte
                // parada fingindo o efeito da sala.
                <span className="relative block h-[110px] w-[110px] overflow-hidden rounded-2xl">
                  <GiftAnimation giftId={gift.id} preview />
                </span>
              ) : GIFT_ART[gift.id] && !failedArt.has(gift.id) ? (
                <img
                  src={GIFT_ART[gift.id]}
                  alt={gift.name}
                  onError={() => markArtFailed(gift.id)}
                  className="gift-art-dissolve gift-art-float h-[108px] w-[108px] object-contain"
                />
              ) : (
                <span className="gift-art-float flex h-[108px] w-[108px] items-center justify-center">
                  <GiftIcon icon={gift.icon} color={gift.color} size={84} />
                </span>
              )}
            </span>
            <span className="min-w-0 py-1">
              <span className="block truncate pr-8 text-xl font-bold leading-tight text-paper">{gift.name}</span>
              <span className="mt-1 line-clamp-3 block text-[12.5px] font-medium leading-snug text-mist">
                {previewDesc}
              </span>
              <span className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[15px] font-bold text-paper">
                <CurrencyIcon kind="crystal" size={20} />
                {gift.price.toLocaleString('pt-BR')}
                <span className="text-xs font-semibold text-mist">cristais</span>
              </span>
              {!gift.video && !locked && (
                <span className="mt-1 block text-[11px] font-semibold leading-snug text-cyan-300">
                  Combo fica na sala após enviar.
                </span>
              )}
            </span>
            <button
              onClick={() => {
                setSelectedGift(null);
              }}
              className="absolute right-1 top-1 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
              aria-label="Fechar prévia"
            >
              <Icon name="close" size={12} />
            </button>
          </div>
        )}

        {tab === 'sorte' && (
          <p className="mx-4 mt-2 shrink-0 rounded-xl bg-brand/15 px-3 py-2 text-center text-[11px] font-bold leading-relaxed text-violet-200 ring-1 ring-brand/40">
            Presentes Lucky: manda em combo e, de surpresa, cristais voltam para você
            com explosão de moedas e o pet comemorando. Retorno garantido, sem sorte.
          </p>
        )}

        {/* grade 3 por linha: arte grande sem quadrado sobre pedestal */}
        <div className="shop-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-2 pt-2">
          {shown.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center">
              <Pet size={72} />
              <p className="max-w-[260px] text-sm font-medium leading-relaxed text-mist">
                Nenhum presente nesta aba ainda. O pet está preparando novidades.
              </p>
            </div>
          ) : (
            <div className="grid auto-rows-fr grid-cols-3 items-stretch gap-2.5">
              {shown.map(({ def: g }) => {
                const selected = selectedGift === g.id;
                const isLocked = isGiftLocked(g, wealthLevel);
                return (
                  <button
                    key={g.id}
                    data-gift-card={g.id}
                    onClick={() => {
                      // Tocar de novo no mesmo presente desseleciona e a
                      // prévia some, voltando a visão limpa da loja.
                      setSelectedGift(selected ? null : g.id);
                      setNotice('');
                    }}
                    aria-pressed={selected}
                    aria-label={`${g.name}, ${g.price.toLocaleString('pt-BR')} cristais${isLocked ? `, exclusivo da Aristocracia nível ${giftLockLevel(g)}` : ''}`}
                    className={`shop-card gift-shop-card relative px-1 pb-2 pt-1 ring-1 active:scale-95 ${
                      selected
                        ? 'gift-shop-card-selected ring-brand'
                        : g.lucky
                          ? 'ring-voicecyan/50'
                          : 'ring-[var(--fallou-border)]'
                    }`}
                  >
                    {selected && (
                      <span className="gift-shop-check"><Icon name="check" size={12} /></span>
                    )}
                    {visibleGiftBadge(g) && (
                      <span className={`shop-badge ${badgeCls(visibleGiftBadge(g) ?? '')}`}>{visibleGiftBadge(g)}</span>
                    )}
                    <span className="gift-pedestal h-[84px] w-full">
                      {GIFT_ART[g.id] && !failedArt.has(g.id) ? (
                        <img
                          src={GIFT_ART[g.id]}
                          alt={g.name}
                          loading="lazy"
                          onError={() => markArtFailed(g.id)}
                          className={`gift-art-dissolve h-[80px] w-[80px] object-contain ${isLocked ? 'opacity-55' : ''}`}
                        />
                      ) : (
                        <span className={`flex h-[80px] w-[80px] items-center justify-center ${isLocked ? 'opacity-55' : ''}`}>
                          <GiftIcon icon={g.icon} color={g.color} size={56} />
                        </span>
                      )}
                    </span>
                    <span className="shop-name mt-1 line-clamp-2 flex min-h-[28px] w-full items-start justify-center">
                      {g.name}
                    </span>
                    <span className="shop-price shop-price-crystal mt-auto pt-1">
                      {isLocked ? (
                        <span className="flex items-center gap-1 text-[11px] font-semibold text-cyan-300">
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
            trava) nascia abaixo da dobra e ninguém via */}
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
          <button onClick={onRecharge} className="flex min-h-11 items-center gap-0.5 rounded-full bg-brand px-3.5 text-sm font-bold text-white active:scale-95">
            Recarregar <Icon name="chevronLeft" size={14} className="rotate-180" />
          </button>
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
          <button
            onClick={() => void doSend()}
            // Desabilitado só sem seleção (ou enviando): com presente
            // selecionado, tocar explica o motivo no aviso (saldo,
            // trava de nível, ninguém escolhido) em vez de
            // um botão cinza mudo no celular.
            disabled={!gift || sending}
            className={`min-h-11 flex-1 rounded-full bg-gradient-to-r from-branddeep to-brand px-6 py-2.5 text-[15px] font-bold text-white shadow-[0_8px_22px_rgba(139,92,246,0.45)] active:scale-95 disabled:opacity-40 sm:flex-none ${canSend ? '' : 'opacity-70'}`}
          >
            {sending ? 'Enviando…' : 'Enviar'}
          </button>
          {gift && (
            <span className="w-full text-center text-xs font-semibold text-mist" role="status">
              {recipients > 0
                  ? `Total antes de enviar: ${gift.price.toLocaleString('pt-BR')} × ${qty} × ${recipients} ${recipients === 1 ? 'pessoa' : 'pessoas'} = ${total.toLocaleString('pt-BR')} cristais.`
                  : `${gift.price.toLocaleString('pt-BR')} cristais cada — escolha quem recebe para ver o total.`}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

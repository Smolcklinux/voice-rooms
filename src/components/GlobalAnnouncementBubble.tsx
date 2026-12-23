import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ANNOUNCEMENT_KIND_LABEL,
  announcementSignature,
  dismissAnnouncement,
  fetchActiveAnnouncements,
  isOfficialAnnouncementSignature,
  loadDismissedAnnouncements,
  subscribeAnnouncementPings,
  type GlobalAnnouncement,
} from '../lib/announcements';
import { Icon } from './icons';
import { SealBadge } from './AdminBadge';

/**
 * Bolha de aviso global (Gabriel, 2026-12-16): aparece em todas as
 * telas e dentro de qualquer sala, independente de onde a pessoa está.
 * Um aviso por vez (o mais novo); fechar guarda só neste aparelho e
 * não apaga para os outros; some sozinha quando expira no servidor.
 * Fica abaixo do balão de presente grande (z-90) e acima do app.
 */
export default function GlobalAnnouncementBubble({ uid }: { uid: string }) {
  const [announcements, setAnnouncements] = useState<GlobalAnnouncement[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(() => loadDismissedAnnouncements(uid));
  const aliveRef = useRef(true);

  const refresh = useCallback(async () => {
    const active = await fetchActiveAnnouncements();
    if (aliveRef.current) setAnnouncements(active);
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    void refresh();
    const poll = window.setInterval(() => void refresh(), 30_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    const offPing = subscribeAnnouncementPings(() => void refresh());
    return () => {
      aliveRef.current = false;
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
      offPing();
    };
  }, [uid, refresh]);

  const current = announcements.find((a) => !dismissed.has(a.id)) ?? null;

  // Expiração automática na hora certa, sem esperar o próximo polling.
  useEffect(() => {
    if (!current) return;
    const ms = current.expiresAt - Date.now();
    const t = window.setTimeout(() => {
      setAnnouncements((cur) => cur.filter((a) => a.id !== current.id));
      void refresh();
    }, Math.max(0, Math.min(ms, 2_147_483_647)));
    return () => window.clearTimeout(t);
  }, [current, refresh]);

  if (!current) return null;

  const close = () => {
    dismissAnnouncement(uid, current.id);
    setDismissed((cur) => new Set(cur).add(current.id));
  };

  return (
    <div
      className="fixed inset-x-0 top-3 z-[85] flex justify-center px-3"
      role="status"
      aria-live="polite"
      data-testid="global-announcement-bubble"
    >
      <div className="w-full max-w-md rounded-3xl bg-[#171126]/95 p-4 shadow-2xl ring-1 ring-violet-300/40 backdrop-blur">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-violet-500 text-white">
            <Icon name="bell" size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-violet-200/80">
              {/* Selo pela assinatura do servidor já conferida contra
                  o autor (095): só a assinatura oficial (UID 1) ganha
                  o selo oficial; UID 2/3 ganham o selo de equipe.
                  Autor/assinatura inválidos nem chegam aqui — o aviso
                  é descartado na leitura (db.ts). */}
              {isOfficialAnnouncementSignature(current.signature) ? (
                <SealBadge kind="oficial" label="Fallou Oficial" aria="Canal oficial do Fallou" size={14} showLabel={false} />
              ) : (
                <SealBadge kind="equipe" label="Equipe Fallou" aria="Equipe Fallou verificada" size={14} showLabel={false} />
              )}
              <span>{ANNOUNCEMENT_KIND_LABEL[current.kind]} · {announcementSignature(current)}</span>
            </span>
            <span className="mt-0.5 block text-[15px] font-bold leading-snug text-paper">
              {current.title}
            </span>
            <span className="mt-1 block text-sm leading-relaxed text-mist">{current.body}</span>
            <span className="mt-2 block text-xs text-faint/80">
              Vale até{' '}
              {new Date(current.expiresAt).toLocaleString('pt-BR', {
                day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
              })}
              . Fechar aqui não apaga para os outros.
            </span>
          </span>
          <button
            onClick={close}
            aria-label="Fechar aviso"
            data-testid="global-announcement-close"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
          >
            <Icon name="close" size={17} />
          </button>
        </div>
      </div>
    </div>
  );
}

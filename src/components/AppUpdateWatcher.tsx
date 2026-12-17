import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import {
  appliedSignature,
  autoReloadAllowed,
  currentAssetSignature,
  fetchPublishedSignature,
  markAutoReload,
  shouldNotifyUpdate,
} from '../lib/appUpdate';

/**
 * Vigia de versão nova (Gabriel, 2026-12-14: "todas as vezes que
 * atualizar é para todos").
 *
 * - Confere a versão publicada ao abrir, a cada 5 minutos e sempre
 *   que a pessoa volta para o app (visibility/focus/online).
 * - Versão nova e a pessoa fora de sala/chamada e sem digitar:
 *   avisa e atualiza sozinho em poucos segundos.
 * - Dentro da sala ou em chamada: só avisa, com botão "Atualizar
 *   agora"; ao sair, aplica sozinho. Ninguém cai da voz no meio.
 * - Aba escondida: atualiza na hora, ninguém está usando.
 */
export default function AppUpdateWatcher() {
  // "Ocupado" = dentro de sala ou em chamada. O App marca isso no
  // body (data-fallou-busy); aqui só lemos, para o vigia viver fora
  // do App e alcançar também quem está na tela de login.
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const read = () => setBlocked(document.body.dataset.fallouBusy === '1');
    read();
    const t = window.setInterval(read, 1000);
    return () => window.clearInterval(t);
  }, []);
  const [newSignature, setNewSignature] = useState('');
  const [countdown, setCountdown] = useState(0);
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const signatureRef = useRef(newSignature);
  signatureRef.current = newSignature;

  const typingNow = () => {
    const el = document.activeElement as HTMLElement | null;
    if (!el) return false;
    if (el.tagName === 'TEXTAREA') return (el as HTMLTextAreaElement).value.trim().length > 0;
    if (el.tagName === 'INPUT') return (el as HTMLInputElement).value.trim().length > 0;
    return el.isContentEditable;
  };

  // Atualizar é uma vez só por versão: trava de clique duplo,
  // guarda a versão aplicada antes de sair (ela nunca avisa de
  // novo) e navega furando o cache do HTML — recarregar simples
  // podia voltar o index.html velho e o banner junto (loop).
  const applyingRef = useRef(false);
  const applyUpdate = (signature: string) => {
    if (applyingRef.current || !signature) return;
    applyingRef.current = true;
    markAutoReload(signature);
    const url = new URL(window.location.href);
    url.searchParams.set('fallou-versao', String(Date.now()));
    window.location.replace(url.toString());
  };

  // Chegou de uma atualização: limpa o parâmetro da barra de
  // endereço, sem recarregar de novo.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has('fallou-versao')) {
      url.searchParams.delete('fallou-versao');
      // Preserva o state: ele carrega o marcador da pilha do voltar.
      window.history.replaceState(window.history.state, '', url.toString());
    }
  }, []);

  useEffect(() => {
    const current = currentAssetSignature();
    // Dev local (Vite serve /src/main.tsx, sem /assets): nada a vigiar.
    if (!current) return;
    let alive = true;
    const check = async () => {
      const published = await fetchPublishedSignature();
      if (!alive || !published) return;
      // Mesma versão rodando, ou versão já aplicada uma vez neste
      // aparelho: nada de banner — e limpa um banner antigo se a
      // publicada voltou a ser a que está rodando.
      if (!shouldNotifyUpdate(current, published, appliedSignature())) {
        if (signatureRef.current) setNewSignature('');
        return;
      }
      if (published !== signatureRef.current) setNewSignature(published);
      // Ninguém olhando: atualiza já, sem incomodar ninguém.
      if (document.visibilityState === 'hidden' && autoReloadAllowed(published)) {
        applyUpdate(published);
      }
    };
    const first = window.setTimeout(() => void check(), 15_000);
    const timer = window.setInterval(() => void check(), 5 * 60 * 1000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      alive = false;
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fora da sala/chamada e sem digitar: contagem curta e atualiza.
  // Se entrar numa sala no meio da contagem, cancela e só avisa.
  useEffect(() => {
    if (!newSignature || blocked || typingNow()) {
      setCountdown(0);
      return;
    }
    if (!autoReloadAllowed(newSignature)) return;
    setCountdown(5);
    const tick = window.setInterval(() => {
      if (blockedRef.current || typingNow()) {
        window.clearInterval(tick);
        setCountdown(0);
        return;
      }
      setCountdown((c) => {
        if (c <= 1) {
          window.clearInterval(tick);
          applyUpdate(signatureRef.current);
          return 0;
        }
        return c - 1;
      });
    }, 1000);
    return () => window.clearInterval(tick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newSignature, blocked]);

  if (!newSignature) return null;

  return (
    <div
      role="status"
      className="fixed left-1/2 top-3 z-[96] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center gap-3 rounded-2xl bg-paper px-4 py-3 text-ink shadow-2xl ring-1 ring-black/10 animate-pop-in"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-white">
        <Icon name="sparkles" size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold leading-tight">Nova versão do Fallou</span>
        <span className="block text-xs font-semibold leading-snug opacity-70">
          {blocked
            ? 'Atualiza sozinho quando você sair da sala — ou toque para atualizar agora.'
            : countdown > 0
              ? `Atualizando em ${countdown}s para você ver as novidades.`
              : 'Toque para atualizar e ver as novidades.'}
        </span>
      </span>
      <button
        onClick={() => applyUpdate(newSignature)}
        className="flex shrink-0 items-center gap-1 rounded-full bg-ink px-3 py-2 text-xs font-semibold text-paper active:scale-95"
      >
        <Icon name="refresh" size={13} />
        Atualizar agora
      </button>
    </div>
  );
}

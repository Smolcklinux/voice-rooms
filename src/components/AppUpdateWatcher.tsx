import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import {
  autoReloadAllowed,
  clearDivergentAppliedSignature,
  confirmBootSignature,
  currentAssetSignature,
  fetchPublishedSignature,
  recordUpdateAttempt,
  shouldNotifyUpdate,
} from '../lib/appUpdate';

/**
 * Vigia de versão nova (Gabriel, 2026-12-14: "todas as vezes que
 * atualizar é para todos").
 *
 * - Confere a versão publicada ~3s após abrir, a cada 5 minutos e
 *   sempre que a pessoa volta para o app (visibility/focus/online
 *   e pageshow de página restaurada do bfcache).
 * - "Applied" só é gravado quando a checagem confirma que a versão
 *   rodando é a publicada; tentativa de atualizar grava só o
 *   registro de tentativas, com teto anti-loop para o automático.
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
  // Cada checagem que confirma versão nova rearma a contagem, mesmo
  // com a mesma assinatura: é o que destrava quem estava digitando
  // ou com o teto de tentativas vencido, sem esperar trocar de tela.
  const [checkTick, setCheckTick] = useState(0);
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

  // Atualizar: trava de clique duplo e navega furando o cache do
  // HTML — recarregar simples podia voltar o index.html velho e o
  // banner junto (loop). NÃO marca applied aqui: applied só nasce
  // no boot confirmado (confirmBootSignature). Antes do reload só
  // registra a tentativa, que alimenta o teto anti-loop do
  // automático; se o reload servir HTML velho, a próxima checagem
  // avisa de novo em vez de silenciar a versão para sempre.
  // Toque manual ignora o teto — quem tocou quer atualizar.
  const applyingRef = useRef(false);
  const applyUpdate = (signature: string, manual = false) => {
    if (applyingRef.current || !signature) return;
    if (!manual && !autoReloadAllowed(signature)) return;
    applyingRef.current = true;
    recordUpdateAttempt(signature);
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
      // Boot confirmado: a versão rodando É a publicada. Só aqui
      // nasce o "applied" (e zeram as tentativas). Sem banner — e
      // limpa um banner antigo se a publicada voltou a ser a que
      // está rodando.
      if (confirmBootSignature(current, published)) {
        if (signatureRef.current) setNewSignature('');
        return;
      }
      // Publicada != rodando: o boot não confirmou a publicada.
      // Limpa "applied" divergente (inclui aparelho envenenado pelo
      // código antigo, applied == publicada != rodando) para ele
      // não silenciar esta versão; o teto de tentativas é quem
      // segura o loop de reloads automáticos depois da limpeza.
      clearDivergentAppliedSignature(current);
      if (!shouldNotifyUpdate(current, published)) {
        if (signatureRef.current) setNewSignature('');
        return;
      }
      if (published !== signatureRef.current) setNewSignature(published);
      setCheckTick((t) => t + 1);
      // Ninguém olhando: atualiza já, sem incomodar ninguém
      // (respeitando o teto anti-loop de tentativas).
      if (document.visibilityState === 'hidden' && autoReloadAllowed(published)) {
        applyUpdate(published);
      }
    };
    // Primeira checagem logo após abrir (~3s: tempo do boot
    // assentar, sem prender quem acabou de atualizar numa versão
    // velha por 15s a cada abertura).
    const first = window.setTimeout(() => void check(), 3_000);
    const timer = window.setInterval(() => void check(), 5 * 60 * 1000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    // Página restaurada do bfcache (voltar do navegador): o React
    // não remonta e os timers podem ter ficado congelados — sem
    // isto, a aba restaurada roda a versão velha sem nunca checar.
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void check();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('online', onVisible);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      alive = false;
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onVisible);
      window.removeEventListener('pageshow', onPageShow);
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
    // Teto de tentativas estourado: nada de reload automático por
    // agora, mas o banner fica com o botão manual — sem silêncio.
    if (!autoReloadAllowed(newSignature)) {
      setCountdown(0);
      return;
    }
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
  }, [newSignature, blocked, checkTick]);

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
        onClick={() => applyUpdate(newSignature, true)}
        className="flex shrink-0 items-center gap-1 rounded-full bg-ink px-3 py-2 text-xs font-semibold text-paper active:scale-95"
      >
        <Icon name="refresh" size={13} />
        Atualizar agora
      </button>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { toastStore } from '../lib/toast';
import type { ToastItem, ToastKind } from '../lib/toast';
import { Icon } from './icons';
import type { IconName } from './icons';
import './toast.css';

/**
 * Viewport global único do toast profissional — montado uma vez no
 * main.tsx, fora do App (não mistura com frentes que mexem no App).
 * Desenha no máximo 1 toast; fila/dedupe/prioridade/duração/pausa
 * moram na lógica pura de lib/toast.ts.
 *
 * Acessibilidade: foco nunca é roubado; anúncio vai para live regions
 * persistentes (polite/assertive) separadas do visual, com prefixo do
 * tipo; Esc só fecha com foco dentro e devolve o foco para onde estava;
 * pausa em hover/foco/toque segurado/aba oculta; reduced-motion vira
 * fade (toast.css). Alvos de ação/fechar têm 44px.
 *
 * Pausa nunca vaza: hover/foco/toque são registrados com o id do toast
 * dono e o store limpa esses motivos ao dispensar/promover/segurar;
 * aqui, swipe usa pointer capture (soltar fora ainda entrega o
 * pointerup), pointerup/cancel na janela soltam o toque mesmo sobre
 * botão, e blur da janela/unmount limpam a interação — o próximo toast
 * sempre expira.
 *
 * Colisões: bottom acima da barra inferior (96px + safe-area); sobe com
 * o teclado (visualViewport), sobe acima do combo de presente quando ele
 * está na tela e segura/pausa durante vídeo de presente em tela cheia
 * limpa (sinal data-fallou-fullscreen-gift do GiftOverlay).
 */

const KIND_ICON: Record<Exclude<ToastKind, 'pending'>, IconName> = {
  success: 'check',
  error: 'alert',
  warning: 'alert',
  info: 'info',
};

const KIND_LABEL: Record<ToastKind, string> = {
  success: 'Sucesso',
  error: 'Erro',
  warning: 'Aviso',
  info: 'Informação',
  pending: 'Aguarde',
};

export default function ToastViewport() {
  const snapshot = useSyncExternalStore(toastStore.subscribe, toastStore.getSnapshot);
  const { current, held, announcement } = snapshot;

  // Saída suave: quando o store esvazia, o último toast desvanece por
  // 140ms em vez de sumir seco. Troca direta (fila promove o próximo)
  // entra sem esperar a saída do anterior.
  const [display, setDisplay] = useState<ToastItem | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [prevCurrent, setPrevCurrent] = useState<ToastItem | null>(null);
  if (current !== prevCurrent) {
    setPrevCurrent(current);
    if (current) {
      setDisplay(current);
      setLeaving(false);
    } else if (display) {
      setLeaving(true);
    }
  }
  useEffect(() => {
    if (!leaving) return;
    const t = window.setTimeout(() => {
      setDisplay(null);
      setLeaving(false);
    }, 150);
    return () => window.clearTimeout(t);
  }, [leaving]);

  // Live regions: limpa e reescreve para o leitor anunciar também
  // quando o texto repete (dedupe/update com a mesma frase).
  const [politeText, setPoliteText] = useState('');
  const [assertiveText, setAssertiveText] = useState('');
  useEffect(() => {
    if (!announcement) return;
    const set = announcement.politeness === 'assertive' ? setAssertiveText : setPoliteText;
    set('');
    const raf = window.requestAnimationFrame(() => set(announcement.text));
    return () => window.cancelAnimationFrame(raf);
  }, [announcement]);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const focusBeforeRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    dx: number;
    active: boolean;
  } | null>(null);
  /** Id do toast que o toque atual pausou (para soltar só a pausa dele). */
  const touchPausedRef = useRef<string | null>(null);
  const [dragX, setDragX] = useState(0);
  const [actionRunningId, setActionRunningId] = useState<string | null>(null);

  // Aba oculta pausa o relógio (nada some enquanto ninguém está vendo).
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        // Hover/foco/toque podem não receber a saída com a aba oculta;
        // limpa a interação e segura só pelo motivo global.
        toastStore.clearInteractionPauses();
        toastStore.pause('hidden');
      } else toastStore.resume('hidden');
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      toastStore.resume('hidden');
    };
  }, []);

  // Vídeo de presente em tela cheia segura o toast; combo na tela faz o
  // toast subir acima dele em vez de cobrir. Observação de DOM simples,
  // sem acoplar nas regras de presente/combo.
  useEffect(() => {
    let raf = 0;
    const check = () => {
      raf = 0;
      const fullscreen = document.querySelector('[data-fallou-fullscreen-gift="true"]');
      toastStore.setHeld(Boolean(fullscreen));
      const combo = document.querySelector('.gift-combo-card');
      const lift = combo ? Math.min(combo.getBoundingClientRect().height + 10, window.innerHeight * 0.4) : 0;
      viewportRef.current?.style.setProperty('--toast-lift', `${Math.round(lift)}px`);
    };
    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(check);
    };
    check();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', schedule);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', schedule);
      if (raf) window.cancelAnimationFrame(raf);
      toastStore.setHeld(false);
    };
  }, []);

  // Teclado aberto: o toast sobe junto (visualViewport), sem ficar
  // escondido atrás do teclado nem empurrar a barra inferior.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onViewport = () => {
      const inset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      const keyboard = inset > 80 ? inset : 0;
      viewportRef.current?.style.setProperty('--toast-keyboard', `${Math.round(keyboard)}px`);
    };
    onViewport();
    vv.addEventListener('resize', onViewport);
    vv.addEventListener('scroll', onViewport);
    return () => {
      vv.removeEventListener('resize', onViewport);
      vv.removeEventListener('scroll', onViewport);
    };
  }, []);

  const returnFocus = useCallback(() => {
    const target = focusBeforeRef.current;
    focusBeforeRef.current = null;
    if (target && target.isConnected) target.focus({ preventScroll: true });
  }, []);

  const close = useCallback(() => {
    if (display) toastStore.dismiss(display.id);
    returnFocus();
  }, [display, returnFocus]);

  const runAction = useCallback(async () => {
    if (!display?.action || actionRunningId === display.id) return;
    const id = display.id;
    setActionRunningId(id);
    const done = await toastStore.runAction(id);
    setActionRunningId((running) => (running === id ? null : running));
    if (done) returnFocus();
  }, [display, actionRunningId, returnFocus]);

  // Fim do toque/swipe, venha de onde vier (elemento com capture,
  // janela ao soltar fora, cancelamento, perda de capture): solta a
  // pausa de toque do dono e fecha se o swipe passou do limiar.
  // Idempotente — pointerup no elemento e na janela chamam os dois.
  const finishPointer = useCallback(
    (cancelled: boolean) => {
      const drag = dragRef.current;
      dragRef.current = null;
      setDragX(0);
      if (touchPausedRef.current) {
        toastStore.resume('touch', touchPausedRef.current);
        touchPausedRef.current = null;
      }
      // Segurado pelo vídeo no meio do swipe: soltar não fecha um
      // toast que a pessoa nem está vendo.
      if (!cancelled && !held && drag?.active && Math.abs(drag.dx) > 64) close();
    },
    [close, held],
  );
  const finishPointerRef = useRef(finishPointer);
  useEffect(() => {
    finishPointerRef.current = finishPointer;
  }, [finishPointer]);

  // Soltar o dedo fora do toast (inclusive sobre botão, sem capture
  // para não quebrar o clique) e perder o foco da janela não podem
  // deixar pausa presa; desmontar o viewport limpa a interação.
  useEffect(() => {
    const onUp = () => finishPointerRef.current(false);
    const onCancel = () => finishPointerRef.current(true);
    const onWindowBlur = () => {
      dragRef.current = null;
      setDragX(0);
      touchPausedRef.current = null;
      toastStore.clearInteractionPauses();
    };
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onWindowBlur);
      toastStore.clearInteractionPauses();
    };
  }, []);

  // Toast trocou no meio de um arrasto (preempção/dispensa): o arrasto
  // era do anterior, não move nem pausa o novo.
  const displayId = display?.id ?? null;
  const [prevDisplayId, setPrevDisplayId] = useState<string | null>(null);
  if (displayId !== prevDisplayId) {
    setPrevDisplayId(displayId);
    if (dragX !== 0) setDragX(0);
  }
  useEffect(() => {
    dragRef.current = null;
  }, [displayId, held]);
  const [prevHeld, setPrevHeld] = useState(held);
  if (held !== prevHeld) {
    setPrevHeld(held);
    if (dragX !== 0) setDragX(0);
  }

  return (
    <div ref={viewportRef} className="fallou-toast-viewport">
      {/* Live regions persistentes: existem sempre, mesmo sem toast. */}
      <div className="fallou-toast-sr-only" role="status" aria-live="polite" aria-atomic="true">
        {politeText}
      </div>
      <div className="fallou-toast-sr-only" role="alert" aria-live="assertive" aria-atomic="true">
        {assertiveText}
      </div>

      {display && !held && (
        <div
          key={display.id}
          className={`fallou-toast${leaving ? ' is-leaving' : ''}`}
          data-kind={display.kind}
          style={
            dragX !== 0
              ? { transform: `translateX(${dragX}px)`, opacity: Math.max(0.35, 1 - Math.abs(dragX) / 220) }
              : undefined
          }
          onMouseEnter={() => toastStore.pause('hover', display.id)}
          onMouseLeave={() => toastStore.resume('hover', display.id)}
          onFocus={(e) => {
            const from = e.relatedTarget as HTMLElement | null;
            if (from && !e.currentTarget.contains(from)) focusBeforeRef.current = from;
            toastStore.pause('focus', display.id);
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              toastStore.resume('focus', display.id);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              close();
            }
          }}
          onPointerDown={(e) => {
            if (dragRef.current) return; // segundo dedo não rouba o arrasto
            toastStore.pause('touch', display.id);
            touchPausedRef.current = display.id;
            // Sobre botão não captura (o clique precisa chegar nele);
            // o pointerup na janela solta a pausa mesmo soltando fora.
            if ((e.target as HTMLElement).closest('button')) return;
            dragRef.current = {
              pointerId: e.pointerId,
              startX: e.clientX,
              startY: e.clientY,
              dx: 0,
              active: false,
            };
            // Capture: mover/soltar fora do toast continua entregando
            // os eventos aqui, então o swipe sempre termina e a pausa
            // de toque sempre é solta.
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // Sem capture, o pointerup na janela ainda solta a pausa.
            }
          }}
          onPointerMove={(e) => {
            const drag = dragRef.current;
            if (!drag || e.pointerId !== drag.pointerId) return;
            const dx = e.clientX - drag.startX;
            const dy = e.clientY - drag.startY;
            if (!drag.active && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) drag.active = true;
            if (drag.active) {
              drag.dx = dx;
              setDragX(dx);
            }
          }}
          onPointerUp={(e) => {
            try {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            } catch {
              // Capture já liberada pelo navegador.
            }
            finishPointer(false);
          }}
          onPointerCancel={() => finishPointer(true)}
          onLostPointerCapture={() => finishPointer(true)}
        >
          <span className="fallou-toast-disc" aria-hidden="true">
            {display.kind === 'pending' ? (
              <span className="fallou-toast-spinner" />
            ) : (
              <Icon name={KIND_ICON[display.kind]} size={19} />
            )}
          </span>
          <span className="fallou-toast-body">
            <span className="fallou-toast-title">
              <span className="fallou-toast-sr-only">{KIND_LABEL[display.kind]}: </span>
              {display.message}
            </span>
            {display.detail && <span className="fallou-toast-detail">{display.detail}</span>}
          </span>
          {display.count > 1 && (
            <span className="fallou-toast-count" aria-label={`repetido ${display.count} vezes`}>
              ×{display.count}
            </span>
          )}
          {display.action && (
            <button
              type="button"
              className="fallou-toast-action"
              disabled={actionRunningId === display.id}
              onClick={() => void runAction()}
            >
              {display.action.label}
            </button>
          )}
          <button type="button" className="fallou-toast-close" aria-label="Fechar aviso" onClick={close}>
            <Icon name="close" size={17} />
          </button>
        </div>
      )}
    </div>
  );
}

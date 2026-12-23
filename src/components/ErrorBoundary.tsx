/**
 * Rede de segurança contra tela branca/branca-preta: erro de render
 * ou chunk lazy que sumiu num deploy (404 do arquivo antigo em cache)
 * cai aqui com saída de verdade, em vez de deixar a pessoa presa
 * numa tela vazia.
 *
 * - Global (main.tsx, em volta do App): último recurso.
 * - Por aba/sala (App.tsx): uma aba quebrada não derruba as outras
 *   nem a barra inferior — trocar de aba continua funcionando.
 * - "Tentar de novo" remonta só aquele pedaço (erro passageiro).
 * - "Recarregar o Fallou" navega com parâmetro novo (fallouReload),
 *   furando o cache do HTML/chunks velhos — é o que resolve chunk
 *   404 depois de atualização, quando tentar de novo não basta
 *   porque o React guarda a promessa do import que falhou.
 *
 * Cores do app (ink/panel/brand), sem laranja e sem emoji: ícone
 * profissional do conjunto da casa.
 */
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Icon } from './icons';
import { captureError } from '../lib/errorMonitoring/monitor';

/** Erro típico de chunk velho depois de deploy. */
export function isChunkLoadError(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '');
  return /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i.test(
    text,
  );
}

/** Mesma página, URL nova: o navegador busca HTML/chunks frescos. */
export function cacheBustUrl(href: string, now: number = Date.now()): string {
  try {
    const url = new URL(href);
    url.searchParams.set('fallouReload', String(now));
    return url.toString();
  } catch {
    return href;
  }
}

interface Props {
  /** Nome da parte que quebrou, em linguagem da pessoa ("a Festa"). */
  label?: string;
  /** Tela cheia (global/sala) ou só o miolo da aba. */
  fullScreen?: boolean;
  children: ReactNode;
}

interface State {
  error: Error | null;
  /** Troca a chave dos filhos para remontar no "tentar de novo". */
  attempt: number;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, attempt: 0 };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Zero-mensagem (099, desligado por env): tipo/causa/frames
    // arquivo:linha; componentStack nunca é lido/enviado.
    captureError(error, 'react');
    // Log local continua para depuração no aparelho.
    console.error(
      `[Fallou] erro capturado${this.props.label ? ` em ${this.props.label}` : ''}:`,
      error,
      info.componentStack,
    );
  }

  private retry = (): void => {
    this.setState((s) => ({ error: null, attempt: s.attempt + 1 }));
  };

  private reloadFresh = (): void => {
    // replace (não push): o voltar do celular não volta para a
    // versão quebrada em cache.
    window.location.replace(cacheBustUrl(window.location.href));
  };

  render(): ReactNode {
    const { error, attempt } = this.state;
    if (!error) return <div key={attempt} className="contents">{this.props.children}</div>;

    const chunk = isChunkLoadError(error);
    const where = this.props.label ?? 'esta tela';
    return (
      <div
        role="alert"
        className={
          this.props.fullScreen
            ? 'fixed inset-0 z-[90] flex flex-col items-center justify-center bg-ink px-6 text-center'
            : 'flex min-h-[50vh] flex-col items-center justify-center px-6 py-16 text-center'
        }
      >
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-brand/15 text-brand ring-1 ring-brand/40">
          <Icon name="alert" size={30} />
        </span>
        <p className="mt-5 text-lg font-bold text-paper">
          {chunk ? 'O Fallou foi atualizado' : `Algo travou em ${where}`}
        </p>
        <p className="mt-2 max-w-sm text-sm leading-relaxed text-mist">
          {chunk
            ? 'Uma parte do app ficou na versão antiga neste aparelho. Recarregue para entrar na versão nova — sua conta e suas coisas continuam aqui.'
            : 'Não foi culpa sua e nada seu foi perdido. Tente de novo; se continuar, recarregue o Fallou.'}
        </p>
        <div className="mt-6 flex w-full max-w-xs flex-col gap-3">
          <button
            type="button"
            onClick={this.reloadFresh}
            className="flex min-h-12 items-center justify-center gap-2 rounded-full bg-brand px-6 text-sm font-bold text-paper active:scale-95"
          >
            <Icon name="refresh" size={17} />
            Recarregar o Fallou
          </button>
          {!chunk && (
            <button
              type="button"
              onClick={this.retry}
              className="min-h-12 rounded-full bg-panel2 px-6 text-sm font-semibold text-paper ring-1 ring-paper/15 active:scale-95"
            >
              Tentar de novo
            </button>
          )}
        </div>
      </div>
    );
  }
}

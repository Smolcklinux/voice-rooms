import { useEffect, useRef, type ReactNode } from 'react';
import { Icon, type IconName } from './icons';
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import {
  claimKebab,
  kebabItemHint,
  visibleKebabGroups,
} from '../lib/kebabMenu';
import './kebab-menu.css';

/**
 * Menu kebab (3 pontinhos verticais) do Fallou — pedido de Gabriel
 * em 2026-12-19 para a sala e o perfil.
 *
 * Padrão da casa:
 * - Um kebab só por contexto e um aberto por vez no app inteiro
 *   (registro em lib/kebabMenu.ts); nunca dois "3 pontinhos" brigando.
 * - Folha de baixo quieta: título, grupos nomeados com divisória,
 *   linha ícone + rótulo + dica, destrutivo vermelho por último e
 *   separado. Grupo pode ter conteúdo próprio (grade de tiles da
 *   Diversão, switches) via `render`.
 * - Fecha tocando fora, no X (44px), com Escape ou voltar do celular
 *   (useBackClose, BACK_PRIORITY.sheet).
 * - Item só entra se a ação existir de verdade (nada fantasma) e só
 *   aparece para quem pode usar; desativado mostra o motivo.
 * - z-68: abaixo do vídeo de presente (70), combo (80), toast (84)
 *   e balão flutuante (90).
 */

export type KebabItem = {
  id: string;
  label: string;
  /** Texto secundário curto embaixo do rótulo. */
  hint?: string;
  icon: IconName;
  danger?: boolean;
  hidden?: boolean;
  disabled?: boolean;
  /** Motivo visível quando desativado (nunca fantasma silencioso). */
  disabledReason?: string;
  /** Mostra chevron: abre um subfluxo (editor, confirmação...). */
  chevron?: boolean;
  /** Switch inline: linha vira role=switch e a folha fica aberta. */
  switchChecked?: boolean;
  /** Não fecha a folha ao tocar (copiar/compartilhar com aviso). */
  keepOpen?: boolean;
  testId?: string;
  onClick: () => void;
};

export type KebabGroup = {
  id: string;
  label?: string;
  danger?: boolean;
  hidden?: boolean;
  items?: KebabItem[];
  /** Conteúdo próprio do grupo (grade de tiles, switches). */
  render?: () => ReactNode;
};

/** Apelidos do primeiro desenho do kebab (mesma folha). */
export type KebabSection = KebabGroup;

/** Botão de 3 pontinhos: alvo de 44x44, anuncia a folha. */
export function KebabButton({
  label,
  expanded,
  onClick,
  testId,
  controlsId,
}: {
  label: string;
  expanded: boolean;
  onClick: () => void;
  testId?: string;
  /** Id da folha aberta (aria-controls só enquanto ela existe). */
  controlsId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      aria-controls={expanded ? controlsId : undefined}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper ring-1 ring-paper/10 active:scale-90"
    >
      <Icon name="dots" size={19} />
    </button>
  );
}

export function KebabMenu({
  id,
  title,
  subtitle,
  groups,
  onClose,
  testId,
  notice,
}: {
  /** Identidade no registro global (um kebab aberto por vez). */
  id: string;
  title: string;
  subtitle?: string;
  groups: KebabGroup[];
  onClose: () => void;
  testId?: string;
  /** Aviso curto no pé da folha (ex.: "UID copiado"). */
  notice?: string;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  // Voltar do celular fecha a folha e continua na tela de trás.
  useBackClose(true, onClose, BACK_PRIORITY.sheet, id);

  useEffect(() => {
    // Um kebab por vez: abrir este fecha o que estava aberto.
    const release = claimKebab(id, () => closeRef.current());
    const previouslyFocused = document.activeElement as HTMLElement | null;
    sheetRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      release();
      previouslyFocused?.focus?.({ preventScroll: true });
    };
  }, [id]);

  const visible = visibleKebabGroups(
    groups.map((g) => ({ ...g, hasCustom: Boolean(g.render) })),
  );

  return (
    <div
      className="kebab-menu-scrim fixed inset-0 flex items-end justify-center bg-inkdeep/80 sm:items-center sm:p-4"
      onClick={onClose}
      data-testid={testId}
    >
      <div
        id={id}
        ref={sheetRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="kebab-menu-sheet max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-panel2 px-4 pt-2 ring-1 ring-paper/15 outline-none sm:rounded-3xl sm:pt-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div aria-hidden className="mx-auto mb-1 h-1 w-10 rounded-full bg-paper/20 sm:hidden" />
        <div className="sticky top-0 z-10 -mx-4 flex items-center justify-between gap-2 bg-panel2 px-4 pb-2 pt-1">
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-lg font-semibold text-paper">{title}</h3>
            {subtitle && <p className="truncate text-xs text-faint/70">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar menu"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        <div className="pb-1">
          {visible.map((group, gi) => (
            <div
              key={group.id}
              role="group"
              aria-label={group.label}
              className={
                gi === 0
                  ? 'mt-1'
                  : group.danger
                    ? 'mt-4 border-t border-red-400/20 pt-3'
                    : 'mt-3 border-t border-paper/10 pt-3'
              }
            >
              {group.label && (
                <p className="px-1 pb-1.5 text-xs font-semibold uppercase tracking-wide text-faint/70">
                  {group.label}
                </p>
              )}
              {group.render ? (
                group.render()
              ) : (
                <div className="space-y-0.5">
                  {(group.items ?? []).map((item) => {
                    const hint = kebabItemHint(item);
                    const isSwitch = item.switchChecked !== undefined;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role={isSwitch ? 'switch' : undefined}
                        aria-checked={isSwitch ? item.switchChecked : undefined}
                        disabled={item.disabled}
                        data-testid={item.testId}
                        onClick={() => {
                          if (item.disabled) return;
                          item.onClick();
                          if (!item.keepOpen && !isSwitch) onClose();
                        }}
                        className="flex min-h-[52px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left ring-1 ring-transparent hover:bg-panel active:scale-[0.99] disabled:opacity-50"
                      >
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-paper/10 ${
                            item.danger ? 'text-red-300' : 'text-mist'
                          }`}
                        >
                          <Icon name={item.icon} size={17} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className={`block truncate text-sm font-medium ${
                              item.danger ? 'text-red-300' : 'text-paper'
                            }`}
                          >
                            {item.label}
                          </span>
                          {hint && (
                            <span className="block truncate text-xs text-faint/70">{hint}</span>
                          )}
                        </span>
                        {isSwitch ? (
                          <span
                            aria-hidden
                            className={`flex h-7 w-12 shrink-0 items-center rounded-full px-1 ${
                              item.switchChecked ? 'justify-end bg-brand' : 'justify-start bg-paper/15'
                            }`}
                          >
                            <span className="h-5 w-5 rounded-full bg-paper" />
                          </span>
                        ) : item.chevron ? (
                          <Icon
                            name="chevronLeft"
                            size={16}
                            className="shrink-0 rotate-180 text-faint/60"
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
          {notice && (
            <p className="py-3 text-center text-sm font-medium text-mist" role="status">
              {notice}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** Apelido do primeiro desenho: mesma folha, grupos em `sections`. */
export function KebabSheet({
  sections,
  ...rest
}: {
  id?: string;
  title: string;
  subtitle?: string;
  sections: KebabGroup[];
  onClose: () => void;
  testId?: string;
  notice?: string;
}) {
  return <KebabMenu id={rest.id ?? rest.title} groups={sections} {...rest} />;
}

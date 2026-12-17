import { fetchWithTimeout } from './withTimeout';
/**
 * Atualização do app para TODOS (Gabriel, 2026-12-14).
 *
 * Causa do "só o ID 1 vê as novidades": o app é uma página única
 * (SPA). Depois que abre, o JavaScript carregado continua sendo o
 * da abertura — sem verificação de versão, quem deixa o app aberto
 * (ou na tela inicial do celular) fica dias na versão antiga. O
 * Gabriel via tudo porque fecha e reabre a cada publicação.
 *
 * Correção: o app compara, de tempos em tempos, a versão publicada
 * (lida do index.html fresco, sem cache) com a que está rodando.
 * Mudou, avisa e atualiza sozinho — na sala ou em chamada, espera
 * sair (ou a pessoa toca em "Atualizar agora").
 *
 * Loop corrigido (Gabriel, 2026-12-15): o banner aparecia toda
 * hora e tocar recarregava para o mesmo banner. Causa: a
 * assinatura da versão rodando era montada de TODOS os
 * script/link /assets da página — mas o app injeta links dos
 * pedaços preguiçosos (Festa, Eu, Momento...) conforme navega, e
 * esses não estão no index.html publicado. Assinatura rodando
 * nunca batia com a publicada, nem depois de recarregar.
 * Correção em duas camadas:
 * 1. Assinatura estável: só os arquivos de entrada
 *    (index-*.js / index-*.css), iguais dos dois lados. O hash da
 *    entrada muda em qualquer publicação, porque ela referencia
 *    os pedaços preguiçosos pelo nome.
 * 2. Versão aplicada só é guardada depois que o boot confirma,
 *    com a assinatura publicada fresca, que a versão rodando é
 *    aquela. Auditoria 2026-12-17: guardar "applied" ANTES do
 *    reload silenciava a versão para sempre quando o reload
 *    servia o HTML velho (applied == publicada != rodando, e o
 *    vigia nunca mais avisava). Agora quem guarda a tentativa é
 *    um registro separado, com teto anti-loop; "applied"
 *    divergente da versão rodando é limpo na checagem.
 */

/**
 * Assinatura estável de uma versão: só os arquivos de entrada
 * index-*.js/css de um HTML ou lista de URLs. Pedaços preguiçosos
 * injetados na página ficam fora — eles variam com a navegação e
 * quebravam a comparação (loop do banner).
 */
export function assetSignature(source: string | string[]): string {
  const text = Array.isArray(source) ? source.join('\n') : source;
  const names = new Set<string>();
  for (const m of text.matchAll(/\/assets\/(index-[\w-]+\.(?:js|css))/g)) {
    names.add(m[1]);
  }
  return [...names].sort().join('|');
}

/** Assinatura da versão que está rodando nesta aba. */
export function currentAssetSignature(): string {
  const urls: string[] = [];
  document
    .querySelectorAll('script[src], link[href]')
    .forEach((el) => {
      const url =
        el.getAttribute('src') ?? el.getAttribute('href') ?? '';
      if (url.includes('/assets/')) urls.push(url);
    });
  return assetSignature(urls);
}

/**
 * Busca a assinatura da versão publicada agora. O parâmetro único +
 * `cache: 'no-store'` furam qualquer cache do navegador/CDN: é o
 * index.html de verdade do servidor, não uma cópia velha.
 * Retorna '' se não der para saber (offline, dev local sem /assets).
 */
export async function fetchPublishedSignature(): Promise<string> {
  try {
    const res = await fetchWithTimeout(`/?fallou-versao=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    }, 8000);
    if (!res.ok) return '';
    return assetSignature(await res.text());
  } catch {
    return '';
  }
}

const APPLIED_KEY = 'fallou.updateAppliedSignature';
const ATTEMPT_KEY = 'fallou.updateAttempt';

/**
 * Versão confirmada rodando neste aparelho (se alguma). Só é
 * gravada por confirmBootSignature — nunca antes do reload.
 */
export function appliedSignature(): string {
  try {
    return localStorage.getItem(APPLIED_KEY) ?? '';
  } catch {
    return '';
  }
}

function markAppliedSignature(signature: string): void {
  try {
    localStorage.setItem(APPLIED_KEY, signature);
  } catch {
    // ignora — a assinatura estável + teto de tentativas seguram o loop
  }
}

/** Apaga o registro de versão aplicada. */
export function clearAppliedSignature(): void {
  try {
    localStorage.removeItem(APPLIED_KEY);
  } catch {
    // ignora
  }
}

/**
 * Limpa "applied" divergente da versão rodando. Inclui o aparelho
 * envenenado pelo código antigo (applied == publicada != rodando:
 * marcou antes do reload e o reload serviu HTML velho) e registro
 * velho de versão que não roda mais. Sem limpar, esse registro
 * silenciava a versão nova para sempre. Quem segura o loop depois
 * da limpeza é o teto de tentativas (autoReloadAllowed), não o
 * silêncio: o banner continua visível com "Atualizar agora".
 * Retorna true se limpou alguma coisa.
 */
export function clearDivergentAppliedSignature(current: string): boolean {
  const applied = appliedSignature();
  if (!applied || applied === current) return false;
  clearAppliedSignature();
  return true;
}

/**
 * Confirmação de boot: só grava "applied" quando a assinatura
 * rodando nesta aba é igual à publicada buscada fresca. É o único
 * caminho que marca applied — tentativa de atualizar não marca.
 * Confirmou, zera também o registro de tentativas daquela versão.
 */
export function confirmBootSignature(current: string, published: string): boolean {
  if (!current || !published || current !== published) return false;
  if (appliedSignature() !== published) markAppliedSignature(published);
  clearUpdateAttempt();
  return true;
}

/**
 * Avisa sempre que a publicada difere da rodando. "Applied" não
 * silencia nada: se a publicada é a aplicada mas não é a rodando,
 * o boot não confirmou aquela versão — tem que avisar (era o bug
 * que prendia o aparelho na versão velha para sempre).
 */
export function shouldNotifyUpdate(current: string, published: string): boolean {
  return Boolean(published) && published !== current;
}

export interface UpdateAttempt {
  signature: string;
  count: number;
  lastAt: number;
}

/** Teto anti-loop: no máximo 3 reloads automáticos por versão… */
export const UPDATE_ATTEMPT_MAX = 3;
/** …dentro desta janela; depois dela, o automático rearma. */
export const UPDATE_ATTEMPT_WINDOW_MS = 30 * 60 * 1000;

/** Tentativas de atualizar já feitas neste aparelho (se alguma). */
export function updateAttempt(): UpdateAttempt | null {
  try {
    const raw = localStorage.getItem(ATTEMPT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UpdateAttempt>;
    if (
      typeof parsed.signature !== 'string' ||
      typeof parsed.count !== 'number' ||
      typeof parsed.lastAt !== 'number'
    ) {
      return null;
    }
    return { signature: parsed.signature, count: parsed.count, lastAt: parsed.lastAt };
  } catch {
    return null;
  }
}

function attemptInWindow(attempt: UpdateAttempt, signature: string, now: number): boolean {
  const elapsed = now - attempt.lastAt;
  return attempt.signature === signature && elapsed >= 0 && elapsed < UPDATE_ATTEMPT_WINDOW_MS;
}

/**
 * Registra uma tentativa ANTES de navegar — é tentativa, não
 * applied. Se o reload servir HTML velho, a próxima checagem vê
 * publicada != rodando, avisa de novo e o teto abaixo impede o
 * loop infinito de reloads automáticos.
 */
export function recordUpdateAttempt(signature: string, now: number = Date.now()): void {
  if (!signature) return;
  const previous = updateAttempt();
  const count =
    previous && attemptInWindow(previous, signature, now) ? previous.count + 1 : 1;
  try {
    localStorage.setItem(
      ATTEMPT_KEY,
      JSON.stringify({ signature, count, lastAt: now } satisfies UpdateAttempt),
    );
  } catch {
    // ignora — sem guardar, o pior caso é tentar de novo na próxima checagem
  }
}

/** Zera as tentativas (boot confirmado na versão publicada). */
export function clearUpdateAttempt(): void {
  try {
    if (localStorage.getItem(ATTEMPT_KEY) !== null) localStorage.removeItem(ATTEMPT_KEY);
  } catch {
    // ignora
  }
}

/**
 * Trava anti-loop do reload AUTOMÁTICO: estourou o teto de
 * tentativas para esta versão dentro da janela, para de recarregar
 * sozinho (banner manual continua). Janela vencida ou versão nova
 * rearma — nunca silencia para sempre. Toque manual em
 * "Atualizar agora" não passa por esta trava.
 */
export function autoReloadAllowed(signature: string, now: number = Date.now()): boolean {
  const attempt = updateAttempt();
  if (!attempt || !attemptInWindow(attempt, signature, now)) return true;
  return attempt.count < UPDATE_ATTEMPT_MAX;
}

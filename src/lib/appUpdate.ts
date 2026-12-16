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
 * 2. Versão já aplicada fica guardada no aparelho: depois de
 *    atualizar uma vez para uma versão, ela nunca avisa de novo —
 *    nem se o HTML velho voltar do cache.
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

/** Versão para a qual este aparelho já atualizou (se alguma). */
export function appliedSignature(): string {
  try {
    return localStorage.getItem(APPLIED_KEY) ?? '';
  } catch {
    return '';
  }
}

/** Guarda a versão aplicada: ela nunca avisa de novo neste aparelho. */
export function markAppliedSignature(signature: string): void {
  try {
    localStorage.setItem(APPLIED_KEY, signature);
  } catch {
    // ignora — sem guardar, a assinatura estável já evita o loop
  }
}

/**
 * Só avisa quando a publicada é diferente da rodando E diferente
 * da que já foi aplicada uma vez. Mesma versão nunca avisa duas
 * vezes, mesmo se o HTML velho voltar do cache depois do reload.
 */
export function shouldNotifyUpdate(
  current: string,
  published: string,
  applied: string,
): boolean {
  return Boolean(published) && published !== current && published !== applied;
}

/**
 * Trava anti-loop: recarregar sozinho só para versão ainda não
 * aplicada neste aparelho. Aplicou uma vez, nunca mais sozinho
 * pela mesma versão.
 */
export function autoReloadAllowed(signature: string): boolean {
  return appliedSignature() !== signature;
}

export function markAutoReload(signature: string): void {
  markAppliedSignature(signature);
}

/**
 * Atualização do app para TODOS (Gabriel, 2026-12-14).
 *
 * Causa do "só o ID 1 vê as novidades": o app é uma página única
 * (SPA). Depois que abre, o JavaScript carregado continua sendo o
 * da abertura — sem verificação de versão, quem deixa o app aberto
 * (ou na tela inicial do celular) fica dias na versão antiga. O
 * Gabriel via tudo porque fecha e reabre a cada publicação.
 *
 * Correção: o app compara, de tempos em tempos, os arquivos da
 * versão publicada (lidos do index.html fresco, sem cache) com os
 * que estão rodando. Mudou, avisa e atualiza sozinho — na sala ou
 * em chamada, espera sair (ou a pessoa toca em "Atualizar agora").
 */

/** Extrai os nomes dos arquivos /assets/* de um HTML ou lista de URLs. */
export function assetSignature(source: string | string[]): string {
  const text = Array.isArray(source) ? source.join('\n') : source;
  const names = new Set<string>();
  for (const m of text.matchAll(/\/assets\/([\w.-]+\.(?:js|css))/g)) {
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
    const res = await fetch(`/?fallou-versao=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return '';
    return assetSignature(await res.text());
  } catch {
    return '';
  }
}

const RELOAD_GUARD_KEY = 'fallou.updateReloadGuard';

/**
 * Trava anti-loop: se já recarregamos para esta mesma assinatura há
 * menos de 2 minutos e ela continua diferente (CDN inconsistente no
 * meio do deploy), não recarrega sozinho de novo — só pelo botão.
 */
export function autoReloadAllowed(signature: string): boolean {
  try {
    const raw = sessionStorage.getItem(RELOAD_GUARD_KEY);
    if (!raw) return true;
    const guard = JSON.parse(raw) as { sig?: string; at?: number };
    if (guard.sig !== signature) return true;
    return Date.now() - (guard.at ?? 0) > 2 * 60 * 1000;
  } catch {
    return true;
  }
}

export function markAutoReload(signature: string): void {
  try {
    sessionStorage.setItem(
      RELOAD_GUARD_KEY,
      JSON.stringify({ sig: signature, at: Date.now() }),
    );
  } catch {
    // ignora — sem a trava, o pior caso é um recarregamento a mais
  }
}

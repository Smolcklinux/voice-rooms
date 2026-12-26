/**
 * Vídeos dos presentes premium, carregados sob demanda (base64).
 *
 * CAUSA RAIZ da tela preta (2026-12-15): os vídeos vivem embutidos como
 * `data:video/mp4;base64,...`, mas a CSP de produção (vercel.json) tem
 * `media-src 'self' blob: https://res.cloudinary.com` — sem `data:`.
 * O navegador bloqueava o carregamento do <video> em produção e o
 * overlay ficava preto até o teto de segurança fechar (localmente, sem
 * os cabeçalhos da Vercel, tocava — por isso passava no teste local).
 * A correção fica aqui, sem afrouxar a CSP: o base64 vira um Blob e o
 * <video> recebe uma URL `blob:`, que a CSP já permite. O resultado é
 * guardado em cache por presente: a prévia da loja, o aquecimento na
 * chegada do evento e o overlay compartilham a mesma URL, sem baixar
 * nem decodificar o chunk de novo. São só 4 presentes em vídeo
 * (~1 MB cada), então as URLs blob vivem pela sessão sem revogar —
 * revogar quebraria o reuso no próximo envio do mesmo presente.
 */
const LOADERS: Record<string, () => Promise<string>> = {
  castle: () => import('../assets/casteloVideo').then((m) => m.CASTELO_VIDEO),
  diamond: () => import('../assets/aliancasVideo').then((m) => m.ALIANCAS_VIDEO),
  kiss: () => import('../assets/buqueVideo').then((m) => m.BUQUE_VIDEO),
  beer: () => import('../assets/petDjVideo').then((m) => m.PET_DJ_VIDEO),
};

const cache = new Map<string, Promise<string>>();

/** `data:video/mp4;base64,...` -> URL blob: tocável sob a CSP atual. */
function dataUriToBlobUrl(dataUri: string): string {
  const comma = dataUri.indexOf(',');
  const meta = comma >= 0 ? dataUri.slice(0, comma) : '';
  const mime = /^data:([^;,]+)/.exec(meta)?.[1] ?? 'video/mp4';
  const base64 = comma >= 0 ? dataUri.slice(comma + 1) : '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

/**
 * Devolve a URL tocável (blob:) do vídeo do presente, ou null se o
 * presente não tem vídeo. Falha de carregamento REJEITA (quem chama
 * mostra o erro) e sai do cache, para a próxima tentativa recarregar
 * em vez de repetir a falha guardada.
 */
/** Presentes com vídeo hoje (2 do topo + 2 baratos em mini-cena). */
export const GIFT_VIDEO_IDS = Object.keys(LOADERS);

/**
 * Pré-download ao abrir o painel de presentes (frente presentes,
 * 2026-12-26): aquece os chunks de vídeo em segundo plano, um por
 * vez e fora do caminho do toque, para a cena abrir tocando em vez
 * de esperar o download depois do envio pago. Falha aqui é
 * silenciosa de propósito: quem mostra erro é a cena, se o vídeo
 * realmente não carregar na hora de tocar. Devolve função para
 * cancelar o aquecimento ainda não iniciado (painel fechou rápido).
 */
export function preloadGiftVideos(): () => void {
  let cancelled = false;
  const timers: number[] = [];
  GIFT_VIDEO_IDS.forEach((giftId, i) => {
    const start = () => {
      if (cancelled) return;
      void loadGiftVideo(giftId)?.catch(() => undefined);
    };
    // Escalonado: não compete com a abertura da folha nem com a voz.
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      const id = window.requestIdleCallback(start, { timeout: 4000 + i * 1500 });
      timers.push(id);
    } else if (typeof window !== 'undefined') {
      timers.push((window as Window).setTimeout(start, 600 + i * 900));
    }
  });
  return () => {
    cancelled = true;
    if (typeof window === 'undefined') return;
    for (const id of timers) {
      window.clearTimeout(id);
      if ('cancelIdleCallback' in window) window.cancelIdleCallback(id);
    }
  };
}

export function loadGiftVideo(giftId: string): Promise<string> | null {
  const load = LOADERS[giftId];
  if (!load) return null;
  const cached = cache.get(giftId);
  if (cached) return cached;
  const promise = load().then((src) =>
    src.startsWith('data:') ? dataUriToBlobUrl(src) : src,
  );
  cache.set(giftId, promise);
  promise.catch(() => {
    if (cache.get(giftId) === promise) cache.delete(giftId);
  });
  return promise;
}

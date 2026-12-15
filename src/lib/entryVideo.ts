/**
 * Vídeos dos efeitos de entrada premium, carregados sob demanda (base64).
 *
 * Mesma causa raiz da tela preta dos presentes em vídeo (2026-12-15):
 * a CSP de produção tem `media-src 'self' blob: ...` sem `data:`, então
 * o base64 vira Blob e o <video> recebe URL `blob:`, sem afrouxar a CSP.
 * Cache por efeito; falha sai do cache e rejeita para quem chama mostrar.
 */
const LOADERS: Record<string, () => Promise<string>> = {
  'entry-meteoro-pet': () =>
    import('../assets/entradaMeteoroPetVideo').then((m) => m.ENTRADA_METEORO_PET_VIDEO),
  'entry-tapete-real-pet': () =>
    import('../assets/entradaTapeteRealVideo').then((m) => m.ENTRADA_TAPETE_REAL_VIDEO),
  'entry-portal-galactico-pet': () =>
    import('../assets/entradaPortalGalacticoVideo').then((m) => m.ENTRADA_PORTAL_GALACTICO_VIDEO),
};

const cache = new Map<string, Promise<string>>();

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

export function isEntryVideoEffect(effectId?: string | null): boolean {
  return !!effectId && effectId in LOADERS;
}

export function loadEntryVideo(effectId: string): Promise<string> | null {
  const load = LOADERS[effectId];
  if (!load) return null;
  const cached = cache.get(effectId);
  if (cached) return cached;
  const promise = load().then((src) =>
    src.startsWith('data:') ? dataUriToBlobUrl(src) : src,
  );
  cache.set(effectId, promise);
  promise.catch(() => {
    if (cache.get(effectId) === promise) cache.delete(effectId);
  });
  return promise;
}

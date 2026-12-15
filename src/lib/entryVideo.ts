/** Vídeos dos efeitos de entrada premium, carregados sob demanda (base64). */
const LOADERS: Record<string, () => Promise<string>> = {
  'entry-meteoro-pet': () =>
    import('../assets/entradaMeteoroPetVideo').then((m) => m.ENTRADA_METEORO_PET_VIDEO),
  'entry-tapete-real-pet': () =>
    import('../assets/entradaTapeteRealVideo').then((m) => m.ENTRADA_TAPETE_REAL_VIDEO),
  'entry-portal-galactico-pet': () =>
    import('../assets/entradaPortalGalacticoVideo').then((m) => m.ENTRADA_PORTAL_GALACTICO_VIDEO),
};

export function isEntryVideoEffect(effectId?: string | null): boolean {
  return !!effectId && effectId in LOADERS;
}

export function loadEntryVideo(effectId: string): Promise<string> | null {
  const load = LOADERS[effectId];
  return load ? load() : null;
}

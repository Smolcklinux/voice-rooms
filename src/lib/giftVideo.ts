/** Vídeos dos presentes premium, carregados sob demanda (base64). */
const LOADERS: Record<string, () => Promise<string>> = {
  castle: () => import('../assets/casteloVideo').then((m) => m.CASTELO_VIDEO),
  diamond: () => import('../assets/aliancasVideo').then((m) => m.ALIANCAS_VIDEO),
  kiss: () => import('../assets/buqueVideo').then((m) => m.BUQUE_VIDEO),
  beer: () => import('../assets/petDjVideo').then((m) => m.PET_DJ_VIDEO),
};

export function loadGiftVideo(giftId: string): Promise<string> | null {
  const load = LOADERS[giftId];
  return load ? load() : null;
}

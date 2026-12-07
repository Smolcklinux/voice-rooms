/**
 * Cloudinary (plano gratuito) — hospedagem das imagens do app.
 *
 * Por que: as imagens não sobrecarregam o Supabase e o app carrega mais
 * leve. No Supabase guardamos SÓ a URL da imagem — nenhum arquivo de
 * imagem vai para o banco.
 *
 * Upload unsigned (sem API secret — o secret NUNCA vai para o app):
 * POST para https://api.cloudinary.com/v1_1/<cloud>/image/upload com
 * FormData { file, upload_preset }. O preset "falou" é unsigned e salva
 * na pasta "fallou".
 *
 * As chaves vêm das variáveis de ambiente VITE_CLOUDINARY_CLOUD_NAME e
 * VITE_CLOUDINARY_UPLOAD_PRESET (arquivo `.env.local` no dev, ou
 * variáveis de ambiente do projeto na Vercel). Sem elas, o upload fica
 * desativado (`isCloudinaryConfigured()` = false) e o app continua como
 * está — nunca quebra sem as chaves.
 */

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const FOLDER = 'fallou';

export function getCloudinaryConfig(): { cloudName: string; uploadPreset: string } | null {
  const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME as string | undefined;
  const uploadPreset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET as string | undefined;
  if (!cloudName || !uploadPreset) return null;
  return { cloudName, uploadPreset };
}

export function isCloudinaryConfigured(): boolean {
  return getCloudinaryConfig() !== null;
}

/**
 * Envia uma imagem para o Cloudinary (upload unsigned).
 * Devolve a `secure_url` ou null quando o upload está desativado, o
 * arquivo não é uma imagem, é grande demais ou o envio falhou.
 * Nunca lança exceção — quem chama trata null como "sem foto".
 */
export async function uploadImage(file: File | Blob): Promise<string | null> {
  const cfg = getCloudinaryConfig();
  if (!cfg) return null;
  if (!file.type.startsWith('image/')) return null;
  if (file.size > MAX_IMAGE_BYTES) return null;
  try {
    const form = new FormData();
    form.append('file', file);
    form.append('upload_preset', cfg.uploadPreset);
    form.append('folder', FOLDER);
    const res = await fetch(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/upload`, {
      method: 'POST',
      body: form,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { secure_url?: string };
    return data.secure_url ?? null;
  } catch {
    return null;
  }
}

/**
 * Aplica uma transformação do Cloudinary a uma URL de imagem
 * (ex.: "w_200,h_200,c_fill"). Se a URL não for do Cloudinary,
 * devolve a URL original sem mexer.
 */
export function cloudinaryTransform(url: string, transform: string): string {
  const marker = '/upload/';
  const at = url.indexOf(marker);
  if (at === -1) return url;
  return `${url.slice(0, at + marker.length)}${transform}/${url.slice(at + marker.length)}`;
}

/** Avatar: quadrado 200×200, recorte preenchido (rosto centralizado). */
export function avatarImageUrl(url: string): string {
  return cloudinaryTransform(url, 'w_200,h_200,c_fill,g_face');
}

const MAX_AUDIO_BYTES = 5 * 1024 * 1024; // 5 MB (áudio de até 60 s cabe folgado)

/**
 * Envia um áudio para o Cloudinary (upload unsigned, recurso de vídeo —
 * é assim que o Cloudinary trata áudio). Devolve a `secure_url` ou null
 * quando o upload está desativado, o arquivo não é áudio, é grande demais
 * ou o envio falhou. Nunca lança exceção — quem chama trata null como
 * "não consegui enviar" e mostra o erro honestamente.
 */
export async function uploadAudio(file: File | Blob): Promise<string | null> {
  const cfg = getCloudinaryConfig();
  if (!cfg) return null;
  if (!file.type.startsWith('audio/')) return null;
  if (file.size > MAX_AUDIO_BYTES) return null;
  try {
    const form = new FormData();
    form.append('file', file);
    form.append('upload_preset', cfg.uploadPreset);
    form.append('folder', FOLDER);
    const res = await fetch(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/video/upload`, {
      method: 'POST',
      body: form,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { secure_url?: string };
    return data.secure_url ?? null;
  } catch {
    return null;
  }
}

/** Capa da sala: largura 800, recorte preenchido. */
export function coverImageUrl(url: string): string {
  return cloudinaryTransform(url, 'w_800,c_fill');
}

/** Imagem de post de Momentos: largura máxima 800, sem recorte. */
export function momentImageUrl(url: string): string {
  return cloudinaryTransform(url, 'w_800,c_limit');
}

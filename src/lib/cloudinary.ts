/**
 * Cloudinary (plano gratuito) — hospedagem das imagens do app.
 *
 * Por que: as imagens não sobrecarregam o Supabase e o app carrega mais
 * leve. No Supabase guardamos SÓ a URL da imagem — nenhum arquivo de
 * imagem vai para o banco.
 *
 * Upload unsigned (sem API secret — o secret NUNCA vai para o app):
 * POST para https://api.cloudinary.com/v1_1/<cloud>/image/upload com
 * FormData { file, upload_preset }. O preset "fallou" é unsigned e salva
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
/** O envio não pode travar a tela: aborta depois deste tempo. */
const UPLOAD_TIMEOUT_MS = 30000;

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
 * Motivo da falha do upload — devolvido para a tela mostrar um erro
 * honesto em vez de falhar em silêncio.
 * - 'not-configured': sem as variáveis do Cloudinary no build.
 * - 'not-image' / 'not-audio': arquivo do tipo errado.
 * - 'too-large': acima de 5 MB.
 * - 'preset': o preset de upload não existe no Cloudinary (ou não é
 *   unsigned) — o upload é recusado pelo servidor. Foi o que acontecia
 *   com o nome antigo "falou" (digitado errado): a API devolvia
 *   "Upload preset not found". O preset certo é "fallou".
 * - 'timeout': o envio demorou demais (rede lenta).
 * - 'server': o Cloudinary recusou por outro motivo.
 * - 'network': sem conexão / falha de rede.
 */
export type UploadFailureReason =
  | 'not-configured'
  | 'not-image'
  | 'not-audio'
  | 'too-large'
  | 'preset'
  | 'timeout'
  | 'server'
  | 'network';

export type UploadResult = { ok: true; url: string } | { ok: false; reason: UploadFailureReason };

/** Texto honesto para mostrar na tela quando o upload falha. */
export function uploadFailureMessage(reason: UploadFailureReason): string {
  switch (reason) {
    case 'not-configured':
      return 'O envio de fotos não está configurado no app.';
    case 'not-image':
      return 'Escolha um arquivo de imagem.';
    case 'not-audio':
      return 'Escolha um arquivo de áudio.';
    case 'too-large':
      return 'O arquivo é grande demais (máximo 5 MB).';
    case 'preset':
      return 'O envio de fotos está indisponível no momento (configuração do servidor de imagens). Tente de novo mais tarde.';
    case 'timeout':
      return 'O envio demorou demais. Verifique sua internet e tente de novo.';
    case 'server':
      return 'Não consegui enviar. Tente de novo.';
    case 'network':
      return 'Sem conexão com o servidor de imagens. Tente de novo.';
  }
}

function presetError(body: unknown): boolean {
  if (typeof body !== 'object' || body === null) return false;
  const err = (body as { error?: { message?: string } }).error;
  const msg = String(err?.message ?? '').toLowerCase();
  return msg.includes('preset');
}

async function postUpload(url: string, form: FormData): Promise<UploadResult> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), UPLOAD_TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: 'POST', body: form, signal: ctrl.signal });
    if (!res.ok) {
      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      if (presetError(body)) return { ok: false, reason: 'preset' };
      return { ok: false, reason: 'server' };
    }
    const data = (await res.json()) as { secure_url?: string };
    if (!data.secure_url) return { ok: false, reason: 'server' };
    return { ok: true, url: data.secure_url };
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return { ok: false, reason: 'timeout' };
    return { ok: false, reason: 'network' };
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Envia uma imagem para o Cloudinary (upload unsigned) e devolve o
 * resultado com o motivo da falha, para a tela mostrar um erro honesto.
 */
export async function uploadImageDetailed(file: File | Blob): Promise<UploadResult> {
  const cfg = getCloudinaryConfig();
  if (!cfg) return { ok: false, reason: 'not-configured' };
  if (!file.type.startsWith('image/')) return { ok: false, reason: 'not-image' };
  if (file.size > MAX_IMAGE_BYTES) return { ok: false, reason: 'too-large' };
  const form = new FormData();
  form.append('file', file);
  form.append('upload_preset', cfg.uploadPreset);
  form.append('folder', FOLDER);
  return postUpload(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/upload`, form);
}

/**
 * Envia uma imagem para o Cloudinary (upload unsigned).
 * Devolve a `secure_url` ou null quando o upload está desativado, o
 * arquivo não é uma imagem, é grande demais ou o envio falhou.
 * Nunca lança exceção — quem chama trata null como "sem foto".
 * Para mostrar o motivo da falha na tela, use `uploadImageDetailed`.
 */
export async function uploadImage(file: File | Blob): Promise<string | null> {
  const r = await uploadImageDetailed(file);
  return r.ok ? r.url : null;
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
 * é assim que o Cloudinary trata áudio) e devolve o resultado com o
 * motivo da falha, para a tela mostrar um erro honesto.
 */
export async function uploadAudioDetailed(file: File | Blob): Promise<UploadResult> {
  const cfg = getCloudinaryConfig();
  if (!cfg) return { ok: false, reason: 'not-configured' };
  if (!file.type.startsWith('audio/')) return { ok: false, reason: 'not-audio' };
  if (file.size > MAX_AUDIO_BYTES) return { ok: false, reason: 'too-large' };
  const form = new FormData();
  form.append('file', file);
  form.append('upload_preset', cfg.uploadPreset);
  form.append('folder', FOLDER);
  return postUpload(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/video/upload`, form);
}

/**
 * Envia um áudio para o Cloudinary (upload unsigned, recurso de vídeo —
 * é assim que o Cloudinary trata áudio). Devolve a `secure_url` ou null
 * quando o upload está desativado, o arquivo não é áudio, é grande demais
 * ou o envio falhou. Nunca lança exceção — quem chama trata null como
 * "não consegui enviar" e mostra o erro honestamente.
 * Para mostrar o motivo da falha na tela, use `uploadAudioDetailed`.
 */
export async function uploadAudio(file: File | Blob): Promise<string | null> {
  const r = await uploadAudioDetailed(file);
  return r.ok ? r.url : null;
}

/** Capa da sala: largura 800, recorte preenchido. */
export function coverImageUrl(url: string): string {
  return cloudinaryTransform(url, 'w_800,c_fill');
}

/** Imagem de post de Momentos: largura máxima 800, sem recorte. */
export function momentImageUrl(url: string): string {
  return cloudinaryTransform(url, 'w_800,c_limit');
}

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

import { getSupabase } from './supabase';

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

/**
 * Assinatura real do arquivo (primeiros bytes) — o `file.type` (MIME) é
 * só o que o navegador diz, e qualquer um pode forjar. Sem isso, um
 * arquivo qualquer com MIME "image/png" chegava ao Cloudinary. Os
 * formatos cobertos são os que o app realmente produz/recebe: fotos da
 * galeria/câmera (JPEG, PNG, GIF, WebP, AVIF, HEIC) e áudios do
 * gravador/seletor (WebM, MP3, WAV, OGG, MP4/M4A, AAC, FLAC, AMR).
 */
async function readHead(file: Blob, bytes = 12): Promise<Uint8Array> {
  const buf = await file.slice(0, bytes).arrayBuffer();
  return new Uint8Array(buf);
}

function startsWith(head: Uint8Array, sig: number[], offset = 0): boolean {
  if (head.length < offset + sig.length) return false;
  return sig.every((b, i) => head[offset + i] === b);
}

function ascii(head: Uint8Array, offset: number, length: number): string {
  return [...head.slice(offset, offset + length)].map((b) => String.fromCharCode(b)).join('');
}

function hasImageSignature(head: Uint8Array): boolean {
  if (startsWith(head, [0xff, 0xd8, 0xff])) return true; // JPEG
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47])) return true; // PNG
  if (startsWith(head, [0x47, 0x49, 0x46, 0x38])) return true; // GIF
  if (startsWith(head, [0x52, 0x49, 0x46, 0x46]) && ascii(head, 8, 4) === 'WEBP') return true; // WebP
  if (ascii(head, 4, 4) === 'ftyp') {
    const brand = ascii(head, 8, 4);
    if (brand.startsWith('avif') || brand.startsWith('heic') || brand.startsWith('heix') || brand === 'mif1') return true; // AVIF/HEIC
  }
  return false;
}

function hasAudioSignature(head: Uint8Array): boolean {
  if (startsWith(head, [0x49, 0x44, 0x33])) return true; // MP3 (ID3)
  if (head[0] === 0xff && (head[1] === 0xfb || head[1] === 0xf3 || head[1] === 0xf2 || head[1] === 0xf1 || head[1] === 0xf9)) return true; // MP3/AAC (frame)
  if (startsWith(head, [0x52, 0x49, 0x46, 0x46]) && ascii(head, 8, 4) === 'WAVE') return true; // WAV
  if (startsWith(head, [0x4f, 0x67, 0x67, 0x53])) return true; // OGG
  if (startsWith(head, [0x1a, 0x45, 0xdf, 0xa3])) return true; // WebM
  if (ascii(head, 4, 4) === 'ftyp') return true; // MP4/M4A
  if (startsWith(head, [0x66, 0x4c, 0x61, 0x43])) return true; // FLAC
  if (startsWith(head, [0x23, 0x21, 0x41, 0x4d, 0x52])) return true; // AMR
  return false;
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
    try {
      const u = new URL(data.secure_url);
      if (u.protocol !== 'https:' || u.hostname.toLowerCase() !== 'res.cloudinary.com') {
        return { ok: false, reason: 'server' };
      }
    } catch { return { ok: false, reason: 'server' }; }
    return { ok: true, url: data.secure_url };
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return { ok: false, reason: 'timeout' };
    return { ok: false, reason: 'network' };
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Pede a assinatura de upload ao servidor (api/upload-sign). Se o
 * servidor ainda não estiver configurado (sem o secret na Vercel),
 * devolve null e o upload segue pelo preset unsigned atual — nada
 * quebra. Quando configurado e o preset virar "signed" no painel do
 * Cloudinary, upload fora do app passa a ser recusado (auditoria
 * 2026-12-12, item 12).
 */
async function signedUploadParams(): Promise<Record<string, string> | 'unauthorized' | null> {
  try {
    let accessToken: string | undefined;
    try {
      const sb = getSupabase();
      if (sb) accessToken = (await sb.auth.getSession()).data.session?.access_token;
    } catch { accessToken = undefined; }
    const res = await fetch('/api/upload-sign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessToken }),
    });
    if (res.status === 401) return 'unauthorized';
    if (!res.ok) return null;
    const data = (await res.json()) as {
      configured?: boolean;
      apiKey?: string;
      timestamp?: number;
      folder?: string;
      signature?: string;
    };
    if (!data.configured || !data.apiKey || !data.signature || !data.timestamp) return null;
    return {
      api_key: data.apiKey,
      timestamp: String(data.timestamp),
      folder: data.folder ?? FOLDER,
      signature: data.signature,
    };
  } catch {
    return null;
  }
}

/** Monta o FormData: assinado quando o servidor assina, senão o atual. */
async function buildUploadForm(file: File | Blob, cfg: { uploadPreset: string }): Promise<FormData | null> {
  const form = new FormData();
  form.append('file', file);
  const signed = await signedUploadParams();
  // Servidor configurado e sessão recusada: NÃO cai para o unsigned
  // (seria furar a trava que o preset signed vai fechar).
  if (signed === 'unauthorized') return null;
  if (signed) {
    for (const [k, v] of Object.entries(signed)) form.append(k, v);
  } else {
    form.append('upload_preset', cfg.uploadPreset);
    form.append('folder', FOLDER);
  }
  return form;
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
  // O conteúdo precisa ser imagem de verdade, não só dizer que é.
  try {
    if (!(await hasImageSignature(await readHead(file)))) return { ok: false, reason: 'not-image' };
  } catch {
    return { ok: false, reason: 'not-image' };
  }
  const form = await buildUploadForm(file, cfg);
  if (!form) return { ok: false, reason: 'server' };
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
  // O conteúdo precisa ser áudio de verdade, não só dizer que é.
  try {
    if (!(await hasAudioSignature(await readHead(file)))) return { ok: false, reason: 'not-audio' };
  } catch {
    return { ok: false, reason: 'not-audio' };
  }
  const form = await buildUploadForm(file, cfg);
  if (!form) return { ok: false, reason: 'server' };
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

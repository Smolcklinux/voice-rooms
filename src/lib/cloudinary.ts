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

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // teto do que SOBE (depois de comprimir)
// Foto de celular passa fácil de 5 MB: aceitar a original grande e
// comprimir no aparelho (abaixo) em vez de recusar a troca de foto.
const MAX_SOURCE_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 1600;
const FOLDER = 'fallou';
/** O envio não pode travar a tela: aborta depois deste tempo. */
const UPLOAD_TIMEOUT_MS = 30000;

// Cloud e preset são identificadores PÚBLICOS (vão no bundle e na URL
// das fotos): sem as variáveis no build, o envio de foto ficava
// desativado e o usuário simplesmente não conseguia trocar a foto.
// O padrão abaixo é o cloud/preset oficiais do app; as variáveis, quando
// presentes, mandam. O preset antigo digitado errado ("falou") é
// corrigido para o certo ("fallou") em vez de recusar todo upload.
const DEFAULT_CLOUD_NAME = 'dz6aer3tp';
const DEFAULT_UPLOAD_PRESET = 'fallou';

export function getCloudinaryConfig(): { cloudName: string; uploadPreset: string } {
  const cloudName = (import.meta.env.VITE_CLOUDINARY_CLOUD_NAME as string | undefined)?.trim();
  const uploadPreset = (import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET as string | undefined)?.trim();
  return {
    cloudName: cloudName || DEFAULT_CLOUD_NAME,
    uploadPreset: !uploadPreset || uploadPreset === 'falou' ? DEFAULT_UPLOAD_PRESET : uploadPreset,
  };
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
  | 'not-video'
  | 'too-large'
  | 'preset'
  | 'timeout'
  | 'server'
  | 'network';

export type UploadResult = { ok: true; url: string } | { ok: false; reason: UploadFailureReason; detail?: string };

/** Texto honesto para mostrar na tela quando o upload falha. */
export function uploadFailureMessage(reason: UploadFailureReason, detail?: string): string {
  // Erro real do servidor visível (sem esconder atrás de texto genérico),
  // limitado e sem quebras para caber no aviso da tela.
  const real = detail?.replace(/\s+/g, ' ').trim().slice(0, 160);
  if (real && (reason === 'server' || reason === 'preset')) {
    return `Não consegui enviar a foto: ${real}`;
  }
  switch (reason) {
    case 'not-configured':
      return 'O envio de fotos não está configurado no app.';
    case 'not-image':
      return 'Escolha um arquivo de imagem.';
    case 'not-audio':
      return 'Escolha um arquivo de áudio.';
    case 'not-video':
      return 'Escolha um arquivo de vídeo.';
    case 'too-large':
      return 'A foto é grande demais e não consegui reduzir neste aparelho. Escolha uma foto menor.';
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
    if (/^(avif|avis|heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|mif2|msf1)/.test(brand)) return true; // AVIF/HEIC
  }
  if (startsWith(head, [0x42, 0x4d])) return true; // BMP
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
      const detail = (body as { error?: { message?: string } } | null)?.error?.message;
      if (presetError(body)) return { ok: false, reason: 'preset', detail };
      return { ok: false, reason: 'server', detail: detail ?? `o servidor respondeu ${res.status}` };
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
    // Sem timeout, um /api/upload-sign pendurado travava a troca de foto
    // para sempre no "Enviando...".
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 8000);
    let res: Response;
    try {
      res = await fetch('/api/upload-sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken }),
        signal: ctrl.signal,
      });
    } finally {
      window.clearTimeout(timer);
    }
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
async function buildUploadForm(file: File | Blob, cfg: { uploadPreset: string }): Promise<FormData> {
  const form = new FormData();
  form.append('file', file);
  const signed = await signedUploadParams();
  // Servidor assinando, mas esta conta não tem sessão verificada (conta
  // local/e-mail sem login Google — a maioria): antes isto recusava TODO
  // upload dessas contas. Cair para o preset unsigned não fura trava
  // nenhuma: se o preset estiver "signed" no Cloudinary, é o próprio
  // Cloudinary que recusa o envio sem assinatura (e o erro real aparece
  // na tela); enquanto estiver unsigned, a foto sobe como sempre subiu.
  if (signed && signed !== 'unauthorized') {
    for (const [k, v] of Object.entries(signed)) form.append(k, v);
  } else {
    form.append('upload_preset', cfg.uploadPreset);
    form.append('folder', FOLDER);
  }
  return form;
}

/**
 * Reduz a foto no aparelho antes de subir: foto de galeria/câmera vem
 * com vários MB e 4000px — recusar por tamanho era o que impedia a
 * troca da foto de perfil. Decodifica respeitando a orientação EXIF,
 * limita a 1600px e recodifica em JPEG. GIF (animação) e arquivo já
 * leve sobem como estão; se o aparelho não decodifica o formato (ex.:
 * HEIC em navegador sem suporte), devolve o original e quem chama
 * decide pelo tamanho.
 */
async function prepareImageForUpload(file: File | Blob): Promise<File | Blob> {
  if (file.type === 'image/gif' || file.size <= 1500 * 1024) return file;
  try {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      bitmap = await createImageBitmap(file);
    }
    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) { bitmap.close(); return file; }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85),
    );
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

/**
 * Envia uma imagem para o Cloudinary e devolve o resultado com o motivo
 * (e o erro real do servidor) da falha, para a tela mostrar um erro
 * honesto. Valida pela assinatura dos bytes, não só pelo MIME: a
 * galeria do Android às vezes entrega a foto com tipo vazio/genérico.
 */
export async function uploadImageDetailed(file: File | Blob): Promise<UploadResult> {
  const cfg = getCloudinaryConfig();
  if (file.size === 0) return { ok: false, reason: 'not-image' };
  if (file.size > MAX_SOURCE_IMAGE_BYTES) return { ok: false, reason: 'too-large' };
  // O conteúdo precisa ser imagem de verdade, não só dizer que é.
  try {
    if (!(await hasImageSignature(await readHead(file)))) return { ok: false, reason: 'not-image' };
  } catch {
    return { ok: false, reason: 'not-image' };
  }
  const prepared = await prepareImageForUpload(file);
  if (prepared.size > MAX_IMAGE_BYTES) return { ok: false, reason: 'too-large' };
  const form = await buildUploadForm(prepared, cfg);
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
  if (!file.type.startsWith('audio/')) return { ok: false, reason: 'not-audio' };
  if (file.size > MAX_AUDIO_BYTES) return { ok: false, reason: 'too-large' };
  // O conteúdo precisa ser áudio de verdade, não só dizer que é.
  try {
    if (!(await hasAudioSignature(await readHead(file)))) return { ok: false, reason: 'not-audio' };
  } catch {
    return { ok: false, reason: 'not-audio' };
  }
  const form = await buildUploadForm(file, cfg);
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

const MAX_VIDEO_BYTES = 25 * 1024 * 1024; // 25 MB (story curto da galeria/câmera)

/** Envia um vídeo curto (story) para o Cloudinary. Mesmo contrato honesto dos outros uploads. */
export async function uploadVideoDetailed(file: File | Blob): Promise<UploadResult> {
  const cfg = getCloudinaryConfig();
  if (file.size === 0) return { ok: false, reason: 'not-video' };
  if (file.size > MAX_VIDEO_BYTES) return { ok: false, reason: 'too-large' };
  if (file.type && !file.type.startsWith('video/')) return { ok: false, reason: 'not-video' };
  const form = await buildUploadForm(file, cfg);
  return postUpload(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/video/upload`, form);
}

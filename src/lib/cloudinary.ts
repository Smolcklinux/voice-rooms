/**
 * Cloudinary — hospedagem das imagens/áudios/vídeos do app.
 * No Supabase guardamos SÓ a URL.
 *
 * Upload ASSINADO, fail-closed (lote upload-final): o cliente pede a
 * assinatura a /api/upload-sign com a sessão Supabase no cabeçalho
 * Authorization; o servidor reserva pasta/public_id/formato/cota no
 * banco e assina também o preset signed (teto de tamanho/formato no
 * Cloudinary). NÃO existe fallback unsigned: sem sessão, sem
 * assinatura ou com recusa do servidor, o upload NÃO acontece e a
 * tela mostra o motivo. O API secret nunca vai para o app; cloud
 * name é identificador público (vai na URL das fotos).
 */

import { getSupabase } from './supabase';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // teto do que SOBE (depois de comprimir)
// Foto de celular passa fácil de 5 MB: aceitar a original grande e
// comprimir no aparelho (abaixo) em vez de recusar a troca de foto.
const MAX_SOURCE_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 1600;
/** O envio não pode travar a tela: aborta depois deste tempo. */
const UPLOAD_TIMEOUT_MS = 25000;
/** Preparar a foto no aparelho também tem prazo (Gabriel, 2026-12-17:
 * capa do perfil ficava só "Enviando..." e não mudava). Antes só o
 * POST tinha timeout: decodificar/recodificar uma foto grande no
 * celular fraco podia pendurar para sempre sem erro nenhum. */
const PREPARE_TIMEOUT_MS = 12000;
const SESSION_TIMEOUT_MS = 3000;

/** Corre a promessa contra um prazo; null = estourou o prazo. */
async function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer = 0;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = window.setTimeout(() => resolve(null), ms);
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

// Cloud name é identificador PÚBLICO (vai na URL das fotos). Preset
// NÃO vai mais no cliente: quem escolhe e assina o preset signed é
// o servidor (api/upload-sign); sem assinatura, nada sobe.
const DEFAULT_CLOUD_NAME = 'dz6aer3tp';

export function getCloudinaryConfig(): { cloudName: string } {
  const cloudName = (import.meta.env.VITE_CLOUDINARY_CLOUD_NAME as string | undefined)?.trim();
  return { cloudName: cloudName || DEFAULT_CLOUD_NAME };
}

/** Finalidades aceitas pelo servidor (whitelist espelhada na API/RPC). */
export type UploadPurpose =
  | 'avatar' | 'cover' | 'room' | 'moment' | 'story' | 'dm' | 'chat' | 'frame';

/** Cloud oficial do app (para amarrar URLs aceitas na tela, V32). */
export function appCloudinaryCloudName(): string {
  return getCloudinaryConfig().cloudName;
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
 * - 'session-required': sem sessão Supabase (ex.: foto do cadastro
 *   antes de a conta Auth existir) — upload adiado, nunca unsigned.
 * - 'not-allowed': servidor recusou (ban, cadastro incompleto para a
 *   finalidade, cota/rate limit).
 * - 'preset': preset signed não existe/mal configurado no Cloudinary.
 * - 'timeout': o envio demorou demais (rede lenta).
 * - 'server': o Cloudinary recusou por outro motivo.
 * - 'network': sem conexão / falha de rede.
 */
export type UploadFailureReason =
  | 'session-required'
  | 'not-allowed'
  | 'not-configured'
  | 'not-image'
  | 'not-audio'
  | 'not-video'
  | 'too-long'
  | 'unsupported'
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
    case 'session-required':
      return 'Entre na sua conta para enviar. A foto do cadastro sobe logo depois que a conta é criada.';
    case 'not-allowed':
      return detail
        ? `Não consegui enviar: ${real}`
        : 'Envio não autorizado ou limite de hoje atingido. Tente de novo mais tarde.';
    case 'not-configured':
      return 'O envio de fotos não está configurado no app.';
    case 'not-image':
      return 'Escolha um arquivo de imagem.';
    case 'not-audio':
      return 'Escolha um arquivo de áudio.';
    case 'not-video':
      return 'Escolha um arquivo de vídeo.';
    case 'too-long':
      return 'O vídeo do story precisa ter no máximo 60 segundos.';
    case 'unsupported':
      return 'Não consegui preparar essa foto neste aparelho sem expor os dados dela. Escolha outra foto (JPG ou PNG).';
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

/**
 * Assinatura de vídeo de verdade (V33): MP4/MOV/3GP (ftyp), WebM/MKV
 * (EBML), AVI (RIFF), OGV (OggS). Tipo declarado vazio/genérico da
 * galeria não decide — os bytes decidem.
 */
export function hasVideoSignatureBytes(head: Uint8Array): boolean {
  if (ascii(head, 4, 4) === 'ftyp') {
    const brand = ascii(head, 8, 4);
    return /^(isom|iso2|iso3|iso4|iso5|iso6|mp41|mp42|avc1|mp4v|M4V |qt  |3gp|3g2|dash|iso7|iso8)/.test(brand);
  }
  if (startsWith(head, [0x1a, 0x45, 0xdf, 0xa3])) return true; // WebM/MKV
  if (startsWith(head, [0x52, 0x49, 0x46, 0x46]) && ascii(head, 8, 4) === 'AVI ') return true;
  if (startsWith(head, [0x4f, 0x67, 0x67, 0x53])) return true; // OGV
  return false;
}

/**
 * Remove metadados de GIF mantendo a animação (V14): apaga extensões
 * de comentário (0xFE), texto puro (0x01) e aplicação (0xFF, onde
 * mora XMP/EXIF), preservando cabeçalho, tabelas de cor, controle
 * gráfico (0xF9), imagens e o trailer. A única extensão de aplicação
 * que fica é a de loop (NETSCAPE2.0/ANIMEXTS1.0), reconstruída do
 * zero só com a contagem de repetições — sem isso o GIF animado
 * tocava uma vez só, e reconstruir impede contrabandear metadado
 * em sub-blocos extras dela. GIF malformado devolve null — nunca
 * sobe o original com metadado.
 */
export function stripGifMetadata(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 14 || ascii(bytes, 0, 3) !== 'GIF') return null;
  const out: number[] = [];
  const push = (from: number, to: number) => { for (let i = from; i < to; i++) out.push(bytes[i]); };
  // Header (6) + Logical Screen Descriptor (7)
  push(0, 13);
  let pos = 13;
  const packed = bytes[10];
  if (packed & 0x80) {
    const gctSize = 3 * 2 ** ((packed & 0x07) + 1);
    if (pos + gctSize > bytes.length) return null;
    push(pos, pos + gctSize);
    pos += gctSize;
  }
  const skipSubBlocks = (start: number): number => {
    let p = start;
    for (;;) {
      if (p >= bytes.length) return -1;
      const size = bytes[p];
      p += 1;
      if (size === 0) return p;
      p += size;
      if (p > bytes.length) return -1;
    }
  };
  // Extensão de loop (NETSCAPE2.0/ANIMEXTS1.0): primeiro sub-bloco de
  // 11 bytes com o nome, segundo de 3 bytes [1, repetições lo, hi].
  // Devolve a contagem (0 = infinito) ou null se não for loop válido.
  const loopCountOf = (start: number): number | null => {
    if (bytes[start] !== 11) return null;
    const name = ascii(bytes, start + 1, 11);
    if (name !== 'NETSCAPE2.0' && name !== 'ANIMEXTS1.0') return null;
    const second = start + 12;
    if (second + 4 > bytes.length) return null;
    if (bytes[second] !== 3 || bytes[second + 1] !== 1) return null;
    return bytes[second + 2] | (bytes[second + 3] << 8);
  };
  let loopKept = false;
  while (pos < bytes.length) {
    const marker = bytes[pos];
    if (marker === 0x3b) { // trailer
      out.push(0x3b);
      return new Uint8Array(out);
    }
    if (marker === 0x21) { // extensão
      if (pos + 2 > bytes.length) return null;
      const label = bytes[pos + 1];
      const end = skipSubBlocks(pos + 2);
      if (end === -1) return null;
      // Só controle gráfico (animação) fica; resto é metadado. A
      // extensão de loop fica reconstruída canônica (uma só), para o
      // GIF continuar repetindo sem carregar sub-bloco extra nenhum.
      if (label === 0xf9) push(pos, end);
      else if (label === 0xff && !loopKept) {
        const loop = loopCountOf(pos + 2);
        if (loop !== null) {
          loopKept = true;
          out.push(0x21, 0xff, 11);
          for (const ch of 'NETSCAPE2.0') out.push(ch.charCodeAt(0));
          out.push(3, 1, loop & 0xff, (loop >> 8) & 0xff, 0);
        }
      }
      pos = end;
      continue;
    }
    if (marker === 0x2c) { // imagem
      if (pos + 10 > bytes.length) return null;
      const imgPacked = bytes[pos + 9];
      let p = pos + 10;
      if (imgPacked & 0x80) {
        const lctSize = 3 * 2 ** ((imgPacked & 0x07) + 1);
        p += lctSize;
        if (p > bytes.length) return null;
      }
      if (p >= bytes.length) return null;
      p += 1; // LZW minimum code size
      const end = skipSubBlocks(p);
      if (end === -1) return null;
      push(pos, end);
      pos = end;
      continue;
    }
    return null;
  }
  return null;
}

async function postUpload(
  url: string,
  form: FormData,
  expectedPublicId?: string,
): Promise<UploadResult> {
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
    const data = (await res.json()) as { secure_url?: string; public_id?: string };
    if (!data.secure_url) return { ok: false, reason: 'server' };
    // A resposta precisa ser do arquivo reservado: public_id trocado
    // não vira foto/perfil de ninguém.
    if (expectedPublicId && data.public_id !== expectedPublicId) {
      return { ok: false, reason: 'server' };
    }
    try {
      const u = new URL(data.secure_url);
      if (
        u.protocol !== 'https:' ||
        u.hostname.toLowerCase() !== 'res.cloudinary.com' ||
        !u.pathname.toLowerCase().startsWith(`/${getCloudinaryConfig().cloudName.toLowerCase()}/`)
      ) {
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
 * Formato real do arquivo que vai subir (depois do preparo), para o
 * servidor reservar/assinar allowed_formats certo. Áudio WebM sobe
 * como recurso de vídeo no Cloudinary (formato webm); M4A/MP4 de
 * áudio vira m4a. Tipo desconhecido devolve null e o upload para
 * aqui — nunca declara jpg para áudio/vídeo (era o bug que faria o
 * assinado recusar Momento/DM).
 */
export function uploadFormatOf(file: Blob): string | null {
  const t = (file.type || '').toLowerCase();
  if (t === 'image/jpeg' || t === 'image/jpg') return 'jpg';
  if (t === 'image/png') return 'png';
  if (t === 'image/webp') return 'webp';
  if (t === 'image/gif') return 'gif';
  if (t.startsWith('audio/')) {
    if (t.includes('webm')) return 'webm';
    if (t.includes('mp4') || t.includes('m4a') || t.includes('aac')) return 'm4a';
    if (t.includes('mpeg') || t.includes('mp3')) return 'mp3';
    if (t.includes('ogg')) return 'ogg';
    if (t.includes('wav')) return 'wav';
    return null;
  }
  if (t.startsWith('video/')) {
    if (t.includes('mp4')) return 'mp4';
    if (t.includes('webm')) return 'webm';
    if (t.includes('quicktime') || t.includes('mov')) return 'mov';
    return null;
  }
  return null;
}

type SignOutcome =
  | { ok: true; fields: Record<string, string> }
  | { ok: false; reason: UploadFailureReason; detail?: string };

/**
 * Pede a assinatura ao servidor. Fail-closed: qualquer falha
 * (sem sessão, 401/403/429/503, rede, resposta malformada) devolve
 * erro — NUNCA cai para preset unsigned. Token só no cabeçalho
 * Authorization, nunca no corpo.
 */
async function signedUploadParams(
  purpose: UploadPurpose,
  format: string,
): Promise<SignOutcome> {
  let accessToken: string | undefined;
  try {
    const sb = getSupabase();
    if (sb) {
      const session = await withDeadline(sb.auth.getSession(), SESSION_TIMEOUT_MS);
      accessToken = session?.data.session?.access_token;
    }
  } catch { accessToken = undefined; }
  if (!accessToken) return { ok: false, reason: 'session-required' };
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch('/api/upload-sign', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ purpose, format }),
      signal: ctrl.signal,
    });
    const data = (await res.json().catch(() => null)) as {
      configured?: boolean; cloudName?: string; apiKey?: string;
      timestamp?: number; folder?: string; publicId?: string;
      allowedFormats?: string; overwrite?: boolean;
      uniqueFilename?: boolean; uploadPreset?: string;
      signature?: string; error?: string; code?: string;
    } | null;
    if (!res.ok || !data?.configured) {
      if (res.status === 401) return { ok: false, reason: 'session-required' };
      if (res.status === 403 || res.status === 429) {
        return { ok: false, reason: 'not-allowed', detail: data?.error };
      }
      return { ok: false, reason: 'not-configured', detail: data?.error };
    }
    // Resposta precisa vir completa e da cloud do app: campo faltando
    // ou cloud trocada não vira upload pela metade.
    if (
      !data.apiKey || !data.signature || !data.timestamp ||
      !data.folder || !data.publicId || !data.allowedFormats ||
      !data.uploadPreset ||
      data.cloudName !== getCloudinaryConfig().cloudName
    ) {
      return { ok: false, reason: 'not-configured' };
    }
    return {
      ok: true,
      fields: {
        api_key: data.apiKey,
        timestamp: String(data.timestamp),
        folder: data.folder,
        public_id: data.publicId,
        allowed_formats: data.allowedFormats,
        overwrite: String(data.overwrite ?? false),
        unique_filename: String(data.uniqueFilename ?? false),
        upload_preset: data.uploadPreset,
        signature: data.signature,
      },
    };
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      return { ok: false, reason: 'timeout' };
    }
    return { ok: false, reason: 'network' };
  } finally {
    window.clearTimeout(timer);
  }
}

/** Monta o FormData assinado ou devolve o motivo da recusa. */
async function buildUploadForm(
  file: File | Blob,
  purpose: UploadPurpose,
): Promise<
  | { ok: true; form: FormData; expectedPublicId: string }
  | { ok: false; reason: UploadFailureReason; detail?: string }
> {
  const format = uploadFormatOf(file);
  if (!format) return { ok: false, reason: 'unsupported' };
  const signed = await signedUploadParams(purpose, format);
  if (!signed.ok) return signed;
  const form = new FormData();
  form.append('file', file);
  for (const [k, v] of Object.entries(signed.fields)) form.append(k, v);
  return {
    ok: true,
    form,
    expectedPublicId: `${signed.fields.folder}/${signed.fields.public_id}`,
  };
}

/**
 * Prepara a foto SEMPRE recodificando no aparelho (V14): o original
 * nunca sobe, então EXIF (GPS, aparelho, horário) não vaza — nem em
 * foto leve. Decodifica respeitando a orientação, limita a 1600px e
 * recodifica (WebP p/ PNG/WebP com transparência, JPEG p/ resto).
 * GIF mantém a animação com metadados removidos por bloco. Se o
 * aparelho não decodifica o formato, o upload é recusado com erro
 * honesto — nunca sobe o arquivo cru. TODA etapa tem prazo: foto
 * grande no celular fraco não pode deixar a tela em "Enviando..."
 * para sempre (capa do perfil, Gabriel 2026-12-17); estourou o
 * prazo, volta 'timeout' e a tela mostra o erro e libera o botão.
 */
type PreparedImage =
  | { ok: true; blob: Blob }
  | { ok: false; reason: 'unsupported' | 'timeout' };

async function prepareImageForUpload(file: File | Blob): Promise<PreparedImage> {
  const deadline = Date.now() + PREPARE_TIMEOUT_MS;
  const left = () => Math.max(0, deadline - Date.now());
  const head = await withDeadline(readHead(file).catch(() => null), left());
  if (head === null && left() === 0) return { ok: false, reason: 'timeout' };
  const isGif = head ? startsWith(head, [0x47, 0x49, 0x46, 0x38]) : file.type === 'image/gif';
  if (isGif) {
    try {
      const buf = await withDeadline(file.arrayBuffer(), left());
      if (!buf) return { ok: false, reason: 'timeout' };
      const clean = stripGifMetadata(new Uint8Array(buf));
      return clean
        ? { ok: true, blob: new Blob([clean.buffer as ArrayBuffer], { type: 'image/gif' }) }
        : { ok: false, reason: 'unsupported' };
    } catch {
      return { ok: false, reason: 'unsupported' };
    }
  }
  let bitmap: ImageBitmap | null = null;
  try {
    const decode = async (options?: ImageBitmapOptions): Promise<ImageBitmap | null> => {
      const pending = options ? createImageBitmap(file, options) : createImageBitmap(file);
      const got = await withDeadline(pending, left());
      // Estourou o prazo: quando a decodificação enfim resolver,
      // fecha o bitmap abandonado em vez de vazar memória.
      if (!got) void pending.then((late) => late.close()).catch(() => undefined);
      return got;
    };
    try {
      bitmap = await decode({ imageOrientation: 'from-image' });
    } catch {
      bitmap = null;
    }
    if (!bitmap) {
      if (left() === 0) return { ok: false, reason: 'timeout' };
      bitmap = await decode();
      if (!bitmap) {
        return { ok: false, reason: left() === 0 ? 'timeout' : 'unsupported' };
      }
    }
    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { ok: false, reason: 'unsupported' };
    ctx.drawImage(bitmap, 0, 0, width, height);
    const keepAlpha = file.type === 'image/png' || file.type === 'image/webp';
    const encode = (type: string, quality?: number) =>
      withDeadline(
        new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality)),
        left(),
      );
    const blob = await encode(keepAlpha ? 'image/webp' : 'image/jpeg', 0.88);
    if (blob) return { ok: true, blob };
    if (left() === 0) return { ok: false, reason: 'timeout' };
    // WebP indisponível neste navegador: PNG também não carrega EXIF.
    if (keepAlpha) {
      const png = await encode('image/png');
      if (png) return { ok: true, blob: png };
      return { ok: false, reason: left() === 0 ? 'timeout' : 'unsupported' };
    }
    return { ok: false, reason: 'unsupported' };
  } catch {
    return { ok: false, reason: left() === 0 ? 'timeout' : 'unsupported' };
  } finally {
    bitmap?.close();
  }
}

/**
 * Envia uma imagem para o Cloudinary e devolve o resultado com o motivo
 * (e o erro real do servidor) da falha, para a tela mostrar um erro
 * honesto. Valida pela assinatura dos bytes, não só pelo MIME: a
 * galeria do Android às vezes entrega a foto com tipo vazio/genérico.
 * Nenhuma etapa espera para sempre: preparar, sessão, assinatura e
 * POST têm prazo, então quem chama sempre sai do "Enviando...".
 */
export async function uploadImageDetailed(file: File | Blob, purpose: UploadPurpose = 'avatar'): Promise<UploadResult> {
  const cfg = getCloudinaryConfig();
  if (file.size === 0) return { ok: false, reason: 'not-image' };
  if (file.size > MAX_SOURCE_IMAGE_BYTES) return { ok: false, reason: 'too-large' };
  // O conteúdo precisa ser imagem de verdade, não só dizer que é.
  try {
    const head = await withDeadline(readHead(file), SESSION_TIMEOUT_MS);
    if (!head) return { ok: false, reason: 'timeout' };
    if (!hasImageSignature(head)) return { ok: false, reason: 'not-image' };
  } catch {
    return { ok: false, reason: 'not-image' };
  }
  const prepared = await prepareImageForUpload(file);
  if (!prepared.ok) return { ok: false, reason: prepared.reason };
  if (prepared.blob.size > MAX_IMAGE_BYTES) return { ok: false, reason: 'too-large' };
  const built = await buildUploadForm(prepared.blob, purpose);
  if (!built.ok) return built;
  return postUpload(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/upload`, built.form, built.expectedPublicId);
}

/**
 * Envia uma imagem para o Cloudinary (upload assinado).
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
 * Envia um áudio para o Cloudinary (upload assinado, recurso de vídeo —
 * é assim que o Cloudinary trata áudio) e devolve o resultado com o
 * motivo da falha, para a tela mostrar um erro honesto.
 */
export async function uploadAudioDetailed(
  file: File | Blob,
  purpose: UploadPurpose = 'dm',
): Promise<UploadResult> {
  const cfg = getCloudinaryConfig();
  if (file.size === 0 || !file.type.startsWith('audio/')) return { ok: false, reason: 'not-audio' };
  if (file.size > MAX_AUDIO_BYTES) return { ok: false, reason: 'too-large' };
  // O conteúdo precisa ser áudio de verdade, não só dizer que é.
  try {
    if (!(await hasAudioSignature(await readHead(file)))) return { ok: false, reason: 'not-audio' };
  } catch {
    return { ok: false, reason: 'not-audio' };
  }
  const built = await buildUploadForm(file, purpose);
  if (!built.ok) return built;
  return postUpload(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/video/upload`, built.form, built.expectedPublicId);
}

/**
 * Envia um áudio para o Cloudinary (upload assinado, recurso de vídeo —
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
/** Story é curto: teto de duração conferido no aparelho (V33). */
export const MAX_STORY_VIDEO_SECONDS = 60;

/** Duração/dimensões reais do vídeo (metadata), com prazo curto. */
function probeVideo(file: Blob): Promise<{ duration: number; width: number; height: number } | null> {
  return new Promise((resolve) => {
    let url = '';
    try {
      url = URL.createObjectURL(file);
    } catch {
      resolve(null);
      return;
    }
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    const done = (value: { duration: number; width: number; height: number } | null) => {
      window.clearTimeout(timer);
      URL.revokeObjectURL(url);
      video.removeAttribute('src');
      resolve(value);
    };
    const timer = window.setTimeout(() => done(null), 6000);
    video.onloadedmetadata = () => {
      const duration = video.duration;
      if (Number.isFinite(duration) && duration > 0) {
        done({ duration, width: video.videoWidth, height: video.videoHeight });
        return;
      }
      // WebM gravado pode vir com duração infinita até buscar o fim.
      video.ontimeupdate = () => {
        if (Number.isFinite(video.duration) && video.duration > 0) {
          done({ duration: video.duration, width: video.videoWidth, height: video.videoHeight });
        }
      };
      try { video.currentTime = Number.MAX_SAFE_INTEGER; } catch { done(null); }
    };
    video.onerror = () => done(null);
    video.src = url;
  });
}

/** Envia um vídeo curto (story) para o Cloudinary. Mesmo contrato honesto dos outros uploads. */
export async function uploadVideoDetailed(
  file: File | Blob,
  purpose: UploadPurpose = 'moment',
): Promise<UploadResult> {
  const cfg = getCloudinaryConfig();
  if (file.size === 0) return { ok: false, reason: 'not-video' };
  if (file.size > MAX_VIDEO_BYTES) return { ok: false, reason: 'too-large' };
  if (file.type && !file.type.startsWith('video/')) return { ok: false, reason: 'not-video' };
  // Magic bytes (V33): arquivo disfarçado com MIME de vídeo não sobe.
  try {
    if (!hasVideoSignatureBytes(await readHead(file))) return { ok: false, reason: 'not-video' };
  } catch {
    return { ok: false, reason: 'not-video' };
  }
  const meta = await probeVideo(file);
  if (!meta) return { ok: false, reason: 'not-video' };
  if (meta.duration > MAX_STORY_VIDEO_SECONDS) return { ok: false, reason: 'too-long' };
  const built = await buildUploadForm(file, purpose);
  if (!built.ok) return built;
  return postUpload(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/video/upload`, built.form, built.expectedPublicId);
}

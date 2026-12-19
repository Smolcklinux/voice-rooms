/**
 * Sincronização de Momentos/stories — classificação honesta de erro e
 * regras da fila pendente (correção Lago UID 100000, 2026-12-18).
 *
 * Módulo puro (sem rede/storage) para ser testado direto: quem chama
 * (db.ts/social.ts) traduz o erro do servidor para uma causa, a tela
 * mostra a causa real e o post pendente continua neste aparelho com
 * "Tentar enviar" — nunca "publique de novo" (duplicaria).
 */

export type MomentCloudFailureKind =
  | 'invalid-uid'
  | 'server-rule'
  | 'rls-session'
  | 'network'
  | 'not-configured'
  | 'invalid-media'
  | 'hidden'
  | 'unknown';

export interface MomentCloudFailure {
  kind: MomentCloudFailureKind;
  /** Código do servidor (ex.: 42501), sem mensagem bruta. */
  code?: string;
}

export type MomentCloudResult =
  | { ok: true; id: string; adopted?: boolean }
  | ({ ok: false } & MomentCloudFailure);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isMomentClientId(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

/** UUID da intenção de publicar: nasce com o post local, persiste e
 * vira a PK do insert — retry da mesma intenção nunca duplica. */
export function newMomentClientId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Traduz o erro do servidor/rede numa causa. A mensagem bruta nunca
 * vai para a tela nem para o log (pode carregar URL/SQL/dado pessoal);
 * só o código e a causa classificada atravessam.
 */
/** Código do servidor só atravessa se for código de verdade
 * ([A-Za-z0-9_]{1,16}, ex.: 42501/23505): qualquer outra coisa pode
 * carregar URL/SQL/dado pessoal e não vai para log nem para a tela. */
export function sanitizeMomentCloudCode(raw: unknown): string | undefined {
  return typeof raw === 'string' && /^[A-Za-z0-9_]{1,16}$/.test(raw) ? raw : undefined;
}

export function classifyMomentCloudError(error: unknown): MomentCloudFailure {
  const e = (error ?? {}) as {
    code?: unknown; status?: unknown; message?: unknown; name?: unknown;
  };
  // A mensagem (objeto ou string crua de um chamador antigo) só
  // classifica a causa aqui dentro: nunca atravessa para log/tela.
  // Código vem do code sanitizado ou, como no Auth, do status HTTP.
  const code = sanitizeMomentCloudCode(e.code)
    ?? (typeof e.status === 'number' ? sanitizeMomentCloudCode(String(e.status)) : undefined);
  const rawMessage = typeof error === 'string'
    ? error
    : typeof e.message === 'string' ? e.message : '';
  const msg = `${rawMessage} ${typeof e.name === 'string' ? e.name : ''}`.toLowerCase();
  // Causa raiz do Lago: trigger 038/060 recusa UID 100000 com
  // 42501 "UID inválido." porque o falou_valid_uid vigente (025)
  // ainda exige comum de 8 dígitos. Não é internet.
  if (/uid inválido|uid invalido|invalid uid/.test(msg)) return { kind: 'invalid-uid', code };
  // Ponte 085/078/087: story não-foto, URL fora da allowlist e o
  // guard de tipo (foto com vídeo/voz, áudio fora do formato de
  // voz) são mídia recusada, não sessão nem internet — permanente
  // para a fila, pendente manual com apagar/republicar outra mídia.
  if (/story é só foto|story e so foto|url de mídia|url de midia|media_type inválido|media_type invalido|momento com mídia exige a mídia|momento com midia exige a midia|foto do momento inválida|foto do momento invalida|vídeo do momento inválido|video do momento invalido|áudio do momento inválido|audio do momento invalido/.test(msg)) {
    return { kind: 'invalid-media', code };
  }
  // Ponte 087: schema ainda sem as colunas duais/snapshot
  // (PGRST204/42703) e check recusando o formato (23514) são
  // permanentes para a fila — repetir igual a cada reconciliação
  // vira loop de retry e nunca pousa. O pendente fica guardado com
  // "Tentar enviar" manual para depois da atualização do servidor;
  // check de mídia/story é invalid-media, o resto server-rule.
  if (code === 'PGRST204' || code === '42703' || code === 'PGRST202' || code === '42883') {
    return { kind: 'server-rule', code };
  }
  if (code === '23514' || /check constraint|violates check/.test(msg)) {
    // kind/momento e prazo são formato/regra do servidor (o mesmo
    // pendente pode pousar depois da ponte): server-rule, com
    // "Tentar enviar" manual — não mandar apagar a mídia.
    if (/media_type|story é só foto|url de mídia|url de midia|momento com mídia exige a mídia|momento com midia exige a midia|foto do momento inválida|foto do momento invalida|vídeo do momento inválido|video do momento invalido|áudio do momento inválido|audio do momento invalido/.test(msg)) {
      return { kind: 'invalid-media', code };
    }
    return { kind: 'server-rule', code };
  }
  if (code === '23502' || code === '22P02') {
    return { kind: 'server-rule', code };
  }
  if (/row-level security|row level security|permission denied|jwt|not authenticated|não autorizado|nao autorizado|sessão verificada|sessao verificada|vincul/.test(msg)) {
    return { kind: 'rls-session', code };
  }
  if (code === '42501' || /uid reservado|não pode|nao pode|banid|suspens|hierarquia/.test(msg)) {
    return { kind: 'server-rule', code };
  }
  if (/failed to fetch|fetch|network|timeout|timed out|abort|offline|connection|load failed/.test(msg)) {
    return { kind: 'network', code };
  }
  return { kind: 'unknown', code };
}

/** Linha de log segura: causa + código sanitizado, nunca
 * mensagem/URL/corpo (sanitiza de novo aqui, mesmo se quem chamou
 * montou a falha na mão com código bruto). */
export function momentCloudFailureLog(context: string, failure: MomentCloudFailure): string {
  const code = sanitizeMomentCloudCode(failure.code);
  return `[Fallou] ${context}: causa=${failure.kind}${code ? ` codigo=${code}` : ''}`;
}

/** Falha que não se resolve tentando de novo do mesmo jeito agora
 * (regra do servidor, UID, mídia, oculto): a fila pula para o próximo
 * pendente em vez de travar a cabeça da fila nela. Rede/sessão são
 * transitórias e param a rodada (todos falhariam igual). */
export function isPermanentMomentFailureKind(kind: MomentCloudFailureKind): boolean {
  return kind === 'invalid-uid' || kind === 'server-rule'
    || kind === 'invalid-media' || kind === 'hidden';
}

/** Toast honesto por causa. Nunca manda republicar: o post pendente
 * fica guardado e o reenvio é o botão "Tentar enviar" dele. */
export function momentCloudFailureMessage(
  kind: MomentCloudFailureKind,
  what: 'Momento' | 'Story' = 'Momento',
): string {
  switch (kind) {
    case 'invalid-uid':
      return `Salvo só neste aparelho: o servidor recusou seu UID como inválido (regra do servidor, não é a internet). Não publique de novo — quando a correção do servidor entrar, toque em Tentar enviar neste ${what === 'Story' ? 'story' : 'momento'}.`;
    case 'rls-session':
      return `Salvo só neste aparelho: o servidor não confirmou sua sessão/vínculo para publicar. Não publique de novo — entre de novo na sua conta e toque em Tentar enviar neste ${what === 'Story' ? 'story' : 'momento'}.`;
    case 'server-rule':
      return `Salvo só neste aparelho: uma regra do servidor recusou a publicação (não é a internet). Não publique de novo — toque em Tentar enviar neste ${what === 'Story' ? 'story' : 'momento'} depois da correção do servidor.`;
    case 'network':
      return `Salvo só neste aparelho: a rede não confirmou o envio, então ele pode ou não ter chegado. Não publique de novo — com internet, toque em Tentar enviar neste ${what === 'Story' ? 'story' : 'momento'} e ele confere sem duplicar.`;
    case 'not-configured':
      return `Salvo só neste aparelho: a nuvem não está configurada neste aparelho. Ele fica guardado aqui até a nuvem voltar.`;
    case 'invalid-media':
      return what === 'Story'
        ? 'Story é só foto: esta mídia não foi enviada e tentar de novo não resolve. Apague este story pendente e publique uma foto nova.'
        : 'Esta mídia não pôde ser enviada e tentar de novo não resolve. Apague este momento pendente e publique um novo momento com outra foto, vídeo ou voz.';
    case 'hidden':
      return 'Este conteúdo foi removido pela moderação e não será reenviado.';
    default:
      return `Salvo só neste aparelho: o servidor não confirmou a publicação. Não publique de novo — toque em Tentar enviar neste ${what === 'Story' ? 'story' : 'momento'}.`;
  }
}


/* ---------------- story só foto: gate de URL ---------------- */

/** Extensões que nunca são foto (vídeo/áudio/animado/vetorial).
 * Vale em qualquer segmento do caminho (`clip.mp4/extra`,
 * `foto.svg/extra`, `voz.mp3?x=1`), não só no fim da URL — era o
 * furo do gate antigo, que só recusava `/video/` e `.gif` no fim e
 * aceitava `image/upload/clip.mp4` como "foto" de story. */
export const NON_PHOTO_MEDIA_EXTENSIONS = [
  'mp4', 'webm', 'mov', 'm4v', 'avi', 'mkv', 'mpeg', 'mpg', '3gp', '3g2',
  'flv', 'wmv', 'ogv', 'mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac',
  'opus', 'weba', 'gif', 'svg', 'svgz',
] as const;

const NON_PHOTO_EXT_RE = new RegExp(
  // Terminador inclui `;`/`&`: `clip.mp4;.jpg` e `clip.mp4&x=1`
  // são vídeo disfarçado, não foto (furo apontado pelo validador).
  `(?:\\.|%2e)(?:${NON_PHOTO_MEDIA_EXTENSIONS.join('|')})(?:[/?#;&%]|$)`,
  'i',
);
/** Formatos que continuam foto numa conversão `f_<formato>`
 * (`f_auto`/`f_jpg`/`f_webp`...). Qualquer outro `f_` — vídeo,
 * áudio, gif, svg, pdf — não é foto, mesmo em `image/upload`. */
export const PHOTO_FORMATS = [
  'jpg', 'jpeg', 'png', 'webp', 'avif', 'heic', 'heif', 'bmp', 'tif', 'tiff',
] as const;

/** Extensões/conversões de vídeo de verdade. `webm` é contêiner
 * ambíguo (vídeo e voz): vale nos dois gates e quem decide é o
 * tipo declarado (`media_type`), igual ao SQL da ponte 087. */
export const VIDEO_MEDIA_EXTENSIONS = [
  'mp4', 'webm', 'mov', 'm4v', 'avi', 'mkv', 'mpeg', 'mpg', '3gp', '3g2',
  'flv', 'wmv', 'ogv',
] as const;

/** Extensões/conversões de áudio de voz (Cloudinary guarda áudio
 * como recurso `video/upload`). `mp4`/`mov` NÃO são áudio aqui:
 * vídeo disfarçado de voz não passa, sem fallback para foto/mp4. */
export const AUDIO_MEDIA_EXTENSIONS = [
  'mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus', 'weba', 'webm',
] as const;

function mediaExtensionRe(extensions: readonly string[]): RegExp {
  return new RegExp(
    `(?:\\.|%2e)(?:${extensions.join('|')})(?:[/?#;&%]|$)`,
    'i',
  );
}

function mediaFormatTransformRe(extensions: readonly string[]): RegExp {
  return new RegExp(
    `(?:^|[/,;])f_(?:${extensions.join('|')})(?:[,/;?#&%:]|$)`,
    'i',
  );
}

/** Conversão `f_<não-foto>` em qualquer segmento de transformação
 * (`f_mp4`, `w_800,f_gif`, `f_pdf`). Nome de arquivo `f_foto.jpg`
 * não é transformação (o valor não termina em separador) e foto
 * legítima com esse nome continua valendo. */
function hasNonPhotoFormatTransform(decoded: string): boolean {
  const allowed = new Set<string>([...PHOTO_FORMATS, 'auto']);
  for (const match of decoded.matchAll(/(?:^|[/,;])f_([a-z0-9]+)(?=[,/;?#&%:]|$)/gi)) {
    if (!allowed.has(match[1].toLowerCase())) return true;
  }
  return false;
}
/** Transformação que vira SVG ou busca mídia de terceiro (proxy):
 * `f_svg`, overlay `l_fetch:<base64>`, tipo `fetch:` e segmento
 * `fetch` — recusados em qualquer URL de mídia/avatar, não só em
 * story. */
const DANGEROUS_MEDIA_TRANSFORM_RE =
  /(?:^|[/,;])(?:f_svg(?:[,/;?#&%]|$)|l_fetch:|fetch:)|(?:^|\/)fetch(?:[/?#;%]|$)/i;

/**
 * Decodifica para o gate até estabilizar (teto de 3 voltas):
 * double encoding não esconde extensão/transformação —
 * `clip%252emp4` vira `clip.mp4`, `l_fetch%3a`/`l_fetch%253a`
 * viram `l_fetch:`, `%252fvideo%252f` vira `/video/`. O trigger
 * SQL normaliza do mesmo jeito (replace de %25/%2e/%2f/%3a/...).
 * Foto legítima com `%25` no nome continua foto: só cai se, depois
 * de decodificar, aparecer extensão/transformação proibida.
 */
export function decodeUrlForMediaGate(url: string): string {
  let decoded = url;
  for (let pass = 0; pass < 3; pass += 1) {
    let next: string;
    try { next = decodeURIComponent(decoded); } catch { break; }
    if (next === decoded) break;
    decoded = next;
  }
  return decoded;
}

function decodedForGate(url: string): string {
  return decodeUrlForMediaGate(url);
}

export function hasNonPhotoMediaExtension(url: unknown): boolean {
  return typeof url === 'string' && NON_PHOTO_EXT_RE.test(decodedForGate(url));
}

export function hasDangerousMediaTransform(url: unknown): boolean {
  return typeof url === 'string' && DANGEROUS_MEDIA_TRANSFORM_RE.test(decodedForGate(url));
}

/**
 * URL pode ser a foto de um story? Só foto de verdade: sem caminho
 * `/video/`, sem extensão de vídeo/áudio/gif/svg em nenhum segmento,
 * sem conversão `f_<não-foto>` e sem `f_svg`/`l_fetch:`/`fetch:`.
 * Foto legítima continua: Cloudinary `image/upload/.../foto.jpg`
 * (com `f_auto`/`w_800`) e Google `*.googleusercontent.com/...=s512`
 * (sem extensão) passam. A allowlist de host continua no wireGuard
 * (`safeStoryPhotoUrl` = allowlist + este gate); o trigger do banco
 * (085/067/078) aplica a mesma regra via API.
 */
export function isStoryPhotoUrlString(url: unknown): url is string {
  if (typeof url !== 'string' || !url) return false;
  if (/^\s*(?:data|javascript|blob|file|vbscript):/i.test(url)) return false;
  const decoded = decodedForGate(url);
  if (/(?:^|\/)video(?:[/?#;]|$)/i.test(decoded)) return false;
  if (NON_PHOTO_EXT_RE.test(decoded)) return false;
  if (hasNonPhotoFormatTransform(decoded)) return false;
  if (DANGEROUS_MEDIA_TRANSFORM_RE.test(decoded)) return false;
  return true;
}

/**
 * URL pode ser o vídeo de um Momento? Espelho do
 * `falou_video_url_ok` (087): só Cloudinary `video/upload` com
 * extensão de vídeo ou conversão `f_<vídeo>`; foto
 * (`image/upload`/`.jpg`), voz (`.mp3`/`f_mp3`) e URL sem formato
 * de vídeo não passam. Conversão de vídeo manda no formato
 * entregue (`f_mp4/voz.mp3` entrega vídeo), mas conversão de
 * áudio/foto/gif/svg junto recusa. A allowlist de host/cloud
 * continua no wireGuard (`safeVideoUrl`).
 */
export function isVideoUrlString(url: unknown): url is string {
  if (typeof url !== 'string' || !url) return false;
  if (/^\s*(?:data|javascript|blob|file|vbscript):/i.test(url)) return false;
  const decoded = decodedForGate(url);
  if (DANGEROUS_MEDIA_TRANSFORM_RE.test(decoded)) return false;
  if (!/(?:^|\/)video\/upload(?:[/?#;]|$)/i.test(decoded)) return false;
  const videoExt = mediaExtensionRe(VIDEO_MEDIA_EXTENSIONS).test(decoded);
  const videoFormat = mediaFormatTransformRe(VIDEO_MEDIA_EXTENSIONS).test(decoded);
  if (!videoExt && !videoFormat) return false;
  const otherFormats = [
    ...AUDIO_MEDIA_EXTENSIONS.filter((ext) => ext !== 'webm'),
    ...PHOTO_FORMATS, 'gif', 'svg', 'svgz',
  ];
  if (mediaFormatTransformRe(otherFormats).test(decoded)) return false;
  if (!videoFormat && mediaExtensionRe(otherFormats).test(decoded)) return false;
  return true;
}

/**
 * URL pode ser a voz de um Momento/mensagem? Espelho do
 * `falou_audio_url_ok` (087): só Cloudinary `video/upload` com
 * extensão de áudio ou conversão `f_<áudio>` (`voz.webm`/`mp3`/
 * `m4a`/`ogg`/`opus`...). Vídeo de verdade (`.mp4`/`.mov`/`f_mp4`)
 * e foto não passam como áudio — sem fallback para foto/mp4.
 * `webm` ambíguo vale aqui porque o tipo declarado é áudio.
 */
export function isAudioUrlString(url: unknown): url is string {
  if (typeof url !== 'string' || !url) return false;
  if (/^\s*(?:data|javascript|blob|file|vbscript):/i.test(url)) return false;
  const decoded = decodedForGate(url);
  if (DANGEROUS_MEDIA_TRANSFORM_RE.test(decoded)) return false;
  if (!/(?:^|\/)video\/upload(?:[/?#;]|$)/i.test(decoded)) return false;
  const audioExt = mediaExtensionRe(AUDIO_MEDIA_EXTENSIONS).test(decoded);
  const audioFormat = mediaFormatTransformRe(AUDIO_MEDIA_EXTENSIONS).test(decoded);
  if (!audioExt && !audioFormat) return false;
  const otherFormats = [
    ...VIDEO_MEDIA_EXTENSIONS.filter((ext) => ext !== 'webm'),
    ...PHOTO_FORMATS, 'gif', 'svg', 'svgz',
  ];
  if (mediaFormatTransformRe(otherFormats).test(decoded)) return false;
  if (!audioFormat && mediaExtensionRe(otherFormats).test(decoded)) return false;
  return true;
}

export interface PendingMomentLike {
  id: string;
  uid: string;
  kind?: 'moment' | 'story';
  mediaType?: string;
  imageUrl?: string;
  text?: string;
  at: number;
  expiresAt?: number;
  cloudSaved?: boolean;
  hidden?: boolean;
  clientId?: string;
}

export const STORY_TTL_MS_SYNC = 24 * 60 * 60 * 1000;

/** Pendente = meu, sem confirmação da nuvem (cloudSaved false ou
 * legado só-local sem o campo), não lapidado/oculto e, se story,
 * foto viva. Post de outra conta neste aparelho nunca entra. */
export function isPendingMoment(
  post: PendingMomentLike,
  myUid: string,
  opts?: { now?: number; tombstones?: ReadonlySet<string>; hiddenIds?: ReadonlySet<string> },
): boolean {
  if (!post || post.uid !== myUid) return false;
  if (post.hidden) return false;
  if (opts?.tombstones?.has(post.id)) return false;
  if (opts?.hiddenIds?.has(post.id)) return false;
  const unconfirmed = post.cloudSaved === false
    || (post.cloudSaved === undefined && post.id.startsWith('local-'));
  if (!unconfirmed) return false;
  if (post.kind === 'story') {
    if (post.mediaType !== 'image' || !isStoryPhotoUrlString(post.imageUrl)) return false;
    const now = opts?.now ?? Date.now();
    if ((post.expiresAt ?? post.at + STORY_TTL_MS_SYNC) <= now) return false;
  }
  return true;
}

/** Pendente de outra conta guardado neste aparelho não aparece nem
 * é reenviado na conta atual (chaves locais antigas eram globais). */
export function isOtherAccountPending(post: PendingMomentLike, myUid: string): boolean {
  if (!post || post.uid === myUid) return false;
  return post.cloudSaved === false
    || (post.cloudSaved === undefined && post.id.startsWith('local-'));
}

/**
 * Story pendente MEU cuja mídia não é foto válida (legado, gate
 * apertado depois, URL fora da allowlist): ele não entra no anel
 * nem no viewer como story normal e nunca é reenviado, mas também
 * não pode sumir em silêncio — quem lista (social.ts) o expõe só
 * como pendente inválido, sem a mídia, com banner "Apagar
 * pendente". Sem isto o filtro de story vivo escondia o pendente
 * e o banner invalid-media ficava inalcançável. Expirado, oculto,
 * confirmado ou de outra conta não é este caso.
 * `isValidPhotoUrl` é a allowlist completa de quem chama
 * (safeStoryPhotoUrl no social); o padrão é só o gate de extensão.
 */
export function isInvalidPendingStory(
  post: PendingMomentLike,
  myUid: string,
  now: number = Date.now(),
  isValidPhotoUrl: (url: unknown) => boolean = isStoryPhotoUrlString,
): boolean {
  if (!post || post.uid !== myUid || post.kind !== 'story' || post.hidden) return false;
  const unconfirmed = post.cloudSaved === false
    || (post.cloudSaved === undefined && post.id.startsWith('local-'));
  if (!unconfirmed) return false;
  if ((post.expiresAt ?? post.at + STORY_TTL_MS_SYNC) <= now) return false;
  return post.mediaType !== 'image' || !isValidPhotoUrl(post.imageUrl);
}

export interface CloudMomentLike {
  id: string;
  uid: string;
  kind?: 'moment' | 'story';
  imageUrl?: string;
  text?: string;
  hidden?: boolean;
  expiresAt?: number;
  at?: number;
}

/** Janela da adoção legada: a cópia que pousou nasceu no insert
 * original, perto do `at` da intenção local (relógio do aparelho ×
 * servidor). Fora da janela, mesma foto/texto é outro post. */
export const MOMENT_ADOPTION_WINDOW_MS = 10 * 60 * 1000;

/**
 * Adoção do legado sem UUID: a cópia já está na nuvem (resposta se
 * perdeu) só quando há EXATAMENTE UM candidato do mesmo UID + mesmo
 * tipo + mesmo texto + mesma imagem (quando há imagem), visível,
 * (story) vivo e criado dentro da janela da intenção. Duplicata,
 * texto diferente ou horário longe nunca adota — ambiguidade vira
 * insert novo com UUID, nunca apaga nem funde post alheio/errado.
 */
function adoptableCloudCandidates<T extends CloudMomentLike>(
  pending: PendingMomentLike,
  cloud: readonly T[],
  now: number,
): T[] {
  const kind = pending.kind === 'story' ? 'story' : 'moment';
  const pendingText = (pending.text ?? '').trim();
  if (!pending.imageUrl && !pendingText) return [];
  return cloud.filter((c) => {
    if (c.uid !== pending.uid || c.hidden) return false;
    if ((c.kind === 'story' ? 'story' : 'moment') !== kind) return false;
    if (kind === 'story' && c.expiresAt != null && c.expiresAt <= now) return false;
    if ((c.text ?? '').trim() !== pendingText) return false;
    if (pending.imageUrl && c.imageUrl !== pending.imageUrl) return false;
    if (!pending.imageUrl && c.imageUrl) return false;
    if (typeof c.at !== 'number' || !Number.isFinite(c.at)) return false;
    return Math.abs(c.at - pending.at) <= MOMENT_ADOPTION_WINDOW_MS;
  });
}

export function findAdoptableCloudMoment<T extends CloudMomentLike>(
  pending: PendingMomentLike,
  cloud: readonly T[],
  now = Date.now(),
): T | null {
  const candidates = adoptableCloudCandidates(pending, cloud, now);
  return candidates.length === 1 ? candidates[0] : null;
}

/** Quantos candidatos de adoção existem: 0, 1 (único) ou 2+ (ambíguo).
 * Delete de legado sem UUID usa isto para não dizer "apagou" quando
 * há cópias ambíguas — apagar as duas poderia apagar post legítimo. */
export function countAdoptableCloudMoments(
  pending: PendingMomentLike,
  cloud: readonly CloudMomentLike[],
  now = Date.now(),
): number {
  return adoptableCloudCandidates(pending, cloud, now).length;
}

/**
 * Pendente local que já tem cópia na nuvem (pousou, mas o aparelho
 * ainda não reconciliou): não exibir os dois no perfil/feed até o
 * retry confirmar. Com UUID é exato (clientId = PK); legado sem UUID
 * só some com candidato único nos mesmos critérios da adoção.
 */
export function isPendingDuplicatedInCloud(
  pending: PendingMomentLike,
  cloud: readonly CloudMomentLike[],
  now = Date.now(),
): boolean {
  if (isMomentClientId(pending.clientId)
      && cloud.some((c) => c.id === pending.clientId && c.uid === pending.uid && !c.hidden)) {
    return true;
  }
  if (isMomentClientId(pending.clientId)) return false;
  return findAdoptableCloudMoment(pending, cloud, now) !== null;
}


/* ---------------- delete pendente (confirmação na nuvem) ---------------- */

/**
 * Exclusão que a nuvem ainda não confirmou (delete durante o envio,
 * sem sessão provada, rede, legado ambíguo). Persistida escopada por
 * UID no aparelho e retentada ao voltar/vincular/reconciliar — sem
 * isto, o delete em voo ignorava o resultado e a cópia que pousou
 * ficava visível para todo mundo, com a tela dizendo que apagou.
 * `cloudId` = UUID conhecido (PK da intenção ou id confirmado);
 * legado sem UUID guarda o retrato do match (tipo/imagem/texto/at)
 * para conferir a cópia antes de dizer que apagou.
 */
export interface PendingMomentDelete {
  uid: string;
  localId: string;
  cloudId?: string;
  kind: 'moment' | 'story';
  imageUrl?: string;
  text?: string;
  at: number;
  queuedAt: number;
}

export function pendingMomentDeleteKey(entry: PendingMomentDelete): string {
  return entry.cloudId ?? entry.localId;
}

/** Entrada só vale para o dono dela e com forma conferível: fila de
 * outra conta neste aparelho nunca apaga nada na conta atual. */
export function isValidPendingMomentDelete(
  raw: unknown,
  uid: string,
): raw is PendingMomentDelete {
  if (!raw || typeof raw !== 'object') return false;
  const e = raw as Partial<PendingMomentDelete>;
  if (e.uid !== uid || typeof e.localId !== 'string' || !e.localId) return false;
  if (e.kind !== 'moment' && e.kind !== 'story') return false;
  if (typeof e.at !== 'number' || !Number.isFinite(e.at)) return false;
  if (e.cloudId !== undefined && !isMomentClientId(e.cloudId)) return false;
  if (!e.cloudId && !e.imageUrl && !(e.text ?? '').trim()) return false;
  if (e.kind === 'story' && !e.cloudId && !isStoryPhotoUrlString(e.imageUrl)) return false;
  return true;
}

/** Enfileira sem duplicar (mesmo cloudId/localId atualiza o retrato)
 * e com teto: fila velha não cresce sem limite no aparelho. */
export function upsertPendingMomentDelete(
  list: readonly PendingMomentDelete[],
  entry: PendingMomentDelete,
): PendingMomentDelete[] {
  const key = pendingMomentDeleteKey(entry);
  return [...list.filter((e) => pendingMomentDeleteKey(e) !== key), entry].slice(-200);
}

/* ---------------- aviso de sincronização do perfil ---------------- */

export type ProfileSyncStatus = 'success' | 'failed' | 'throttled' | 'skipped' | 'uid-changed';

export interface ProfileSyncOutcome {
  status: ProfileSyncStatus;
  message?: string;
}

/**
 * O aviso do Planeta só some com sucesso confirmado. Throttle (30s),
 * remontagem ou sync que nem rodou mantêm o aviso que já estava na
 * tela — era assim que ele "sumia sozinho" sem o perfil subir.
 */
export function nextProfileSyncNotice(current: string, outcome: ProfileSyncOutcome): string {
  switch (outcome.status) {
    case 'success':
      return '';
    case 'failed':
      return outcome.message?.trim() ? outcome.message : current;
    case 'uid-changed':
      return outcome.message?.trim()
        ? outcome.message
        : 'Seu ID foi corrigido no servidor. Feche e abra o app para continuar com o ID certo.';
    case 'throttled':
    case 'skipped':
    default:
      return current;
  }
}

import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../momentos-casa.css';
import { useToast, type ShowToast } from '../lib/useToast';
import type { Profile, RoomInfo } from '../lib/types';
import { randomUid } from '../lib/types';
import type { Contact, MomentPost } from '../lib/social';
import {
  addMomentComment,
  blockUser,
  createMoment,
  createStory,
  deleteOwnMoment,
  deleteOwnMomentComment,
  deleteOwnStory,
  ensureMomentLocal,
  followUser,
  isFollowing,
  listMomentsResult,
  listStories,
  loadFollows,
  loadSeenStoryIds,
  markStorySeenLocal,
  momentCloudFailureMessage,
  retryPendingMoments,
  sendDm,
  unfollowUser,
} from '../lib/social';
import {
  cloudinaryTransform,
  isCloudinaryConfigured,
  momentImageUrl,
  uploadAudioDetailed,
  uploadFailureMessage,
  uploadImageDetailed,
  uploadVideoDetailed,
} from '../lib/cloudinary';
import {
  getFollowerCountsOnCloud,
  getPresenceOnCloud,
  getProfilesOnCloud,
  isFreshRoomPresence,
  listRecentProfiles,
  listRooms,
  markStoryViewOnCloud,
  PLANET_ONLINE_WINDOW_MS,
} from '../lib/db';
import { getSupabase, uniqueChannelTopic } from '../lib/supabase';
import {
  applyRealtimeReaction,
  classifyReactionError,
  isReactionPet,
  mergeCloudReactions,
  MOMENT_REACTIONS,
  optimisticReaction,
  reactionFailureMessage,
  revertReaction,
  type ReactionFailureKind,
  type ReactionPet,
  type ReactionState,
} from '../lib/momentReactions';

export { MOMENT_REACTIONS };
export type { ReactionPet };
import { safeAudioUrl, safeMomentMediaUrl, safeStoryPhotoUrl, safeVideoUrl } from '../lib/wireGuard';
import { PETS } from '../lib/personality';
import { canonicalUid } from '../lib/staff';
import { isOfficialRoom, isOfficialRoomOpen } from '../lib/officialRooms';
import { submitReport, type ReportReason } from '../lib/reports';
import VoicePlayer from './VoicePlayer';
import VoiceRecorder from './VoiceRecorder';
import { displayName, getRemark } from '../lib/remarks';
import { AvatarBadge, Icon } from './icons';
import { SkeletonList } from './Ux';
import { AdminBadges } from './AdminBadge';
import UserProfile from './UserProfile';
import Pet from './Pet';
import PhotoEditorSheet from './PhotoEditorSheet';

/**
 * Casa dos Momentos (aprovado por Gabriel em 2026-12-16):
 * base Casa (stories com anel do pet, turma primeiro, presença que
 * leva à sala) + Diário do Pet (anfitrião compacto 1x/dia,
 * "Guardar no diário × Só hoje", reações-pets) + Palco (Novatos,
 * grade densa só em Descobrir, reação que voa, denúncia completa,
 * placa do dono no story). Comentar/responder é só texto e reação
 * (correção de Gabriel: sem resposta em áudio nos Momentos);
 * publicar foto/vídeo/voz continua.
 *
 * Final criativa 2x (88/100, 2026-12-17): dobra compacta sem
 * subtítulo, anfitrião em linha fina, foto maior, reações em linha
 * única (top-2 + "+ pets" abre os 6), stories com ponto online e
 * motivo/tempo restante, e nenhum aviso de vazio — aba quieta vira
 * gente real (na sala/online/popular/seguindo/novato) + grade.
 * Erro de conexão continua honesto com "Tentar de novo".
 *
 * Servidor: reações tipadas, comunicado fixado do dono e media_type
 * no diário vivem na migração 067 (RPCs). Antes dela, reação sem
 * confirmação do servidor reverte com aviso honesto — nunca
 * sucesso falso guardado no aparelho, nunca botão morto.
 * Presença só de sala PÚBLICA (lista pública de salas): sala
 * privada não aparece; sala com senha não mostra ocupantes.
 */

function timeAgo(at: number): string {
  const diff = Date.now() - at;
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} d`;
  return new Date(at).toLocaleDateString('pt-BR');
}

function petColor(petId?: string): string {
  return PETS.find((p) => p.id === petId)?.color ?? '#8b5cf6';
}

/* ---------------- reações-pets (os 6 oficiais) ----------------
 * Lógica pura em lib/momentReactions. Servidor manda: otimista sem
 * confirmação reverte, espelho local só guarda reação CONFIRMADA
 * (chave v2; a v1 do sucesso falso pré-067 nunca mais é lida). */

const REACTIONS_LOCAL_KEY = 'fallou.momentos.reacoes.v2';
const HIDDEN_LOCAL_KEY = 'fallou.momentos.ocultos.v1';
const PIN_LOCAL_KEY = 'fallou.momentos.fixado.v1';
const HOST_SEEN_KEY = 'fallou.momentos.anfitriao.v1';

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* sem storage: vale só nesta sessão */
  }
}

/** Espelho só do que o servidor já confirmou (nunca otimista).
 * Em lote: uma leitura/escrita por releitura, não uma por post. */
function saveLocalReactions(
  myUid: string,
  entries: ReadonlyArray<readonly [string, ReactionPet | null]>,
): void {
  if (entries.length === 0) return;
  const all = readJson<Record<string, Record<string, ReactionPet>>>(REACTIONS_LOCAL_KEY, {});
  const mine = { ...(all[myUid] ?? {}) };
  for (const [postId, pet] of entries) {
    if (pet) mine[postId] = pet;
    else delete mine[postId];
  }
  all[myUid] = mine;
  writeJson(REACTIONS_LOCAL_KEY, all);
}
function saveLocalReaction(myUid: string, postId: string, pet: ReactionPet | null): void {
  saveLocalReactions(myUid, [[postId, pet]]);
}

interface ReactionsFetch {
  /** Null = RPC não respondeu: manter confirmado, não inventar. */
  map: Map<string, ReactionState> | null;
  failure?: ReactionFailureKind;
}

/** Contagens + minha reação pela RPC da 067. */
async function fetchReactionsOnCloud(postIds: string[]): Promise<ReactionsFetch> {
  const sb = getSupabase();
  const ids = [...new Set(postIds.filter((id) => !id.startsWith('local-')))].slice(0, 200);
  if (!sb) return { map: null, failure: 'offline' };
  if (ids.length === 0) return { map: new Map() };
  try {
    const { data, error } = await sb.rpc('moment_reaction_counts', { p_post_ids: ids });
    if (error) return { map: null, failure: classifyReactionError(error) };
    if (!Array.isArray(data)) return { map: null, failure: 'network' };
    const map = new Map<string, ReactionState>();
    for (const row of data as { post_id: string; reaction: string; total: number; mine: boolean }[]) {
      if (!isReactionPet(row.reaction)) continue;
      const st = map.get(row.post_id) ?? { counts: {} };
      st.counts[row.reaction] = Math.max(0, Number(row.total) || 0);
      if (row.mine) st.mine = row.reaction;
      map.set(row.post_id, st);
    }
    return { map };
  } catch (error) {
    return { map: null, failure: classifyReactionError(error) };
  }
}

/** Liga/desliga/troca no servidor. Só `ok` é sucesso; o resto
 * volta com o motivo para a tela desfazer o otimista e avisar. */
async function setReactionOnCloud(
  postId: string,
  pet: ReactionPet | null,
): Promise<{ ok: true } | { ok: false; failure: ReactionFailureKind }> {
  const sb = getSupabase();
  if (postId.startsWith('local-')) return { ok: false, failure: 'local-post' };
  if (!sb) return { ok: false, failure: 'offline' };
  try {
    const { data, error } = await sb.rpc('set_moment_reaction', {
      p_post_id: postId,
      p_reaction: pet,
    });
    if (error) return { ok: false, failure: classifyReactionError(error) };
    return data === true ? { ok: true } : { ok: false, failure: 'rejected' };
  } catch (error) {
    return { ok: false, failure: classifyReactionError(error) };
  }
}

/* ---------------- presença: autor agora numa sala pública ---------------- */

export interface AuthorPresence {
  room: RoomInfo;
  /** Ocupantes só em sala pública SEM senha; com senha, nunca. */
  participants?: number;
}

/**
 * Quem está agora em qual sala — SÓ salas públicas da lista pública.
 * Sala privada não entra na consulta nem no resultado (nem a
 * existência dela vaza); sala com senha aparece pelo nome público
 * (já está no lobby) mas sem contagem de ocupantes, e a entrada
 * continua passando pela tela de senha do App.
 */
async function fetchAuthorPresence(uids: string[]): Promise<Map<string, AuthorPresence>> {
  const out = new Map<string, AuthorPresence>();
  const sb = getSupabase();
  const numeric = [...new Set(uids.map(Number).filter((n) => Number.isFinite(n) && n > 0))];
  if (!sb || numeric.length === 0) return out;
  try {
    const [rooms, membersRes, lastSeen] = await Promise.all([
      listRooms(),
      sb.from('room_members').select('room_id,uid,joined_at').in('uid', numeric),
      getPresenceOnCloud(numeric).catch(() => new Map<number, number>()),
    ]);
    if (!rooms || membersRes.error || !membersRes.data) return out;
    // Oficial fechada não vaza presença nos Momentos: nem nome da
    // sala nem botão Entrar para sala que não está aberta.
    const publicByDbId = new Map(
      rooms
        .filter((r) => r.dbId && !r.isPrivate && (!isOfficialRoom(r) || isOfficialRoomOpen(r)))
        .map((r) => [r.dbId as string, r]),
    );
    for (const m of membersRes.data as { room_id: string; uid: number; joined_at?: string | null }[]) {
      const room = publicByDbId.get(m.room_id);
      if (!room) continue; // privada ou fora da lista pública: silêncio total
      if (!isFreshRoomPresence(m.joined_at, lastSeen.get(m.uid))) continue;
      out.set(String(m.uid), {
        room,
        participants: room.hasPassword ? undefined : room.participants,
      });
    }
  } catch {
    /* presença é enfeite útil, nunca trava o feed */
  }
  return out;
}

function PresenceStrip({
  presence,
  authorName,
  onJoin,
  compact = false,
}: {
  presence: AuthorPresence;
  authorName: string;
  onJoin?: (room: RoomInfo) => void;
  compact?: boolean;
}) {
  const { room, participants } = presence;
  return (
    <div
      className={`mom-presence flex items-center gap-2 rounded-2xl ${compact ? 'px-3 py-1.5' : 'mt-2.5 px-3 py-2'}`}
      data-testid="momento-presenca"
    >
      <span className="mom-presence-dot h-2 w-2 shrink-0 rounded-full" aria-hidden="true" />
      <p className="min-w-0 flex-1 text-[13px] leading-snug text-paper">
        <span className="font-semibold">{authorName}</span> está agora na sala{' '}
        <span className="font-semibold text-voicecyan">{room.name}</span>
        {participants != null && participants > 0 && (
          <span className="text-mist"> · {participants} {participants === 1 ? 'pessoa' : 'pessoas'}</span>
        )}
        {room.hasPassword && <span className="text-mist"> · com senha</span>}
      </p>
      {onJoin && (
        <button
          onClick={() => onJoin(room)}
          data-testid="momento-entrar-sala"
          className="flex min-h-[44px] shrink-0 items-center gap-1 rounded-full bg-voicecyan px-4 text-sm font-bold text-inkdeep active:scale-95"
        >
          Entrar
          <Icon name="arrowRight" size={15} />
        </button>
      )}
    </div>
  );
}

/* ---------------- dono UID 1 / equipe (derivado do uid do servidor) ---------------- */

/**
 * O selo nasce do uid que veio na linha do servidor (moments_posts.uid),
 * nunca de nome, texto ou item: imitar o nome não cria a faixa, e o
 * INSERT de uid=1 exige a sessão verificada do dono no banco.
 * Sem escudo genérico novo — o selo único vem de outra frente/Gemini;
 * aqui é faixa + foil no avatar/story, cartão do mesmo tamanho.
 */
function OwnerStrip({ uid }: { uid: string }) {
  const n = canonicalUid(uid);
  if (n === 1) {
    return (
      <p className="mom-owner-strip mt-2 flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-bold" data-testid="momento-dono-faixa">
        <Icon name="crown" size={14} /> Dono do Fallou · UID 1
      </p>
    );
  }
  if (n === 2 || n === 3) {
    return (
      <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-brand/20 px-3 py-1 text-[12px] font-semibold text-paper ring-1 ring-brand/50" data-testid="momento-equipe-faixa">
        Equipe Fallou · UID {n}
      </p>
    );
  }
  return null;
}

function OwnerAvatar({
  name, color, size, imageUrl, frameId, uid,
}: {
  name: string; color: string; size: number; imageUrl?: string; frameId?: string; uid: string;
}) {
  const isOwner = canonicalUid(uid) === 1;
  if (!isOwner) {
    return <AvatarBadge name={name} color={color} size={size} imageUrl={imageUrl} frameId={frameId} ownerUid={uid} />;
  }
  return (
    <span className="mom-owner-foil inline-block shrink-0 rounded-full p-[2.5px]" data-testid="momento-dono-anel">
      <span className="block rounded-full bg-ink p-[1.5px]">
        <AvatarBadge name={name} color={color} size={size} imageUrl={imageUrl} frameId={frameId} ownerUid={uid} />
      </span>
    </span>
  );
}

/* ---------------- denúncia completa / ocultar / bloquear ---------------- */

const REPORT_OPTIONS: { value: string; label: string; hint: string; map: ReportReason }[] = [
  { value: 'nudez', label: 'Nudez ou conteúdo sexual', hint: 'Foto, vídeo ou fala sexual imprópria', map: 'conteudo' },
  { value: 'menor', label: 'Menor de idade ou risco a menor', hint: 'Criança/adolescente em risco ou conteúdo envolvendo menor', map: 'conteudo' },
  { value: 'assedio', label: 'Assédio ou ameaça', hint: 'Ofensas, ameaças ou perseguição', map: 'assedio' },
  { value: 'odio', label: 'Ódio ou discriminação', hint: 'Ataque a pessoa ou grupo protegido', map: 'assedio' },
  { value: 'golpe', label: 'Golpe ou fraude', hint: 'Pedido de dinheiro, Pix, link falso ou promessa enganosa', map: 'spam' },
  { value: 'spam', label: 'Spam', hint: 'Propaganda, links suspeitos ou flood', map: 'spam' },
  { value: 'violencia', label: 'Violência ou automutilação', hint: 'Ameaça, incentivo ou exposição de violência', map: 'conteudo' },
  { value: 'direitos', label: 'Direitos autorais / minha foto', hint: 'Uso da minha foto, música, texto ou obra sem permissão', map: 'direitos-autorais' },
  { value: 'outro', label: 'Outro motivo', hint: 'Descreva abaixo', map: 'outro' },
];

function MomentReportSheet({
  post, me, onClose, onNotice, onHide, onBlock,
}: {
  post: MomentPost;
  me: Profile;
  onClose: () => void;
  onNotice: ShowToast;
  onHide: (postId: string) => void;
  onBlock: (post: MomentPost) => void;
}) {
  const [reason, setReason] = useState(REPORT_OPTIONS[0]);
  const [details, setDetails] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<'synced' | 'local' | 'duplicate' | null>(null);
  useBackClose(true, onClose, BACK_PRIORITY.modal, 'denunciar-momento');

  const send = async () => {
    if (sending || sent) return;
    setSending(true);
    const { synced, duplicate } = await submitReport({
      reporterUid: me.uid,
      targetUid: post.uid,
      targetType: 'user',
      targetName: post.authorName,
      reason: reason.map,
      // Motivo completo + id do post viajam no detalhe: a fila de
      // moderação vê exatamente o que foi denunciado, sem migração.
      details: `[Momentos: ${reason.label}] post ${post.id}${details.trim() ? ` — ${details.trim()}` : ''}`.slice(0, 200),
    }).catch(() => ({ synced: false, duplicate: false }));
    setSending(false);
    setSent(duplicate ? 'duplicate' : synced ? 'synced' : 'local');
  };

  return (
    <div className="fixed inset-0 z-[85] flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center" role="dialog" aria-label="Denunciar momento">
      <div className="max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-3xl bg-panel2 p-5 ring-1 ring-paper/15">
        <div className="flex items-center justify-between gap-3">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-paper">
            <Icon name="flag" size={20} /> Denunciar momento
          </h3>
          <button onClick={onClose} className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90" aria-label="Fechar">
            <Icon name="close" size={18} />
          </button>
        </div>
        {sent ? (
          <div className="mt-4">
            <p className="flex items-center gap-2 text-sm font-medium text-paper">
              <Icon name="check" size={18} className="text-mist" />
              {sent === 'duplicate' ? 'Você já denunciou este caso.' : 'Denúncia enviada.'}
            </p>
            <p className="mt-2 text-sm leading-relaxed text-faint">
              {sent === 'synced'
                ? 'Nossa equipe vai analisar. Você também pode ocultar este momento ou bloquear a pessoa agora.'
                : sent === 'duplicate'
                  ? 'Sua denúncia das últimas 24 horas já está registrada.'
                  : 'Ela ficou guardada só neste aparelho (a nuvem não confirmou). Tentamos enviar de novo na próxima denúncia.'}
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button onClick={() => { onHide(post.id); onClose(); }} className="min-h-[44px] rounded-full bg-paper/10 px-3 text-sm font-semibold text-paper ring-1 ring-paper/20 active:scale-95">
                Ocultar momento
              </button>
              <button onClick={() => { onBlock(post); onClose(); }} className="min-h-[44px] rounded-full bg-red-500/20 px-3 text-sm font-semibold text-red-200 ring-1 ring-red-400/40 active:scale-95">
                Bloquear pessoa
              </button>
            </div>
            <button onClick={onClose} className="mt-3 min-h-[44px] w-full rounded-full bg-brand text-sm font-semibold text-paper active:scale-95">
              Fechar
            </button>
          </div>
        ) : (
          <>
            <p className="mt-2 text-sm leading-relaxed text-faint">
              A denúncia é anônima para {displayName(post.uid, post.authorName)}.
            </p>
            <div className="mt-4 space-y-2">
              {REPORT_OPTIONS.map((r) => (
                <button
                  key={r.value}
                  onClick={() => setReason(r)}
                  data-testid={`momento-denuncia-${r.value}`}
                  aria-pressed={reason.value === r.value}
                  className={`flex min-h-[44px] w-full items-start gap-3 rounded-2xl px-3 py-2.5 text-left ring-1 active:scale-[0.99] ${
                    reason.value === r.value ? 'bg-paper/15 ring-paper/40' : 'bg-panel ring-paper/10'
                  }`}
                >
                  <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ring-2 ${reason.value === r.value ? 'bg-brand ring-brand' : 'ring-paper/30'}`}>
                    {reason.value === r.value && <Icon name="check" size={12} className="text-paper" />}
                  </span>
                  <span>
                    <span className="block text-sm font-medium text-paper">{r.label}</span>
                    <span className="block text-xs text-faint">{r.hint}</span>
                  </span>
                </button>
              ))}
            </div>
            <textarea
              value={details}
              onChange={(e) => setDetails(e.target.value.slice(0, 140))}
              placeholder="Descreva o que aconteceu (opcional)"
              rows={2}
              className="mt-3 w-full resize-none rounded-2xl bg-panel px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/10 placeholder:text-faint/50 focus:ring-paper/40"
            />
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button onClick={() => { onHide(post.id); onClose(); onNotice('Momento ocultado neste aparelho.', { kind: 'info' }); }} className="min-h-[44px] rounded-full bg-paper/10 px-3 text-sm font-semibold text-paper ring-1 ring-paper/20 active:scale-95">
                Só ocultar
              </button>
              <button onClick={() => { onBlock(post); onClose(); }} className="min-h-[44px] rounded-full bg-red-500/20 px-3 text-sm font-semibold text-red-200 ring-1 ring-red-400/40 active:scale-95">
                Bloquear pessoa
              </button>
            </div>
            <button
              onClick={() => void send()}
              disabled={sending}
              data-testid="momento-denuncia-enviar"
              className="mt-3 min-h-[48px] w-full rounded-full bg-brand text-sm font-bold text-paper disabled:opacity-50 active:scale-95"
            >
              {sending ? 'Enviando...' : 'Enviar denúncia'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/* ---------------- mídia do cartão ---------------- */

function inferMediaType(post: MomentPost): 'image' | 'video' | 'audio' | 'text' {
  // Tipo declarado manda, inclusive text (texto com mídia
  // pendurada não exibe a mídia) e tipo que não existe vira
  // texto sem mídia. Só o legado sem mediaType infere, e pelo
  // gate que a URL passa — não pela extensão crua (webm
  // ambíguo é vídeo, como na leitura da nuvem/espelho).
  if (post.mediaType) {
    return ['image', 'video', 'audio', 'text'].includes(post.mediaType)
      ? post.mediaType
      : 'text';
  }
  if (!post.imageUrl) return 'text';
  const videoUrl = safeVideoUrl(post.imageUrl);
  const audioUrl = safeAudioUrl(post.imageUrl);
  if (audioUrl && !videoUrl) return 'audio';
  if (videoUrl) return 'video';
  if (safeStoryPhotoUrl(post.imageUrl)) return 'image';
  return 'text';
}

/** Miniatura leve p/ grade: nunca baixa o vídeo inteiro. A URL
 * passa pelo gate do tipo declarado antes de virar miniatura:
 * foto é foto estrita e capa de vídeo só nasce de vídeo válido. */
function thumbUrl(post: MomentPost): string | undefined {
  const kind = inferMediaType(post);
  const media = safeMomentMediaUrl(post.imageUrl, kind);
  if (!media) return undefined;
  if (kind === 'image') {
    return cloudinaryTransform(media, 'w_400,h_520,c_fill,q_auto,f_auto');
  }
  if (kind === 'video') {
    // Capa do vídeo pelo Cloudinary (quadro inicial como imagem).
    const jpg = media.replace(/\.(mp4|mov|webm)(\?.*)?$/i, '.jpg');
    return cloudinaryTransform(jpg, 'so_0,w_400,h_520,c_fill,q_auto,f_auto');
  }
  return undefined;
}

function PostMedia({ post, dense = false }: { post: MomentPost; dense?: boolean }) {
  const kind = inferMediaType(post);
  // Dispatch pelo tipo também na exibição: audio+mp4/jpg não
  // toca, video+jpg não vira foto, image+mp4 não vira vídeo e
  // text não tem mídia — sem fallback entre gates.
  const media = safeMomentMediaUrl(post.imageUrl, kind);
  if (!media) return null;
  if (kind === 'audio') {
    return (
      <div className="mt-2.5 flex items-center gap-3 rounded-2xl bg-panel2 px-3 py-2 ring-1 ring-paper/10">
        <Pet size={40} petId={post.authorPetId} />
        <VoicePlayer url={media} />
      </div>
    );
  }
  if (kind === 'video') {
    return (
      <video
        src={media}
        poster={thumbUrl(post)}
        controls
        playsInline
        preload="none"
        className={`mom-card-video mt-2.5 w-full rounded-2xl object-cover ring-1 ring-paper/10 ${dense ? 'max-h-56' : ''}`}
      />
    );
  }
  return (
    <img
      src={cloudinaryTransform(media, 'w_800,c_limit,q_auto,f_auto')}
      alt=""
      loading="lazy"
      className={`mom-card-photo mt-2.5 w-full rounded-2xl object-cover ring-1 ring-paper/10 ${dense ? 'max-h-56' : ''}`}
    />
  );
}

/* ---------------- cartão do momento ---------------- */

export interface MomentCardActions {
  onReact: (post: MomentPost, pet: ReactionPet) => void;
  onOpenUser?: (c: Contact) => void;
  onDeleted?: (postId: string) => void;
  onNotice?: ShowToast;
  onJoinRoom?: (room: RoomInfo) => void;
  onReport?: (post: MomentPost) => void;
  onHide?: (postId: string) => void;
  onPin?: (post: MomentPost) => void;
  onRetry?: (post: MomentPost) => void;
}

export function MomentCard({
  post, me, reactions, presence, pinned = false, flyPet, flySeq = 0, reacting = false, actions,
}: {
  post: MomentPost;
  me: Profile;
  reactions?: ReactionState;
  presence?: AuthorPresence;
  pinned?: boolean;
  /** Pet subindo neste cartão: só reação CONFIRMADA (minha ou de outro). */
  flyPet?: ReactionPet | null;
  /** Muda a cada voo para a animação reiniciar mesmo com o mesmo pet. */
  flySeq?: number;
  /** Minha reação aguardando o servidor: botões travados, sem fila. */
  reacting?: boolean;
  actions: MomentCardActions;
}) {
  const [showComments, setShowComments] = useState(false);
  const [comment, setComment] = useState('');
  const [comments, setComments] = useState(post.comments);
  const [sendingComment, setSendingComment] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showAllReactions, setShowAllReactions] = useState(false);
  useBackClose(menuOpen, () => setMenuOpen(false), BACK_PRIORITY.sheet, 'menu-momento');
  useBackClose(confirmDelete, () => setConfirmDelete(false), BACK_PRIORITY.modal, 'confirmar-apagar-momento');
  const isMine = post.uid === me.uid;
  const isOwner = canonicalUid(post.uid) === 1;
  const myPet = (MOMENT_REACTIONS.some((r) => r.pet === me.petId) ? me.petId : 'carismatico') as ReactionPet;
  const totalReactions = MOMENT_REACTIONS.reduce((n, r) => n + (reactions?.counts[r.pet] ?? 0), 0);
  // Linha única: minha reação (botão principal) + top-2 dos outros
  // pets com contagem; "+ pets" abre os 6 oficiais — nenhum some.
  const topReactions = MOMENT_REACTIONS
    .filter((r) => r.pet !== reactions?.mine && (reactions?.counts[r.pet] ?? 0) > 0)
    .sort((a, b) => (reactions?.counts[b.pet] ?? 0) - (reactions?.counts[a.pet] ?? 0))
    .slice(0, 2);

  useEffect(() => {
    setComments((cur) => {
      const ids = new Set(post.comments.map((c) => c.id));
      const localOnly = cur.filter((c) => !ids.has(c.id));
      return [...post.comments, ...localOnly].sort((a, b) => a.at - b.at);
    });
  }, [post.comments]);

  const sendComment = async () => {
    const text = comment.trim();
    if (!text || sendingComment) return;
    setSendingComment(true);
    setComment('');
    ensureMomentLocal(post);
    const { post: next, cloudSaved } = await addMomentComment(post.id, {
      id: randomUid(), uid: me.uid, name: me.name, text: text.slice(0, 200), at: Date.now(),
    }).catch(() => ({ post: null, cloudSaved: false }));
    setSendingComment(false);
    if (next) {
      setComments((cur) => {
        const ids = new Set(next.comments.map((c) => c.id));
        return [...next.comments, ...cur.filter((c) => !ids.has(c.id))].sort((a, b) => a.at - b.at);
      });
    } else {
      setComment(text);
    }
    if (!cloudSaved) {
      actions.onNotice?.('Comentário salvo só neste aparelho — a nuvem não confirmou. Confira a internet.', { kind: 'warning' });
    }
  };

  const deletePost = async () => {
    const { cloudDeleted } = await deleteOwnMoment(post, me.uid).catch(() => ({ cloudDeleted: false }));
    actions.onDeleted?.(post.id);
    actions.onNotice?.(cloudDeleted
      ? 'Momento apagado.'
      : 'Momento apagado neste aparelho. A nuvem ainda não confirmou a exclusão para todo mundo.',
    { kind: cloudDeleted ? 'success' : 'warning' });
  };

  const deleteComment = async (commentId: string) => {
    const target = comments.find((c) => c.id === commentId);
    if (!target) return;
    setComments((cur) => cur.filter((c) => c.id !== commentId));
    const { cloudDeleted } = await deleteOwnMomentComment(post.id, target, me.uid).catch(() => ({ cloudDeleted: false }));
    if (!cloudDeleted) actions.onNotice?.('Comentário apagado neste aparelho. A nuvem ainda não confirmou a exclusão.', { kind: 'warning' });
  };

  return (
    <article className="tab-card relative rounded-3xl p-3.5" data-testid={`momento-cartao-${post.id}`}>
      {flyPet && (
        <span key={flySeq} className="mom-fly bottom-16 right-8" aria-hidden="true">
          <Pet size={44} petId={flyPet} />
        </span>
      )}
      {pinned && (
        <p className="mb-2 flex items-center gap-1.5 text-[12px] font-bold text-solargoldsoft">
          <Icon name="pin" size={14} /> Comunicado fixado
        </p>
      )}
      <div className="flex items-center gap-2.5">
        <button
          onClick={() => actions.onOpenUser?.({ uid: post.uid, name: post.authorName, color: post.authorColor, avatarUrl: post.authorAvatarUrl })}
          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 text-left active:opacity-70"
        >
          <OwnerAvatar name={post.authorName} color={post.authorColor} size={44} imageUrl={post.authorAvatarUrl} frameId={post.authorFrameId} uid={post.uid} />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5">
              <span className="truncate font-bold text-paper">{displayName(post.uid, post.authorName)}</span>
              <AdminBadges uid={post.uid} size={14} />
              {post.authorPetId && <Pet size={24} petId={post.authorPetId} />}
            </span>
            <span className="block truncate text-xs text-faint">
              {getRemark(post.uid) ? `${post.authorName} · ` : ''}UID {post.uid} · {timeAgo(post.at)}
              {post.kind === 'story' ? ' · some em 24h' : ''}
            </span>
          </span>
        </button>
        {!isMine && !isOwner && actions.onOpenUser && (
          <FollowButton uid={post.uid} name={post.authorName} color={post.authorColor} avatarUrl={post.authorAvatarUrl} me={me} onNotice={actions.onNotice} />
        )}
        <div className="relative shrink-0">
          <button
            onClick={() => setMenuOpen((v) => !v)}
            className="flex h-11 w-11 items-center justify-center rounded-full text-faint active:scale-90 active:bg-paper/10"
            aria-label="Opções do momento"
            aria-expanded={menuOpen}
            data-testid={`momento-menu-${post.id}`}
          >
            <Icon name="dots" size={19} />
          </button>
          {menuOpen && (
            <div className="absolute right-0 top-12 z-20 w-56 overflow-hidden rounded-2xl bg-panel2 py-1 shadow-2xl ring-1 ring-paper/15">
              {isMine && canonicalUid(me.uid) === 1 && actions.onPin && (
                <button onClick={() => { setMenuOpen(false); actions.onPin?.(post); }} className="flex min-h-[44px] w-full items-center gap-2 px-4 text-left text-sm font-medium text-paper active:bg-paper/10">
                  <Icon name="pin" size={16} /> {pinned ? 'Desfixar comunicado' : 'Fixar como comunicado'}
                </button>
              )}
              {isMine && (
                <button onClick={() => { setMenuOpen(false); setConfirmDelete(true); }} className="flex min-h-[44px] w-full items-center gap-2 px-4 text-left text-sm font-medium text-red-200 active:bg-paper/10" data-testid={`momento-delete-${post.id}`}>
                  <Icon name="trash" size={16} /> Apagar meu momento
                </button>
              )}
              {!isMine && actions.onHide && (
                <button onClick={() => { setMenuOpen(false); actions.onHide?.(post.id); actions.onNotice?.('Momento ocultado neste aparelho.', { kind: 'info' }); }} className="flex min-h-[44px] w-full items-center gap-2 px-4 text-left text-sm font-medium text-paper active:bg-paper/10">
                  <Icon name="eyeOff" size={16} /> Ocultar este momento
                </button>
              )}
              {!isMine && !isOwner && actions.onReport && (
                <button onClick={() => { setMenuOpen(false); actions.onReport?.(post); }} className="flex min-h-[44px] w-full items-center gap-2 px-4 text-left text-sm font-medium text-paper active:bg-paper/10" data-testid={`momento-denunciar-${post.id}`}>
                  <Icon name="flag" size={16} /> Denunciar ou bloquear
                </button>
              )}
              {isOwner && !isMine && (
                <p className="px-4 py-3 text-xs leading-relaxed text-faint">
                  Publicação do dono do Fallou. Para falar com a casa, responda nos comentários.
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {isMine && (post.cloudSaved === false || (post.cloudSaved === undefined && post.id.startsWith('local-'))) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-2xl bg-panel2 px-3 py-2 ring-1 ring-hotrose/40" role="status">
          <span className="text-xs font-bold text-paper">Só neste aparelho</span>
          <span className="min-w-0 flex-1 text-xs leading-relaxed text-faint">
            {post.cloudErrorKind === 'invalid-media'
              ? 'Esta mídia não pode ser enviada e tentar de novo não resolve. Apague este pendente e publique um novo momento com outra foto, vídeo ou voz.'
              : 'A nuvem ainda não confirmou este momento. Ele fica guardado aqui, sem duplicar.'}
          </span>
          {post.cloudErrorKind === 'invalid-media' ? (
            <button
              onClick={() => setConfirmDelete(true)}
              data-testid={`momento-apagar-pendente-${post.id}`}
              className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full bg-red-500 px-3.5 text-xs font-semibold text-white active:scale-95"
            >
              <Icon name="trash" size={14} /> Apagar pendente
            </button>
          ) : actions.onRetry && (
            <button
              onClick={() => actions.onRetry?.(post)}
              data-testid={`momento-tentar-enviar-${post.id}`}
              className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full bg-brand px-3.5 text-xs font-semibold text-paper active:scale-95"
            >
              <Icon name="refresh" size={14} /> Tentar enviar
            </button>
          )}
        </div>
      )}

      <OwnerStrip uid={post.uid} />
      {presence && post.uid !== me.uid && (
        <PresenceStrip presence={presence} authorName={displayName(post.uid, post.authorName)} onJoin={actions.onJoinRoom} />
      )}

      {isMine && confirmDelete && (
        <div className="mt-3 flex items-center gap-2 rounded-2xl bg-panel2 px-3 py-2.5 ring-1 ring-paper/10">
          <p className="flex-1 text-sm font-medium text-paper">Apagar este momento?</p>
          <button onClick={() => setConfirmDelete(false)} className="min-h-[44px] rounded-full bg-paper/10 px-3 text-xs font-medium text-paper active:scale-95">Cancelar</button>
          <button onClick={() => void deletePost()} className="min-h-[44px] rounded-full bg-red-500 px-3 text-xs font-semibold text-white active:scale-95">Apagar</button>
        </div>
      )}

      <PostMedia post={post} />
      {post.text.trim() && (
        <p className="mt-2.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-paper [overflow-wrap:anywhere]">{post.text}</p>
      )}

      {/* Reagir num toque, linha única: botão principal usa o meu
          pet, top-2 dos outros ao lado e "+ pets" abre os 6
          oficiais com nome e contagem — nenhum pet some. */}
      <div className="mom-no-scrollbar -mx-1 mt-2.5 flex items-center gap-1 overflow-x-auto px-1 pb-0.5">
        <button
          onClick={() => actions.onReact(post, reactions?.mine ?? myPet)}
          disabled={reacting}
          aria-busy={reacting}
          data-testid={`momento-reagir-${post.id}`}
          aria-pressed={Boolean(reactions?.mine)}
          aria-label={reactions?.mine ? 'Tirar minha reação' : 'Reagir com meu pet'}
          className={`flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm active:scale-95 disabled:opacity-60 ${reactions?.mine ? 'bg-brand/25 font-bold text-paper ring-1 ring-brand/60' : 'bg-paper/5 text-faint ring-1 ring-paper/10'} ${reacting ? 'mom-reacting' : ''}`}
        >
          <Pet size={24} petId={reactions?.mine ?? myPet} />
          {reactions?.mine
            ? MOMENT_REACTIONS.find((r) => r.pet === reactions.mine)?.label
            : 'Reagir'}
          {totalReactions > 0 && <span className="text-xs">{totalReactions}</span>}
          {post.likes > 0 && <span className="flex items-center gap-0.5 text-xs"><Icon name="heart" size={13} />{post.likes}</span>}
        </button>
        {topReactions.map((r) => (
          <button
            key={r.pet}
            onClick={() => actions.onReact(post, r.pet)}
            disabled={reacting}
            aria-busy={reacting}
            data-testid={`momento-reacao-top-${r.pet}-${post.id}`}
            aria-pressed={false}
            aria-label={`Reagir: ${r.label}`}
            className="flex min-h-[44px] shrink-0 items-center gap-1 rounded-full bg-paper/5 px-2 text-[12px] text-mist ring-1 ring-paper/10 active:scale-95"
          >
            <Pet size={20} petId={r.pet} />
            <span className="font-semibold">{reactions?.counts[r.pet] ?? 0}</span>
          </button>
        ))}
        <button
          onClick={() => setShowAllReactions((v) => !v)}
          data-testid={`momento-mais-pets-${post.id}`}
          aria-expanded={showAllReactions}
          aria-label={showAllReactions ? 'Fechar reações dos pets' : 'Ver reações dos 6 pets'}
          className={`flex min-h-[44px] shrink-0 items-center rounded-full px-2.5 text-[12px] font-bold active:scale-95 ${showAllReactions ? 'bg-brand/25 text-paper ring-1 ring-brand/60' : 'bg-paper/5 text-mist ring-1 ring-paper/10'}`}
        >
          {showAllReactions ? '− pets' : '+ pets'}
        </button>
        <button
          onClick={() => setShowComments((v) => !v)}
          data-testid={`momento-comentarios-${post.id}`}
          className="ml-auto flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm text-faint active:scale-95"
          aria-label="Comentários"
          aria-expanded={showComments}
        >
          <Icon name="chat" size={18} /> {comments.length}
        </button>
      </div>
      {showAllReactions && (
        <div className="mom-no-scrollbar -mx-1 flex gap-1 overflow-x-auto px-1 pb-0.5" aria-label="Reações dos pets">
          {MOMENT_REACTIONS.map((r) => {
            const count = reactions?.counts[r.pet] ?? 0;
            const active = reactions?.mine === r.pet;
            return (
              <button
                key={r.pet}
                onClick={() => actions.onReact(post, r.pet)}
                disabled={reacting}
                aria-busy={reacting}
                data-testid={`momento-reacao-${r.pet}-${post.id}`}
                aria-pressed={active}
                aria-label={`Reagir: ${r.label}`}
                className={`flex min-h-[44px] shrink-0 items-center gap-1 rounded-full px-2 text-[12px] active:scale-95 ${
                  active ? 'bg-brand/25 font-bold text-paper ring-1 ring-brand/60' : 'bg-paper/5 text-mist ring-1 ring-paper/10'
                }`}
              >
                <Pet size={22} petId={r.pet} />
                {r.label}
                {count > 0 && <span className="font-semibold">{count}</span>}
              </button>
            );
          })}
        </div>
      )}

      {showComments && (
        <div className="mt-2 border-t border-paper/10 pt-3">
          {comments.map((c) => (
            <div key={c.id} className="mt-2 flex items-start gap-2 text-sm leading-relaxed text-mist">
              <p className="min-w-0 flex-1">
                <span className="font-bold text-paper">{displayName(c.uid, c.name)}</span>{' '}
                <AdminBadges uid={c.uid} size={12} /> {c.text}
              </p>
              {c.uid === me.uid && (
                <button onClick={() => void deleteComment(c.id)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-faint active:scale-90 active:bg-paper/10" aria-label="Apagar meu comentário">
                  <Icon name="trash" size={15} />
                </button>
              )}
            </div>
          ))}
          <div className="mt-3 flex items-center gap-2">
            <input
              value={comment}
              onChange={(e) => setComment(e.target.value.slice(0, 200))}
              placeholder="Escreva um comentário..."
              data-testid={`momento-comentar-${post.id}`}
              className="min-h-[44px] w-full rounded-full bg-panel2 px-4 text-sm outline-none ring-1 ring-paper/10 placeholder:text-faint/50 focus:ring-paper/40"
              onKeyDown={(e) => { if (e.key === 'Enter') void sendComment(); }}
            />
            <button onClick={() => void sendComment()} disabled={sendingComment || !comment.trim()} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-paper active:scale-90 disabled:opacity-50" aria-label="Enviar comentário">
              <Icon name="send" size={18} />
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

function FollowButton({
  uid, name, color, avatarUrl, me, onNotice,
}: {
  uid: string; name: string; color: string; avatarUrl?: string; me: Profile;
  onNotice?: ShowToast;
}) {
  const [following, setFollowing] = useState(() => isFollowing(uid));
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (following) {
        await unfollowUser(uid, me.uid);
        setFollowing(false);
      } else {
        await followUser({ uid, name, color, avatarUrl }, me.uid);
        setFollowing(true);
        onNotice?.(`Você agora segue ${name}.`, { kind: 'success' });
      }
    } catch {
      onNotice?.('Não consegui atualizar quem você segue. Confira a internet e tente de novo.', { kind: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      onClick={() => void toggle()}
      disabled={busy}
      data-testid={`momento-seguir-${uid}`}
      className={`min-h-[44px] shrink-0 rounded-full px-3.5 text-xs font-semibold ring-1 active:scale-95 disabled:opacity-50 ${
        following ? 'bg-paper/10 text-paper ring-paper/20' : 'bg-brand text-paper ring-transparent'
      }`}
    >
      {following ? 'Seguindo' : 'Seguir'}
    </button>
  );
}

/* ---------------- stories (24h) ---------------- */

interface StoryGroup {
  uid: string; name: string; color: string; avatarUrl?: string;
  petId?: string; frameId?: string; items: MomentPost[]; allSeen: boolean;
}

interface StorySignals {
  followers: Map<string, number>;
  onlineUids: Set<string>;
  reactions: Record<string, ReactionState>;
}

function storyRotation(uid: string): number {
  // Aleatório de verdade entre usuários reais, mas estável durante o dia:
  // a fileira não pula a cada atualização de 20s e gira de um dia para outro.
  const seed = `${new Date().toDateString()}:${uid}`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967295;
}

function groupStories(
  stories: MomentPost[],
  seen: Set<string>,
  myUid: string,
  signals: StorySignals,
): StoryGroup[] {
  const map = new Map<string, StoryGroup>();
  for (const st of [...stories].sort((a, b) => a.at - b.at)) {
    // Story do Fallou é só foto: vídeo, áudio e texto antigos
    // não voltam, nem story image com mídia que não é foto.
    if (st.mediaType !== 'image' || !st.imageUrl) continue;
    if (!safeStoryPhotoUrl(st.imageUrl)) continue;
    const g = map.get(st.uid) ?? {
      uid: st.uid, name: st.authorName, color: st.authorColor,
      avatarUrl: st.authorAvatarUrl, petId: st.authorPetId, frameId: st.authorFrameId,
      items: [], allSeen: true,
    };
    g.items.push(st);
    if (!seen.has(st.id)) g.allSeen = false;
    map.set(st.uid, g);
  }
  const score = (g: StoryGroup) => {
    const popularity = g.items.reduce((total, item) => {
      const reactionTotal = Object.values(signals.reactions[item.id]?.counts ?? {})
        .reduce((n, count) => n + (count ?? 0), 0);
      return total + reactionTotal * 8 + item.likes * 5 + item.comments.length * 4 + Math.min(item.views, 100);
    }, 0);
    const followers = signals.followers.get(g.uid) ?? 0;
    return (signals.onlineUids.has(g.uid) ? 1000 : 0)
      + Math.log10(followers + 1) * 220
      + Math.min(popularity, 500)
      + storyRotation(g.uid) * 180;
  };
  return [...map.values()].sort((a, b) =>
    Number(canonicalUid(b.uid) === 1) - Number(canonicalUid(a.uid) === 1) ||
    Number(a.uid === myUid) - Number(b.uid === myUid) ||
    Number(a.allSeen) - Number(b.allSeen) ||
    score(b) - score(a) ||
    (b.items[b.items.length - 1]?.at ?? 0) - (a.items[a.items.length - 1]?.at ?? 0));
}

/** Tempo que falta para o story sumir (24h da foto mais nova). */
function storyRemaining(group: StoryGroup): string {
  const latest = group.items[group.items.length - 1]?.at ?? Date.now();
  const leftMs = Math.max(0, latest + 24 * 3600000 - Date.now());
  const hours = Math.floor(leftMs / 3600000);
  if (hours >= 1) return `${hours}h`;
  return `${Math.max(1, Math.ceil(leftMs / 60000))}min`;
}

/**
 * Motivo visível da ordem do story (a rotação online/popular/
 * seguindo já existia no código, ninguém via o porquê): na sala
 * agora > online > já viu > popular > seguindo > tempo restante.
 */
function storyReason(
  group: StoryGroup,
  signals: { presence: Map<string, AuthorPresence>; onlineUids: Set<string>; followingUids: Set<string>; followers: Map<string, number> },
): { label: string; live: boolean } {
  const left = storyRemaining(group);
  if (signals.presence.has(group.uid)) return { label: 'na sala agora', live: true };
  if (signals.onlineUids.has(group.uid)) return { label: `online · ${left}`, live: true };
  if (group.allSeen) return { label: 'já viu', live: false };
  if ((signals.followers.get(group.uid) ?? 0) >= 10) return { label: `popular · ${left}`, live: false };
  if (signals.followingUids.has(group.uid)) return { label: `seguindo · ${left}`, live: false };
  return { label: `some em ${left}`, live: false };
}

function StoriesRow({ profile, groups, presence, onlineUids, followingUids, followers, onOpen, onAdd }: {
  profile: Profile; groups: StoryGroup[];
  presence: Map<string, AuthorPresence>; onlineUids: Set<string>;
  followingUids: Set<string>; followers: Map<string, number>;
  onOpen: (g: StoryGroup) => void; onAdd: () => void;
}) {
  return (
    <section aria-label="Stories de hoje" data-testid="stories-hoje">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="text-base font-bold text-paper">Stories de hoje</h2>
        <span className="text-xs text-faint">foto · somem em 24h</span>
      </div>
    <div className="mom-no-scrollbar -mx-4 overflow-x-auto px-4">
      <div className="flex gap-3">
        <button onClick={onAdd} data-testid="story-add" className="flex min-h-[44px] w-[68px] shrink-0 flex-col items-center gap-0.5 active:scale-95" aria-label="Publicar foto só hoje (story de 24h)">
          <span className="relative">
            <AvatarBadge name={profile.name} color={profile.color} size={58} imageUrl={profile.avatarUrl} frameId={profile.frameId} ownerUid={profile.uid} />
            <span className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-brand text-paper ring-2 ring-ink">
              <Icon name="plus" size={15} />
            </span>
          </span>
          <span className="w-full truncate text-center text-[11px] font-semibold text-paper">Seu story</span>
          <span className="w-full truncate text-center text-[10px] text-faint">só foto</span>
        </button>
        {groups.map((g) => {
          const reason = storyReason(g, { presence, onlineUids, followingUids, followers });
          return (
          <button key={g.uid} onClick={() => onOpen(g)} data-testid={`story-${g.uid}`}
            className="flex min-h-[44px] w-[68px] shrink-0 flex-col items-center gap-0.5 active:scale-95"
            aria-label={`Ver story de ${g.name} (${reason.label})`}>
            <span className="relative">
              <span className={`block rounded-full p-[3px] ${canonicalUid(g.uid) === 1 ? 'mom-owner-foil' : ''}`} style={canonicalUid(g.uid) === 1 ? undefined : {
                background: g.allSeen
                  ? 'rgba(238,241,246,0.18)'
                  : `conic-gradient(from 210deg, ${petColor(g.petId)}, #06b6d4, #ec4899, ${petColor(g.petId)})`,
              }}>
                <span className="block rounded-full bg-ink p-[2px]">
                  <AvatarBadge name={g.name} color={g.color} size={54} imageUrl={g.avatarUrl} frameId={g.frameId} ownerUid={g.uid} />
                </span>
              </span>
              {reason.live && (
                <span className="mom-story-online-dot absolute bottom-0.5 right-0.5 h-3.5 w-3.5 rounded-full ring-2 ring-ink" aria-hidden="true" />
              )}
            </span>
            <span className={`w-full truncate text-center text-[11px] ${g.allSeen && !reason.live ? 'text-faint' : 'font-semibold text-paper'}`}>
              {g.uid === profile.uid ? 'Você' : displayName(g.uid, g.name)}
            </span>
            <span className={`w-full truncate text-center text-[10px] ${reason.live ? 'font-semibold text-voicecyan' : 'text-faint'}`} data-testid={`story-motivo-${g.uid}`}>
              {reason.label}
            </span>
          </button>
          );
        })}
      </div>
    </div>
    </section>
  );
}

function StoryViewer({
  group, profile, presence, reactions, flyPet, flySeq = 0, pendingReactions, onClose, onSeen, onDeleted, onNotice, onJoinRoom, onReact, onReport, onHide, onRetry,
}: {
  group: StoryGroup; profile: Profile; presence?: AuthorPresence;
  reactions: Record<string, ReactionState>; flyPet?: ReactionPet | null; flySeq?: number;
  pendingReactions?: ReadonlySet<string>;
  onClose: () => void; onSeen: (id: string) => void; onDeleted: (id: string) => void;
  onRetry?: (post: MomentPost) => void;
  onNotice: ShowToast; onJoinRoom?: (room: RoomInfo) => void;
  onReact: (post: MomentPost, pet: ReactionPet) => void;
  onReport: (post: MomentPost) => void; onHide: (postId: string) => void;
}) {
  const [index, setIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reply, setReply] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const item = group.items[Math.min(index, group.items.length - 1)];
  useBackClose(true, onClose, BACK_PRIORITY.screen, 'story');
  useBackClose(menuOpen, () => setMenuOpen(false), BACK_PRIORITY.sheet, 'menu-story');
  const [restartTick, setRestartTick] = useState(0);
  const duration = 6000;
  const isOwner = canonicalUid(group.uid) === 1;
  const mine = group.uid === profile.uid;

  useEffect(() => { setProgress(0); setReply(''); setMenuOpen(false); }, [index]);
  useEffect(() => {
    if (!item) return;
    onSeen(item.id);
    void markStoryViewOnCloud(item.id, profile.uid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id]);
  useEffect(() => {
    if (paused || !item || menuOpen) return;
    const started = Date.now() - progress * duration;
    const t = window.setInterval(() => {
      const p = (Date.now() - started) / duration;
      if (p >= 1) {
        window.clearInterval(t);
        if (index < group.items.length - 1) setIndex(index + 1);
        else onClose();
      } else setProgress(p);
    }, 50);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, paused, item?.id, duration, restartTick, menuOpen]);

  const pressAtRef = useRef(0);
  const holdNav = (go: () => void) => ({
    onPointerDown: () => { pressAtRef.current = Date.now(); setPaused(true); },
    onPointerUp: () => setPaused(false),
    onPointerLeave: () => setPaused(false),
    onPointerCancel: () => setPaused(false),
    onClick: () => {
      const heldMs = pressAtRef.current ? Date.now() - pressAtRef.current : 0;
      pressAtRef.current = 0;
      if (heldMs >= 250) return;
      go();
    },
  });
  if (!item) return null;
  const next = () => (index < group.items.length - 1 ? setIndex(index + 1) : onClose());
  const prev = () => {
    // Anterior no primeiro story reinicia a barra, não é toque morto.
    if (index === 0) {
      setProgress(0); setRestartTick((t) => t + 1);
      return;
    }
    setIndex(index - 1);
  };
  const sendReply = () => {
    const text = reply.trim();
    if (!text) return;
    // Responder story é texto (DM privada), por decisão do Gabriel.
    const msg = sendDm(group.uid, `Respondi seu story: ${text}`, profile.uid);
    setReply('');
    onNotice(msg && (msg as { failed?: boolean }).failed
      ? 'Não consegui enviar a resposta agora. Confira a internet e tente de novo.'
      : `Resposta enviada para ${displayName(group.uid, group.name)}.`,
    { kind: msg && (msg as { failed?: boolean }).failed ? 'error' : 'success' });
  };
  const itemReactions = reactions[item.id];
  // Story é só foto também na exibição: mídia fora do gate de foto
  // estrita não renderiza no viewer.
  const storyPhoto = item.mediaType === 'image'
    ? safeStoryPhotoUrl(item.imageUrl)
    : undefined;

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-black" role="dialog" aria-label={`Story de ${group.name}`}>
      <div
        className="relative mx-auto flex h-full w-full max-w-md flex-col overflow-hidden sm:my-4 sm:rounded-[28px]"
        style={{ background: `linear-gradient(160deg, ${petColor(group.petId)}55, #0b0e14 55%)` }}
      >
        {isOwner && <span className="mom-owner-foil pointer-events-none absolute inset-0 z-[6] opacity-70 [mask:linear-gradient(#000_0_0)_content-box,linear-gradient(#000_0_0)] [mask-composite:exclude] p-[3px]" aria-hidden="true" />}
        {storyPhoto && (
          <img src={cloudinaryTransform(storyPhoto, 'w_800,c_limit,q_auto,f_auto')} alt="" className="absolute inset-0 h-full w-full object-cover" />
        )}
        <div className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/60 to-transparent" aria-hidden="true" />
        <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-black/75 to-transparent" aria-hidden="true" />
        {flyPet && (
          <span key={flySeq} className="mom-fly bottom-32 right-10" aria-hidden="true"><Pet size={48} petId={flyPet} /></span>
        )}
        <div className="relative z-10 flex gap-1.5 px-3 pt-3">
          {group.items.map((st, i) => (
            <span key={st.id} className="h-1 flex-1 overflow-hidden rounded-full bg-paper/30">
              <span className="block h-full rounded-full bg-paper" style={{ width: i < index ? '100%' : i === index ? `${Math.round(progress * 100)}%` : '0%' }} />
            </span>
          ))}
        </div>
        <div className="relative z-10 flex items-center gap-2.5 px-3 py-2.5">
          <OwnerAvatar name={group.name} color={group.color} size={38} imageUrl={group.avatarUrl} frameId={group.frameId} uid={group.uid} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 font-semibold text-paper">
              <span className="truncate">{displayName(group.uid, group.name)}</span>
              <AdminBadges uid={group.uid} size={13} />
              {group.petId && <Pet size={22} petId={group.petId} />}
            </span>
            <span className="block text-xs text-paper/70">{timeAgo(item.at)} · some em 24h</span>
          </span>
          {mine && (
            <span className="flex items-center gap-1 rounded-full bg-black/40 px-2.5 py-1 text-xs font-medium text-paper" aria-label={`${item.views} visualizações`}>
              <Icon name="eye" size={14} /> {item.views}
            </span>
          )}
          <div className="relative">
            <button onClick={() => setMenuOpen((v) => !v)} aria-label="Opções do story" aria-expanded={menuOpen} className="flex h-11 w-11 items-center justify-center rounded-full bg-black/40 text-paper active:scale-90">
              <Icon name="dots" size={18} />
            </button>
            {menuOpen && (
              <div className="absolute right-0 top-12 z-20 w-56 overflow-hidden rounded-2xl bg-panel2 py-1 shadow-2xl ring-1 ring-paper/15">
                {mine && (
                  <button
                    className="flex min-h-[44px] w-full items-center gap-2 px-4 text-left text-sm font-medium text-red-200 active:bg-paper/10"
                    onClick={() => void deleteOwnStory(item, profile.uid).then(({ cloudDeleted }) => {
                      onDeleted(item.id);
                      onNotice(cloudDeleted ? 'Story apagado.' : 'Story apagado neste aparelho. A nuvem ainda não confirmou.', { kind: cloudDeleted ? 'success' : 'warning' });
                      onClose();
                    })}
                  >
                    <Icon name="trash" size={16} /> Apagar este story
                  </button>
                )}
                {!mine && (
                  <button className="flex min-h-[44px] w-full items-center gap-2 px-4 text-left text-sm font-medium text-paper active:bg-paper/10"
                    onClick={() => { onHide(item.id); onNotice('Story ocultado neste aparelho.', { kind: 'info' }); onClose(); }}>
                    <Icon name="eyeOff" size={16} /> Ocultar este story
                  </button>
                )}
                {!mine && !isOwner && (
                  <button className="flex min-h-[44px] w-full items-center gap-2 px-4 text-left text-sm font-medium text-paper active:bg-paper/10"
                    onClick={() => { setMenuOpen(false); onReport(item); }}>
                    <Icon name="flag" size={16} /> Denunciar ou bloquear
                  </button>
                )}
              </div>
            )}
          </div>
          <button onClick={onClose} aria-label="Fechar story" className="flex h-11 w-11 items-center justify-center rounded-full bg-black/40 text-paper active:scale-90">
            <Icon name="close" size={18} />
          </button>
        </div>
        {mine && (item.cloudSaved === false || (item.cloudSaved === undefined && item.id.startsWith('local-'))) && (
          <div className="relative z-10 mx-3 flex flex-wrap items-center gap-2 rounded-2xl bg-black/55 px-3 py-2 ring-1 ring-hotrose/50" role="status">
            <span className="text-xs font-bold text-paper">Só neste aparelho</span>
            <span className="min-w-0 flex-1 text-xs leading-relaxed text-paper/80">
              {item.cloudErrorKind === 'invalid-media'
                ? 'Story é só foto: esta mídia não foi enviada e tentar de novo não resolve. Apague este pendente e publique uma foto nova.'
                : 'A nuvem ainda não confirmou este story.'}
            </span>
            {item.cloudErrorKind === 'invalid-media' ? (
              <button
                onClick={() => void deleteOwnStory(item, profile.uid).then(({ cloudDeleted }) => {
                  onDeleted(item.id);
                  onNotice(cloudDeleted ? 'Story apagado.' : 'Story apagado neste aparelho. A nuvem ainda não confirmou; a exclusão fica pendente e retenta ao voltar.', { kind: cloudDeleted ? 'success' : 'warning' });
                  onClose();
                })}
                data-testid={`story-apagar-pendente-${item.id}`}
                className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full bg-red-500 px-3.5 text-xs font-semibold text-white active:scale-95"
              >
                <Icon name="trash" size={14} /> Apagar pendente
              </button>
            ) : onRetry && (
              <button
                onClick={() => onRetry(item)}
                data-testid={`story-tentar-enviar-${item.id}`}
                className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full bg-brand px-3.5 text-xs font-semibold text-paper active:scale-95"
              >
                <Icon name="refresh" size={14} /> Tentar enviar
              </button>
            )}
          </div>
        )}
        {isOwner && (
          <p className="mom-owner-strip relative z-10 mx-3 flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-black tracking-wide" data-testid="momento-dono-placa">
            <Icon name="crown" size={15} /> DONO DO FALLOU · UID 1
          </p>
        )}
        <button aria-label="Story anterior" className="absolute bottom-36 left-0 top-28 z-[5] w-1/3" {...holdNav(prev)} />
        <button aria-label="Próximo story" className="absolute bottom-36 right-0 top-28 z-[5] w-2/3" {...holdNav(next)} />
        <div className="relative z-10 mt-auto px-4 pb-5">
          {presence && !mine && (
            <div className="mb-2.5">
              <PresenceStrip presence={presence} authorName={displayName(group.uid, group.name)} onJoin={onJoinRoom} compact />
            </div>
          )}
          {!mine && (
            <>
              <div className="mom-no-scrollbar -mx-1 mb-2 flex gap-1 overflow-x-auto px-1" aria-label="Reagir ao story">
                {MOMENT_REACTIONS.map((r) => {
                  const active = itemReactions?.mine === r.pet;
                  const count = itemReactions?.counts[r.pet] ?? 0;
                  return (
                    <button key={r.pet} onClick={() => onReact(item, r.pet)} aria-pressed={active}
                      disabled={pendingReactions?.has(item.id)} aria-busy={pendingReactions?.has(item.id)}
                      data-testid={`story-reacao-${r.pet}`}
                      className={`flex min-h-[44px] shrink-0 items-center gap-1 rounded-full px-2 text-[12px] active:scale-95 ${active ? 'bg-brand/40 font-bold text-paper ring-1 ring-brand' : 'bg-black/45 text-paper ring-1 ring-paper/25'}`}>
                      <Pet size={22} petId={r.pet} /> {r.label}{count > 0 ? ` ${count}` : ''}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={reply}
                  onChange={(e) => setReply(e.target.value.slice(0, 200))}
                  onFocus={() => setPaused(true)}
                  onBlur={() => setPaused(false)}
                  placeholder={`Responder ${displayName(group.uid, group.name)}...`}
                  data-testid="story-responder-texto"
                  className="min-h-[48px] w-full rounded-full bg-black/50 px-4 text-sm text-paper outline-none ring-1 ring-paper/30 placeholder:text-paper/60 focus:ring-paper/60"
                  onKeyDown={(e) => { if (e.key === 'Enter') sendReply(); }}
                />
                <button onClick={sendReply} disabled={!reply.trim()} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand text-paper active:scale-90 disabled:opacity-50" aria-label="Enviar resposta">
                  <Icon name="send" size={19} />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------------- gente real no lugar de aviso de vazio ---------------- */

interface MeetPerson extends Contact {
  petId?: string;
  createdAt?: number;
}

/**
 * Pessoas reais para conhecer (aba quieta nunca mostra aviso de
 * vazio): quem está numa sala pública agora ganha Entrar; quem está
 * online/popular/novato ganha Seguir. Linha inteira abre o perfil.
 */
function PeopleRows({ people, me, presence, onlineUids, followers, followingUids, onOpenUser, onJoinRoom, onNotice }: {
  people: MeetPerson[]; me: Profile;
  presence: Map<string, AuthorPresence>; onlineUids: Set<string>;
  followers: Map<string, number>; followingUids: Set<string>;
  onOpenUser: (c: Contact) => void;
  onJoinRoom?: (room: RoomInfo) => void;
  onNotice: ShowToast;
}) {
  const weekAgo = Date.now() - 7 * 86400000;
  return (
    <div className="space-y-2">
      {people.map((c) => {
        const here = presence.get(c.uid);
        const isOwner = canonicalUid(c.uid) === 1;
        const online = onlineUids.has(c.uid);
        const popular = (followers.get(c.uid) ?? 0) >= 10;
        const novato = c.createdAt != null && c.createdAt >= weekAgo;
        return (
          <div key={c.uid} className="flex items-center gap-3 rounded-3xl bg-panel px-3 py-2 ring-1 ring-paper/10" data-testid={`momento-gente-${c.uid}`}>
            <button onClick={() => onOpenUser(c)} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 text-left active:opacity-70">
              <OwnerAvatar name={c.name} color={c.color} size={44} imageUrl={c.avatarUrl} uid={c.uid} />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5">
                  <span className="truncate font-semibold text-paper">{displayName(c.uid, c.name)}</span>
                  <AdminBadges uid={c.uid} size={13} />
                  {c.petId && <Pet size={20} petId={c.petId} />}
                </span>
                <span className="block truncate text-xs text-faint">
                  {isOwner
                    ? 'Dono do Fallou · UID 1'
                    : here
                      ? <><span className="font-bold text-emerald-400">● na sala</span>{' '}<span className="font-semibold text-voicecyan">{here.room.name}</span></>
                      : online
                        ? <><span className="font-bold text-emerald-400">● online agora</span>{popular ? ' · popular hoje' : ''}</>
                        : followingUids.has(c.uid)
                          ? `Você segue · UID ${c.uid}`
                          : novato
                            ? `Chegou esta semana · UID ${c.uid}`
                            : popular
                              ? `Popular hoje · UID ${c.uid}`
                              : `UID ${c.uid}`}
                </span>
              </span>
            </button>
            {here && onJoinRoom ? (
              <button
                onClick={() => onJoinRoom(here.room)}
                data-testid={`momento-gente-entrar-${c.uid}`}
                className="flex min-h-[44px] shrink-0 items-center gap-1 rounded-full bg-voicecyan px-4 text-sm font-bold text-inkdeep active:scale-95"
              >
                Entrar
                <Icon name="arrowRight" size={15} />
              </button>
            ) : !isOwner ? (
              <FollowButton uid={c.uid} name={c.name} color={c.color} avatarUrl={c.avatarUrl} me={me} onNotice={onNotice} />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** Grade de momentos (Descobrir e aba quieta): miniatura leve, toque abre o cartão. */
function MomentGrid({ list, reactions, presence, onOpenDetail }: {
  list: MomentPost[];
  reactions: Record<string, ReactionState>;
  presence: Map<string, AuthorPresence>;
  onOpenDetail: (p: MomentPost) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2" data-testid="momento-grade-descobrir">
      {list.map((p) => {
        const thumb = thumbUrl(p);
        const kind = inferMediaType(p);
        const total = MOMENT_REACTIONS.reduce((n, r) => n + (reactions[p.id]?.counts[r.pet] ?? 0), 0);
        return (
          <button
            key={p.id}
            onClick={() => onOpenDetail(p)}
            data-testid={`momento-grade-${p.id}`}
            className="relative overflow-hidden rounded-3xl bg-panel text-left ring-1 ring-paper/10 active:scale-[0.98]"
            aria-label={`Abrir momento de ${p.authorName}`}
          >
            {thumb ? (
              <img src={thumb} alt="" loading="lazy" className="mom-grid-thumb w-full object-cover" />
            ) : (
              <span className="mom-grid-thumb flex w-full flex-col items-center justify-center gap-2 bg-panel2 px-3 text-center">
                <Pet size={56} petId={p.authorPetId} />
                <span className="line-clamp-3 text-sm font-medium leading-snug text-paper">{p.text}</span>
                {kind === 'audio' && <span className="flex items-center gap-1 text-xs font-semibold text-voicecyan"><Icon name="volume" size={14} /> Voz</span>}
              </span>
            )}
            <span className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-gradient-to-t from-black/80 to-transparent px-2.5 pb-2 pt-6">
              <AvatarBadge name={p.authorName} color={p.authorColor} size={24} imageUrl={p.authorAvatarUrl} frameId={p.authorFrameId} ownerUid={p.uid} />
              <span className="min-w-0 flex-1 truncate text-xs font-bold text-paper">{displayName(p.uid, p.authorName)}</span>
              {presence.has(p.uid) && <span className="mom-presence-dot h-2 w-2 shrink-0 rounded-full" aria-label="Está numa sala agora" />}
              {total > 0 && <span className="flex shrink-0 items-center gap-0.5 text-xs font-semibold text-paper"><Pet size={16} petId={reactions[p.id]?.mine ?? 'carismatico'} />{total}</span>}
            </span>
            {canonicalUid(p.uid) === 1 && (
              <span className="mom-owner-strip absolute left-2 top-2 flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-black">
                <Icon name="crown" size={12} /> Dono · UID 1
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ---------------- aba Momentos: a Casa ---------------- */

type FeedTab = 'turma' | 'descobrir' | 'novatos';
type Destino = 'diario' | 'hoje';

interface AuthorInfo { petId?: string; frameId?: string; createdAt?: number; name?: string; color?: string; avatarUrl?: string }

export default function Momento({
  profile,
  onJoinRoom,
}: {
  profile: Profile;
  /** Entrar na sala pela faixa de presença (App cuida de senha/bloqueio). */
  onJoinRoom?: (room: RoomInfo) => void;
}) {
  const [posts, setPosts] = useState<MomentPost[]>([]);
  const [stories, setStories] = useState<MomentPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedCloudOk, setFeedCloudOk] = useState(true);
  const [tab, setTab] = useState<FeedTab>('turma');
  const [visibleCount, setVisibleCount] = useState(20);
  const [seenStories, setSeenStories] = useState<Set<string>>(() => loadSeenStoryIds());
  const [openStory, setOpenStory] = useState<StoryGroup | null>(null);
  const [selected, setSelected] = useState<Contact | null>(null);
  const [detail, setDetail] = useState<MomentPost | null>(null);
  const [reportPost, setReportPost] = useState<MomentPost | null>(null);
  const [reactions, setReactions] = useState<Record<string, ReactionState>>({});
  const [presence, setPresence] = useState<Map<string, AuthorPresence>>(new Map());
  const [storyFollowers, setStoryFollowers] = useState<Map<string, number>>(new Map());
  const [storyOnlineUids, setStoryOnlineUids] = useState<Set<string>>(new Set());
  const [authors, setAuthors] = useState<Map<string, AuthorInfo>>(new Map());
  const [recentPeople, setRecentPeople] = useState<MeetPerson[]>([]);
  const [pinnedId, setPinnedId] = useState<string | null>(() => readJson<string | null>(PIN_LOCAL_KEY, null));
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set(readJson<string[]>(HIDDEN_LOCAL_KEY, [])));
  const [fly, setFly] = useState<{ postId: string; pet: ReactionPet; seq: number } | null>(null);
  const [pendingReactions, setPendingReactions] = useState<ReadonlySet<string>>(new Set());
  // Toast profissional: quem desenha é o viewport global único
  // (main.tsx); aqui só dispara classificado, sem render local.
  const [, showToast] = useToast();
  const cloudConfigured = isCloudinaryConfigured();

  // Compositor único: um gesto só (mídia/texto + destino + Publicar).
  const [composing, setComposing] = useState(false);
  const [destino, setDestino] = useState<Destino>('diario');
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | Blob | null>(null);
  const [fileKind, setFileKind] = useState<'image' | 'video' | 'audio' | null>(null);
  const [preview, setPreview] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [editingPhoto, setEditingPhoto] = useState<File | null>(null);
  useBackClose(!!detail, () => setDetail(null), BACK_PRIORITY.sheet, 'detalhe-momento');
  useBackClose(composing, () => setComposing(false), BACK_PRIORITY.step, 'compositor-momento');
  const previewRef = useRef('');
  const setPickedFile = (f: File | Blob | null, kind: 'image' | 'video' | 'audio' | null) => {
    setFile(f);
    setFileKind(kind);
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = f ? URL.createObjectURL(f) : '';
    setPreview(previewRef.current);
  };
  useEffect(() => () => { if (previewRef.current) URL.revokeObjectURL(previewRef.current); }, []);
  // Foto (story/Momento) passa pelo editorzinho antes de entrar no
  // compositor; vídeo e voz seguem direto, sem enquadramento.
  const pickMedia = (f: File | null) => {
    if (!f) return;
    const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
    const looksVideo = f.type.startsWith('video/') || ['mp4', 'mov', 'webm', 'mkv'].includes(ext);
    const looksAudio = f.type.startsWith('audio/') || ['mp3', 'm4a', 'ogg', 'wav', 'opus'].includes(ext);
    const isGif = f.type === 'image/gif' || ext === 'gif';
    if (destino === 'hoje' && (looksVideo || looksAudio || isGif)) { showToast('Story é só foto.', { kind: 'warning' }); return; }
    // Tipo vazio/genérico (galeria Android) é tratado como foto e
    // passa pelo editor — nunca sobe inteiro sem enquadrar.
    if (!looksVideo && !looksAudio && !isGif) { setEditingPhoto(f); return; }
    setPickedFile(f, looksVideo ? 'video' : looksAudio ? 'audio' : 'image');
  };

  const myPostIdsRef = useRef<Set<string>>(new Set());
  const knownPostIdsRef = useRef<string[]>([]);
  const reactionsRef = useRef<Record<string, ReactionState>>({});
  useEffect(() => { reactionsRef.current = reactions; }, [reactions]);
  const pendingReactionsRef = useRef<Set<string>>(new Set());
  /** true só depois de a RPC de contagens responder uma vez: libera
   * a releitura leve de 10 s sem martelar servidor pré-067. */
  const reactionsAvailableRef = useRef(false);
  const flySeqRef = useRef(0);
  const lastReactionToastAtRef = useRef(0);
  const refreshTimer = useRef<number | null>(null);

  const launchFly = useCallback((postId: string, pet: ReactionPet) => {
    flySeqRef.current += 1;
    setFly({ postId, pet, seq: flySeqRef.current });
  }, []);

  /** Aplica a resposta da RPC (ou a falta dela) sem inventar estado. */
  const applyCloudReactions = useCallback((postIds: string[], fetched: ReactionsFetch) => {
    if (fetched.map) {
      reactionsAvailableRef.current = true;
      const cloud = fetched.map;
      setReactions((cur) => mergeCloudReactions(cur, postIds, cloud, pendingReactionsRef.current));
      saveLocalReactions(
        profile.uid,
        postIds
          .filter((id) => !id.startsWith('local-') && !pendingReactionsRef.current.has(id))
          .map((id) => [id, cloud.get(id)?.mine ?? null] as const),
      );
    } else if (fetched.failure === 'unavailable' || fetched.failure === 'auth' || fetched.failure === 'offline') {
      reactionsAvailableRef.current = false;
    }
    // Falha de rede: mantém o último confirmado em memória.
  }, [profile.uid]);

  /** Releitura leve só das contagens (outro usuário sem realtime),
   * com debounce: rajada de eventos vira uma RPC só. */
  const reactionsRefreshTimer = useRef<number | null>(null);
  const refreshReactionsOnly = useCallback(() => {
    if (reactionsRefreshTimer.current) window.clearTimeout(reactionsRefreshTimer.current);
    reactionsRefreshTimer.current = window.setTimeout(() => {
      const ids = knownPostIdsRef.current;
      if (ids.length === 0) return;
      void fetchReactionsOnCloud(ids).then((fetched) => applyCloudReactions(ids, fetched));
    }, 600);
  }, [applyCloudReactions]);
  useEffect(() => () => {
    if (reactionsRefreshTimer.current) window.clearTimeout(reactionsRefreshTimer.current);
  }, []);

  const refresh = useCallback(() => {
    void (async () => {
      const [storyList, result, recent] = await Promise.all([
        listStories(profile.uid).catch(() => null),
        listMomentsResult(profile.uid).catch(() => null),
        listRecentProfiles(30).catch(() => null),
      ]);
      const all = result?.posts ?? [];
      setFeedCloudOk(result ? result.cloudOk : false);
      // Sinais (presença/online/seguidores) também para a gente de
      // "Gente para conhecer": aba quieta ordena pessoa real por
      // na sala/online/popular, não só quem postou.
      const uids = [...new Set([...all.map((p) => p.uid), ...(storyList ?? []).map((p) => p.uid), ...(recent ?? []).map((c) => c.uid)])];
      const storyUids = [...new Set([...(storyList ?? []).map((p) => p.uid), ...(recent ?? []).map((c) => c.uid)])];
      const [profiles, presenceMap, cloudReactions, followerCounts, lastSeen] = await Promise.all([
        uids.length ? getProfilesOnCloud(uids).catch(() => null) : Promise.resolve(null),
        fetchAuthorPresence(uids),
        fetchReactionsOnCloud([...all.map((p) => p.id), ...(storyList ?? []).map((p) => p.id)]),
        getFollowerCountsOnCloud(storyUids).catch(() => new Map<string, number>()),
        getPresenceOnCloud(storyUids.map(Number).filter((n) => Number.isFinite(n) && n > 0))
          .catch(() => new Map<number, number>()),
      ]);
      setStoryFollowers(followerCounts);
      setStoryOnlineUids(new Set(
        [...lastSeen.entries()]
          .filter(([, at]) => Date.now() - at <= PLANET_ONLINE_WINDOW_MS)
          .map(([uid]) => String(uid)),
      ));
      const authorMap = new Map<string, AuthorInfo>();
      if (profiles) {
        for (const [uid, c] of profiles) {
          authorMap.set(uid, { petId: c.petId, frameId: c.frameId, createdAt: c.createdAt, name: c.name, color: c.color, avatarUrl: c.avatarUrl });
        }
        for (const post of [...all, ...(storyList ?? [])]) {
          const c = profiles.get(post.uid);
          if (c) {
            post.authorPetId = c.petId ?? post.authorPetId;
            post.authorFrameId = c.frameId ?? post.authorFrameId;
            if (c.avatarUrl) post.authorAvatarUrl = c.avatarUrl;
            // Foto removida pela staff não ressuscita pelo snapshot
            // do post nem pelo espelho local (ponte 087).
            else if (c.photoRemovedAt) post.authorAvatarUrl = undefined;
          }
        }
      }
      setAuthors(authorMap);
      setPresence(presenceMap);
      if (recent) {
        setRecentPeople(recent
          .filter((c) => c.uid !== profile.uid && !c.banned)
          .map((c) => ({ uid: c.uid, name: c.name, color: c.color, avatarUrl: c.avatarUrl, petId: c.petId, createdAt: c.createdAt })));
        for (const c of recent) {
          if (!authorMap.has(c.uid)) authorMap.set(c.uid, { petId: c.petId, createdAt: c.createdAt, name: c.name, color: c.color, avatarUrl: c.avatarUrl });
        }
        setAuthors(new Map(authorMap));
      }
      // Reações: servidor manda. RPC respondendo substitui tudo
      // (zero e remoção inclusive); RPC ausente/falhando mantém só
      // o confirmado em memória — reload nunca ressuscita reação
      // guardada no aparelho como se o servidor tivesse aceitado.
      const reactionPostIds = [...all.map((p) => p.id), ...(storyList ?? []).map((p) => p.id)];
      knownPostIdsRef.current = reactionPostIds;
      applyCloudReactions(reactionPostIds, cloudReactions);
      // Comunicado fixado do dono (067); sem RPC, vale o espelho local.
      const sb = getSupabase();
      if (sb) {
        try {
          const { data, error } = await sb.rpc('get_pinned_moment');
          if (!error && (typeof data === 'string' || data === null)) {
            setPinnedId(data);
            writeJson(PIN_LOCAL_KEY, data);
          }
        } catch { /* mantém o espelho local */ }
      }
      if (storyList) setStories(storyList);
      if (result) {
        setPosts(all);
        myPostIdsRef.current = new Set(
          [...all, ...(storyList ?? [])].filter((p) => p.uid === profile.uid).map((p) => p.id),
        );
      }
      setLoading(false);
    })();
  }, [profile.uid, applyCloudReactions]);

  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(refresh, 600);
  }, [refresh]);

  const pendingRetryDoneRef = useRef<string>('');
  useEffect(() => {
    refresh();
    // Abrir Momentos reconcilia a fila pendente uma vez (manual e
    // sync de perfil também passam pela mesma fila idempotente).
    if (pendingRetryDoneRef.current !== profile.uid) {
      pendingRetryDoneRef.current = profile.uid;
      void retryPendingMoments({
        uid: profile.uid, name: profile.name, color: profile.color, avatarUrl: profile.avatarUrl,
      }).then((r) => {
        if (r.sent > 0 || r.adopted > 0) {
          showToast('Momentos guardados neste aparelho foram confirmados na nuvem.', { kind: 'success' });
        }
        refresh();
      }).catch(() => undefined);
    }
    const poll = window.setInterval(() => { if (!document.hidden) refresh(); }, 20000);
    // Sem realtime de reações no servidor, outro usuário aparece em
    // até 10 s por releitura leve — só se a RPC já respondeu uma vez.
    const reactionsPoll = window.setInterval(() => {
      if (!document.hidden && reactionsAvailableRef.current) refreshReactionsOnly();
    }, 10000);
    const onVisible = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    // Tempo real sem recarregar: evento é só o gatilho, a leitura
    // normal confirma. Sem a publicação no servidor, o polling cobre.
    const sb = getSupabase();
    let channel: ReturnType<NonNullable<typeof sb>['channel']> | null = null;
    let reactionsChannel: ReturnType<NonNullable<typeof sb>['channel']> | null = null;
    if (sb) {
      try {
        channel = sb
          .channel(uniqueChannelTopic(`fallou-momentos-${profile.uid}`))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'moments_posts' }, scheduleRefresh)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'moment_comments' }, scheduleRefresh)
          .subscribe();
      } catch {
        channel = null;
      }
      // Reações em canal SEPARADO: se moment_reactions ainda não
      // existe/não está publicada neste servidor, o erro dela não
      // derruba posts/comentários. Quando o evento chega, o delta
      // de OUTRO usuário entra na hora (contagem + pet subindo) e a
      // releitura leve confirma no servidor, que é quem manda.
      // Eco da minha reação não soma de novo; remoção não voa nem
      // avisa; linha antiga sem pet (DELETE só com chave) só relê.
      try {
        reactionsChannel = sb
          .channel(uniqueChannelTopic(`fallou-momento-reacoes-${profile.uid}`))
          .on('postgres_changes', { event: '*', schema: 'public', table: 'moment_reactions' }, (payload) => {
            const nextRow = (payload.new ?? {}) as { post_id?: string; reaction?: string; uid?: number };
            const prevRow = (payload.old ?? {}) as { post_id?: string; reaction?: string; uid?: number };
            const postId = nextRow.post_id ?? prevRow.post_id;
            const actorUid = nextRow.uid ?? prevRow.uid;
            if (postId && actorUid !== undefined && String(actorUid) !== profile.uid) {
              const eventType = payload.eventType as 'INSERT' | 'UPDATE' | 'DELETE';
              setReactions((cur) => {
                const applied = applyRealtimeReaction(
                  cur[postId] ?? { counts: {} }, eventType, prevRow.reaction, nextRow.reaction, false,
                );
                return applied ? { ...cur, [postId]: applied } : cur;
              });
              if (eventType !== 'DELETE' && isReactionPet(nextRow.reaction)) {
                launchFly(postId, nextRow.reaction);
                const now = Date.now();
                if (myPostIdsRef.current.has(postId) && now - lastReactionToastAtRef.current > 4000) {
                  lastReactionToastAtRef.current = now;
                  showToast('Alguém reagiu ao seu momento.', { kind: 'info' });
                }
              }
            }
            refreshReactionsOnly();
          })
          .subscribe();
      } catch {
        reactionsChannel = null;
      }
    }
    return () => {
      window.clearInterval(poll);
      window.clearInterval(reactionsPoll);
      document.removeEventListener('visibilitychange', onVisible);
      if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
      if (sb && channel) void sb.removeChannel(channel);
      if (sb && reactionsChannel) void sb.removeChannel(reactionsChannel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh, refreshReactionsOnly, launchFly]);

  useEffect(() => {
    if (!fly) return;
    const t = window.setTimeout(() => setFly(null), 1050);
    return () => window.clearTimeout(t);
  }, [fly]);

  /* ---------- reagir ---------- */
  const react = useCallback(async (post: MomentPost, pet: ReactionPet) => {
    // Uma reação pendente por momento: sem fila nem corrida de RPCs
    // fora de ordem; botão fica travado (aria-busy) até o servidor.
    if (pendingReactionsRef.current.has(post.id)) return;
    const prev = reactionsRef.current[post.id] ?? { counts: {} };
    const { nextMine, state } = optimisticReaction(prev, pet);
    pendingReactionsRef.current.add(post.id);
    setPendingReactions(new Set(pendingReactionsRef.current));
    setReactions((all) => ({ ...all, [post.id]: state }));
    try {
      const result = await setReactionOnCloud(post.id, nextMine);
      if (result.ok) {
        // Só agora é sucesso: espelho local, pet voando e releitura
        // leve para a contagem fechar com o servidor.
        reactionsAvailableRef.current = true;
        saveLocalReaction(profile.uid, post.id, nextMine);
        if (nextMine) launchFly(post.id, nextMine);
        refreshReactionsOnly();
      } else {
        // Sem confirmação, sem sucesso falso: desfaz só o meu
        // delta (reação de outro que chegou no meio fica) e avisa.
        setReactions((all) => ({
          ...all,
          [post.id]: revertReaction(all[post.id] ?? state, prev.mine, nextMine),
        }));
        saveLocalReaction(profile.uid, post.id, prev.mine ?? null);
        if (result.failure === 'unavailable' || result.failure === 'auth' || result.failure === 'offline') {
          reactionsAvailableRef.current = false;
        }
        showToast(reactionFailureMessage(result.failure, nextMine === null), { kind: 'error' });
        if (result.failure === 'rejected') refreshReactionsOnly();
      }
    } finally {
      pendingReactionsRef.current.delete(post.id);
      setPendingReactions(new Set(pendingReactionsRef.current));
    }
  }, [profile.uid, showToast, launchFly, refreshReactionsOnly]);

  /* ---------- ocultar / bloquear / fixar ---------- */
  const hidePost = useCallback((postId: string) => {
    setHiddenIds((cur) => {
      const next = new Set(cur);
      next.add(postId);
      writeJson(HIDDEN_LOCAL_KEY, [...next].slice(-500));
      return next;
    });
    setDetail(null);
  }, []);

  const blockAuthor = useCallback(async (post: MomentPost) => {
    if (canonicalUid(post.uid) === 1) {
      showToast('O dono do Fallou não pode ser bloqueado.', { kind: 'warning' });
      return;
    }
    try {
      await blockUser(
        { uid: post.uid, name: post.authorName, color: post.authorColor, avatarUrl: post.authorAvatarUrl },
        profile.uid,
      );
      setPosts((cur) => cur.filter((p) => p.uid !== post.uid));
      setStories((cur) => cur.filter((p) => p.uid !== post.uid));
      setDetail(null);
      showToast(`${displayName(post.uid, post.authorName)} bloqueado. Não aparece mais nos seus Momentos.`, { kind: 'success' });
    } catch {
      showToast('Não consegui bloquear agora. Confira a internet e tente de novo.', { kind: 'error' });
    }
  }, [profile.uid, showToast]);

  const pinPost = useCallback(async (post: MomentPost) => {
    const next = pinnedId === post.id ? null : post.id;
    setPinnedId(next);
    writeJson(PIN_LOCAL_KEY, next);
    const sb = getSupabase();
    let synced = false;
    if (sb && !post.id.startsWith('local-')) {
      try {
        const { data, error } = await sb.rpc('set_pinned_moment', { p_post_id: next });
        synced = !error && data === true;
      } catch { synced = false; }
    }
    showToast(synced
      ? (next ? 'Comunicado fixado no topo dos Momentos.' : 'Comunicado desfixado.')
      : 'Fixado só neste aparelho — o servidor ainda não confirmou (atualização pendente ou sem internet).',
    { kind: synced ? 'success' : 'warning' });
  }, [pinnedId, showToast]);

  /* ---------- publicar: um gesto só ---------- */
  const chooseDestino = (dest: Destino) => {
    setDestino(dest);
    if (dest === 'hoje') {
      // Story é só foto: texto, vídeo e voz do diário não atravessam.
      setText('');
      if (fileKind && fileKind !== 'image') setPickedFile(null, null);
    }
  };

  const openComposer = (dest: Destino) => {
    chooseDestino(dest);
    setComposing(true);
    window.setTimeout(() => {
      document.querySelector('[data-testid="momento-compositor"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (dest === 'diario') {
        document.querySelector<HTMLTextAreaElement>('[data-testid="momento-text"]')?.focus({ preventScroll: true });
      }
    }, 60);
  };

  const publish = async () => {
    const body = destino === 'hoje' ? '' : text.trim();
    if (publishing) return;
    if (destino === 'hoje' && (!file || fileKind !== 'image')) {
      showToast('Story é só foto. Escolha uma foto para publicar só hoje.', { kind: 'warning' });
      return;
    }
    if (destino === 'diario' && !body && !file) return;
    setPublishing(true);
    let mediaUrl: string | undefined;
    let mediaType: 'image' | 'video' | 'audio' | 'text' = 'text';
    if (file && fileKind) {
      const result = fileKind === 'video' ? await uploadVideoDetailed(file as File, 'moment')
        : fileKind === 'audio' ? await uploadAudioDetailed(file, 'moment')
        : await uploadImageDetailed(file, destino === 'hoje' ? 'story' : 'moment');
      if (!result.ok) {
        setPublishing(false);
        showToast(`${uploadFailureMessage(result.reason, result.detail)} Nada foi publicado — sua foto continua aqui, tente de novo.`, { kind: 'error' });
        return;
      }
      mediaUrl = fileKind === 'image' ? momentImageUrl(result.url) : result.url;
      mediaType = fileKind;
    }
    try {
      if (destino === 'hoje') {
        const post = await createStory(
          { uid: profile.uid, name: profile.name, color: profile.color, avatarUrl: profile.avatarUrl, petId: profile.petId, frameId: profile.frameId },
          body, mediaUrl, 'image',
        );
        // Apagado durante o envio volta hidden: não ressuscita na tela.
        if (!post.hidden) {
          setStories((cur) => [post, ...cur.filter((x) => x.id !== post.id)]);
          showToast(post.cloudSaved
            ? 'Publicado só hoje — some em 24h.'
            : momentCloudFailureMessage(post.cloudErrorKind ?? 'unknown', 'Story'),
          { kind: post.cloudSaved ? 'success' : 'warning' });
        }
      } else {
        // Diário (foto, vídeo, voz ou texto) por um caminho só: post
        // local pendente persistido + insert idempotente com a trava
        // de foto removida. Vídeo/voz não inserem mais direto na tela
        // engolindo o erro nem furando a trava do avatar.
        const post = await createMoment(
          { uid: profile.uid, name: profile.name, color: profile.color, avatarUrl: profile.avatarUrl, petId: profile.petId, frameId: profile.frameId },
          body || ' ', mediaUrl, { mediaType },
        );
        if (!post.hidden) {
          setPosts((cur) => [post, ...cur.filter((p) => p.id !== post.id)]);
          showToast(post.cloudSaved
            ? 'Guardado no diário.'
            : momentCloudFailureMessage(post.cloudErrorKind ?? 'unknown', 'Momento'),
          { kind: post.cloudSaved ? 'success' : 'warning' });
        }
      }
      setText('');
      setPickedFile(null, null);
      setComposing(false);
      setTab('turma');
    } catch {
      showToast('Não consegui publicar agora. Confira a internet e tente de novo — seu conteúdo continua aqui.', { kind: 'error' });
    } finally {
      setPublishing(false);
    }
  };

  /* ---------- ordenação por aba ---------- */
  const turmaUids = useMemo(() => {
    const follows = loadFollows();
    return new Set([profile.uid, ...follows.following.map((c) => c.uid), ...follows.followers.map((c) => c.uid)]);
  }, [profile.uid, posts.length]);
  const followingUids = useMemo(
    () => new Set(loadFollows().following.map((c) => c.uid)),
    // posts.length: relê depois de seguir pelo cartão/lista e recarregar o feed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [profile.uid, posts.length],
  );

  const visiblePosts = useMemo(
    () => posts.filter((p) => !hiddenIds.has(p.id)),
    [posts, hiddenIds],
  );
  const pinnedPost = useMemo(
    () => visiblePosts.find((p) => p.id === pinnedId && canonicalUid(p.uid) === 1) ?? null,
    [visiblePosts, pinnedId],
  );

  const tabPosts = useMemo(() => {
    const weekAgo = Date.now() - 7 * 86400000;
    let list: MomentPost[];
    if (tab === 'turma') {
      list = visiblePosts.filter((p) => turmaUids.has(p.uid) || p.id === pinnedPost?.id);
      // Turma conhecida primeiro; quem está numa sala agora sobe;
      // comunicado fixado do dono sempre no topo (um só, mesmo tamanho).
      list.sort((a, b) =>
        Number(b.id === pinnedPost?.id) - Number(a.id === pinnedPost?.id) ||
        Number(presence.has(b.uid)) - Number(presence.has(a.uid)) ||
        b.at - a.at);
    } else if (tab === 'descobrir') {
      list = visiblePosts.filter((p) => !turmaUids.has(p.uid));
      const score = (p: MomentPost) =>
        MOMENT_REACTIONS.reduce((n, r) => n + (reactions[p.id]?.counts[r.pet] ?? 0), 0) + p.likes + p.comments.length;
      list.sort((a, b) => score(b) - score(a) || b.at - a.at);
    } else {
      list = visiblePosts.filter((p) => {
        const created = authors.get(p.uid)?.createdAt;
        return created != null && created >= weekAgo;
      });
      list.sort((a, b) => b.at - a.at);
    }
    return list;
  }, [tab, visiblePosts, turmaUids, presence, pinnedPost, reactions, authors]);

  const storyGroups = useMemo(
    () => groupStories(
      stories.filter((s) => !hiddenIds.has(s.id)),
      seenStories,
      profile.uid,
      {
        followers: storyFollowers,
        onlineUids: new Set([...storyOnlineUids, ...presence.keys()]),
        reactions,
      },
    ),
    [stories, seenStories, profile.uid, hiddenIds, storyFollowers, storyOnlineUids, presence, reactions],
  );

  // Meu story pendente com mídia inválida vem de listStories marcado
  // invalid-media e SEM imageUrl: ele não entra no anel/viewer
  // (groupStories exige foto) e aparece só neste banner, com
  // Apagar pendente — nunca exibido como story normal.
  const invalidPendingStories = stories.filter(
    (s) => s.uid === profile.uid && s.kind === 'story'
      && s.cloudErrorKind === 'invalid-media' && !s.imageUrl
      && s.cloudSaved === false && !hiddenIds.has(s.id),
  );

  const turmaToday = useMemo(() => {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    return visiblePosts.filter((p) => turmaUids.has(p.uid) && p.uid !== profile.uid && p.at >= start.getTime()).length;
  }, [visiblePosts, turmaUids, profile.uid]);

  // Pet anfitrião compacto: no máximo 1x/dia, com "Depois" do mesmo tamanho.
  const hostKey = `${HOST_SEEN_KEY}:${profile.uid}:${new Date().toDateString()}`;
  const [hostDismissed, setHostDismissed] = useState(() => {
    try { return localStorage.getItem(hostKey) === '1'; } catch { return false; }
  });
  const dismissHost = () => {
    setHostDismissed(true);
    try { localStorage.setItem(hostKey, '1'); } catch { /* sessão */ }
  };

  // Gente real para conhecer, rodando como os stories: na sala
  // agora primeiro, depois online, popular (seguidores), seguindo
  // e novato — com a rotação estável do dia desempatando, para a
  // lista não ser sempre as mesmas caras nem pular a cada refresh.
  const peopleToMeet = useMemo(() => {
    const weekAgo = Date.now() - 7 * 86400000;
    const score = (c: MeetPerson) =>
      (presence.has(c.uid) ? 4000 : 0)
      + (storyOnlineUids.has(c.uid) ? 2000 : 0)
      + Math.log10((storyFollowers.get(c.uid) ?? 0) + 1) * 300
      + (followingUids.has(c.uid) ? 150 : 0)
      + (c.createdAt != null && c.createdAt >= weekAgo ? 120 : 0)
      + storyRotation(c.uid) * 180;
    return [...recentPeople].sort((a, b) => score(b) - score(a));
  }, [recentPeople, presence, storyOnlineUids, storyFollowers, followingUids]);

  const novatoPeople = useMemo(() => {
    const weekAgo = Date.now() - 7 * 86400000;
    return peopleToMeet
      .filter((c) => c.createdAt == null || c.createdAt >= weekAgo)
      .slice(0, 8);
  }, [peopleToMeet]);

  const retryPost = useCallback(async (post: MomentPost) => {
    const r = await retryPendingMoments(
      { uid: profile.uid, name: profile.name, color: profile.color, avatarUrl: profile.avatarUrl },
      { onlyId: post.id },
    ).catch(() => null);
    if (r && (r.sent > 0 || r.adopted > 0)) {
      showToast(post.kind === 'story' ? 'Story confirmado na nuvem.' : 'Momento confirmado na nuvem.', { kind: 'success' });
      setOpenStory(null);
    } else {
      showToast(momentCloudFailureMessage(
        r?.lastKind ?? post.cloudErrorKind ?? 'unknown',
        post.kind === 'story' ? 'Story' : 'Momento',
      ), { kind: 'error', reannounceOnDedupe: true });
    }
    refresh();
  }, [profile.uid, profile.name, profile.color, profile.avatarUrl, refresh, showToast]);

  const actions: MomentCardActions = {
    onReact: (post, pet) => void react(post, pet),
    onOpenUser: setSelected,
    onDeleted: (id) => {
      setPosts((cur) => cur.filter((x) => x.id !== id));
      setDetail((cur) => (cur?.id === id ? null : cur));
    },
    onNotice: showToast,
    onJoinRoom,
    onReport: setReportPost,
    onHide: hidePost,
    onPin: (post) => void pinPost(post),
    onRetry: (post) => void retryPost(post),
  };

  const renderCard = (p: MomentPost) => (
    <MomentCard
      key={p.id}
      post={p}
      me={profile}
      reactions={reactions[p.id]}
      presence={presence.get(p.uid)}
      pinned={pinnedPost?.id === p.id}
      flyPet={fly?.postId === p.id ? fly.pet : null}
      flySeq={fly?.postId === p.id ? fly.seq : 0}
      reacting={pendingReactions.has(p.id)}
      actions={actions}
    />
  );

  // Aba quieta sem aviso de vazio: gente real + grade dos momentos
  // que existem. Só quando não há pessoa nem momento nenhum (casa
  // recém-aberta) sobra o convite para publicar o primeiro.
  const gradeFallback = useMemo(() => {
    const score = (p: MomentPost) =>
      MOMENT_REACTIONS.reduce((n, r) => n + (reactions[p.id]?.counts[r.pet] ?? 0), 0) + p.likes + p.comments.length;
    return [...visiblePosts].sort((a, b) => score(b) - score(a) || b.at - a.at).slice(0, 4);
  }, [visiblePosts, reactions]);

  const renderPeople = (people: MeetPerson[], heading: string) => (
    people.length > 0 ? (
      <section aria-label={heading} className="space-y-2">
        <p className="text-sm font-bold text-paper">{heading}</p>
        <PeopleRows
          people={people}
          me={profile}
          presence={presence}
          onlineUids={storyOnlineUids}
          followers={storyFollowers}
          followingUids={followingUids}
          onOpenUser={setSelected}
          onJoinRoom={onJoinRoom}
          onNotice={showToast}
        />
      </section>
    ) : null
  );

  const renderPublishCta = () => (
    <div className="rounded-3xl bg-panel px-4 py-6 text-center ring-1 ring-paper/10">
      <div className="flex justify-center"><Pet size={72} petId={profile.petId} /></div>
      <p className="mt-3 text-base font-semibold text-paper">Guarde o primeiro momento da casa</p>
      <button onClick={() => openComposer('diario')} className="mt-4 min-h-[44px] rounded-full bg-brand px-5 text-sm font-semibold text-paper active:scale-95">
        Publicar
      </button>
    </div>
  );

  const renderQuietTab = (people: MeetPerson[]) => {
    if (!feedCloudOk && people.length === 0 && gradeFallback.length === 0) return null;
    return (
      <div className="space-y-3" data-testid="momento-gente-conhecer">
        {renderPeople(people.slice(0, 4), 'Gente para conhecer')}
        {gradeFallback.length > 0 && (
          <MomentGrid list={gradeFallback} reactions={reactions} presence={presence} onOpenDetail={setDetail} />
        )}
        {people.length === 0 && gradeFallback.length === 0 && renderPublishCta()}
      </div>
    );
  };

  return (
    <div className="tab-shell min-h-full pb-28">
      <header className="tab-header">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-2.5">
          <h1 className="min-w-0 flex-1 text-xl font-bold leading-tight text-paper">Momentos</h1>
          <button
            onClick={() => openComposer('diario')}
            data-testid="momento-new"
            className="flex min-h-[44px] items-center gap-1.5 rounded-full bg-brand px-4 text-sm font-semibold text-paper active:scale-95"
          >
            <Icon name="plus" size={16} /> Publicar
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-3 px-4 pt-3">
        <StoriesRow
          profile={profile}
          groups={storyGroups}
          presence={presence}
          onlineUids={storyOnlineUids}
          followingUids={followingUids}
          followers={storyFollowers}
          onOpen={setOpenStory}
          onAdd={() => openComposer('hoje')}
        />

        {invalidPendingStories.map((item) => (
          <div
            key={item.id}
            className="flex flex-wrap items-center gap-2 rounded-2xl bg-panel2 px-3 py-2 ring-1 ring-hotrose/40"
            role="status"
            data-testid={`story-pendente-invalido-${item.id}`}
          >
            <span className="text-xs font-bold text-paper">Só neste aparelho</span>
            <span className="min-w-0 flex-1 text-xs leading-relaxed text-faint">
              Story é só foto: esta mídia não foi enviada e tentar de novo não resolve. Apague este pendente e publique uma foto nova.
            </span>
            <button
              onClick={() => void deleteOwnStory(item, profile.uid).then(({ cloudDeleted }) => {
                setStories((cur) => cur.filter((x) => x.id !== item.id));
                showToast(cloudDeleted ? 'Story apagado.' : 'Story apagado neste aparelho. A nuvem ainda não confirmou; a exclusão fica pendente e retenta ao voltar.', { kind: cloudDeleted ? 'success' : 'warning' });
              })}
              data-testid={`story-apagar-pendente-${item.id}`}
              className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full bg-red-500 px-3.5 text-xs font-semibold text-white active:scale-95"
            >
              <Icon name="trash" size={14} /> Apagar pendente
            </button>
          </div>
        ))}

        {!hostDismissed && !loading && (
          <section className="mom-hostline flex items-center gap-2 rounded-full py-1 pl-2.5 pr-1" data-testid="momento-anfitriao" aria-label="Seu pet anfitrião">
            <Pet size={30} petId={profile.petId} />
            <p className="min-w-0 flex-1 truncate text-[13px] text-paper">
              {turmaToday > 0
                ? <><span className="font-bold">{turmaToday} {turmaToday === 1 ? 'momento' : 'momentos'}</span> da turma hoje</>
                : <>Oi, <span className="font-bold">{profile.name.split(' ')[0]}</span>! Que tal guardar um momento hoje?</>}
            </p>
            <button onClick={() => { dismissHost(); openComposer('diario'); }} className="min-h-[44px] shrink-0 rounded-full bg-brand px-3.5 text-[13px] font-semibold text-paper active:scale-95">
              Publicar
            </button>
            <button onClick={dismissHost} data-testid="momento-anfitriao-depois" aria-label="Depois" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-faint active:scale-90 active:bg-paper/10">
              <Icon name="close" size={16} />
            </button>
          </section>
        )}

        <nav className="flex gap-1 rounded-full bg-panel p-1 ring-1 ring-paper/10" aria-label="Abas dos Momentos">
          {([
            { id: 'turma', label: 'Sua turma' },
            { id: 'descobrir', label: 'Descobrir' },
            { id: 'novatos', label: 'Novatos' },
          ] as { id: FeedTab; label: string }[]).map((t) => (
            <button
              key={t.id}
              onClick={() => { setTab(t.id); setVisibleCount(20); }}
              data-testid={`momento-aba-${t.id}`}
              aria-pressed={tab === t.id}
              className={`min-h-[44px] flex-1 rounded-full text-sm font-semibold active:scale-[0.98] ${tab === t.id ? 'bg-brand text-paper' : 'text-mist'}`}
            >
              {t.label}
            </button>
          ))}
        </nav>

        {composing && (
          <section className="tab-card rounded-3xl p-4" data-testid="momento-compositor" aria-label="Publicar momento">
            <div className="flex items-center gap-2.5">
              <AvatarBadge name={profile.name} color={profile.color} size={40} imageUrl={profile.avatarUrl} frameId={profile.frameId} ownerUid={profile.uid} />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 truncate font-bold text-paper">{profile.name}{profile.petId && <Pet size={24} petId={profile.petId} />}</p>
                <p className="text-xs text-faint">Todo mundo no Fallou pode ver</p>
              </div>
              <button onClick={() => setComposing(false)} aria-label="Fechar compositor" className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90">
                <Icon name="close" size={17} />
              </button>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2" role="group" aria-label="Destino da publicação">
              <button
                onClick={() => chooseDestino('diario')}
                data-testid="momento-destino-diario"
                aria-pressed={destino === 'diario'}
                className={`min-h-[52px] rounded-2xl px-3 text-left ring-1 active:scale-[0.98] ${destino === 'diario' ? 'bg-brand/25 ring-brand' : 'bg-panel2 ring-paper/10'}`}
              >
                <span className="block text-sm font-bold text-paper">Guardar no diário</span>
                <span className="block text-xs text-faint">Fica no seu perfil</span>
              </button>
              <button
                onClick={() => chooseDestino('hoje')}
                data-testid="momento-destino-hoje"
                aria-pressed={destino === 'hoje'}
                className={`min-h-[52px] rounded-2xl px-3 text-left ring-1 active:scale-[0.98] ${destino === 'hoje' ? 'bg-brand/25 ring-brand' : 'bg-panel2 ring-paper/10'}`}
              >
                <span className="block text-sm font-bold text-paper">Só hoje</span>
                <span className="block text-xs text-faint">Foto no story · some em 24h</span>
              </button>
            </div>
            {destino === 'diario' && <textarea
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, 500))}
              rows={3}
              maxLength={500}
              placeholder="O que está acontecendo?"
              data-testid="momento-text"
              className="mt-3 w-full resize-none rounded-2xl bg-panel2 px-4 py-3 text-sm outline-none ring-1 ring-paper/10 placeholder:text-faint/50 focus:ring-paper/40"
            />}
            {editingPhoto && (
              <PhotoEditorSheet
                file={editingPhoto}
                title={destino === 'hoje' ? 'Enquadre seu story' : 'Enquadre sua foto'}
                ratio={destino === 'hoje' ? 9 / 16 : 4 / 5}
                outputWidth={destino === 'hoje' ? 900 : 1080}
                outputHeight={destino === 'hoje' ? 1600 : 1350}
                confirmLabel="Usar esta foto"
                hint={destino === 'hoje' ? 'Arraste para posicionar e use o zoom. É assim que ela aparece no story, em tela cheia.' : 'Arraste para posicionar e use o zoom. É assim que ela aparece no Momento.'}
                onCancel={() => setEditingPhoto(null)}
                onConfirm={(cropped) => { setEditingPhoto(null); setPickedFile(cropped, 'image'); }}
              />
            )}
            {preview && fileKind === 'image' && <img src={preview} alt="Pré-visualização" className="mt-3 max-h-72 w-full rounded-2xl object-cover" />}
            {destino === 'diario' && preview && fileKind === 'video' && <video src={preview} className="mt-3 max-h-72 w-full rounded-2xl object-cover" controls playsInline />}
            {destino === 'diario' && preview && fileKind === 'audio' && (
              <div className="mt-3 flex items-center gap-3 rounded-2xl bg-panel2 px-3 py-2 ring-1 ring-paper/10">
                <Pet size={40} petId={profile.petId} />
                <VoicePlayer url={preview} />
              </div>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {cloudConfigured && <label className="flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full bg-paper/10 px-3.5 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95">
                <Icon name="camera" size={17} /> Câmera
                <input type="file" accept={destino === 'hoje' ? 'image/*' : 'image/*,video/*'} capture="environment" className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0] ?? null; e.target.value = ''; pickMedia(f); }} />
              </label>}
              {cloudConfigured && <label className="flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full bg-paper/10 px-3.5 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95">
                <Icon name="image" size={17} /> Galeria
                <input type="file" accept={destino === 'hoje' ? 'image/*' : 'image/*,video/*,audio/*'} className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0] ?? null; e.target.value = ''; pickMedia(f); }} />
              </label>}
              {cloudConfigured && destino === 'diario' && <span className="flex min-h-[44px] items-center rounded-full bg-paper/10 px-2 ring-1 ring-paper/20" aria-label="Gravar voz para publicar">
                <VoiceRecorder
                  disabled={publishing}
                  onSend={(blob) => setPickedFile(new File([blob], 'voz.webm', { type: blob.type || 'audio/webm' }), 'audio')}
                />
              </span>}
              {file && (
                <button onClick={() => setPickedFile(null, null)} className="min-h-[44px] rounded-full bg-paper/10 px-3 text-xs font-medium text-paper ring-1 ring-paper/20 active:scale-95">
                  Tirar mídia
                </button>
              )}
              {!cloudConfigured && <span className="text-xs text-faint">{destino === 'hoje' ? 'Foto precisa do envio de mídia configurado.' : 'Foto, vídeo e voz precisam do envio de mídia configurado.'}</span>}
              {destino === 'diario' && <span className="flex-1 text-right text-xs text-faint">{text.length}/500</span>}
              <button
                onClick={() => void publish()}
                disabled={publishing || (destino === 'hoje' ? (!file || fileKind !== 'image') : (!text.trim() && !file))}
                data-testid="momento-publish"
                className="min-h-[48px] rounded-full bg-brand px-5 text-sm font-bold text-paper disabled:opacity-50 active:scale-95"
              >
                {publishing ? 'Publicando...' : destino === 'hoje' ? 'Publicar foto só hoje' : 'Guardar no diário'}
              </button>
            </div>
          </section>
        )}

        {loading && <SkeletonList rows={4} />}

        {!loading && !feedCloudOk && visiblePosts.length === 0 && (
          <div className="py-10 text-center">
            <div className="flex justify-center"><Pet size={84} petId={profile.petId} /></div>
            <p className="mt-3 text-base font-semibold text-paper">Sem conexão para carregar</p>
            <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-faint">
              Não consegui falar com a nuvem agora — isso não quer dizer que não há momentos.
            </p>
            <button onClick={refresh} className="mt-4 min-h-[44px] rounded-full bg-brand px-5 text-sm font-semibold text-paper active:scale-95">
              Tentar de novo
            </button>
          </div>
        )}

        {!loading && tab === 'turma' && tabPosts.length === 0 && renderQuietTab(peopleToMeet)}

        {!loading && tab === 'descobrir' && (
          tabPosts.length === 0
            ? renderQuietTab(peopleToMeet)
            : <MomentGrid list={tabPosts.slice(0, visibleCount)} reactions={reactions} presence={presence} onOpenDetail={setDetail} />
        )}

        {!loading && tab === 'novatos' && (
          <div className="space-y-3">
            {novatoPeople.length > 0
              ? renderPeople(novatoPeople, 'Chegaram agora — dê as boas-vindas')
              : renderPeople(peopleToMeet.slice(0, 4), 'Gente para conhecer')}
            {tabPosts.length > 0 ? (
              <div className="space-y-3">{tabPosts.slice(0, visibleCount).map(renderCard)}</div>
            ) : gradeFallback.length > 0 ? (
              <MomentGrid list={gradeFallback} reactions={reactions} presence={presence} onOpenDetail={setDetail} />
            ) : (
              feedCloudOk && novatoPeople.length === 0 && peopleToMeet.length === 0 && renderPublishCta()
            )}
          </div>
        )}

        {!loading && tab === 'turma' && tabPosts.length > 0 && (
          <div className="space-y-3">{tabPosts.slice(0, visibleCount).map(renderCard)}</div>
        )}

        {tabPosts.length > visibleCount && (
          <button
            onClick={() => setVisibleCount((n) => n + 20)}
            className="mx-auto block min-h-[44px] rounded-full bg-paper/10 px-5 text-sm font-medium text-paper ring-1 ring-paper/15 active:scale-95"
          >
            Ver mais momentos
          </button>
        )}
      </main>

      {detail && (
        <div className="fixed inset-0 z-[72] flex items-end justify-center bg-inkdeep/80 p-3 sm:items-center" role="dialog" aria-label="Momento">
          <div className="max-h-[90dvh] w-full max-w-md overflow-y-auto">
            <div className="mb-2 flex justify-end">
              <button onClick={() => setDetail(null)} aria-label="Fechar momento" className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/15 text-paper active:scale-90">
                <Icon name="close" size={18} />
              </button>
            </div>
            {renderCard(detail)}
          </div>
        </div>
      )}

      {openStory && (
        <StoryViewer
          group={openStory}
          profile={profile}
          presence={presence.get(openStory.uid)}
          reactions={reactions}
          flyPet={fly && openStory.items.some((i) => i.id === fly.postId) ? fly.pet : null}
          flySeq={fly?.seq ?? 0}
          pendingReactions={pendingReactions}
          onClose={() => setOpenStory(null)}
          onSeen={(id) => { markStorySeenLocal(id); setSeenStories(loadSeenStoryIds()); }}
          onDeleted={(id) => setStories((cur) => cur.filter((x) => x.id !== id))}
          onNotice={showToast}
          onJoinRoom={onJoinRoom}
          onReact={(post, pet) => void react(post, pet)}
          onReport={setReportPost}
          onHide={hidePost}
          onRetry={(post) => void retryPost(post)}
        />
      )}
      {reportPost && (
        <MomentReportSheet
          post={reportPost}
          me={profile}
          onClose={() => setReportPost(null)}
          onNotice={showToast}
          onHide={hidePost}
          onBlock={(post) => void blockAuthor(post)}
        />
      )}
      {selected && (
        <UserProfile contact={selected} me={profile} onBack={() => setSelected(null)} onFollowChange={() => refresh()} onJoinRoom={onJoinRoom} />
      )}
    </div>
  );
}

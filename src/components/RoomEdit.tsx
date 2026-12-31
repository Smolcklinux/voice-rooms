import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useEffect, useState } from 'react';
import type { Profile, RoomInfo } from '../lib/types';
import { ROOM_THEMES } from '../lib/types';
import { updateRoomInfo } from '../lib/roomsApi';
import { loadRoomExtras } from '../lib/roomExtras';
import {
  WALLPAPER_PRESETS,
  findWallpaperPreset,
  wallpaperPresetId,
  wallpaperPresetValue,
} from '../lib/wallpapers';
import { coverImageUrl, isCloudinaryConfigured, uploadImageDetailed, uploadFailureMessage } from '../lib/cloudinary';
import { Icon } from './icons';
import PhotoEditorSheet from './PhotoEditorSheet';
import { setRoomPassword } from '../lib/db';
import { isValidRoomPin, isWeakRoomPin, sanitizeRoomPin } from '../lib/roomPassword';
import { isOfficialRoomOwner, officialCatalog } from '../lib/officialRooms';
import { listOfficialRoomsAdmin, updateOfficialRoomDescription } from '../lib/officialRoomsApi';

interface RoomEditProps {
  room: RoomInfo;
  profile: Profile;
  onClose: () => void;
  onSaved: (room: RoomInfo) => void;
  /** Sair da sala visível na configuração geral (Gabriel, 30/12).
   * Ausente quando aberto fora da sala (aba Eu): sem botão morto. */
  onLeave?: () => void;
}

/**
 * Edição da própria sala ("Informações de sala").
 * Capa com foto enviada ao Cloudinary (ou cor, como fallback), título, tema,
 * etiquetas e anúncio de até 100 caracteres com contador. Salva no Supabase
 * quando configurado (título/tema/capa) e no aparelho (capa, anúncio, etiquetas).
 */
export default function RoomEdit({ room, profile, onClose, onSaved, onLeave }: RoomEditProps) {
  useBackClose(true, onClose, BACK_PRIORITY.sheet, 'editar-sala');
  const extras = loadRoomExtras(room.code);
  const [cover] = useState(extras.cover ?? room.cover ?? room.color ?? '#8b5cf6');
  const [coverUrl, setCoverUrl] = useState<string | undefined>(room.coverUrl ?? extras.coverUrl);
  const [coverPreview, setCoverPreview] = useState('');
  const [uploadingCover, setUploadingCover] = useState(false);
  const [coverError, setCoverError] = useState('');
  const [editingCover, setEditingCover] = useState<File | null>(null);
  const [title, setTitle] = useState(room.name);
  const [topic, setTopic] = useState(room.topic);
  const [tags, setTags] = useState<string[]>(extras.tags ?? room.tags ?? [room.topic]);
  const [announcement, setAnnouncement] = useState(room.announcement ?? extras.announcement ?? '');
  const [welcomeMessage, setWelcomeMessage] = useState(room.welcomeMessage ?? '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [hasPassword, setHasPassword] = useState(room.hasPassword === true);
  const [pinDraft, setPinDraft] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinMessage, setPinMessage] = useState('');
  const [officialDescriptionLoaded, setOfficialDescriptionLoaded] = useState(false);
  // Versão da descrição carregada do servidor: salvar manda esta
  // versão e o servidor recusa conflito sem sobrescrever outro dono.
  const [officialDescriptionVersion, setOfficialDescriptionVersion] =
    useState<number | null>(null);
  const cloudConfigured = isCloudinaryConfigured();

  const pickCover = async (f: File | null) => {
    if (!f) return;
    setCoverError('');
    // Revoga a prévia anterior antes de criar outra (sem isso, cada
    // escolha vazava uma URL de objeto).
    if (coverPreview) URL.revokeObjectURL(coverPreview);
    const preview = URL.createObjectURL(f);
    setCoverPreview(preview);
    setUploadingCover(true);
    const uploaded = await uploadImageDetailed(f, 'room');
    setUploadingCover(false);
    if (!uploaded.ok) {
      // Antes a falha era silenciosa: a prévia sumia e o usuário não
      // sabia por que a foto não entrou.
      URL.revokeObjectURL(preview);
      setCoverPreview('');
      setCoverError(uploadFailureMessage(uploaded.reason, uploaded.detail));
      return;
    }
    setCoverUrl(coverImageUrl(uploaded.url));
  };

  // Libera a URL da prévia quando ela troca ou ao fechar a folha.
  useEffect(
    () => () => {
      if (coverPreview) URL.revokeObjectURL(coverPreview);
    },
    [coverPreview],
  );

  const toggleTag = (t: string) => {
    setTags((cur) => {
      if (cur.includes(t)) return cur.filter((x) => x !== t);
      if (cur.length >= 3) return cur;
      return [...cur, t];
    });
  };

  const applyPin = async (pin: string | null) => {
    if (pin !== null && !isValidRoomPin(pin)) {
      setPinMessage('O PIN precisa ter de 4 a 6 dígitos numéricos.');
      return;
    }
    if (pin !== null && isWeakRoomPin(pin)) {
      setPinMessage('PIN fraco demais: evite repetição e sequência (ex.: 1111, 1234).');
      return;
    }
    setPinBusy(true);
    setPinMessage('');
    const result = await setRoomPassword(room.code, pin);
    setPinBusy(false);
    if (result.status === 'ok') {
      setHasPassword(pin !== null);
      setPinDraft('');
      setPinMessage(pin ? 'PIN ativado. Outro usuário só entra com o PIN; quem já tinha passe precisa digitar de novo.' : 'PIN removido. A sala volta a abrir sem PIN.');
      onSaved({ ...room, hasPassword: pin !== null });
      return;
    }
    setPinMessage(
      result.status === 'missing'
        ? 'O PIN só ativa após a atualização do servidor. Nada foi alterado.'
        : 'Não consegui alterar o PIN agora. Confira a conexão e tente de novo.',
    );
  };

  const official = Boolean(room.officialKind);

  // Descrição oficial mora em official_rooms.description; o anúncio
  // que veio na RoomInfo pode ser catálogo/rooms.announcement. Busca
  // a fonte real antes de liberar salvar, p/ não sobrescrever com
  // texto de catálogo sem o dono perceber.
  useEffect(() => {
    if (!room.officialKind || !isOfficialRoomOwner(profile.uid)) return;
    let alive = true;
    const slug = officialCatalog(room.officialKind).slug;
    void listOfficialRoomsAdmin().then((res) => {
      if (!alive) return;
      const serverRoom = res.data?.find((r) => r.slug === slug);
      if (res.error || !serverRoom) {
        setSaveError(`Não consegui carregar a descrição oficial do servidor${res.error ? `: ${res.error}` : ''}. Nada foi alterado.`);
        return;
      }
      setAnnouncement((serverRoom.description ?? '').slice(0, 500));
      setOfficialDescriptionVersion(
        (serverRoom as typeof serverRoom & {
          description_version?: number;
        }).description_version ?? null,
      );
      setOfficialDescriptionLoaded(true);
    });
    return () => { alive = false; };
  }, [room.officialKind, profile.uid]);

  const saveOfficial = async () => {
    if (!room.officialKind || !isOfficialRoomOwner(profile.uid)) {
      setSaveError('Só UID 1, 2 e 3, donos da sala oficial, configuram esta sala.');
      return;
    }
    if (!officialDescriptionLoaded) {
      setSaveError('A descrição oficial ainda não carregou do servidor. Aguarde e tente de novo; nada foi alterado.');
      return;
    }
    // Limite oficial é 500 (descrição sincronizada em
    // rooms.announcement); acima disso o servidor recusa, sem
    // truncar em silêncio nem cair p/ o limite comum de 100.
    if (announcement.trim().length > 500) {
      setSaveError('Descrição oficial tem no máximo 500 caracteres. Nada foi alterado.');
      return;
    }
    setSaving(true);
    setSaveError('');
    const res = await updateOfficialRoomDescription(
      officialCatalog(room.officialKind).slug,
      announcement.trim(),
      officialDescriptionVersion,
    );
    setSaving(false);
    if (res.error) {
      if (/conflito/i.test(res.error)) {
        // Outro dono salvou no meio: nada foi sobrescrito. Trava
        // salvar com a versão velha; dono copia o rascunho, fecha
        // e reabre p/ rever o texto atual antes de salvar de novo.
        setOfficialDescriptionLoaded(false);
        setSaveError(
          `${res.error} Copie seu texto se quiser mantê-lo, feche e reabra esta tela para ver a descrição atual.`,
        );
        return;
      }
      setSaveError(`Não consegui salvar no servidor: ${res.error}`);
      return;
    }
    // Rascunho vira o texto que o servidor gravou (trim/versão).
    const savedText = res.data?.description ?? announcement.trim();
    if (typeof res.data?.description_version === 'number') {
      setOfficialDescriptionVersion(res.data.description_version);
    }
    setAnnouncement(savedText);
    setSaved(true);
    onSaved({ ...room, announcement: savedText });
    window.setTimeout(onClose, 900);
  };

  const save = async () => {
    if (official) { await saveOfficial(); return; }
    // Não salva enquanto a foto da capa ainda está subindo: antes, salvar
    // nesse intervalo gravava a capa ANTIGA e mostrava "Salvo!" — a foto
    // nova aparecia na prévia mas nunca era persistida.
    if (uploadingCover) return;
    setSaving(true);
    setSaveError('');
    const updated: RoomInfo = {
      ...room,
      name: title.trim() || room.name,
      topic,
      color: cover,
      cover,
      coverUrl,
      announcement: announcement.trim(),
      welcomeMessage: welcomeMessage.trim(),
      tags,
    };
    const { room: savedRoom, cloudSaved, error: cloudError } = await updateRoomInfo(updated, profile.uid, {
      cover,
      coverUrl,
      announcement: announcement.trim(),
      tags,
    });
    setSaving(false);
    if (!cloudSaved) {
      // A nuvem recusou: não finge que salvou nem fecha a folha.
      setSaveError(`Não consegui salvar na nuvem: ${cloudError ?? 'erro desconhecido'}. Toque em Salvar de novo.`);
      return;
    }
    setSaved(true);
    onSaved(savedRoom);
    window.setTimeout(onClose, 900);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
      <div className="max-h-[85vh] w-full max-w-md animate-pop-in overflow-y-auto rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold text-paper">Configurações da sala</h3>
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Fechar"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        {!official && (
          <nav className="mt-3 flex flex-wrap gap-2" aria-label="Ir para a configuração">
            {([
              ['sala-capa-fundo', 'Capa e fundo'],
              ['sala-tema-assuntos', 'Tema e assuntos'],
              ['sala-anuncio', 'Anúncio'],
              ['sala-pin', 'PIN'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                data-testid={`room-edit-nav-${id}`}
                onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                className="min-h-11 rounded-full bg-paper/10 px-3.5 text-sm font-semibold text-paper ring-1 ring-paper/20 active:scale-95"
              >
                {label}
              </button>
            ))}
          </nav>
        )}

        {official ? (
          <>
            <p className="mt-4 text-sm leading-relaxed text-mist">
              Sala oficial: UID 1, 2 e 3 são os donos. Título, código, capa,
              15 cadeiras e sala pública sem senha são fixos. Aqui você
              configura a descrição/anúncio; horários e escala ficam no
              painel, e abrir/fechar é pelo comando no chat oficial.
            </p>
            <label className="mt-4 flex items-center justify-between text-xs font-medium text-faint/70">
              <span>Descrição / anúncio da sala oficial</span>
              <span>{announcement.length}/500</span>
            </label>
            <textarea
              value={announcement}
              onChange={(e) => setAnnouncement(e.target.value.slice(0, 500))}
              maxLength={500}
              disabled={!officialDescriptionLoaded}
              placeholder={officialDescriptionLoaded ? '' : 'Carregando descrição do servidor...'}
              rows={5}
              className="mt-1 w-full resize-none rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
            />
          </>
        ) : (<>
        <label id="sala-capa-fundo" className="mt-4 block scroll-mt-4 text-xs font-medium text-faint/70">Capa e fundo da sala</label>
        {(coverPreview || (coverUrl && coverUrl.startsWith('http'))) && (
          <img
            src={coverPreview || coverUrl}
            alt="Capa da sala"
            className="mt-2 h-28 w-full rounded-xl object-cover"
          />
        )}
        {coverUrl && coverUrl.startsWith('preset:') && (
          <div
            className="mt-2 h-28 w-full rounded-xl ring-1 ring-paper/10"
            style={{ background: findWallpaperPreset(wallpaperPresetId(coverUrl))?.css }}
          />
        )}
        <div className="mt-2 flex gap-2">
          <label
            className={`flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl py-3 text-sm font-medium ring-1 active:scale-95 ${
              cloudConfigured ? 'bg-paper/10 text-paper ring-paper/20' : 'bg-paper/5 text-faint/50 ring-paper/10'
            }`}
          >
            <Icon name="image" size={16} />
            {uploadingCover ? 'Enviando...' : 'Enviar foto da capa'}
            <input
              type="file"
              accept="image/*"
              className="hidden"
              disabled={!cloudConfigured || uploadingCover}
              onChange={(e) => { const f = e.target.files?.[0] ?? null; e.target.value = ''; if (f) setEditingCover(f); }}
            />
          </label>
          {coverUrl && (
            <button
              onClick={() => {
                setCoverUrl(undefined);
                setCoverPreview('');
              }}
              className="rounded-xl bg-paper/10 px-4 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95"
            >
              {coverUrl.startsWith('preset:') ? 'Remover fundo' : 'Remover foto'}
            </button>
          )}
        </div>
        {!cloudConfigured && (
          <p className="mt-2 text-xs leading-relaxed text-faint/60">
            A foto da capa precisa do Cloudinary configurado. Enquanto isso, escolha um template abaixo.
          </p>
        )}
        {coverError && (
          <p className="mt-2 rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium leading-relaxed text-red-300 ring-1 ring-red-500/30">
            {coverError}
          </p>
        )}
        <label className="mt-4 block text-xs font-medium text-faint/70">Fundos da sala (templates)</label>
        <p className="mt-1 text-xs leading-relaxed text-faint/60">
          Toque num fundo bonito para usar como capa e papel de parede da sala, ou envie uma foto acima.
        </p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {WALLPAPER_PRESETS.map((preset) => {
            const selected = coverUrl === wallpaperPresetValue(preset.id);
            return (
              <button
                key={preset.id}
                onClick={() => { setCoverUrl(wallpaperPresetValue(preset.id)); setCoverPreview(''); }}
                className={`relative flex h-20 items-end overflow-hidden rounded-2xl p-2 text-left text-xs font-semibold text-white ring-2 active:scale-95 ${
                  selected ? 'ring-paper' : 'ring-transparent'
                }`}
                style={{ background: preset.css }}
                aria-label={`Template de capa ${preset.name}`}
                aria-pressed={selected}
              >
                <span className="rounded-full bg-inkdeep/60 px-2 py-0.5">{preset.name}</span>
                {selected && <span className="absolute right-2 top-2 rounded-full bg-paper px-2 py-0.5 text-[10px] font-bold text-inkdeep">Usando</span>}
              </button>
            );
          })}
        </div>
        {coverUrl && coverUrl.startsWith('preset:') && (
          <p className="mt-2 text-xs text-faint/60">
            Template selecionado: {findWallpaperPreset(wallpaperPresetId(coverUrl))?.name ?? ''}. Toque em Salvar para aplicar para todo mundo.
          </p>
        )}

        <label className="mt-4 block text-xs font-medium text-faint/70">Título (até 40 caracteres)</label>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value.slice(0, 40))}
          maxLength={40}
          className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
        />

        <label id="sala-tema-assuntos" className="mt-4 block scroll-mt-4 text-xs font-medium text-faint/70">Tema da sala (assunto principal)</label>
        <div className="mt-2 flex flex-wrap gap-2">
          {ROOM_THEMES.map((t) => (
            <button
              key={t.topic}
              onClick={() => {
                setTopic(t.topic);
                if (!tags.includes(t.topic)) setTags((cur) => [t.topic, ...cur.filter((x) => x !== t.topic)].slice(0, 3));
              }}
              className={`flex items-center gap-2 rounded-full px-3 py-2 text-sm font-medium ring-1 active:scale-95 ${
                topic === t.topic ? 'bg-paper/15 text-paper ring-paper/40' : 'bg-panel text-mist ring-paper/10'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: t.color }} />
              {t.topic}
            </button>
          ))}
        </div>

        <label className="mt-4 block text-xs font-medium text-faint/70">Assuntos da sala (etiquetas, até 3)</label>
        <div className="mt-2 flex flex-wrap gap-2">
          {ROOM_THEMES.map((t) => (
            <button
              key={t.topic}
              onClick={() => toggleTag(t.topic)}
              className={`rounded-full px-3 py-2 text-sm font-medium ring-1 active:scale-95 ${
                tags.includes(t.topic) ? 'bg-paper/15 text-paper ring-paper/40' : 'bg-panel text-mist ring-paper/10'
              }`}
            >
              {t.topic}
            </button>
          ))}
        </div>

        <label className="mt-4 flex items-center justify-between text-xs font-medium text-faint/70">
          <span>Mensagem automática de boas-vindas</span>
          <span className={welcomeMessage.length >= 200 ? 'text-paper' : ''}>
            {welcomeMessage.length}/200
          </span>
        </label>
        <p className="mt-1 text-xs leading-relaxed text-faint/60">
          Quando alguém entrar na sala, esta mensagem aparece no chat como mensagem sua, do dono.
          Deixe vazia para não enviar nada.
        </p>
        <textarea
          value={welcomeMessage}
          onChange={(e) => setWelcomeMessage(e.target.value.slice(0, 200))}
          maxLength={200}
          rows={3}
          placeholder="Ex.: Seja bem-vindo à minha sala! Sinta-se em casa e participe."
          className="mt-1 w-full resize-none rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 placeholder:text-faint/40 focus:ring-paper/40"
        />

        <label id="sala-anuncio" className="mt-4 flex scroll-mt-4 items-center justify-between text-xs font-medium text-faint/70">
          <span>Anúncio da sala</span>
          <span className={announcement.length >= 100 ? 'text-paper' : ''}>
            {announcement.length}/100
          </span>
        </label>
        <textarea
          value={announcement}
          onChange={(e) => setAnnouncement(e.target.value.slice(0, 100))}
          maxLength={100}
          rows={3}
          placeholder="Escreva um recado para quem entrar na sala..."
          className="mt-1 w-full resize-none rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 placeholder:text-faint/40 focus:ring-paper/40"
        />

        <div id="sala-pin" className="mt-5 scroll-mt-4 border-t border-paper/10 pt-4">
          <label className="flex items-center gap-2 text-xs font-medium text-faint/70">
            <Icon name="lock" size={14} />
            PIN da sala (4 a 6 dígitos)
          </label>
          <p className="mt-1 text-xs leading-relaxed text-faint/60">
            {hasPassword
              ? 'Sua sala está protegida: outro usuário só entra com o PIN. Você entra direto. O PIN atual não aparece para ninguém.'
              : 'Sem PIN: qualquer usuário pode entrar. Defina de 4 a 6 dígitos para proteger.'}
          </p>
          <div className="mt-2 flex gap-2">
            <input
              value={pinDraft}
              onChange={(e) => setPinDraft(sanitizeRoomPin(e.target.value))}
              type="password"
              inputMode="numeric"
              autoComplete="off"
              pattern="[0-9]*"
              maxLength={6}
              placeholder={hasPassword ? 'Novo PIN' : '4 a 6 dígitos'}
              aria-label="PIN da sala, de 4 a 6 dígitos"
              className="min-h-11 w-32 rounded-xl bg-panel px-3 py-3 text-center text-lg font-bold tracking-[0.4em] outline-none ring-1 ring-paper/10 focus:ring-paper/40"
            />
            <button
              onClick={() => void applyPin(pinDraft)}
              disabled={pinBusy || !isValidRoomPin(pinDraft) || isWeakRoomPin(pinDraft)}
              className="min-h-11 flex-1 rounded-xl bg-brand py-3 text-sm font-semibold text-white active:scale-95 disabled:opacity-50"
            >
              {pinBusy ? 'Salvando…' : hasPassword ? 'Trocar PIN' : 'Ativar PIN'}
            </button>
            {hasPassword && (
              <button
                onClick={() => void applyPin(null)}
                disabled={pinBusy}
                className="min-h-11 rounded-xl bg-paper/10 px-4 py-3 text-sm font-medium text-paper active:scale-95 disabled:opacity-50"
              >
                Remover
              </button>
            )}
          </div>
          {pinMessage && (
            <p className="mt-2 rounded-xl bg-paper/5 px-3 py-2 text-xs font-medium leading-relaxed text-mist ring-1 ring-paper/10">
              {pinMessage}
            </p>
          )}
        </div>

        </>)}
        <button
          onClick={() => void save()}
          disabled={saving || uploadingCover || (official && !officialDescriptionLoaded)}
          className="mt-5 w-full rounded-xl bg-brand py-3 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
        >
          {uploadingCover ? 'Enviando foto...' : saving ? 'Salvando...' : saved ? 'Salvo!' : 'Salvar'}
        </button>
        {saveError && (
          <p className="mt-2 rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium leading-relaxed text-red-300 ring-1 ring-red-500/30">
            {saveError}
          </p>
        )}
        {onLeave && (
          <button
            onClick={onLeave}
            data-testid="room-edit-leave"
            className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-red-500/15 py-3 text-sm font-bold text-red-300 ring-1 ring-red-400/40 active:scale-95"
          >
            <Icon name="leave" size={18} />
            Sair da sala
          </button>
        )}
        {!official && (
          <p className="mt-2 text-center text-xs text-faint/50">
            Título, tema, capa, template, boas-vindas e anúncio salvam na nuvem; etiquetas ficam neste aparelho. O anúncio passa a cada 1 minuto e quando um usuário novo chega. A foto da
            capa vai para o Cloudinary e só a URL é guardada.
          </p>
        )}
      </div>
      {editingCover && (
        <PhotoEditorSheet file={editingCover} title="Enquadre a capa da sala" ratio={16 / 9} outputWidth={1200} outputHeight={675}
          confirmLabel="Usar esta capa" hint="Arraste para posicionar e use o zoom. É assim que a capa aparece para todo mundo."
          onCancel={() => setEditingCover(null)}
          onConfirm={(cropped) => { setEditingCover(null); void pickCover(cropped); }} />
      )}
    </div>
  );
}

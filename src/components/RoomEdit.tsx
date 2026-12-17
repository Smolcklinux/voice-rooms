import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useEffect, useState } from 'react';
import type { Profile, RoomInfo } from '../lib/types';
import { ROOM_THEMES } from '../lib/types';
import { updateRoomInfo } from '../lib/roomsApi';
import { ROOM_COVERS, loadRoomExtras } from '../lib/roomExtras';
import {
  WALLPAPER_PRESETS,
  findWallpaperPreset,
  wallpaperPresetId,
  wallpaperPresetValue,
} from '../lib/wallpapers';
import { coverImageUrl, isCloudinaryConfigured, uploadImageDetailed, uploadFailureMessage } from '../lib/cloudinary';
import { Icon } from './icons';
import { setRoomPassword } from '../lib/db';
import { isValidRoomPin, sanitizeRoomPin } from '../lib/roomPassword';

interface RoomEditProps {
  room: RoomInfo;
  profile: Profile;
  onClose: () => void;
  onSaved: (room: RoomInfo) => void;
}

/**
 * Edição da própria sala ("Informações de sala").
 * Capa com foto enviada ao Cloudinary (ou cor, como fallback), título, tema,
 * etiquetas e anúncio de até 100 caracteres com contador. Salva no Supabase
 * quando configurado (título/tema/capa) e no aparelho (capa, anúncio, etiquetas).
 */
export default function RoomEdit({ room, profile, onClose, onSaved }: RoomEditProps) {
  useBackClose(true, onClose, BACK_PRIORITY.sheet, 'editar-sala');
  const extras = loadRoomExtras(room.code);
  const [cover, setCover] = useState(extras.cover ?? room.cover ?? room.color ?? '#8b5cf6');
  const [coverUrl, setCoverUrl] = useState<string | undefined>(extras.coverUrl ?? room.coverUrl);
  const [coverPreview, setCoverPreview] = useState('');
  const [uploadingCover, setUploadingCover] = useState(false);
  const [coverError, setCoverError] = useState('');
  const [title, setTitle] = useState(room.name);
  const [topic, setTopic] = useState(room.topic);
  const [tags, setTags] = useState<string[]>(extras.tags ?? room.tags ?? [room.topic]);
  const [announcement, setAnnouncement] = useState(extras.announcement ?? room.announcement ?? '');
  const [welcomeMessage, setWelcomeMessage] = useState(room.welcomeMessage ?? '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [hasPassword, setHasPassword] = useState(room.hasPassword === true);
  const [pinDraft, setPinDraft] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinMessage, setPinMessage] = useState('');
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
      setPinMessage('A senha precisa ter 4 dígitos numéricos.');
      return;
    }
    setPinBusy(true);
    setPinMessage('');
    const result = await setRoomPassword(room.code, pin);
    setPinBusy(false);
    if (result.status === 'ok') {
      setHasPassword(pin !== null);
      setPinDraft('');
      setPinMessage(pin ? 'Senha ativada. Outro usuário só entra com os 4 dígitos.' : 'Senha removida. A sala volta a abrir sem senha.');
      onSaved({ ...room, hasPassword: pin !== null });
      return;
    }
    setPinMessage(
      result.status === 'missing'
        ? 'A senha só ativa após a atualização do servidor (migração 057). Nada foi alterado.'
        : 'Não consegui alterar a senha agora. Confira a conexão e tente de novo.',
    );
  };

  const save = async () => {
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
    const { room: savedRoom, cloudSaved } = await updateRoomInfo(updated, profile.uid, {
      cover,
      coverUrl,
      announcement: announcement.trim(),
      tags,
    });
    setSaving(false);
    if (!cloudSaved) {
      // A nuvem recusou: não finge que salvou nem fecha a folha.
      setSaveError('Não consegui salvar na nuvem. Confira a conexão e toque em Salvar de novo.');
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
          <h3 className="text-lg font-semibold text-paper">Informações da sala</h3>
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Fechar"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        <label className="mt-4 block text-xs font-medium text-faint/70">Capa da sala</label>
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
              onChange={(e) => { const f = e.target.files?.[0] ?? null; e.target.value = ''; void pickCover(f); }}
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
            A foto da capa precisa do Cloudinary configurado (ver README). Enquanto isso, escolha uma cor
            abaixo.
          </p>
        )}
        {coverError && (
          <p className="mt-2 rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium leading-relaxed text-red-300 ring-1 ring-red-500/30">
            {coverError}
          </p>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          {ROOM_COVERS.map((c) => (
            <button
              key={c}
              onClick={() => setCover(c)}
              className={`flex h-11 w-11 items-center justify-center rounded-xl text-lg font-medium text-white ring-2 active:scale-90 ${
                cover === c && !coverUrl ? 'ring-paper' : 'ring-transparent'
              }`}
              style={{ background: `linear-gradient(135deg, ${c}, #141a24)` }}
              aria-label={`Capa ${c}`}
            >
              {(title.trim().charAt(0) || 'F').toUpperCase()}
            </button>
          ))}
        </div>

        <label className="mt-4 block text-xs font-medium text-faint/70">Papel de parede da sala</label>
        <p className="mt-1 text-xs leading-relaxed text-faint/60">
          O fundo que todo mundo vê ao entrar na sala. A foto da capa, quando enviada, vira o papel de
          parede; sem foto, vale um fundo pronto.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            onClick={() => setCoverUrl(undefined)}
            className={`flex h-14 w-14 flex-col items-center justify-center rounded-xl text-[11px] font-medium ring-2 active:scale-90 ${
              !coverUrl ? 'ring-paper' : 'ring-transparent'
            }`}
            style={{ background: '#141a24' }}
            aria-label="Papel de parede padrão"
          >
            Padrão
          </button>
          {WALLPAPER_PRESETS.map((p) => {
            const selected = coverUrl === wallpaperPresetValue(p.id);
            return (
              <button
                key={p.id}
                onClick={() => setCoverUrl(wallpaperPresetValue(p.id))}
                className={`flex h-14 w-14 items-end justify-center rounded-xl pb-1 text-[11px] font-medium text-white ring-2 active:scale-90 ${
                  selected ? 'ring-paper' : 'ring-transparent'
                }`}
                style={{ background: p.css }}
                aria-label={`Papel de parede ${p.name}`}
              >
                {p.name}
              </button>
            );
          })}
        </div>
        {coverUrl && coverUrl.startsWith('preset:') && (
          <p className="mt-2 text-xs text-faint/60">
            Fundo pronto selecionado: {findWallpaperPreset(wallpaperPresetId(coverUrl))?.name ?? ''}.
            Para usar uma foto, envie uma foto da capa acima.
          </p>
        )}

        <label className="mt-4 block text-xs font-medium text-faint/70">Título (até 40 caracteres)</label>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value.slice(0, 40))}
          maxLength={40}
          className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
        />

        <label className="mt-4 block text-xs font-medium text-faint/70">Tema</label>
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

        <label className="mt-4 block text-xs font-medium text-faint/70">Etiquetas (até 3)</label>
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

        <label className="mt-4 flex items-center justify-between text-xs font-medium text-faint/70">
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

        <div className="mt-5 border-t border-paper/10 pt-4">
          <label className="flex items-center gap-2 text-xs font-medium text-faint/70">
            <Icon name="lock" size={14} />
            Senha da sala (4 dígitos)
          </label>
          <p className="mt-1 text-xs leading-relaxed text-faint/60">
            {hasPassword
              ? 'Sua sala está protegida: outro usuário só entra com a senha. Você entra direto.'
              : 'Sem senha: qualquer usuário pode entrar. Defina 4 dígitos para proteger.'}
          </p>
          <div className="mt-2 flex gap-2">
            <input
              value={pinDraft}
              onChange={(e) => setPinDraft(sanitizeRoomPin(e.target.value))}
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={4}
              placeholder={hasPassword ? 'Nova senha' : 'Ex.: 1234'}
              aria-label="Senha da sala, 4 dígitos"
              className="min-h-11 w-32 rounded-xl bg-panel px-3 py-3 text-center text-lg font-bold tracking-[0.4em] outline-none ring-1 ring-paper/10 focus:ring-paper/40"
            />
            <button
              onClick={() => void applyPin(pinDraft)}
              disabled={pinBusy || !isValidRoomPin(pinDraft)}
              className="min-h-11 flex-1 rounded-xl bg-brand py-3 text-sm font-semibold text-white active:scale-95 disabled:opacity-50"
            >
              {pinBusy ? 'Salvando…' : hasPassword ? 'Trocar senha' : 'Ativar senha'}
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

        <button
          onClick={() => void save()}
          disabled={saving || uploadingCover}
          className="mt-5 w-full rounded-xl bg-brand py-3 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
        >
          {uploadingCover ? 'Enviando foto...' : saving ? 'Salvando...' : saved ? 'Salvo!' : 'Salvar'}
        </button>
        {saveError && (
          <p className="mt-2 rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium leading-relaxed text-red-300 ring-1 ring-red-500/30">
            {saveError}
          </p>
        )}
        <p className="mt-2 text-center text-xs text-faint/50">
          Título, tema, capa, papel de parede e mensagem de boas-vindas salvam na nuvem quando o
          Supabase está configurado; anúncio e etiquetas ficam salvos neste aparelho. A foto da
          capa vai para o Cloudinary e só a URL é guardada.
        </p>
      </div>
    </div>
  );
}

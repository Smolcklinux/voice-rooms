import { useState } from 'react';
import type { Profile } from '../lib/types';
import { AVATAR_COLORS, avatarInitial } from '../lib/types';
import { avatarImageUrl, isCloudinaryConfigured, uploadFailureMessage, uploadImageDetailed } from '../lib/cloudinary';
import { syncProfile } from '../lib/roomsApi';
import { AvatarBadge, Icon } from './icons';

/**
 * Configurar avatar: grade de selos com iniciais e cores + envio de foto
 * (upload ao Cloudinary com avatarImageUrl; sem as chaves, só os selos).
 * Arte original em SVG/CSS — nenhuma imagem do SoulChill. Salvar aplica
 * no perfil e espelha no Supabase quando configurado.
 */
export default function AvatarPicker({
  profile,
  onProfileChange,
  onClose,
}: {
  profile: Profile;
  onProfileChange: (p: Profile) => void;
  onClose: () => void;
}) {
  const [color, setColor] = useState(profile.color);
  const [photoUrl, setPhotoUrl] = useState<string | undefined>(profile.avatarUrl);
  const [preview, setPreview] = useState('');
  const [uploading, setUploading] = useState(false);
  const [toast, setToast] = useState('');
  const cloudConfigured = isCloudinaryConfigured();

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  };

  const pickPhoto = async (f: File | null) => {
    if (!f) return;
    setPreview(URL.createObjectURL(f));
    setUploading(true);
    const result = await uploadImageDetailed(f);
    setUploading(false);
    if (!result.ok) {
      showToast(uploadFailureMessage(result.reason));
      setPreview('');
      return;
    }
    setPhotoUrl(avatarImageUrl(result.url));
    showToast('Foto enviada');
  };

  const save = () => {
    const next: Profile = { ...profile, color, avatarUrl: photoUrl };
    onProfileChange(next);
    void syncProfile(next);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
      <div className="max-h-[85vh] w-full max-w-md animate-pop-in overflow-y-auto rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-paper">Configurar avatar</h3>
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Fechar"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        <div className="mt-4 flex justify-center">
          {/* AvatarBadge mostra a foto inteira (fundo desfocado + contain):
              o <img> com object-cover aqui cortava retrato no círculo. */}
          <AvatarBadge
            name={profile.name}
            color={color}
            size={96}
            fontSize={40}
            imageUrl={preview || photoUrl}
          />
        </div>

        <label className="mt-5 block text-xs font-bold text-faint/70">Foto do avatar</label>
        <div className="mt-2 flex gap-2">
          <label
            className={`flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl py-3 text-sm font-bold ring-1 active:scale-95 ${
              cloudConfigured ? 'bg-paper/10 text-paper ring-paper/20' : 'bg-paper/5 text-faint/50 ring-paper/10'
            }`}
          >
            <Icon name="image" size={16} />
            {uploading ? 'Enviando...' : 'Enviar foto'}
            <input
              type="file"
              accept="image/*"
              className="hidden"
              disabled={!cloudConfigured || uploading}
              onChange={(e) => void pickPhoto(e.target.files?.[0] ?? null)}
            />
          </label>
          {photoUrl && (
            <button
              onClick={() => {
                setPhotoUrl(undefined);
                setPreview('');
              }}
              className="rounded-xl bg-paper/10 px-4 py-3 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
            >
              Remover foto
            </button>
          )}
        </div>
        {!cloudConfigured && (
          <p className="mt-2 text-xs leading-relaxed text-faint/60">
            O envio de foto precisa do Cloudinary configurado (ver README). Enquanto isso, escolha um selo
            abaixo.
          </p>
        )}

        <label className="mt-5 block text-xs font-bold text-faint/70">Selo com inicial</label>
        <p className="mt-1 text-xs text-faint/60">
          A foto, quando houver, aparece no lugar do selo.
        </p>
        <div className="mt-2 grid grid-cols-4 gap-2">
          {AVATAR_COLORS.map((c) => (
            <button
              key={c}
              onClick={() => setColor(c)}
              className={`flex h-16 items-center justify-center rounded-2xl text-2xl font-bold text-white ring-2 active:scale-95 ${
                color === c && !photoUrl ? 'ring-paper' : 'ring-transparent'
              }`}
              style={{ background: c }}
              aria-label={`Cor ${c}`}
            >
              {avatarInitial(profile.name)}
            </button>
          ))}
        </div>

        <button
          onClick={save}
          className="mt-6 w-full rounded-xl bg-brand py-3 text-sm font-bold text-paper active:scale-95"
        >
          Salvar avatar
        </button>
      </div>

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-bold text-ink shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}

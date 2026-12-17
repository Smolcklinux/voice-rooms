import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useEffect, useRef, useState } from 'react';
import { useToast } from '../lib/useToast';
import type { Profile } from '../lib/types';
import { AVATAR_COLORS, avatarInitial } from '../lib/types';
import { avatarImageUrl, uploadFailureMessage, uploadImageDetailed } from '../lib/cloudinary';
import { syncProfileFields } from '../lib/db';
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
  useBackClose(true, onClose, BACK_PRIORITY.sheet, 'avatar-picker');
  const [color, setColor] = useState(profile.color);
  const [photoUrl, setPhotoUrl] = useState<string | undefined>(profile.avatarUrl);
  const [preview, setPreview] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [toast, showToast] = useToast();
  const previewUrlRef = useRef('');
  useEffect(() => () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
  }, []);


  const pickPhoto = async (f: File | null) => {
    if (!f || uploading) return;
    setError('');
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = URL.createObjectURL(f);
    setPreview(previewUrlRef.current);
    setUploading(true);
    try {
      const result = await uploadImageDetailed(f);
      if (!result.ok) {
        // Erro real visível na própria folha (toast some e a pessoa não
        // sabia por que a foto não trocava).
        setError(uploadFailureMessage(result.reason, result.detail));
        setPreview('');
        return;
      }
      setPhotoUrl(avatarImageUrl(result.url));
      showToast('Foto enviada. Toque em Salvar avatar para aplicar.');
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    if (uploading || saving) return;
    const next: Profile = { ...profile, color, avatarUrl: photoUrl };
    // Aplica já neste aparelho (Eu/perfil/sala/DM leem o perfil da sessão)
    // e só fecha depois que a nuvem confirmar: antes o sync era
    // disparado e esquecido — se a nuvem recusasse, a foto nova nunca
    // chegava para os outros e ninguém era avisado.
    onProfileChange(next);
    setSaving(true);
    setError('');
    try {
      const synced = await syncProfileFields(next);
      if (!synced.ok) {
        setError(
          `A foto foi aplicada neste aparelho, mas não salvou na nuvem (${synced.error}). ` +
            'Verifique sua internet e toque em Salvar avatar de novo.',
        );
        return;
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
      <div className="max-h-[85vh] w-full max-w-md animate-pop-in overflow-y-auto rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold text-paper">Configurar avatar</h3>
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

        <label className="mt-5 block text-xs font-medium text-faint/70">Foto do avatar · obrigatória</label>
        <p className="mt-1 text-xs text-faint/60">
          Troque pela galeria ou câmera. A foto atual continua valendo até salvar a nova — sem foto o perfil não fica.
        </p>
        <div className="mt-2 flex gap-2">
          {([
            { label: 'Galeria', icon: 'image' as const, capture: undefined },
            { label: 'Câmera', icon: 'camera' as const, capture: 'environment' as const },
          ]).map((src) => (
            <label
              key={src.label}
              className={`flex min-h-[48px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95 ${
                uploading ? 'pointer-events-none opacity-60' : ''
              }`}
            >
              <Icon name={src.icon} size={16} />
              {uploading ? 'Enviando...' : src.label}
              <input
                type="file"
                accept="image/*"
                capture={src.capture}
                className="hidden"
                disabled={uploading}
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  // Limpa o input: sem isso, escolher a MESMA foto de novo
                  // (depois de um erro) não disparava nada e parecia travado.
                  e.target.value = '';
                  void pickPhoto(f);
                }}
              />
            </label>
          ))}
        </div>
        {error && (
          <p role="alert" className="mt-3 rounded-xl bg-red-500/15 px-3 py-2.5 text-sm font-medium leading-relaxed text-red-200 ring-1 ring-red-400/40">
            {error}
          </p>
        )}

        <label className="mt-5 block text-xs font-medium text-faint/70">Selo com inicial</label>
        <p className="mt-1 text-xs text-faint/60">
          A foto aparece no lugar do selo.
        </p>
        <div className="mt-2 grid grid-cols-4 gap-2">
          {AVATAR_COLORS.map((c) => (
            <button
              key={c}
              onClick={() => setColor(c)}
              className={`flex h-16 items-center justify-center rounded-2xl text-2xl font-bold text-white ring-2 active:scale-95 ${
                color === c ? 'ring-paper' : 'ring-transparent'
              }`}
              style={{ background: c }}
              aria-pressed={color === c}
              aria-label={`Cor do selo ${c}${color === c ? ' (escolhida)' : ''}`}
            >
              {avatarInitial(profile.name)}
            </button>
          ))}
        </div>

        <button
          onClick={() => void save()}
          disabled={uploading || saving}
          className="mt-6 w-full rounded-xl bg-brand py-3 text-sm font-semibold text-paper active:scale-95 disabled:opacity-60"
        >
          {uploading ? 'Enviando foto...' : saving ? 'Salvando na nuvem...' : 'Salvar avatar'}
        </button>
      </div>

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-semibold text-ink shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}

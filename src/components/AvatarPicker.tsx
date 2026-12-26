import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useEffect, useRef, useState } from 'react';
import { useToast } from '../lib/useToast';
import type { Profile } from '../lib/types';
import { avatarImageUrl, uploadFailureMessage, uploadImageDetailed } from '../lib/cloudinary';
import { syncProfileFields } from '../lib/db';
import { AvatarBadge, Icon } from './icons';
import PhotoEditorSheet from './PhotoEditorSheet';

/**
 * Configurar avatar: só foto (galeria/câmera), sem cor do avatar
 * (Gabriel, 2026-12-17). Upload ao Cloudinary com avatarImageUrl.
 * Arte original em SVG/CSS — nenhuma imagem do SoulChill. Salvar aplica
 * no perfil e espelha no Supabase quando configurado.
 */
export default function AvatarPicker({
  profile,
  onProfileChange,
  onClose,
  autoOpen,
}: {
  profile: Profile;
  onProfileChange: (p: Profile) => void;
  onClose: () => void;
  /** Abre direto a fonte pedida: galeria sem capture, câmera com. */
  autoOpen?: 'gallery' | 'camera';
}) {
  useBackClose(true, onClose, BACK_PRIORITY.sheet, 'avatar-picker');
  const color = profile.color; // cor antiga preservada, sem seletor
  const [photoUrl, setPhotoUrl] = useState<string | undefined>(profile.avatarUrl);
  const [preview, setPreview] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [editingFile, setEditingFile] = useState<File | null>(null);
  const [, showToast] = useToast();
  const previewUrlRef = useRef('');
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoOpen === 'camera') cameraInputRef.current?.click();
    else if (autoOpen === 'gallery') galleryInputRef.current?.click();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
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
      showToast('Foto enviada. Toque em Salvar avatar para aplicar.', { kind: 'success' });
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
                ref={src.label === 'Câmera' ? cameraInputRef : galleryInputRef}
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
                  if (f) setEditingFile(f);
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

        {editingFile && (
          <PhotoEditorSheet
            file={editingFile}
            title="Enquadre sua foto"
            ratio={1}
            circle
            outputWidth={512}
            outputHeight={512}
            confirmLabel="Usar esta foto"
            hint="Arraste para posicionar e use o zoom. É assim que ela fica na bolinha do seu perfil e na cadeira."
            onCancel={() => setEditingFile(null)}
            onConfirm={(cropped) => { setEditingFile(null); void pickPhoto(cropped); }}
          />
        )}
        <button
          onClick={() => void save()}
          disabled={uploading || saving}
          className="mt-6 w-full rounded-xl bg-brand py-3 text-sm font-semibold text-paper active:scale-95 disabled:opacity-60"
        >
          {uploading ? 'Enviando foto...' : saving ? 'Salvando na nuvem...' : 'Salvar avatar'}
        </button>
      </div>

    </div>
  );
}

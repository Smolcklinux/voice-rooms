import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useState } from 'react';
import { listMoments } from '../lib/social';
import { loadAvatarHistory } from '../lib/profile';
import { AvatarBadge, Icon } from './icons';

/** O mínimo que a folha precisa (serve Profile e Contact). */
export interface PhotoSourceProfile {
  uid: string;
  name: string;
  color: string;
  avatarUrl?: string;
  coverPhotos?: string[];
}

/**
 * Trocar foto do perfil: duas opções, com os nomes que o Gabriel pediu.
 *
 * - "Carregar foto existente": fotos que o usuário já tem no app — fotos
 *   de capa, fotos de Momento e avatares anteriores (só as que existirem;
 *   sem nenhuma, diz isso com honestidade e oferece a galeria).
 * - "Carregar da galeria": foto nova da galeria do celular (quem chama
 *   abre o AvatarPicker, que faz o upload no Cloudinary).
 */
export default function PhotoSourceSheet({
  profile,
  onPickExisting,
  onPickGallery,
  onPickCamera,
  onClose,
}: {
  profile: PhotoSourceProfile;
  onPickExisting: (url: string) => void;
  onPickGallery: () => void;
  /** Câmera de verdade (capture) — nunca a galeria com outro nome. */
  onPickCamera?: () => void;
  onClose: () => void;
}) {
  useBackClose(true, onClose, BACK_PRIORITY.sheet, 'fonte-foto');
  const [view, setView] = useState<'options' | 'existing'>('options');
  const [loading, setLoading] = useState(false);
  const [covers, setCovers] = useState<string[]>([]);
  const [momentPhotos, setMomentPhotos] = useState<string[]>([]);
  const [pastAvatars, setPastAvatars] = useState<string[]>([]);

  const loadExisting = () => {
    setView('existing');
    setLoading(true);
    const seen = new Set<string>();
    const current = (profile.avatarUrl ?? '').trim();
    if (current) seen.add(current);
    const unique = (urls: (string | undefined)[]) =>
      urls.filter((u): u is string => !!u && !!u.trim() && !seen.has(u.trim())).map((u) => {
        seen.add(u.trim());
        return u.trim();
      });
    setCovers(unique(profile.coverPhotos ?? []));
    setPastAvatars(unique(loadAvatarHistory()));
    void listMoments(profile.uid)
      .then((all) => {
        setMomentPhotos(
          unique(all.filter((p) => p.uid === profile.uid).map((p) => p.imageUrl)),
        );
      })
      .finally(() => setLoading(false));
  };

  const sections: { label: string; urls: string[] }[] = [
    { label: 'Fotos de capa', urls: covers },
    { label: 'Fotos de Momento', urls: momentPhotos },
    { label: 'Avatares anteriores', urls: pastAvatars },
  ];
  const total = sections.reduce((n, s) => n + s.urls.length, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
      <div className="max-h-[85vh] w-full max-w-md animate-pop-in overflow-y-auto rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold text-paper">
            {view === 'existing' ? 'Foto existente' : 'Trocar foto do perfil'}
          </h3>
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Fechar"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        {view === 'options' ? (
          <div className="mt-4 flex flex-col gap-2">
            <button
              onClick={loadExisting}
              className="flex items-center gap-3 rounded-2xl bg-paper/10 px-4 py-4 text-left ring-1 ring-paper/20 active:scale-[0.99]"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-paper/10 text-mist">
                <Icon name="image" size={22} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-base font-semibold text-paper">Carregar foto existente</span>
                <span className="block text-xs text-faint/70">
                  Escolher uma foto que você já tem no app
                </span>
              </span>
              <Icon name="chevronLeft" size={18} className="rotate-180 text-faint" />
            </button>
            <button
              onClick={onPickGallery}
              className="flex items-center gap-3 rounded-2xl bg-paper/10 px-4 py-4 text-left ring-1 ring-paper/20 active:scale-[0.99]"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-paper/10 text-mist">
                <Icon name="plus" size={22} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-base font-semibold text-paper">Carregar da galeria</span>
                <span className="block text-xs text-faint/70">
                  Escolher uma foto nova da galeria do celular, com enquadramento
                </span>
              </span>
              <Icon name="chevronLeft" size={18} className="rotate-180 text-faint" />
            </button>
            <button
              onClick={onPickCamera ?? onPickGallery}
              data-testid="photo-camera"
              className="flex min-h-[64px] items-center gap-3 rounded-2xl bg-paper/10 px-4 py-4 text-left ring-1 ring-paper/20 active:scale-[0.99]"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand to-voicecyan text-paper">
                <Icon name="camera" size={22} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-base font-semibold text-paper">Tirar foto agora</span>
                <span className="block text-xs text-faint/70">
                  Usar a câmera do celular
                </span>
              </span>
              <Icon name="chevronLeft" size={18} className="rotate-180 text-faint" />
            </button>
            {profile.avatarUrl && (
              <div className="mt-2 flex items-center gap-3 px-1">
                <AvatarBadge name={profile.name} color={profile.color} size={44} imageUrl={profile.avatarUrl} />
                <p className="text-xs leading-relaxed text-faint/70">
                  Foto atual — ela continua valendo até você escolher outra.
                </p>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-4">
            <button
              onClick={() => setView('options')}
              className="flex items-center gap-1 rounded-full bg-paper/10 px-3 py-1.5 text-xs font-medium text-paper ring-1 ring-paper/20 active:scale-95"
            >
              <Icon name="chevronLeft" size={14} />
              Voltar
            </button>
            {loading ? (
              <p className="py-8 text-center text-sm text-faint/60">Procurando suas fotos...</p>
            ) : total === 0 ? (
              <div className="py-6 text-center">
                <p className="font-medium text-paper">Você ainda não tem fotos no app.</p>
                <p className="mt-1 text-sm text-faint/60">
                  Fotos de capa, de Momento e avatares anteriores aparecem aqui quando você tiver.
                </p>
                <button
                  onClick={onPickGallery}
                  className="mt-4 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-paper active:scale-95"
                >
                  Carregar da galeria
                </button>
              </div>
            ) : (
              sections
                .filter((s) => s.urls.length > 0)
                .map((s) => (
                  <div key={s.label} className="mt-4">
                    <p className="px-1 text-xs font-medium text-faint/60">
                      {s.label}
                    </p>
                    <div className="mt-2 grid grid-cols-3 gap-2">
                      {s.urls.map((url) => (
                        <button
                          key={url}
                          onClick={() => onPickExisting(url)}
                          className="aspect-square overflow-hidden rounded-xl ring-1 ring-paper/20 active:scale-95"
                          aria-label={`Usar esta foto como foto de perfil (${s.label})`}
                        >
                          <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />
                        </button>
                      ))}
                    </div>
                  </div>
                ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}

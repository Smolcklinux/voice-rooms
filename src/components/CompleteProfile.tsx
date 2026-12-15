import { useState } from 'react';
import type { Gender, Profile } from '../lib/types';
import { avatarInitial } from '../lib/types';
import { PET_LOGIN_IMAGE } from '../assets/petLogin';
import { AvatarBadge } from './icons';
import { ageFromBirthDate } from '../lib/personality';
import {
  CountrySelect,
  GenderPicker,
  LegalAcceptance,
  MusicToggle,
  OptionalSection,
  usePhotoUpload,
} from './registration';
import { useCalmMusic } from '../lib/calmMusic';

/**
 * Tela "Complete seu cadastro" — aparece logo após o primeiro login com
 * Google quando o perfil está incompleto (sem gênero, sem idade e/ou sem
 * nome de usuário). Não pode ser pulada: sem botão de fechar ou de pular.
 * Depois de salvo, o gênero fica travado (mesma regra do cadastro normal).
 *
 * Cadastro rápido (2026-12-15): o essencial (nome, gênero, nascimento)
 * vem primeiro; foto/país/bio ficam no bloco opcional; o aceite dos
 * Termos entra NESTA tela (sem tela de aceite separada depois) e a foto
 * enviando não trava o "Salvar e entrar" — se terminar depois, entra
 * pelo onLatePhoto já dentro do app.
 */
export default function CompleteProfile({
  profile,
  onComplete,
  requireTermsAcceptance = false,
  onAcceptTerms,
  onLatePhoto,
}: {
  profile: Profile;
  onComplete: (next: Profile) => void;
  /** Conta nova ainda sem aceite registrado: checkbox obrigatório aqui. */
  requireTermsAcceptance?: boolean;
  onAcceptTerms?: () => void;
  /** Foto que terminou de enviar depois de entrar (uid, url). */
  onLatePhoto?: (uid: string, avatarUrl: string) => void;
}) {
  const [name, setName] = useState(profile.name.trim().length >= 2 ? profile.name : '');
  const [gender, setGender] = useState<Gender | ''>(profile.gender ?? '');
  const [birthDate, setBirthDate] = useState(profile.birthDate ?? '');
  const [country, setCountry] = useState(profile.country ?? 'Brasil');
  const [bio, setBio] = useState(profile.bio ?? '');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const photo = usePhotoUpload(profile.avatarUrl);
  const { muted: musicMuted, toggle: toggleMusic } = useCalmMusic();

  const genderLocked = Boolean(profile.gender);
  const save = () => {
    if (busy) return;
    const nm = name.trim();
    if (nm.length < 2) {
      setError('Digite seu nome de usuário (mínimo 2 letras).');
      return;
    }
    if (!gender) {
      setError('Escolha seu gênero.');
      return;
    }
    const n = ageFromBirthDate(birthDate);
    if (!birthDate || n == null) {
      setError('Informe sua data de nascimento.');
      return;
    }
    // App somente para maiores de 18 anos. Conta já criada com idade
    // menor guardada não é bloqueada aqui (decisão do Gabriel: não travar
    // quem já tem conta) — só não pode trocar para outra idade menor.
    if (n > 100) {
      setError('Confira a data de nascimento.');
      return;
    }
    if (n < 18 && n !== profile.age) {
      setError('O Fallou é para maiores de 18 anos.');
      return;
    }
    if (requireTermsAcceptance && !acceptedTerms) {
      setError('Para entrar, confirme que leu e concorda com os Termos de Uso e a Política de Privacidade.');
      return;
    }
    setBusy(true);
    if (requireTermsAcceptance) onAcceptTerms?.();
    // Foto ainda enviando não segura a entrada: entra agora (com a foto
    // atual/do Google) e a nova é aplicada quando o upload terminar.
    const pending = photo.pendingPhoto();
    if (pending && onLatePhoto) {
      void pending.then((url) => {
        if (url) onLatePhoto(profile.uid, url);
      });
    }
    // Gênero já escolhido no cadastro nunca muda aqui, mesmo que o
    // estado local tenha sido alterado de alguma forma.
    onComplete({ ...profile, name: nm, avatar: avatarInitial(nm), gender: profile.gender ?? gender, age: n, birthDate, country, bio: bio.trim().slice(0, 140) || undefined, avatarUrl: photo.photoUrl });
  };

  return (
    <div className="min-h-full bg-ink">
      <div className="mx-auto max-w-md px-5 py-6">
        <img
          src={PET_LOGIN_IMAGE}
          alt="Pet do Fallou Chat Voice"
          data-testid="complete-pet"
          className="h-28 w-full rounded-2xl object-cover"
        />
        <div className="mt-5 flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-paper">Complete seu cadastro</h1>
          <MusicToggle muted={musicMuted} toggle={toggleMusic} />
        </div>
        <p className="mt-1 text-sm text-faint/70">
          Falta pouco para entrar: confirme seus dados. O gênero, depois de salvo, não pode ser alterado.
        </p>

        <label className="mt-5 block text-xs font-medium text-faint/70">Nome ou apelido</label>
        <input
          data-testid="complete-name"
          value={name}
          onChange={(e) => setName(e.target.value.slice(0, 20))}
          placeholder="Como você quer ser chamado?"
          maxLength={20}
          className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
        />

        <label className="mt-5 block text-xs font-medium text-faint/70">
          Gênero{' '}
          <span className="font-normal">
            {genderLocked ? '(escolhido no cadastro — não pode ser alterado)' : '(obrigatório — não pode ser alterado depois)'}
          </span>
        </label>
        <GenderPicker value={gender} onChange={setGender} testPrefix="complete-gender" disabled={genderLocked} />

        <label className="mt-5 block text-xs font-medium text-faint/70">
          Data de nascimento <span className="font-normal">(só a idade aparece no perfil, nunca a data)</span>
        </label>
        <input
          data-testid="complete-birthdate"
          type="date"
          value={birthDate}
          max={new Date().toISOString().slice(0, 10)}
          onChange={(e) => setBirthDate(e.target.value)}
          className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/10 focus:ring-paper/40 [color-scheme:dark]"
        />

        <OptionalSection title="Foto, país e bio (opcional)">
          <label className="mt-3 block text-xs font-medium text-faint/70">
            Foto de perfil <span className="font-normal">(se não escolher, usamos a foto do Google)</span>
          </label>
          <div className="mt-2 flex items-center gap-3">
            {/* AvatarBadge mostra a foto inteira (fundo desfocado + contain):
                o <img> com object-cover aqui cortava retrato no círculo. */}
            <AvatarBadge
              name={name || profile.name}
              color={profile.color}
              size={64}
              fontSize={26}
              imageUrl={photo.photoPreview || photo.photoUrl}
            />
            <div className="flex flex-1 flex-col gap-2">
              <label
                className={`flex cursor-pointer items-center justify-center gap-2 rounded-xl py-3 text-sm font-medium ring-1 active:scale-95 ${
                  photo.cloudConfigured ? 'bg-ink text-paper ring-paper/10' : 'bg-ink text-faint/50 ring-paper/10'
                }`}
              >
                {photo.photoUploading ? 'Enviando foto...' : 'Escolher foto da galeria'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={!photo.cloudConfigured}
                  onChange={(e) => photo.pickPhoto(e.target.files?.[0] ?? null)}
                />
              </label>
              {photo.photoUrl && (
                <button
                  type="button"
                  onClick={photo.removePhoto}
                  className="rounded-xl bg-ink py-2 text-xs font-medium text-faint/70 ring-1 ring-paper/10 active:scale-95"
                >
                  Remover foto
                </button>
              )}
            </div>
          </div>
          {photo.photoUploading && (
            <p className="mt-2 text-xs text-faint/70">
              A foto está enviando em segundo plano. Você já pode salvar e entrar.
            </p>
          )}
          {photo.photoError && (
            <p data-testid="complete-photo-error" className="mt-2 text-xs leading-relaxed text-paper">
              {photo.photoError} Você pode continuar sem foto.
            </p>
          )}
          {!photo.cloudConfigured && (
            <p className="mt-2 text-xs text-faint/50">O envio de foto precisa do Cloudinary configurado.</p>
          )}

          <label className="mt-5 block text-xs font-medium text-faint/70">País</label>
          <CountrySelect testId="complete-country" value={country} onChange={setCountry} />
          <label className="mt-5 block text-xs font-medium text-faint/70">
            Bio <span className="font-normal">(opcional)</span>
          </label>
          <textarea
            data-testid="complete-bio"
            value={bio}
            onChange={(e) => setBio(e.target.value.slice(0, 140))}
            placeholder="Conte um pouco sobre você..."
            rows={2}
            className="mt-1 w-full rounded-xl bg-ink px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
          />
        </OptionalSection>

        {requireTermsAcceptance && (
          <LegalAcceptance
            checked={acceptedTerms}
            onChange={setAcceptedTerms}
            testId="checkbox-accept-terms-complete"
          />
        )}

        {error && (
          <p data-testid="complete-error" className="mt-4 text-sm text-paper">
            {error}
          </p>
        )}
        <button
          data-testid="complete-save"
          onClick={save}
          disabled={busy}
          className="mt-6 w-full rounded-xl bg-brand py-3.5 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
        >
          {busy ? 'Salvando...' : 'Salvar e entrar'}
        </button>
        <p className="mt-4 text-center text-xs leading-relaxed text-faint/50">
          Seus dados ficam guardados no seu perfil.
        </p>
      </div>
    </div>
  );
}

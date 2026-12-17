import { useEffect, useState } from 'react';
import type { Gender, Profile } from '../lib/types';
import { avatarInitial } from '../lib/types';
import { ageFromBirthDate } from '../lib/personality';
import {
  BirthDatePicker,
  CountrySelect,
  GenderPicker,
  LegalAcceptance,
  MusicToggle,
  OptionalSection,
  PhotoField,
  RegistrationShell,
  RegistrationSteps,
  missingMessage,
  registrationMissing,
  usePhotoUpload,
} from './registration';
import { useCalmMusic } from '../lib/calmMusic';
import { PET_LOGIN_IMAGE } from '../assets/petLogin';
import { Icon } from './icons';

/**
 * Tela "Complete seu cadastro" — aparece logo após o primeiro login
 * com Google quando o perfil está incompleto. Não pode ser pulada:
 * sem botão de fechar ou de pular foto. Depois de salvo, o gênero
 * fica travado (mesma regra do cadastro normal).
 *
 * Modelo aprovado por Gabriel em 2026-12-16: só a bio é opcional;
 * nome, data de nascimento 18+ em seletores dia/mês/ano, gênero,
 * país com bandeirinha, foto (a do Google já vem preenchida e pode
 * trocar por galeria/câmera com enquadramento) e aceite dos termos
 * são obrigatórios, com erro nomeando o que falta. Chuva dos 6 pets
 * atrás da folha translúcida. O "Salvar e entrar" espera o upload
 * da foto terminar — se falhar sem foto anterior, o perfil NÃO
 * completa: erro visível nesta tela, dados preservados.
 */
export default function CompleteProfile({
  profile,
  onComplete,
  requireTermsAcceptance = false,
  onAcceptTerms,
  onLogout,
}: {
  profile: Profile;
  /** Salva e sincroniza; devolve mensagem de erro específica para
   * ficar nesta tela (dados preservados) ou null quando a nuvem
   * confirmou. Cadastro recusado nunca entra fingindo sucesso. */
  onComplete: (next: Profile) => Promise<string | null>;
  /** Saída da tela (conta Google errada/menor): App passa o logout. */
  onLogout?: () => void;
  /** Conta nova ainda sem aceite registrado: checkbox obrigatório aqui. */
  requireTermsAcceptance?: boolean;
  onAcceptTerms?: () => void;
  // Foto é obrigatória: o perfil só completa com o upload confirmado,
  // então não há foto tardia daqui. As props seguem aceitas por
  // compatibilidade com quem monta a tela (App), sem uso.
  onLatePhoto?: (uid: string, avatarUrl: string) => void;
  onLatePhotoError?: (uid: string) => void;
}) {
  const [name, setName] = useState(profile.name.trim().length >= 2 ? profile.name : '');
  const [gender, setGender] = useState<Gender | ''>(profile.gender ?? '');
  const [birthDate, setBirthDate] = useState(profile.birthDate ?? '');
  // País obrigatório SEM pré-preenchimento: nasce vazio e a pessoa
  // escolhe (só mantém o que ela já tinha salvo no perfil).
  const [country, setCountry] = useState(profile.country ?? '');
  const [bio, setBio] = useState(profile.bio ?? '');
  const [hideAge, setHideAge] = useState(Boolean(profile.hideAge));
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const photo = usePhotoUpload(profile.avatarUrl);
  // foto escolhida limpa o erro velho de 'falta foto' (teste real)
  useEffect(() => { if (photo.hasPhoto) setError(''); }, [photo.hasPhoto]);
  const { muted: musicMuted, toggle: toggleMusic } = useCalmMusic();

  const genderLocked = Boolean(profile.gender);
  const googlePhoto = profile.provider === 'google' && Boolean(profile.avatarUrl);
  // Conta já criada com idade menor guardada não é bloqueada aqui
  // (decisão do Gabriel: não travar quem já tem conta) — só não pode
  // trocar para outra idade menor.
  const grandfatheredAge = profile.age != null && profile.age < 18 ? profile.age : undefined;
  const missing = registrationMissing({
    name,
    birthDate,
    gender,
    country,
    hasPhoto: photo.hasPhoto,
    termsAccepted: acceptedTerms,
    requireTerms: requireTermsAcceptance,
    grandfatheredAge,
  });

  const save = async () => {
    if (busy) return;
    if (missing.length > 0) {
      const age = ageFromBirthDate(birthDate);
      setError(
        age != null && age < 18 && age !== grandfatheredAge
          ? 'O Fallou é só para maiores de 18 anos.'
          : missingMessage(missing),
      );
      return;
    }
    const nm = name.trim();
    const n = ageFromBirthDate(birthDate)!;
    setBusy(true);
    setError('');
    // Foto obrigatória de verdade: se ainda estiver enviando, espera
    // o fim (o upload tem prazo próprio no cloudinary.ts). Se a troca
    // falhar, a foto anterior (ex.: a do Google) continua valendo e
    // conclui com ela; sem foto anterior, o perfil NÃO completa e a
    // pessoa fica nesta tela, com os dados preservados.
    let photoUrl = photo.photoUrl;
    const pending = photo.pendingPhoto();
    if (pending) {
      const uploaded = await pending.catch(() => undefined);
      if (uploaded) {
        photoUrl = uploaded;
      } else if (!photoUrl) {
        setError('Não consegui enviar sua foto. Escolha a foto de novo para concluir o cadastro.');
        setBusy(false);
        return;
      }
    }
    if (!photoUrl) {
      setError('Escolha uma foto de perfil para continuar.');
      setBusy(false);
      return;
    }
    if (requireTermsAcceptance) onAcceptTerms?.();
    // Gênero já escolhido no cadastro nunca muda aqui, mesmo que o
    // estado local tenha sido alterado de alguma forma.
    const failure = await onComplete({
      ...profile,
      name: nm,
      avatar: avatarInitial(nm),
      gender: (profile.gender ?? gender) as Gender,
      age: n,
      birthDate,
      country,
      hideAge,
      bio: bio.trim().slice(0, 140) || undefined,
      avatarUrl: photoUrl,
    }).catch(() => 'Não consegui concluir o cadastro agora. Confira a conexão e toque em salvar de novo — seus dados continuam aqui.');
    setBusy(false);
    if (failure) setError(failure);
  };

  return (
    <RegistrationShell>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-sm font-semibold text-paper">
            <span className="h-2 w-2 rounded-full bg-voicecyan" aria-hidden="true" />
            Fallou
          </p>
          <h1 className="mt-1 text-2xl font-bold text-paper">Chega mais.</h1>
          <p className="mt-0.5 text-sm text-faint/80">
            Complete seu cadastro: só a bio é opcional. O gênero, depois de salvo, não pode ser alterado.
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <img src={PET_LOGIN_IMAGE} alt="" className="h-14 w-14 rounded-full object-cover ring-2 ring-brand/50" />
          <MusicToggle muted={musicMuted} toggle={toggleMusic} />
        </div>
      </div>
      <RegistrationSteps current={2} />
      <div className="mt-4 flex min-h-[44px] items-center gap-2 rounded-2xl bg-ink px-3 py-2 ring-1 ring-paper/10">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-neonemerald text-ink">
          <Icon name="check" size={14} />
        </span>
        <p className="min-w-0 flex-1 truncate text-sm text-mist">
          <span className="font-semibold text-paper">Conta conectada</span>
          {profile.provider === 'google' ? ' · Google' : profile.email ? ` · ${profile.email}` : ''}
        </p>
        {onLogout && (
          <button type="button" onClick={onLogout} disabled={busy} className="min-h-[44px] shrink-0 px-2 text-sm font-semibold text-faint active:scale-95 disabled:opacity-50">
            Trocar
          </button>
        )}
      </div>

      <label className="mt-5 block text-[11px] font-semibold uppercase tracking-wide text-faint/80">
        Foto de perfil · obrigatória
      </label>
      <div className="mt-2">
        <PhotoField
          photo={photo}
          name={name || profile.name}
          googlePhoto={googlePhoto}
          testPrefix="complete"
          disabled={busy}
        />
      </div>
      {profile.provider === 'google' && !profile.avatarUrl && (
        <p className="mt-2 text-xs leading-relaxed text-faint/80">
          Sua conta Google não trouxe foto — toque para adicionar.
        </p>
      )}

      <label className="mt-5 block text-[11px] font-semibold uppercase tracking-wide text-faint/80">
        Nome ou apelido · obrigatório
      </label>
      <input
        data-testid="complete-name"
        value={name}
        onChange={(e) => setName(e.target.value.slice(0, 20))}
        placeholder="Como você quer ser chamado?"
        maxLength={20}
        className="mt-1 min-h-[48px] w-full rounded-xl bg-ink px-4 py-3 text-base text-paper outline-none ring-1 ring-paper/10 focus:ring-paper/40"
      />

      <label className="mt-5 block text-[11px] font-semibold uppercase tracking-wide text-faint/80">
        Data de nascimento · obrigatório
      </label>
      <BirthDatePicker
        value={birthDate}
        onChange={setBirthDate}
        testPrefix="complete-birth"
        hideAge={hideAge}
        onHideAgeChange={setHideAge}
      />

      <label className="mt-5 block text-[11px] font-semibold uppercase tracking-wide text-faint/80">
        Gênero · obrigatório{' '}
        <span className="font-normal normal-case">
          {genderLocked ? '(escolhido no cadastro — não pode ser alterado)' : '(não pode ser alterado depois)'}
        </span>
      </label>
      <GenderPicker value={gender} onChange={setGender} testPrefix="complete-gender" disabled={genderLocked} />

      <label className="mt-5 block text-[11px] font-semibold uppercase tracking-wide text-faint/80">
        País · obrigatório
      </label>
      <CountrySelect testId="complete-country" value={country} onChange={setCountry} />

      <OptionalSection title="Bio (único opcional)">
        <label className="mt-3 block text-[11px] font-semibold uppercase tracking-wide text-faint/80">
          Bio · opcional
        </label>
        <textarea
          data-testid="complete-bio"
          value={bio}
          onChange={(e) => setBio(e.target.value.slice(0, 140))}
          placeholder="Conte um pouco sobre você..."
          rows={2}
          className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-base text-paper outline-none ring-1 ring-paper/10 focus:ring-paper/40"
        />
        <p className="mt-1 text-xs text-faint/70">Pode pular a bio e escrever depois no perfil.</p>
      </OptionalSection>

      {requireTermsAcceptance && (
        <LegalAcceptance
          checked={acceptedTerms}
          onChange={setAcceptedTerms}
          testId="checkbox-accept-terms-complete"
        />
      )}

      {error && (
        <p data-testid="complete-error" role="alert" className="mt-4 text-sm font-medium text-rose-300">
          {error}
        </p>
      )}
      <button
        data-testid="complete-save"
        onClick={() => void save()}
        disabled={busy}
        className="mt-6 min-h-[48px] w-full rounded-xl bg-brand py-3.5 text-sm font-semibold text-paper disabled:opacity-50 active:scale-[0.98]"
      >
        {busy ? 'Salvando...' : 'Salvar e entrar'}
      </button>
      {missing.length > 0 && !error && (
        <p data-testid="complete-missing" className="mt-2 text-center text-xs text-faint/80">
          {missingMessage(missing)}
        </p>
      )}
      <p className="mt-4 text-center text-xs leading-relaxed text-faint/60">
        Seus dados ficam guardados no seu perfil.
      </p>
      {onLogout && (
        <button
          type="button"
          data-testid="complete-logout"
          disabled={busy}
          onClick={onLogout}
          className="mt-2 min-h-[44px] w-full rounded-xl py-3 text-sm font-medium text-faint active:scale-95 disabled:opacity-50"
        >
          Não é você? Sair e trocar de conta
        </button>
      )}
    </RegistrationShell>
  );
}

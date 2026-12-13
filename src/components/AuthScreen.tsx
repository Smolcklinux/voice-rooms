import { useState } from 'react';
import type { AuthProvider, Gender, Language, Profile } from '../lib/types';
import { AVATAR_COLORS, GENDER_OPTIONS, INTERESTS, LANGUAGES, VIBES, avatarInitial } from '../lib/types';
import {
  createEmailAccount,
  createSocialAccount,
  findAccountByEmail,
  findAccountByProvider,
  isReservedAdminEmail,
  setSession,
  signInWithGoogle,
  verifyPassword,
  ensureVerifiedEmailSession,
} from '../lib/auth';
import { isSupabaseConfigured } from '../lib/supabase';
import { PRIVACY_DOC, TERMS_DOC } from '../lib/legal';
import { PET_LOGIN_IMAGE } from '../assets/petLogin';
import {
  avatarImageUrl,
  isCloudinaryConfigured,
  uploadFailureMessage,
  uploadImageDetailed,
} from '../lib/cloudinary';
import { AvatarBadge, Icon } from './icons';
import PersonalityTest from './PersonalityTest';
import { COUNTRIES, ageFromBirthDate, type PetId } from '../lib/personality';

type Step = 'main' | 'email' | 'socialName' | 'onboarding' | 'personality' | 'privacy' | 'terms';

type Pending =
  | { kind: 'email'; email: string; password: string }
  | { kind: 'social'; provider: AuthProvider }
  | null;


function GoogleMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.9c2.3-2.1 3.7-5.2 3.7-8.8z" />
      <path fill="#34A853" d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.4 1.2-4.2 1.2-3.2 0-6-2.2-7-5.1L1.2 17.2C3.1 21 7.2 24 12 24z" />
      <path fill="#FBBC05" d="M5 14.3c-.2-.7-.4-1.5-.4-2.3s.1-1.6.4-2.3L1.2 6.8C.4 8.4 0 10.1 0 12s.4 3.6 1.2 5.2L5 14.3z" />
      <path fill="#EA4335" d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.2 0 3.1 3 1.2 6.8L5 9.7c1-2.9 3.8-5 7-5z" />
    </svg>
  );
}

function AppleMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M16.365 1.43c0 1.14-.47 2.2-1.23 3.02-.8.86-2.1 1.52-3.18 1.45-.13-1.1.42-2.27 1.17-3.05.83-.86 2.25-1.48 3.24-1.42zM20.94 17.1c-.55 1.25-.8 1.8-1.5 2.9-1 1.5-2.4 3.4-4.1 3.4-1.5 0-1.9-1-4-1-2 0-2.5 1-4 1-1.7 0-3-1.6-4-3.1C1.3 17 1 13.3 2.6 10.6c1-1.7 2.7-2.8 4.5-2.8 1.7 0 2.8 1 4.2 1 1.3 0 2.2-1 4.1-1 1.5 0 3 .8 4.1 2.2-3.6 2-3 6.4.4 7.1z" />
    </svg>
  );
}

export default function AuthScreen({
  legacyName,
  onAuth,
}: {
  legacyName: string | null;
  onAuth: (profile: Profile) => void;
}) {
  const [step, setStep] = useState<Step>('main');
  const [reloginNotice] = useState<string | null>(() => {
    try {
      const notice = localStorage.getItem('fallou.reloginNotice');
      if (notice) localStorage.removeItem('fallou.reloginNotice');
      return notice;
    } catch {
      return null;
    }
  });
  // De onde a tela de Termos/Privacidade foi aberta, para voltar ao mesmo
  // lugar (ex.: cadastro em andamento não se perde ao ler os termos).
  const [legalReturn, setLegalReturn] = useState<Step>('main');
  // Aceite explícito dos Termos no cadastro (conta nova). Quem já tem
  // conta entra normalmente; a linha "Ao continuar..." cobre o aceite.
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState('');

  const [socialProvider, setSocialProvider] = useState<AuthProvider>('google');
  const [pending, setPending] = useState<Pending>(null);

  const [name, setName] = useState(legacyName ?? '');
  const [birthDate, setBirthDate] = useState('');
  const [country, setCountry] = useState('Brasil');
  const [bio, setBio] = useState('');
  const [interests, setInterests] = useState<string[]>([]);
  const [language, setLanguage] = useState<Language>('pt-BR');
  const [vibe, setVibe] = useState('Descontraída');
  // Sem escolha prévia: o gênero é obrigatório no cadastro e não pode ser alterado depois.
  const [gender, setGender] = useState<Gender | ''>('');
  const [onboardingError, setOnboardingError] = useState('');
  // Foto de perfil opcional, da galeria: vira o avatar do perfil. Se o
  // upload falhar, mostra o erro e deixa continuar sem foto.
  const [photoUrl, setPhotoUrl] = useState<string | undefined>(undefined);
  const [photoPreview, setPhotoPreview] = useState('');
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const cloudConfigured = isCloudinaryConfigured();

  const pickPhoto = async (f: File | null) => {
    if (!f) return;
    setPhotoError('');
    setPhotoPreview(URL.createObjectURL(f));
    setPhotoUploading(true);
    const result = await uploadImageDetailed(f);
    setPhotoUploading(false);
    if (!result.ok) {
      setPhotoError(uploadFailureMessage(result.reason));
      setPhotoPreview('');
      return;
    }
    setPhotoUrl(avatarImageUrl(result.url));
  };

  const [busy, setBusy] = useState(false);
  const [googleError, setGoogleError] = useState('');

  const loginExisting = (account: { uid: string; profile: Profile; provider: AuthProvider }) => {
    setSession(account.uid);
    onAuth(account.profile);
  };

  const continueWithEmail = async () => {
    const em = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
      setEmailError('Digite um e-mail válido.');
      return;
    }
    if (password.length < 6) {
      setEmailError('A senha precisa ter pelo menos 6 caracteres.');
      return;
    }
    if (isReservedAdminEmail(em)) {
      setEmailError('Este e-mail é do dono do app. Entre com o botão Google.');
      return;
    }
    setBusy(true);
    const account = findAccountByEmail(em);
    if (account) {
      const ok = await verifyPassword(account, password);
      if (!ok) {
        setBusy(false);
        setEmailError('Senha incorreta para este e-mail.');
        return;
      }
      // Fase 2 Fatia A: conta antiga ganha sessão verificada + auth_id
      // com a mesma senha. Falha aqui não bloqueia o login.
      await ensureVerifiedEmailSession(em, password, account.uid);
      setBusy(false);
      loginExisting(account);
      return;
    }
    setPending({ kind: 'email', email: em, password });
    setBusy(false);
    setStep('onboarding');
  };

  const continueWithSocial = async (provider: AuthProvider) => {
    // Google com Supabase configurado: OAuth de verdade (redireciona para
    // o Google e volta para o app). Sem Supabase, cai para o fluxo local.
    if (provider === 'google' && isSupabaseConfigured()) {
      setGoogleError('');
      setBusy(true);
      const res = await signInWithGoogle();
      setBusy(false);
      if (!res.ok) {
        if (res.reason === 'provider-disabled') {
          setGoogleError(
            'O login com Google ainda não foi habilitado no painel do Supabase (Auth > Providers > Google). Avise o administrador.',
          );
        } else {
          setGoogleError('Não consegui abrir o login com Google. Tente de novo ou use o e-mail.');
        }
        return;
      }
      // OAuth ok: o navegador redireciona para o Google.
      return;
    }
    const existing = findAccountByProvider(provider);
    if (existing) {
      loginExisting(existing);
      return;
    }
    setSocialProvider(provider);
    setPending({ kind: 'social', provider });
    setStep('socialName');
  };

  const finishOnboarding = async () => {
    const nm = name.trim();
    if (nm.length < 2) {
      setOnboardingError('Digite seu nome.');
      return;
    }
    const age = ageFromBirthDate(birthDate);
    if (!birthDate || age == null) {
      setOnboardingError('Informe sua data de nascimento.');
      return;
    }
    if (age < 18) {
      setOnboardingError('O Fallou é para maiores de 18 anos.');
      return;
    }
    if (interests.length === 0) {
      setOnboardingError('Escolha pelo menos um interesse.');
      return;
    }
    if (!gender) {
      setOnboardingError('Escolha seu gênero.');
      return;
    }
    if (!acceptedTerms) {
      setOnboardingError('Para criar a conta, confirme que leu e concorda com os Termos de Uso e a Política de Privacidade.');
      return;
    }
    if (!pending) {
      setOnboardingError('Sessão expirada. Volte e tente de novo.');
      return;
    }
    // Cadastro válido: teste de personalidade obrigatório antes de criar.
    setStep('personality');
  };

  const createAccount = async (petId: PetId) => {
    const nm = name.trim();
    if (!pending) return;
    setBusy(true);
    const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    const base = {
      name: nm,
      avatar: avatarInitial(nm),
      avatarUrl: photoUrl,
      color,
      age: ageFromBirthDate(birthDate) ?? undefined,
      birthDate,
      country,
      bio: bio.trim().slice(0, 140) || undefined,
      petId,
      interests,
      language,
      vibe,
      gender: gender as Gender,
    };
    try {
      const account =
        pending.kind === 'email'
          ? await createEmailAccount(pending.email, pending.password, base)
          : await createSocialAccount(pending.provider, base);
      setBusy(false);
      loginExisting(account);
    } catch (e) {
      // Sem isso, uma falha (ex.: sem UID de admin livre) deixava o botão
      // travado em "Criando sua conta..." sem nenhuma mensagem.
      setBusy(false);
      setOnboardingError(
        e instanceof Error && e.message === 'reserved-admin-email'
          ? 'Este e-mail é do dono do app. Entre com o botão Google.'
          : 'Não consegui criar a conta. Tente de novo.',
      );
    }
  };

  const toggleInterest = (tag: string) => {
    setInterests((cur) => (cur.includes(tag) ? cur.filter((t) => t !== tag) : [...cur, tag]));
  };

  const chip = (selected: boolean) =>
    `rounded-full px-3 py-2 text-sm font-bold ring-1 active:scale-95 ${
      selected ? 'bg-paper/15 text-paper ring-paper/40' : 'bg-panel text-mist ring-paper/10'
    }`;

  const goBack = () => {
    setEmailError('');
    setOnboardingError('');
    setStep('main');
  };

  const openLegal = (doc: 'privacy' | 'terms') => {
    setLegalReturn(step);
    setStep(doc);
  };

  const closeLegal = () => {
    setStep(legalReturn);
  };

  // Linha de aceitação com os links dos textos legais.
  const acceptanceLine = (
    <p className="text-center text-xs leading-relaxed text-faint/60">
      Ao continuar, você concorda com os{' '}
      <button
        type="button"
        data-testid="link-terms"
        onClick={() => openLegal('terms')}
        className="font-bold underline underline-offset-4"
      >
        Termos de Uso
      </button>{' '}
      e a{' '}
      <button
        type="button"
        data-testid="link-privacy"
        onClick={() => openLegal('privacy')}
        className="font-bold underline underline-offset-4"
      >
        Política de Privacidade
      </button>
      .
    </p>
  );

  /* ---------- telas de texto: Privacidade / Termos ---------- */
  if (step === 'privacy' || step === 'terms') {
    const doc = step === 'privacy' ? PRIVACY_DOC : TERMS_DOC;
    return (
      <div className="min-h-full bg-ink">
        <div className="mx-auto max-w-md px-5 py-6">
          <button onClick={closeLegal} className="flex items-center gap-1 text-sm font-bold text-faint/80 active:scale-95">
            <Icon name="chevronLeft" size={16} />
            Voltar
          </button>
          <h1 className="mt-4 text-xl font-bold text-paper">{doc.title}</h1>
          <p className="mt-1 text-xs text-faint/60">Fallou Chat Voice • Última atualização: {doc.updatedAt}</p>
          <p className="mt-4 text-sm leading-relaxed text-mist/90">{doc.intro}</p>
          {doc.sections.map((section) => (
            <section key={section.heading} className="mt-6">
              <h2 className="text-sm font-bold text-paper">{section.heading}</h2>
              {section.paragraphs.map((paragraph, i) => (
                <p key={i} className="mt-2 text-sm leading-relaxed text-mist/80">
                  {paragraph}
                </p>
              ))}
            </section>
          ))}
          <button
            onClick={closeLegal}
            className="mt-8 w-full rounded-xl bg-panel py-3 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
          >
            Voltar
          </button>
        </div>
      </div>
    );
  }

  if (step === 'personality') {
    return <PersonalityTest onDone={(petId) => void createAccount(petId)} />;
  }

  /* ---------- formulário de cadastro (primeira vez) ---------- */
  if (step === 'onboarding') {
    return (
      <div className="min-h-full bg-ink">
        <div className="mx-auto max-w-md px-5 py-6">
          <h1 className="text-xl font-bold text-paper">Conte um pouco sobre você</h1>
          <p className="mt-1 text-sm text-faint/70">
            Usamos esses dados para mostrar as salas certas para você. O nome e a cor do avatar podem mudar
            depois no perfil; o gênero, escolhido aqui, não pode ser alterado.
          </p>

          <label className="mt-5 block text-xs font-bold text-faint/70">Nome</label>
          <input
            data-testid="input-name"
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 20))}
            placeholder="Como você quer ser chamado?"
            maxLength={20}
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
          />

          <label className="mt-5 block text-xs font-bold text-faint/70">
            Foto de perfil <span className="font-normal">(opcional — da sua galeria)</span>
          </label>
          <div className="mt-2 flex items-center gap-3">
            {/* AvatarBadge mostra a foto inteira (fundo desfocado + contain):
                o <img> com object-cover aqui cortava retrato no círculo. */}
            <AvatarBadge
              name={name || 'Você'}
              color={AVATAR_COLORS[0]}
              size={64}
              fontSize={26}
              imageUrl={photoPreview || photoUrl}
            />
            <div className="flex flex-1 flex-col gap-2">
              <label
                className={`flex cursor-pointer items-center justify-center gap-2 rounded-xl py-3 text-sm font-bold ring-1 active:scale-95 ${
                  cloudConfigured ? 'bg-panel text-paper ring-paper/10' : 'bg-panel text-faint/50 ring-paper/10'
                }`}
              >
                {photoUploading ? 'Enviando...' : 'Escolher foto da galeria'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={!cloudConfigured || photoUploading}
                  onChange={(e) => void pickPhoto(e.target.files?.[0] ?? null)}
                />
              </label>
              {photoUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setPhotoUrl(undefined);
                    setPhotoPreview('');
                  }}
                  className="rounded-xl bg-panel py-2 text-xs font-bold text-faint/70 ring-1 ring-paper/10 active:scale-95"
                >
                  Remover foto
                </button>
              )}
            </div>
          </div>
          {photoError && (
            <p className="mt-2 text-xs leading-relaxed text-paper">
              {photoError} Você pode continuar sem foto.
            </p>
          )}
          {!cloudConfigured && (
            <p className="mt-2 text-xs text-faint/50">O envio de foto precisa do Cloudinary configurado.</p>
          )}

          <label className="mt-5 block text-xs font-bold text-faint/70">
            Data de nascimento <span className="font-normal">(só a idade aparece no perfil, nunca a data)</span>
          </label>
          <input
            data-testid="input-birthdate"
            type="date"
            value={birthDate}
            max={new Date().toISOString().slice(0, 10)}
            onChange={(e) => setBirthDate(e.target.value)}
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/10 focus:ring-paper/40 [color-scheme:dark]"
          />
          {birthDate && ageFromBirthDate(birthDate) != null && (
            <p className="mt-1.5 text-xs font-bold text-faint/70">Você tem {ageFromBirthDate(birthDate)} anos.</p>
          )}

          <label className="mt-5 block text-xs font-bold text-faint/70">País</label>
          <select
            data-testid="select-country"
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/10 focus:ring-paper/40"
          >
            {COUNTRIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          <label className="mt-5 block text-xs font-bold text-faint/70">
            Bio <span className="font-normal">(opcional)</span>
          </label>
          <textarea
            data-testid="input-bio"
            value={bio}
            onChange={(e) => setBio(e.target.value.slice(0, 140))}
            placeholder="Conte um pouco sobre você..."
            rows={2}
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
          />

          <label className="mt-5 block text-xs font-bold text-faint/70">Interesses</label>
          <div className="mt-2 flex flex-wrap gap-2">
            {INTERESTS.map((tag) => (
              <button
                key={tag}
                data-testid={`interest-${tag}`}
                onClick={() => toggleInterest(tag)}
                className={chip(interests.includes(tag))}
              >
                {tag}
              </button>
            ))}
          </div>

          <label className="mt-5 block text-xs font-bold text-faint/70">Idioma</label>
          <div className="mt-2 flex flex-wrap gap-2">
            {LANGUAGES.map((l) => (
              <button
                key={l.code}
                data-testid={`lang-${l.code}`}
                onClick={() => setLanguage(l.code)}
                className={chip(language === l.code)}
              >
                {l.label}
              </button>
            ))}
          </div>

          <label className="mt-5 block text-xs font-bold text-faint/70">Vibe da sala que você procura</label>
          <div className="mt-2 flex flex-wrap gap-2">
            {VIBES.map((v) => (
              <button key={v} data-testid={`vibe-${v}`} onClick={() => setVibe(v)} className={chip(vibe === v)}>
                {v}
              </button>
            ))}
          </div>

          <label className="mt-5 block text-xs font-bold text-faint/70">
            Gênero <span className="font-normal">(obrigatório — não pode ser alterado depois)</span>
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            {GENDER_OPTIONS.map((g) => (
              <button
                key={g.value}
                data-testid={`gender-${g.value}`}
                onClick={() => setGender(g.value)}
                className={chip(gender === g.value)}
              >
                {g.label}
              </button>
            ))}
          </div>

          <label className="mt-6 flex cursor-pointer items-start gap-3 rounded-xl bg-panel px-4 py-3 ring-1 ring-paper/10">
            <input
              type="checkbox"
              data-testid="checkbox-accept-terms"
              checked={acceptedTerms}
              onChange={(e) => setAcceptedTerms(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 accent-brand"
            />
            <span className="text-xs leading-relaxed text-mist/80">
              Li e concordo com os{' '}
              <button
                type="button"
                data-testid="link-terms-onboarding"
                onClick={(e) => {
                  e.preventDefault();
                  openLegal('terms');
                }}
                className="font-bold text-paper underline underline-offset-4"
              >
                Termos de Uso
              </button>{' '}
              e a{' '}
              <button
                type="button"
                data-testid="link-privacy-onboarding"
                onClick={(e) => {
                  e.preventDefault();
                  openLegal('privacy');
                }}
                className="font-bold text-paper underline underline-offset-4"
              >
                Política de Privacidade
              </button>
              . Declaro que tenho 18 anos ou mais. O Fallou Chat Voice é um aplicativo somente para maiores de
              idade.
            </span>
          </label>

          {onboardingError && <p className="mt-4 text-sm text-paper">{onboardingError}</p>}
          <button
            data-testid="btn-finish-onboarding"
            onClick={() => void finishOnboarding()}
            disabled={busy}
            className="mt-6 w-full rounded-xl bg-brand py-3.5 text-sm font-bold text-paper disabled:opacity-50 active:scale-95"
          >
            Continuar para o teste de personalidade
          </button>
          <button onClick={goBack} className="mt-3 w-full py-2 text-sm font-bold text-faint/70 active:scale-95">
            Voltar
          </button>
        </div>
      </div>
    );
  }

  /* ---------- nome p/ login social local ---------- */
  if (step === 'socialName') {
    return (
      <div className="min-h-full bg-ink">
        <div className="mx-auto max-w-md px-5 py-6">
          <button onClick={goBack} className="flex items-center gap-1 text-sm font-bold text-faint/80 active:scale-95">
            <Icon name="chevronLeft" size={16} />
            Voltar
          </button>
          <h1 className="mt-4 text-xl font-bold text-paper">
            Continuar com {socialProvider === 'google' ? 'Google' : 'Apple'}
          </h1>
          <p className="mt-1 text-sm text-faint/70">
            {socialProvider === 'apple'
              ? 'Login com Apple ainda é local neste aparelho: informe seu nome para criar o perfil. O login Apple real exige conta paga de desenvolvedor e não está nesta versão.'
              : 'Login local neste aparelho (sem Supabase configurado): informe seu nome para criar o perfil. Com o Supabase configurado, o login com Google passa a ser feito direto com a sua conta Google.'}
          </p>
          <label className="mt-5 block text-xs font-bold text-faint/70">Nome</label>
          <input
            data-testid="input-social-name"
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 20))}
            placeholder="Como você quer ser chamado?"
            maxLength={20}
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
          />
          <button
            data-testid="btn-social-name-continue"
            onClick={() => {
              if (name.trim().length < 2) return;
              setStep('onboarding');
            }}
            className="mt-5 w-full rounded-xl bg-brand py-3.5 text-sm font-bold text-paper active:scale-95"
          >
            Continuar
          </button>
        </div>
      </div>
    );
  }

  /* ---------- e-mail + senha ---------- */
  if (step === 'email') {
    return (
      <div className="min-h-full bg-ink">
        <div className="mx-auto max-w-md px-5 py-6">
          <button onClick={goBack} className="flex items-center gap-1 text-sm font-bold text-faint/80 active:scale-95">
            <Icon name="chevronLeft" size={16} />
            Voltar
          </button>
          <h1 className="mt-4 text-xl font-bold text-paper">Continuar com e-mail</h1>
          <p className="mt-1 text-sm text-faint/70">
            Se o e-mail já tiver conta, validamos a senha. Se não tiver, criamos a conta na hora.
          </p>
          <label className="mt-5 block text-xs font-bold text-faint/70">E-mail</label>
          <input
            data-testid="input-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="voce@exemplo.com"
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
          />
          <label className="mt-4 block text-xs font-bold text-faint/70">Senha</label>
          <input
            data-testid="input-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Mínimo de 6 caracteres"
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
          />
          {emailError && <p className="mt-3 text-sm text-paper">{emailError}</p>}
          <button
            data-testid="btn-email-continue"
            onClick={() => void continueWithEmail()}
            disabled={busy}
            className="mt-5 w-full rounded-xl bg-brand py-3.5 text-sm font-bold text-paper disabled:opacity-50 active:scale-95"
          >
            {busy ? 'Verificando...' : 'Continuar'}
          </button>
          <p className="mt-4 text-center text-xs leading-relaxed text-faint/50">
            A senha fica guardada só neste aparelho, como código de verificação (hash) — ela nunca é enviada
            aos servidores. Seu perfil é salvo na nuvem para as salas funcionarem entre aparelhos.
          </p>
          <div className="mt-4">{acceptanceLine}</div>
        </div>
      </div>
    );
  }

  /* ---------- tela principal de acesso ---------- */
  return (
    <div className="min-h-full bg-ink">
      <div className="mx-auto flex min-h-full max-w-md flex-col">
        <div className="relative h-[300px] shrink-0 overflow-hidden">
          <img
            src={PET_LOGIN_IMAGE}
            alt="Pet do Fallou Chat Voice"
            data-testid="login-pet"
            className="pet-float h-full w-full object-cover"
          />
        </div>
        <div className="flex flex-1 flex-col px-5 pb-6 pt-2">
          <p className="text-center text-lg font-bold text-paper">Fallou Chat Voice</p>
          <p className="mt-1 text-center text-sm text-faint/70">Salas de voz ao vivo</p>
          {reloginNotice && (
            <p className="mt-4 rounded-xl bg-panel px-4 py-3 text-center text-sm font-bold text-paper ring-1 ring-brand/50">
              {reloginNotice}
            </p>
          )}

          <div className="mt-6 flex flex-col gap-3">
            <button
              data-testid="btn-google"
              onClick={() => void continueWithSocial('google')}
              disabled={busy}
              className="flex items-center justify-center gap-3 rounded-xl bg-brand py-3.5 text-sm font-bold text-paper disabled:opacity-50 active:scale-[0.98]"
            >
              <GoogleMark />
              {busy ? 'Abrindo o Google...' : 'Continuar com Google'}
            </button>
            {googleError && <p className="text-sm text-paper">{googleError}</p>}
            <button
              data-testid="btn-apple"
              onClick={() => void continueWithSocial('apple')}
              className="flex items-center justify-center gap-3 rounded-xl bg-panel py-3.5 text-sm font-bold text-paper ring-1 ring-paper/25 active:scale-[0.98]"
            >
              <AppleMark />
              Continuar com Apple
            </button>
            <p className="text-center text-xs leading-relaxed text-faint/50">
              O login com Apple é local por enquanto (exige conta paga de desenvolvedor). O login com Google é
              feito com a sua conta Google quando o Supabase está configurado.
            </p>
          </div>

          <button
            data-testid="link-email"
            onClick={() => setStep('email')}
            className="mt-5 text-center text-sm font-bold text-faint/80 underline underline-offset-4 active:scale-95"
          >
            Continuar com e-mail
          </button>

          <div className="mt-auto pt-8">{acceptanceLine}</div>
        </div>
      </div>
    </div>
  );
}

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { markWelcomeChestPending } from '../lib/welcome';
import type { AuthProvider, Gender, Language, Profile } from '../lib/types';
import { AVATAR_COLORS, INTERESTS, LANGUAGES, VIBES, avatarInitial } from '../lib/types';
import {
  authErrorMessage,
  completePendingEmailRegistration,
  createEmailAccount,
  createSocialAccount,
  currentAuthEmail,
  findAccountByEmail,
  findAccountByProvider,
  loadPendingRegistration,
  isReservedAdminEmail,
  loginWithEmail,
  requestPasswordReset,
  resendConfirmationEmail,
  setLastMethod,
  setSession,
  signInWithGoogle,
  updatePasswordAfterRecovery,
} from '../lib/auth';
import { getSupabase, isSupabaseConfigured } from '../lib/supabase';
import type { LegalDoc } from '../lib/legal';
import { PET_LOGIN_IMAGE } from '../assets/petLogin';
import { AvatarBadge, Icon } from './icons';
// Teste de personalidade só carrega ao chegar nele (pré-carregado no
// formulário): fora do peso da tela de acesso/cadastro.
const PersonalityTest = lazy(() => import('./PersonalityTest'));
import { ageFromBirthDate, type PetId } from '../lib/personality';
import { CountrySelect, GenderPicker, LegalAcceptance, MusicToggle, OptionalSection, usePhotoUpload } from './registration';
import { useCalmMusic } from '../lib/calmMusic';

type Step = 'main' | 'email' | 'forgot' | 'reset' | 'onboarding' | 'personality' | 'privacy' | 'terms';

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
  onLatePhoto,
}: {
  legacyName: string | null;
  onAuth: (profile: Profile) => void;
  /** Foto que terminou de enviar depois de entrar (uid, url). */
  onLatePhoto?: (uid: string, avatarUrl: string) => void;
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
  // Foto de perfil opcional, da galeria, em segundo plano: nunca trava
  // o avanço do cadastro (ver usePhotoUpload em registration.tsx).
  const photo = usePhotoUpload();
  const { muted: musicMuted, toggle: toggleMusic } = useCalmMusic(step === 'onboarding');

  // Pré-carrega o teste de personalidade e o Planeta enquanto a pessoa
  // preenche o formulário: ao terminar, entra direto, sem tela de espera.
  useEffect(() => {
    if (step !== 'onboarding' && step !== 'personality') return;
    void import('./PersonalityTest').catch(() => undefined);
    if (step === 'personality') void import('./Planet').catch(() => undefined);
  }, [step]);

  const [busy, setBusy] = useState(false);
  const [googleError, setGoogleError] = useState('');
  const [forgotSent, setForgotSent] = useState(false);
  const [needsConfirmation, setNeedsConfirmation] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [newPassword2, setNewPassword2] = useState('');
  const [resetError, setResetError] = useState('');
  // Trava de toque duplo: dois toques rápidos não criam duas contas,
  // não disparam dois logins nem dois e-mails de recuperação.
  const busyRef = useRef(false);
  const beginBusy = () => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    return true;
  };
  const endBusy = () => {
    busyRef.current = false;
    setBusy(false);
  };

  const loginExisting = (account: {
    uid: string;
    profile: Profile;
    provider: AuthProvider;
    authWarning?: string;
  }) => {
    setSession(account.uid);
    setLastMethod(account.provider);
    if (account.authWarning) {
      // Sessão verificada falhou: avisa na próxima abertura em vez de
      // falhar em silêncio (o aviso aparece na tela de acesso).
      try {
        localStorage.setItem('fallou.reloginNotice', account.authWarning);
      } catch { /* ignora */ }
    }
    onAuth(account.profile);
  };

  // Volta de link de e-mail (confirmação de cadastro ou recuperação de
  // senha): a sessão Auth já existe quando esta tela monta.
  useEffect(() => {
    let alive = true;
    // Evento oficial do Supabase na volta do link de recuperação
    // (cobre o retorno PKCE sem type=recovery na URL).
    const sb = getSupabase();
    const authSub = sb?.auth.onAuthStateChange((event, session) => {
      if (!alive || event !== 'PASSWORD_RECOVERY') return;
      const em = session?.user?.email?.trim().toLowerCase();
      if (em) setEmail(em);
      setStep('reset');
    });
    const hash = window.location.hash + window.location.search;
    let recoveryPending = '';
    try {
      recoveryPending = localStorage.getItem('fallou.passwordRecoveryPending') ?? '';
    } catch { /* ignora */ }
    const isRecovery = /type=recovery/.test(hash);
    void (async () => {
      const sessionEmail = await currentAuthEmail();
      if (!alive || !sessionEmail || isReservedAdminEmail(sessionEmail)) return;
      if (isRecovery || recoveryPending === sessionEmail) {
        setEmail(sessionEmail);
        setStep('reset');
        return;
      }
      // Só conclui sozinho quem estava confirmando cadastro ou já tem
      // conta de e-mail neste aparelho; sessão Google é do fluxo do App.
      if (!loadPendingRegistration(sessionEmail) && !findAccountByEmail(sessionEmail)) return;
      // Confirmação de cadastro: conclui o cadastro pendente ou
      // restaura a conta existente com o mesmo UID.
      if (!beginBusy()) return;
      try {
        const account = await completePendingEmailRegistration(sessionEmail);
        if (!alive) return;
        if (account) {
          loginExisting(account);
          return;
        }
      } catch (e) {
        if (alive) setEmailError(authErrorMessage(e));
      } finally {
        endBusy();
      }
    })();
    return () => {
      alive = false;
      authSub?.data.subscription.unsubscribe();
    };
    // só na montagem (volta do link)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    if (!beginBusy()) return;
    setEmailError('');
    setNeedsConfirmation(false);
    try {
      // Auth real primeiro: outro aparelho restaura o mesmo UID;
      // senha errada em conta existente mostra erro e nunca cria
      // conta duplicada caindo no cadastro.
      const result = await loginWithEmail(em, password);
      if (result.kind === 'account') {
        loginExisting(result.account);
        return;
      }
      setPending({ kind: 'email', email: em, password });
      setStep('onboarding');
    } catch (e) {
      const message = authErrorMessage(e);
      setEmailError(message);
      if (/Confirme seu e-mail/.test(message)) setNeedsConfirmation(true);
    } finally {
      endBusy();
    }
  };

  const sendPasswordReset = async () => {
    const em = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
      setEmailError('Digite um e-mail válido.');
      return;
    }
    if (isReservedAdminEmail(em)) {
      setEmailError('Este e-mail é do dono do app. Entre com o botão Google.');
      return;
    }
    if (!beginBusy()) return;
    setEmailError('');
    try {
      await requestPasswordReset(em);
      setForgotSent(true);
    } catch (e) {
      setEmailError(authErrorMessage(e));
    } finally {
      endBusy();
    }
  };

  const resendConfirmation = async () => {
    const em = email.trim().toLowerCase();
    if (!beginBusy()) return;
    try {
      await resendConfirmationEmail(em);
      setEmailError('Confirmação reenviada. Confira sua caixa de entrada e o spam.');
      setOnboardingError('Confirmação reenviada. Confira sua caixa de entrada e o spam.');
      setNeedsConfirmation(false);
    } catch (e) {
      setEmailError(authErrorMessage(e));
      setOnboardingError(authErrorMessage(e));
    } finally {
      endBusy();
    }
  };

  const saveNewPassword = async () => {
    if (newPassword.length < 6) {
      setResetError('A senha precisa ter pelo menos 6 caracteres.');
      return;
    }
    if (newPassword !== newPassword2) {
      setResetError('As senhas não conferem. Digite a mesma senha nos dois campos.');
      return;
    }
    if (!beginBusy()) return;
    setResetError('');
    try {
      const em = await updatePasswordAfterRecovery(newPassword);
      const account = await completePendingEmailRegistration(em, newPassword);
      if (account) {
        loginExisting(account);
        return;
      }
      // Senha trocada, mas o perfil ainda não existe: completar o
      // cadastro reaproveitando a sessão verificada.
      setPending({ kind: 'email', email: em, password: newPassword });
      setStep('onboarding');
    } catch (e) {
      setResetError(authErrorMessage(e));
    } finally {
      endBusy();
    }
  };

  const continueWithSocial = async (provider: AuthProvider) => {
    // Google com Supabase configurado: OAuth de verdade (redireciona para
    // o Google e volta para o app). Sem Supabase, cai para o fluxo local.
    if (provider === 'google' && isSupabaseConfigured()) {
      if (!beginBusy()) return;
      setGoogleError('');
      const res = await signInWithGoogle();
      endBusy();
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
    // Sem tela extra só de nome: o formulário de cadastro já pede o nome.
    setSocialProvider(provider);
    setPending({ kind: 'social', provider });
    setStep('onboarding');
  };

  const finishOnboarding = async () => {
    // Foto enviando NÃO trava: o upload continua durante o teste de
    // personalidade e a foto entra na conta ao criar (ou logo depois
    // de entrar, via onLatePhoto, se a rede estiver muito lenta).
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
    // Interesses são opcionais: não seguram o cadastro (dá para
    // escolher depois no perfil); sem nenhum, o Planeta usa o resto.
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
    if (!beginBusy()) return; // toque duplo não cria duas contas
    // Foto: normalmente já terminou durante o teste. Espera no máximo
    // 6 s pelo resto; se passar disso, entra sem esperar e a foto é
    // aplicada ao terminar (onLatePhoto), sem segurar a entrada.
    const pendingPhoto = photo.pendingPhoto();
    let photoUrl = photo.photoUrl;
    if (pendingPhoto) {
      photoUrl = await Promise.race([
        pendingPhoto,
        new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 6000)),
      ]);
    }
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
      if (pendingPhoto && !photoUrl && onLatePhoto) {
        void pendingPhoto.then((url) => {
          if (url) onLatePhoto(account.uid, url);
        });
      }
      markWelcomeChestPending(account.uid);
      loginExisting(account);
    } catch (e) {
      // Erro visível e específico (e-mail já cadastrado, confirmação
      // pendente, sem conexão): volta ao cadastro sem perder os dados.
      const message = authErrorMessage(e);
      setOnboardingError(message);
      if (/Confirme seu e-mail/.test(message) && pending.kind === 'email') {
        // A mensagem manda tocar em reenviar: o botão precisa existir
        // nesta tela também, não só na tela de e-mail.
        setEmail(pending.email);
        setNeedsConfirmation(true);
      }
      setStep('onboarding');
    } finally {
      endBusy();
    }
  };

  const toggleInterest = (tag: string) => {
    setInterests((cur) => (cur.includes(tag) ? cur.filter((t) => t !== tag) : [...cur, tag]));
  };

  const chip = (selected: boolean) =>
    `rounded-full px-3 py-2 text-sm font-medium ring-1 active:scale-95 ${
      selected ? 'bg-paper/15 text-paper ring-paper/40' : 'bg-panel text-mist ring-paper/10'
    }`;

  const goBack = () => {
    setEmailError('');
    setOnboardingError('');
    setStep('main');
  };

  const [legalDoc, setLegalDoc] = useState<LegalDoc | null>(null);
  const [legalError, setLegalError] = useState(false);
  const openLegal = (doc: 'privacy' | 'terms') => {
    setLegalReturn(step);
    setLegalDoc(null);
    setLegalError(false);
    setStep(doc);
    // Texto legal é chunk separado: só baixa ao tocar em ler.
    void import('../lib/legal')
      .then((legal) => setLegalDoc(doc === 'terms' ? legal.TERMS_DOC : legal.PRIVACY_DOC))
      .catch(() => setLegalError(true));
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
        className="font-medium underline underline-offset-4"
      >
        Termos de Uso
      </button>{' '}
      e a{' '}
      <button
        type="button"
        data-testid="link-privacy"
        onClick={() => openLegal('privacy')}
        className="font-medium underline underline-offset-4"
      >
        Política de Privacidade
      </button>
      .
    </p>
  );

  /* ---------- telas de texto: Privacidade / Termos ---------- */
  if (step === 'privacy' || step === 'terms') {
    const doc = legalDoc;
    if (!doc) {
      return (
        <div className="flex min-h-full flex-col items-center justify-center bg-ink px-6 text-center">
          <p className="text-sm text-faint/70">
            {legalError ? 'Não consegui abrir o texto agora. Confira a internet.' : 'Abrindo o texto...'}
          </p>
          {legalError && (
            <button onClick={() => openLegal(step)} className="mt-4 text-sm font-semibold text-paper active:scale-95">
              Tentar de novo
            </button>
          )}
          <button onClick={closeLegal} className="mt-4 text-sm font-medium text-paper active:scale-95">
            Voltar
          </button>
        </div>
      );
    }
    return (
      <div className="min-h-full bg-ink">
        <div className="mx-auto max-w-md px-5 py-6">
          <button onClick={closeLegal} className="flex items-center gap-1 text-sm font-medium text-faint/80 active:scale-95">
            <Icon name="chevronLeft" size={16} />
            Voltar
          </button>
          <h1 className="mt-4 text-xl font-bold text-paper">{doc.title}</h1>
          <p className="mt-1 text-xs text-faint/60">Fallou Chat Voice • Última atualização: {doc.updatedAt}</p>
          <p className="mt-4 text-sm leading-relaxed text-mist/90">{doc.intro}</p>
          {doc.sections.map((section) => (
            <section key={section.heading} className="mt-6">
              <h2 className="text-sm font-semibold text-paper">{section.heading}</h2>
              {section.paragraphs.map((paragraph, i) => (
                <p key={i} className="mt-2 text-sm leading-relaxed text-mist/80">
                  {paragraph}
                </p>
              ))}
            </section>
          ))}
          <button
            onClick={closeLegal}
            className="mt-8 w-full rounded-xl bg-panel py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95"
          >
            Voltar
          </button>
        </div>
      </div>
    );
  }

  if (step === 'personality') {
    return (
      <Suspense
        fallback={
          <div className="flex min-h-full flex-col items-center justify-center bg-ink px-6 text-center">
            <p className="text-lg font-semibold text-paper">Fallou Chat Voice</p>
            <p className="mt-2 text-sm text-faint/70">Carregando seu teste...</p>
          </div>
        }
      >
        <PersonalityTest
          onDone={(petId) => void createAccount(petId)}
          onBack={() => setStep('onboarding')}
        />
      </Suspense>
    );
  }

  /* ---------- formulário de cadastro (primeira vez) ----------
   * Essencial primeiro (nome, nascimento 18+, gênero travado, aceite):
   * dá para concluir sem rolar a tela toda. Foto, país, bio, interesses,
   * idioma e vibe ficam no bloco opcional recolhido, com padrões bons
   * (Brasil, português) — nada disso segura a entrada. */
  if (step === 'onboarding') {
    return (
      <div className="min-h-full bg-ink">
        <div className="mx-auto max-w-md px-5 py-6">
          <div className="flex items-center justify-between gap-3">
            <h1 className="text-2xl font-bold text-paper">Crie seu perfil</h1>
            <MusicToggle muted={musicMuted} toggle={toggleMusic} />
          </div>
          <p className="mt-1 text-sm text-faint/70">
            Só o essencial para entrar. O nome e a cor do avatar podem mudar depois no perfil; o
            gênero, escolhido aqui, não pode ser alterado.
          </p>
          {pending?.kind === 'social' && (
            <p className="mt-2 text-xs leading-relaxed text-faint/50">
              {socialProvider === 'apple'
                ? 'Login com Apple ainda é local neste aparelho: o login Apple real exige conta paga de desenvolvedor e não está nesta versão.'
                : 'Login local neste aparelho (sem Supabase configurado). Com o Supabase configurado, o login com Google é feito direto com a sua conta Google.'}
            </p>
          )}

          <label className="mt-5 block text-xs font-medium text-faint/70">Nome ou apelido</label>
          <input
            data-testid="input-name"
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 20))}
            placeholder="Como você quer ser chamado?"
            maxLength={20}
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
          />

          <label className="mt-5 block text-xs font-medium text-faint/70">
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
            <p className="mt-1.5 text-xs font-medium text-faint/70">Você tem {ageFromBirthDate(birthDate)} anos.</p>
          )}

          <label className="mt-5 block text-xs font-medium text-faint/70">
            Gênero <span className="font-normal">(obrigatório — não pode ser alterado depois)</span>
          </label>
          <GenderPicker value={gender} onChange={setGender} testPrefix="gender" />

          <OptionalSection title="Foto, país, bio e interesses (opcional)">
            <label className="mt-3 block text-xs font-medium text-faint/70">
              Foto de perfil <span className="font-normal">(se não escolher, fica sem foto ou a do Google)</span>
            </label>
            <div className="mt-2 flex items-center gap-3">
              {/* AvatarBadge mostra a foto inteira (fundo desfocado + contain):
                  o <img> com object-cover aqui cortava retrato no círculo. */}
              <AvatarBadge
                name={name || 'Você'}
                color={AVATAR_COLORS[0]}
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
                A foto está enviando em segundo plano. Você já pode continuar.
              </p>
            )}
            {photo.photoError && (
              <p className="mt-2 text-xs leading-relaxed text-paper">
                {photo.photoError} Você pode continuar sem foto.
              </p>
            )}
            {!photo.cloudConfigured && (
              <p className="mt-2 text-xs text-faint/50">O envio de foto precisa do Cloudinary configurado.</p>
            )}

            <label className="mt-5 block text-xs font-medium text-faint/70">País</label>
            <CountrySelect testId="select-country" value={country} onChange={setCountry} />

            <label className="mt-5 block text-xs font-medium text-faint/70">Bio</label>
            <textarea
              data-testid="input-bio"
              value={bio}
              onChange={(e) => setBio(e.target.value.slice(0, 140))}
              placeholder="Conte um pouco sobre você..."
              rows={2}
              className="mt-1 w-full rounded-xl bg-ink px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
            />

            <label className="mt-5 block text-xs font-medium text-faint/70">
              Interesses <span className="font-normal">(opcional)</span>
            </label>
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

            <label className="mt-5 block text-xs font-medium text-faint/70">Idioma</label>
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

            <label className="mt-5 block text-xs font-medium text-faint/70">Vibe da sala que você procura</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {VIBES.map((v) => (
                <button key={v} data-testid={`vibe-${v}`} onClick={() => setVibe(v)} className={chip(vibe === v)}>
                  {v}
                </button>
              ))}
            </div>
          </OptionalSection>

          <LegalAcceptance
            checked={acceptedTerms}
            onChange={setAcceptedTerms}
            testId="checkbox-accept-terms"
          />

          {onboardingError && <p className="mt-4 text-sm text-paper">{onboardingError}</p>}
          {needsConfirmation && (
            <button
              data-testid="btn-resend-confirmation-onboarding"
              onClick={() => void resendConfirmation()}
              disabled={busy}
              className="mt-3 w-full rounded-xl bg-panel py-3 text-sm font-medium text-paper ring-1 ring-paper/25 disabled:opacity-50 active:scale-95"
            >
              Reenviar e-mail de confirmação
            </button>
          )}
          <button
            data-testid="btn-finish-onboarding"
            onClick={() => void finishOnboarding()}
            disabled={busy}
            className="mt-6 w-full rounded-xl bg-brand py-3.5 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
          >
            Continuar para o teste de personalidade
          </button>
          <button onClick={goBack} className="mt-3 w-full py-2 text-sm font-medium text-faint/70 active:scale-95">
            Voltar
          </button>
        </div>
      </div>
    );
  }

  /* ---------- esqueci minha senha ---------- */
  if (step === 'forgot') {
    return (
      <div className="min-h-full bg-ink">
        <div className="mx-auto max-w-md px-5 py-6">
          <button
            onClick={() => { setForgotSent(false); setEmailError(''); setStep('email'); }}
            className="flex items-center gap-1 text-sm font-medium text-faint/80 active:scale-95"
          >
            <Icon name="chevronLeft" size={16} />
            Voltar
          </button>
          <h1 className="mt-4 text-xl font-bold text-paper">Esqueci minha senha</h1>
          <p className="mt-1 text-sm text-faint/70">
            Digite o e-mail da sua conta. Enviamos um link para você criar uma senha nova.
          </p>
          <label className="mt-5 block text-xs font-medium text-faint/70">E-mail</label>
          <input
            data-testid="input-forgot-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="voce@exemplo.com"
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
          />
          {emailError && <p className="mt-3 text-sm text-paper">{emailError}</p>}
          {forgotSent && (
            <p data-testid="forgot-sent" className="mt-3 rounded-xl bg-panel px-4 py-3 text-sm font-medium text-paper ring-1 ring-brand/50">
              Se este e-mail tiver conta no Fallou, o link de recuperação já foi enviado. Confira a caixa de entrada e o spam, toque no link e crie sua senha nova.
            </p>
          )}
          <button
            data-testid="btn-forgot-send"
            onClick={() => void sendPasswordReset()}
            disabled={busy}
            className="mt-5 w-full rounded-xl bg-brand py-3.5 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
          >
            {busy ? 'Enviando...' : 'Enviar link de recuperação'}
          </button>
        </div>
      </div>
    );
  }

  /* ---------- nova senha (volta do link de recuperação) ---------- */
  if (step === 'reset') {
    return (
      <div className="min-h-full bg-ink">
        <div className="mx-auto max-w-md px-5 py-6">
          <h1 className="text-xl font-bold text-paper">Criar senha nova</h1>
          <p className="mt-1 text-sm text-faint/70">
            Recuperação da conta {email}. Escolha uma senha nova para entrar.
          </p>
          <label className="mt-5 block text-xs font-medium text-faint/70">Senha nova</label>
          <input
            data-testid="input-new-password"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Mínimo de 6 caracteres"
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
          />
          <label className="mt-4 block text-xs font-medium text-faint/70">Repita a senha nova</label>
          <input
            data-testid="input-new-password2"
            type="password"
            autoComplete="new-password"
            value={newPassword2}
            onChange={(e) => setNewPassword2(e.target.value)}
            placeholder="A mesma senha de novo"
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
          />
          {resetError && <p className="mt-3 text-sm text-paper">{resetError}</p>}
          <button
            data-testid="btn-reset-save"
            onClick={() => void saveNewPassword()}
            disabled={busy}
            className="mt-5 w-full rounded-xl bg-brand py-3.5 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
          >
            {busy ? 'Salvando...' : 'Salvar senha e entrar'}
          </button>
          <button
            onClick={() => { setResetError(''); setStep('forgot'); }}
            className="mt-3 w-full py-2 text-sm font-medium text-faint/70 underline underline-offset-4 active:scale-95"
          >
            Pedir um novo link de recuperação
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
          <button onClick={goBack} className="flex items-center gap-1 text-sm font-medium text-faint/80 active:scale-95">
            <Icon name="chevronLeft" size={16} />
            Voltar
          </button>
          <h1 className="mt-4 text-xl font-bold text-paper">Continuar com e-mail</h1>
          <p className="mt-1 text-sm text-faint/70">
            Se o e-mail já tiver conta, validamos a senha. Se não tiver, criamos a conta na hora.
          </p>
          <label className="mt-5 block text-xs font-medium text-faint/70">E-mail</label>
          <input
            data-testid="input-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="voce@exemplo.com"
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
          />
          <label className="mt-4 block text-xs font-medium text-faint/70">Senha</label>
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
          {needsConfirmation && (
            <button
              data-testid="btn-resend-confirmation"
              onClick={() => void resendConfirmation()}
              disabled={busy}
              className="mt-3 w-full rounded-xl bg-panel py-3 text-sm font-medium text-paper ring-1 ring-paper/25 disabled:opacity-50 active:scale-95"
            >
              Reenviar e-mail de confirmação
            </button>
          )}
          <button
            data-testid="btn-email-continue"
            onClick={() => void continueWithEmail()}
            disabled={busy}
            className="mt-5 w-full rounded-xl bg-brand py-3.5 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
          >
            {busy ? 'Verificando...' : 'Continuar'}
          </button>
          <button
            data-testid="link-forgot-password"
            onClick={() => { setEmailError(''); setForgotSent(false); setStep('forgot'); }}
            className="mt-3 w-full py-2 text-center text-sm font-medium text-faint/80 underline underline-offset-4 active:scale-95"
          >
            Esqueci minha senha
          </button>
          <p className="mt-4 text-center text-xs leading-relaxed text-faint/50">
            A senha é verificada com segurança pelo serviço de autenticação e guardada só como código de verificação (hash) — nem a equipe tem acesso a ela.
            Seu perfil é salvo na nuvem para as salas funcionarem entre aparelhos.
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
          <p className="text-center text-lg font-semibold text-paper">Fallou Chat Voice</p>
          <p className="mt-1 text-center text-sm text-faint/70">Salas de voz ao vivo</p>
          {reloginNotice && (
            <p className="mt-4 rounded-xl bg-panel px-4 py-3 text-center text-sm font-medium text-paper ring-1 ring-brand/50">
              {reloginNotice}
            </p>
          )}

          <div className="mt-6 flex flex-col gap-3">
            <button
              data-testid="btn-google"
              onClick={() => void continueWithSocial('google')}
              disabled={busy}
              className="flex items-center justify-center gap-3 rounded-xl bg-brand py-3.5 text-sm font-semibold text-paper disabled:opacity-50 active:scale-[0.98]"
            >
              <GoogleMark />
              {busy ? 'Abrindo o Google...' : 'Continuar com Google'}
            </button>
            {googleError && <p className="text-sm text-paper">{googleError}</p>}
            <button
              data-testid="btn-apple"
              onClick={() => void continueWithSocial('apple')}
              className="flex items-center justify-center gap-3 rounded-xl bg-panel py-3.5 text-sm font-medium text-paper ring-1 ring-paper/25 active:scale-[0.98]"
            >
              <AppleMark />
              Continuar com Apple
            </button>
            <p className="text-center text-xs leading-relaxed text-faint/50">
              Entre com sua conta Google, Apple ou e-mail. Seu perfil e suas salas ficam salvos na nuvem.
            </p>
          </div>

          <button
            data-testid="link-email"
            onClick={() => setStep('email')}
            className="mt-5 text-center text-sm font-medium text-faint/80 underline underline-offset-4 active:scale-95"
          >
            Continuar com e-mail
          </button>

          <div className="mt-auto pt-8">{acceptanceLine}</div>
        </div>
      </div>
    </div>
  );
}

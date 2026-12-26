import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { markWelcomeChestPending } from '../lib/welcome';
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import type { AuthProvider, Gender, Profile } from '../lib/types';
import { AVATAR_COLORS, avatarInitial } from '../lib/types';
import {
  authErrorMessage,
  completePendingEmailRegistration,
  createEmailAccount,
  createSocialAccount,
  ensureEmailAuthSession,
  savePendingRegistration,
  currentAuthEmail,
  findAccountByEmail,
  findAccountByProvider,
  findLegacyAppleAccount,
  hasIntentionalLogout,
  clearIntentionalLogout,
  linkLegacyAppleAccount,
  loadPendingRegistration,
  isReservedAdminEmail,
  RESERVED_OWNER_MESSAGE,
  loginWithEmail,
  requestPasswordReset,
  resendConfirmationEmail,
  setLastMethod,
  setSession,
  signInWithGoogle,
  updatePasswordAfterRecovery,
} from '../lib/auth';
import { getSupabase, isSupabaseConfigured } from '../lib/supabase';
import { GOOGLE_LAUNCH_LOCK_MS } from '../lib/oauthReturn';
import { safeImageUrl } from '../lib/wireGuard';
import type { LegalDoc } from '../lib/legal';
import { PET_LOGIN_IMAGE } from '../assets/petLogin';
import { Icon } from './icons';
// Teste de personalidade só carrega ao chegar nele (pré-carregado no
// formulário): fora do peso da tela de acesso/cadastro.
const PersonalityTest = lazy(() => import('./PersonalityTest'));
import { ageFromBirthDate, type PetId } from '../lib/personality';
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
import { listAccounts } from '../lib/auth';
import { PET_IMAGES } from '../assets/pets';
import { PETS } from '../lib/personality';
import '../login-porta.css';

type Step = 'main' | 'link-apple' | 'forgot' | 'reset' | 'onboarding' | 'personality' | 'privacy' | 'terms';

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


/**
 * Campos premium da conta (modelo aprovado): rótulos em caixa alta,
 * ícone à esquerda, olho de mostrar senha (alvo 44px) e medidor de
 * força. Cabeçalho quieto, sem caixa azul — estrutura quieta.
 */
function EmailPasswordFields({
  email,
  password,
  onEmail,
  onPassword,
  emailTestId = 'input-email',
  passwordTestId = 'input-password',
}: {
  email: string;
  password: string;
  onEmail: (v: string) => void;
  onPassword: (v: string) => void;
  emailTestId?: string;
  passwordTestId?: string;
}) {
  const [show, setShow] = useState(false);
  const strength =
    password.length === 0
      ? null
      : password.length < 6
        ? { label: 'Senha curta', bars: 1, cls: 'bg-rose-400' }
        : password.length >= 10 && /[A-Za-z]/.test(password) && /\d/.test(password)
          ? { label: 'Senha forte', bars: 3, cls: 'bg-neonemerald' }
          : { label: 'Senha boa', bars: 2, cls: 'bg-voicecyan' };
  const field =
    'flex min-h-[52px] items-center gap-2 rounded-2xl bg-ink px-3 ring-1 ring-paper/10 focus-within:ring-brand/70';
  return (
    <>
      <label className="mt-4 block text-[11px] font-semibold uppercase tracking-wide text-faint/80">E-mail</label>
      <div className={`${field} mt-1`}>
        <Icon name="mail" size={18} className="shrink-0 text-faint" />
        <input
          data-testid={emailTestId}
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => onEmail(e.target.value)}
          placeholder="seu@email.com"
          className="min-w-0 flex-1 bg-transparent text-base text-paper outline-none placeholder:text-faint/60"
        />
      </div>
      <label className="mt-4 block text-[11px] font-semibold uppercase tracking-wide text-faint/80">Senha</label>
      <div className={`${field} mt-1`}>
        <Icon name="lock" size={18} className="shrink-0 text-faint" />
        <input
          data-testid={passwordTestId}
          type={show ? 'text' : 'password'}
          autoComplete="current-password"
          value={password}
          onChange={(e) => onPassword(e.target.value)}
          placeholder="Mínimo de 6 caracteres"
          className="min-w-0 flex-1 bg-transparent text-base text-paper outline-none placeholder:text-faint/60"
        />
        <button
          type="button"
          data-testid="btn-toggle-password"
          aria-label={show ? 'Ocultar senha' : 'Mostrar senha'}
          aria-pressed={show}
          onClick={() => setShow((v) => !v)}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-faint active:scale-90"
        >
          <Icon name={show ? 'eyeOff' : 'eye'} size={20} />
        </button>
      </div>
      {strength && (
        <div className="mt-2 flex items-center gap-2" data-testid="password-strength">
          <span className="flex gap-1" aria-hidden="true">
            {[1, 2, 3].map((i) => (
              <span key={i} className={`h-1.5 w-8 rounded-full ${i <= strength.bars ? strength.cls : 'bg-paper/15'}`} />
            ))}
          </span>
          <span className="text-xs font-medium text-faint/90">{strength.label}</span>
        </div>
      )}
    </>
  );
}

export default function AuthScreen({
  legacyName,
  onAuth,
}: {
  legacyName: string | null;
  onAuth: (profile: Profile) => void;
  // Foto do cadastro é obrigatória: a conta só nasce com o upload
  // confirmado, então não há foto tardia daqui. As props seguem
  // aceitas por compatibilidade com quem monta a tela.
  onLatePhoto?: (uid: string, avatarUrl: string) => void;
  onLatePhotoError?: (uid: string) => void;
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
  // Conta Apple antiga neste aparelho (V06): sem botão Apple, o
  // caminho é vincular um e-mail mantendo o mesmo ID.
  const [legacyApple] = useState(() => findLegacyAppleAccount());
  const [legalReturn, setLegalReturn] = useState<Step>('main');
  // Porta da Casa: conta já criada NESTE aparelho (espelho local) é
  // recebida pelo nome e pelo pet dela, só com o login dela. Nome/pet
  // dos erros vêm só daqui — nunca de consulta pelo e-mail digitado.
  const [remembered] = useState(() =>
    listAccounts()
      .filter((a) => a.provider !== 'apple' && a.profile?.name)
      .sort((a, b) => b.createdAt - a.createdAt)[0] ?? null,
  );
  const [portaView, setPortaView] = useState<'porta' | 'form' | 'google-teste'>('porta');
  // De onde a tela de aviso do Google foi aberta, para voltar ao
  // mesmo lugar (porta ou formulário) sem perder o que foi digitado.
  const [googleNoticeFrom, setGoogleNoticeFrom] = useState<'porta' | 'form'>('porta');
  // Pedido de aprovação do e-mail Google (tela google-teste).
  const [googleRequestEmail, setGoogleRequestEmail] = useState('');
  const [googleRequestError, setGoogleRequestError] = useState('');
  const [googleRequestOpened, setGoogleRequestOpened] = useState(false);
  const [switchedAccount, setSwitchedAccount] = useState(false);
  const [balloonSkipped, setBalloonSkipped] = useState(false);
  // Aceite explícito dos Termos no cadastro (conta nova). Quem já tem
  // conta entra normalmente; a linha "Ao continuar..." cobre o aceite.
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  const [email, setEmail] = useState(() => remembered?.provider === 'email' ? remembered.email : '');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState('');

  const [pending, setPending] = useState<Pending>(null);

  const [name, setName] = useState(legacyName ?? '');
  const [birthDate, setBirthDate] = useState('');
  // País obrigatório SEM pré-preenchimento: nasce vazio e quem se
  // cadastra escolhe — pré-preencher "Brasil" punha bandeirinha
  // errada em quem nunca abria a seção.
  const [country, setCountry] = useState('');
  const [bio, setBio] = useState('');
  const [hideAge, setHideAge] = useState(false);
  // Conta: criar ou entrar com o mesmo e-mail/senha (um caminho só,
  // sem tratar e-mail como provisório). O modo só muda os textos.
  const [emailMode, setEmailMode] = useState<'create' | 'login'>('create');
  // Sem escolha prévia: o gênero é obrigatório no cadastro e não pode ser alterado depois.
  const [gender, setGender] = useState<Gender | ''>('');
  const [onboardingError, setOnboardingError] = useState('');
  // Foto de perfil obrigatória, da galeria, em segundo plano: não
  // trava o avanço para o teste do pet, mas a conta só é criada com
  // o upload confirmado (ver createAccount).
  const photo = usePhotoUpload();
  // foto escolhida limpa o erro velho de 'falta foto' (teste real)
  useEffect(() => { if (photo.hasPhoto) setOnboardingError(''); }, [photo.hasPhoto]);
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
  // Google disparado e aguardando retorno: no APK a casca abre o Chrome
  // por fora e ESTA página continua viva — liberar o botão quando
  // signInWithGoogle resolve permitia segundo toque e segundo seletor
  // de e-mail (Gabriel, 2026-12-20). A trava cai no retorno (página
  // recarrega com ?code=), em erro de disparo ou no timeout abaixo.
  const [googlePending, setGooglePending] = useState(false);
  const googleTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (googleTimerRef.current !== null) {
        window.clearTimeout(googleTimerRef.current);
      }
    },
    [],
  );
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

  // B15 (lote 5): dado de cadastro não fica no estado ao concluir nem
  // ao voltar para trocar de conta — a próxima conta neste aparelho
  // não herda nome, nascimento, gênero nem aceite da anterior.
  const clearRegistrationData = () => {
    setName('');
    setBirthDate('');
    setGender('');
    setCountry('');
    setBio('');
    setHideAge(false);
    setAcceptedTerms(false);
    photo.removePhoto();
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
    clearRegistrationData();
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
    const isRecovery = /type=recovery/.test(hash);
    void (async () => {
      // currentAuthEmail espera o exchange da volta assentar. A marca
      // de recuperação é relida DEPOIS desse await, nunca capturada
      // antes: login Google concluído limpa marca antiga do mesmo
      // e-mail durante o exchange, e a leitura velha jogava a sessão
      // Google na tela de troca de senha (rede lenta).
      const sessionEmail = await currentAuthEmail();
      if (!alive || !sessionEmail || isReservedAdminEmail(sessionEmail)) return;
      let recoveryPending = '';
      try {
        recoveryPending = (localStorage.getItem('fallou.passwordRecoveryPending') ?? '')
          .trim()
          .toLowerCase();
      } catch { /* ignora */ }
      if (isRecovery || recoveryPending === sessionEmail) {
        setEmail(sessionEmail);
        setStep('reset');
        return;
      }
      // Só conclui sozinho quem estava confirmando cadastro ou já tem
      // conta de e-mail neste aparelho; sessão Google é do fluxo do App.
      if (!loadPendingRegistration(sessionEmail) && !findAccountByEmail(sessionEmail)) return;
      // Logout intencional (V16): sessão antiga não reloga sozinha.
      // Volta de confirmação de cadastro pendente continua valendo.
      if (hasIntentionalLogout() && !loadPendingRegistration(sessionEmail)) return;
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
    clearIntentionalLogout();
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
      setEmailError(RESERVED_OWNER_MESSAGE);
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
      setEmailError(RESERVED_OWNER_MESSAGE);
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

  // Tela nossa antes do Google (Gabriel, 2026-12-25): o app está em
  // fase de teste e o login com Google só funciona para e-mail
  // aprovado pelo administrador. Quem ainda não foi aprovado pode
  // cair na tela de bloqueio do Google — avisamos aqui, na nossa
  // tela, antes de sair do Fallou. Sem notificação. Quem já tem
  // conta Google neste aparelho (volta) entra direto, sem aviso.
  const openGoogleTestNotice = (from: 'porta' | 'form') => {
    if (busy) return;
    setGoogleError('');
    setGoogleRequestError('');
    setGoogleRequestOpened(false);
    setGoogleNoticeFrom(from);
    setPortaView('google-teste');
  };

  // Envia o pedido de aprovação para a caixa do mini pudim
  // (mini-pudim@muse.ai, decisão Gabriel 2026-12-25): abre o app
  // de e-mail da pessoa com a mensagem pronta (mailto) — sem
  // provedor de e-mail no servidor, nada de botão fantasma
  // prometendo envio automático. O mini pudim lê a própria caixa,
  // analisa o pedido e adiciona o e-mail como testador no Google.
  // O e-mail digitado vai no assunto e no corpo.
  const requestGoogleApproval = () => {
    const em = googleRequestEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
      setGoogleRequestError('Digite o e-mail da sua conta Google para pedir a aprovação.');
      setGoogleRequestOpened(false);
      return;
    }
    setGoogleRequestError('');
    const subject = `Fallou (teste) — pedir aprovação do Google: ${em}`;
    const body = [
      'Olá! Quero testar o Fallou Chat Voice entrando com o Google.',
      '',
      `Meu e-mail Google é: ${em}`,
      '',
      'Podem aprovar esse e-mail como testador, por favor?',
    ].join('\n');
    window.location.href = `mailto:mini-pudim@muse.ai?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    setGoogleRequestOpened(true);
  };

  const continueWithSocial = async (provider: AuthProvider) => {
    clearIntentionalLogout();
    // Apple saiu das telas (V06): nenhum caminho entra/cria conta
    // Apple local — conta antiga vincula e-mail mantendo o ID.
    if (provider === 'apple') {
      setStep(legacyApple ? 'link-apple' : 'main');
      return;
    }
    // Google com Supabase configurado: OAuth de verdade (redireciona para
    // o Google e volta para o app). Sem Supabase, cai para o fluxo local.
    if (provider === 'google' && isSupabaseConfigured()) {
      if (!beginBusy()) return;
      setGoogleError('');
      const res = await signInWithGoogle();
      if (!res.ok) {
        endBusy();
        if (res.reason === 'provider-disabled') {
          setGoogleError(
            'O login com Google não está disponível agora. Tente de novo mais tarde ou use o e-mail.',
          );
        } else {
          setGoogleError('Não consegui abrir o login com Google. Tente de novo ou use o e-mail.');
        }
        return;
      }
      // OAuth disparado (ou já estava em andamento): NÃO libera o botão.
      // No navegador a página descarrega; no APK o Chrome abre por cima
      // e o retorno recarrega esta página já logada. Se a pessoa voltar
      // sem concluir, o timeout libera com explicação — nunca um
      // segundo seletor de e-mail por toque repetido.
      setGooglePending(true);
      if (googleTimerRef.current !== null) {
        window.clearTimeout(googleTimerRef.current);
      }
      googleTimerRef.current = window.setTimeout(() => {
        googleTimerRef.current = null;
        setGooglePending(false);
        endBusy();
        setGoogleError(
          'O login com o Google não foi concluído. Toque em "Continuar com o Google" para tentar de novo.',
        );
      }, GOOGLE_LAUNCH_LOCK_MS);
      return;
    }
    const existing = findAccountByProvider(provider);
    if (existing) {
      loginExisting(existing);
      return;
    }
    // Sem tela extra só de nome: o formulário de cadastro já pede o nome.
    setPending({ kind: 'social', provider });
    setStep('onboarding');
  };

  const submitLinkApple = async () => {
    const em = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
      setEmailError('Digite um e-mail válido.');
      return;
    }
    if (password.length < 6) {
      setEmailError('A senha precisa ter pelo menos 6 caracteres.');
      return;
    }
    if (!beginBusy()) return;
    clearIntentionalLogout();
    setEmailError('');
    setNeedsConfirmation(false);
    try {
      const account = await linkLegacyAppleAccount(em, password);
      loginExisting(account);
    } catch (e) {
      const message = authErrorMessage(e);
      setEmailError(message);
      if (/Confirme pelo link|Confirme seu e-mail/.test(message)) setNeedsConfirmation(true);
    } finally {
      endBusy();
    }
  };

  const finishOnboarding = async () => {
    // Foto enviando NÃO trava esta etapa: o upload continua durante o
    // teste de personalidade. Mas foto obrigatória só vale com upload
    // confirmado — createAccount espera o fim e, se falhar sem foto
    // anterior, não cria a conta e volta para cá com o erro visível.
    // Só a bio é opcional; o erro nomeia tudo o que falta.
    const missing = registrationMissing({
      name,
      birthDate,
      gender,
      country,
      hasPhoto: photo.hasPhoto,
      termsAccepted: acceptedTerms,
      requireTerms: true,
    });
    if (missing.length > 0) {
      const age = ageFromBirthDate(birthDate);
      setOnboardingError(
        age != null && age < 18
          ? 'O Fallou é só para maiores de 18 anos.'
          : photo.photoError && !photo.hasPhoto
            ? `${photo.photoError} Escolha outra foto para continuar.`
            : missingMessage(missing),
      );
      return;
    }
    if (!pending) {
      setOnboardingError('Sessão expirada. Volte e tente de novo.');
      return;
    }
    setOnboardingError('');
    // Cadastro válido: teste de personalidade obrigatório antes de criar.
    setStep('personality');
  };

  const createAccount = async (petId: PetId) => {
    const nm = name.trim();
    if (!pending) return;
    if (!beginBusy()) return; // toque duplo não cria duas contas
    // Foto obrigatória de verdade: normalmente o upload já terminou
    // durante o teste; se ainda estiver enviando, espera o fim (o
    // upload tem prazo próprio no cloudinary.ts). Se falhar, a conta
    // NÃO nasce sem foto: volta ao cadastro com o erro visível e a
    // pessoa escolhe a foto de novo — nada de toast tardio já dentro.
    // Cadastro por e-mail: a conta Auth nasce ANTES da foto subir
    // (upload assinado exige sessão). A foto escolhida ficou adiada
    // no aparelho; com a sessão criada, ela sobe assinada aqui.
    if (pending.kind === 'email' && !photo.photoUrl) {
      try {
        await ensureEmailAuthSession(pending.email, pending.password);
      } catch (e) {
        const message = authErrorMessage(e);
        if (/Confirme seu e-mail/.test(message)) {
          // Confirmação ligada: guarda o cadastro sem foto; depois
          // do link, entrar de novo cai no onboarding com sessão e
          // a foto sobe assinada (perfil nunca nasce sem foto).
          savePendingRegistration(pending.email, {
            name: nm,
            avatar: avatarInitial(nm),
            color: AVATAR_COLORS[0],
            age: ageFromBirthDate(birthDate) ?? undefined,
            birthDate,
            country,
            bio: bio.trim().slice(0, 140) || undefined,
            petId,
            hideAge,
            interests: [],
            language: 'pt-BR' as const,
            vibe: 'Descontraída',
            gender: gender as Gender,
          });
          setEmail(pending.email);
          setNeedsConfirmation(true);
          setOnboardingError(
            'Confirme seu e-mail pelo link que enviamos. Depois entre de novo para enviar sua foto e concluir o cadastro.',
          );
        } else {
          setOnboardingError(message);
        }
        setStep('onboarding');
        endBusy();
        return;
      }
    }
    const pendingPhoto = photo.pendingPhoto();
    let photoUrl = photo.photoUrl;
    if (pendingPhoto) {
      photoUrl = (await pendingPhoto.catch(() => undefined)) ?? photo.photoUrl;
    }
    if (!photoUrl && photo.hasDeferredPhoto()) {
      photoUrl = await photo.uploadDeferred().catch(() => undefined);
    }
    if (!photoUrl) {
      setOnboardingError(
        photo.photoError
          ? `${photo.photoError} Escolha a foto de novo para concluir o cadastro.`
          : 'Não consegui enviar sua foto. Escolha a foto de novo para concluir o cadastro.',
      );
      setStep('onboarding');
      endBusy();
      return;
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
      hideAge,
      // Só a bio é opcional no cadastro: interesses/idioma/vibe não
      // são perguntados aqui e nascem no padrão (editáveis depois).
      interests: [],
      language: 'pt-BR' as const,
      vibe: 'Descontraída',
      gender: gender as Gender,
    };
    try {
      const account =
        pending.kind === 'email'
          ? await createEmailAccount(pending.email, pending.password, base)
          : await createSocialAccount(pending.provider, base);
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

  const goBack = () => {
    if (busy) return;
    setEmailError('');
    setOnboardingError('');
    setPassword('');
    setNewPassword('');
    setNewPassword2('');
    // Voltar à tela principal é o caminho de trocar de conta: o
    // cadastro em andamento não vaza para a próxima tentativa.
    clearRegistrationData();
    setStep('main');
  };

  // B12 (lote 5): Enter num campo envia o passo atual.
  const submitOnEnter = (submit: () => void) => (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' || busy) return;
    if (!(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    submit();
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

  // Passo de fluxo empilha: voltar do celular espelha o voltar em tela
  // de cada passo. Na tela principal (porta), voltar sai do app.
  // Durante envio (busy), veta em vez de perder a camada da pilha.
  useBackClose(
    step !== 'main' || portaView !== 'porta',
    () => {
      if (busy) return false;
      if (step === 'privacy' || step === 'terms') closeLegal();
      else if (step === 'personality') setStep('onboarding');
      else if (step === 'reset') { setResetError(''); setStep('forgot'); }
      else if (step === 'forgot') { setForgotSent(false); setEmailError(''); setStep('main'); }
      else if (step === 'onboarding') goBack();
      else if (step === 'link-apple') { setEmailError(''); setPassword(''); setStep('main'); }
      else if (portaView === 'google-teste') setPortaView(googleNoticeFrom);
      else { setEmailError(''); setPassword(''); setPortaView('porta'); }
    },
    BACK_PRIORITY.step,
    'acesso-passo',
  );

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

  /* ---------- formulário de cadastro (etapa 2: seu perfil) ----------
   * Modelo aprovado: foto, nome, data 18+ em seletores, gênero
   * travado, país com bandeirinha e aceite — todos obrigatórios e
   * visíveis, sem seção recolhida. Só a bio é opcional. Chuva dos
   * 6 pets atrás da folha translúcida. */
  if (step === 'onboarding') {
    const missing = registrationMissing({
      name,
      birthDate,
      gender,
      country,
      hasPhoto: photo.hasPhoto,
      termsAccepted: acceptedTerms,
      requireTerms: true,
    });
    return (
      <RegistrationShell onKeyDown={submitOnEnter(() => void finishOnboarding())}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-sm font-semibold text-paper">
              <span className="h-2 w-2 rounded-full bg-voicecyan" aria-hidden="true" />
              Fallou
            </p>
            <h1 className="mt-1 text-2xl font-bold text-paper">Chega mais.</h1>
            <p className="mt-0.5 text-sm text-faint/80">
              {name.trim() ? `Pronto, ${name.trim().split(' ')[0]} — um deles te espera.` : 'Seu perfil, do seu jeito.'}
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
            {pending?.kind === 'email' ? ` · ${pending.email}` : pending?.kind === 'social' ? ' · Google' : ''}
          </p>
          <button type="button" onClick={goBack} className="min-h-[44px] shrink-0 px-2 text-sm font-semibold text-faint active:scale-95">
            Trocar
          </button>
        </div>

        <label className="mt-5 block text-[11px] font-semibold uppercase tracking-wide text-faint/80">
          Foto de perfil · obrigatória
        </label>
        <div className="mt-2">
          <PhotoField photo={photo} name={name} testPrefix="onboarding" disabled={busy} />
        </div>

        <label className="mt-5 block text-sm font-medium text-mist">
          Nome ou apelido <span className="text-faint/70">· obrigatório · até 20 letras</span>
        </label>
        <input
          data-testid="input-name"
          value={name}
          onChange={(e) => setName(e.target.value.slice(0, 20))}
          placeholder="Como você quer ser chamado?"
          maxLength={20}
          className="mt-1 min-h-[52px] w-full rounded-2xl bg-ink px-4 py-3 text-base text-paper outline-none ring-1 ring-paper/10 focus:ring-brand/70"
        />

        <label className="mt-5 block text-sm font-medium text-mist">
          Data de nascimento <span className="text-faint/70">· 18+ · só a idade aparece</span>
        </label>
        <BirthDatePicker
          value={birthDate}
          onChange={setBirthDate}
          testPrefix="birth"
          hideAge={hideAge}
          onHideAgeChange={setHideAge}
        />

        <label className="mt-5 block text-sm font-medium text-mist">
          Gênero <span className="text-faint/70">· obrigatório · depois não dá para trocar</span>
        </label>
        <GenderPicker value={gender} onChange={setGender} testPrefix="gender" />

        <label className="mt-5 block text-sm font-medium text-mist">País</label>
        <CountrySelect testId="select-country" value={country} onChange={setCountry} />

        <OptionalSection title="Bio (único opcional)">
          <label className="mt-3 block text-[11px] font-semibold uppercase tracking-wide text-faint/80">
            Bio · opcional
          </label>
          <textarea
            data-testid="input-bio"
            value={bio}
            onChange={(e) => setBio(e.target.value.slice(0, 140))}
            placeholder="Conte um pouco sobre você..."
            rows={2}
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-base text-paper outline-none ring-1 ring-paper/10 focus:ring-brand/70"
          />
          <p className="mt-1 text-xs text-faint/70">Pode pular a bio e escrever depois no perfil.</p>
        </OptionalSection>

        <LegalAcceptance
          checked={acceptedTerms}
          onChange={setAcceptedTerms}
          testId="checkbox-accept-terms"
        />

        {onboardingError && (
          <p role="alert" className="mt-4 text-sm font-medium text-rose-300">{onboardingError}</p>
        )}
        {needsConfirmation && (
          <button
            data-testid="btn-resend-confirmation-onboarding"
            onClick={() => void resendConfirmation()}
            disabled={busy}
            className="mt-3 min-h-[48px] w-full rounded-xl bg-panel py-3 text-sm font-medium text-paper ring-1 ring-paper/25 disabled:opacity-50 active:scale-[0.98]"
          >
            Reenviar e-mail de confirmação
          </button>
        )}
        {!onboardingError && (
          <p data-testid="onboarding-missing" className="mt-4 text-center text-xs text-faint/80">
            {missing.length > 0
              ? missingMessage(missing)
              : 'Tudo obrigatório pronto · a bio pode ficar para depois'}
          </p>
        )}
        <button
          data-testid="btn-finish-onboarding"
          onClick={() => void finishOnboarding()}
          disabled={busy}
          className="mt-3 min-h-[52px] w-full rounded-2xl bg-brand py-3.5 text-base font-semibold text-paper disabled:opacity-50 active:scale-[0.98]"
        >
          Descobrir meu pet · 6 perguntas
        </button>
        <button onClick={goBack} className="mt-2 min-h-[44px] w-full py-2 text-sm font-medium text-faint/80 active:scale-95">
          Voltar
        </button>
      </RegistrationShell>
    );
  }

  /* ---------- esqueci minha senha ---------- */
  if (step === 'forgot') {
    return (
      <div className="min-h-full bg-ink" onKeyDown={submitOnEnter(() => void sendPasswordReset())}>
        <div className="mx-auto max-w-md px-5 py-6">
          <button
            onClick={() => { if (busy) return; setForgotSent(false); setEmailError(''); setStep('main'); }} disabled={busy}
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
            onChange={(e) => { setEmail(e.target.value); setForgotSent(false); setEmailError(''); }}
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
      <div className="min-h-full bg-ink" onKeyDown={submitOnEnter(() => void saveNewPassword())}>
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

  /* ---------- vincular conta Apple antiga (V06) ---------- */
  if (step === 'link-apple' && legacyApple) {
    return (
      <div className="min-h-full bg-ink" onKeyDown={submitOnEnter(() => void submitLinkApple())}>
        <div className="mx-auto max-w-md px-5 py-6">
          <button onClick={() => { if (busy) return; setEmailError(''); setPassword(''); setStep('main'); }} disabled={busy} className="flex items-center gap-1 text-sm font-medium text-faint/80 active:scale-95 disabled:opacity-50">
            <Icon name="chevronLeft" size={16} />
            Voltar
          </button>
          <h1 className="mt-4 text-xl font-bold text-paper">Manter sua conta antiga</h1>
          <p className="mt-1 text-sm leading-relaxed text-faint/70">
            A conta de {legacyApple.profile.name} (ID {legacyApple.uid}) existia só neste aparelho,
            sem senha. Vincule um e-mail e uma senha para continuar com o mesmo ID,
            perfil e itens — e poder entrar de outro aparelho.
          </p>
          <label className="mt-5 block text-xs font-medium text-faint/70">E-mail</label>
          <input
            data-testid="input-link-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="voce@exemplo.com"
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
          />
          <label className="mt-4 block text-xs font-medium text-faint/70">Senha nova da conta</label>
          <input
            data-testid="input-link-password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Mínimo de 6 caracteres"
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
          />
          {emailError && <p className="mt-3 text-sm text-paper">{emailError}</p>}
          {needsConfirmation && (
            <button
              data-testid="btn-link-resend"
              onClick={() => void resendConfirmation()}
              disabled={busy}
              className="mt-3 w-full rounded-xl bg-panel py-3 text-sm font-medium text-paper ring-1 ring-paper/25 disabled:opacity-50 active:scale-95"
            >
              Reenviar e-mail de confirmação
            </button>
          )}
          <button
            data-testid="btn-link-apple"
            onClick={() => void submitLinkApple()}
            disabled={busy}
            className="mt-5 w-full rounded-xl bg-brand py-3.5 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
          >
            {busy ? 'Vinculando...' : 'Vincular e manter meu ID'}
          </button>
          <p className="mt-4 text-center text-xs leading-relaxed text-faint/50">
            Depois do vínculo, você entra com esse e-mail e senha em qualquer aparelho.
          </p>
        </div>
      </div>
    );
  }

  /* ---------- Porta da Casa (refinado 3 aprovado, 2026-12-16) ----------
   * Chuva dos 6 pets oficiais atrás (RegistrationShell), balão de
   * pensamento pulável sem atrasar a entrada, novato direto para
   * cadastrar em destaque e quem já tem conta neste aparelho vê só
   * o login dela, recebido pelo pet certo — inclusive nos erros.
   * E-mail para todo mundo, Google do mesmo peso, Apple fora. */
  const showVolta = Boolean(remembered) && !switchedAccount && portaView === 'porta';
  const hostPetId = showVolta ? (remembered!.profile.petId ?? 'carismatico') : 'carismatico';
  const hostPetName = PETS.find((pet) => pet.id === hostPetId)?.name ?? 'Carismático';
  const hostImage = PET_IMAGES[hostPetId] ?? PET_LOGIN_IMAGE;
  const firstName = remembered?.profile.name.trim().split(' ')[0] ?? '';

  const portaHeader = (
    <div className="flex flex-col items-center text-center">
      <p className="flex items-center gap-2 self-start text-sm font-semibold text-paper">
        <span className="h-2 w-2 rounded-full bg-voicecyan" aria-hidden="true" />
        Fallou
      </p>
      <button
        type="button"
        data-testid="porta-balloon"
        aria-label={balloonSkipped ? 'Balão do pet' : 'Pular a animação do balão do pet'}
        onClick={() => setBalloonSkipped(true)}
        className={`porta-balloon mt-3 ${balloonSkipped ? 'porta-balloon-skipped' : ''}`}
      >
        <span className="block text-base font-semibold">
          {showVolta ? `Que bom te ver, ${firstName}!` : 'Olá, seja bem-vindo ao Fallou'}
        </span>
      </button>
      <img
        src={hostImage}
        alt={showVolta ? `Seu pet ${hostPetName}` : 'Pet do Fallou Chat Voice'}
        data-testid="login-pet"
        className="porta-host mt-5 h-32 w-32 rounded-full object-cover ring-2 ring-brand/60"
      />
      <h1 className="mt-3 text-2xl font-bold text-paper">
        {showVolta ? `Olá de novo, ${firstName}` : 'Chega mais.'}
      </h1>
      <p className="mt-0.5 rounded-full bg-ink/80 px-3 py-1 text-sm text-faint">
        {showVolta
          ? `Seu pet ${hostPetName} te espera na porta.`
          : 'Um dos 6 pets é o seu — 6 perguntas decidem'}
      </p>
    </div>
  );

  if (showVolta && remembered) {
    // Foto lembrada vem do espelho local: só exibe se passar no gate
    // estrito de foto; senão cai no fallback de inicial já existente.
    const rememberedAvatarUrl = safeImageUrl(remembered.profile.avatarUrl);
    return (
      <RegistrationShell onKeyDown={submitOnEnter(() => void continueWithEmail())}>
        {portaHeader}
        {reloginNotice && (
          <p role="alert" className="mt-4 rounded-xl bg-ink px-4 py-3 text-center text-sm font-medium text-paper ring-1 ring-brand/50">
            {reloginNotice}
          </p>
        )}
        <div className="mt-5 flex items-center gap-3 rounded-[24px] bg-ink px-4 py-3 ring-1 ring-paper/10">
          {rememberedAvatarUrl ? (
            <img src={rememberedAvatarUrl} alt="" className="h-12 w-12 shrink-0 rounded-full object-cover" />
          ) : (
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-lg font-bold text-paper" style={{ background: remembered.profile.color }}>
              {avatarInitial(remembered.profile.name)}
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-base font-semibold text-paper">{remembered.profile.name}</span>
            <span className="block truncate text-sm text-faint">
              {remembered.provider === 'google' ? 'Conta Google neste aparelho' : remembered.email}
            </span>
          </span>
        </div>
        {remembered.provider === 'email' ? (
          <>
            <EmailPasswordFields
              email={email}
              password={password}
              onEmail={setEmail}
              onPassword={setPassword}
            />
            {emailError && <p role="alert" className="mt-3 rounded-xl bg-ink px-4 py-3 text-sm font-medium text-rose-300 ring-1 ring-rose-400/40">{emailError}</p>}
            {needsConfirmation && (
              <button data-testid="btn-resend-confirmation" onClick={() => void resendConfirmation()} disabled={busy} className="mt-3 min-h-[48px] w-full rounded-xl bg-ink py-3 text-sm font-medium text-paper ring-1 ring-paper/25 disabled:opacity-50 active:scale-[0.98]">
                Reenviar e-mail de confirmação
              </button>
            )}
            <button
              data-testid="btn-email-continue"
              onClick={() => void continueWithEmail()}
              disabled={busy || password.length === 0}
              className="mt-4 min-h-[54px] w-full rounded-2xl bg-brand py-3.5 text-base font-semibold text-paper disabled:opacity-50 active:scale-[0.98]"
            >
              {busy ? 'Verificando...' : password.length === 0 ? 'Digite a senha para entrar' : 'Entrar'}
            </button>
            <button data-testid="link-forgot-password" onClick={() => { setEmailError(''); setForgotSent(false); setStep('forgot'); }} className="mt-1 min-h-[44px] w-full py-2 text-center text-sm font-medium text-faint underline underline-offset-4 active:scale-95">
              Esqueci minha senha
            </button>
          </>
        ) : (
          <>
            {googleError && <p role="alert" className="mt-3 rounded-xl bg-ink px-4 py-3 text-sm font-medium text-rose-300 ring-1 ring-rose-400/40">{googleError}</p>}
            <button data-testid="btn-google" onClick={() => void continueWithSocial('google')} disabled={busy} className="mt-4 flex min-h-[58px] w-full items-center justify-center gap-3 rounded-2xl bg-brand px-4 py-3 text-base font-semibold text-paper disabled:opacity-50 active:scale-[0.98]">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white"><GoogleMark /></span>
              {googlePending ? 'Aguardando o Google...' : busy ? 'Abrindo o Google...' : 'Continuar com o Google'}
            </button>
          </>
        )}
        <button
          type="button"
          data-testid="btn-switch-account"
          onClick={() => { setSwitchedAccount(true); setEmail(''); setPassword(''); setEmailError(''); setPortaView('porta'); }}
          className="mt-2 min-h-[44px] w-full py-2 text-center text-sm font-medium text-faint underline underline-offset-4 active:scale-95"
        >
          Trocar de conta
        </button>
        <div className="mt-3">{acceptanceLine}</div>
      </RegistrationShell>
    );
  }

  if (portaView === 'google-teste') {
    return (
      <RegistrationShell>
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            data-testid="btn-google-teste-voltar"
            disabled={busy}
            onClick={() => setPortaView(googleNoticeFrom)}
            className="flex min-h-[44px] items-center gap-1 rounded-full bg-ink px-3 text-sm font-medium text-faint ring-1 ring-paper/15 active:scale-95 disabled:opacity-50"
          >
            <Icon name="chevronLeft" size={16} /> Voltar
          </button>
          <p className="flex items-center gap-2 rounded-full bg-brand px-3 py-2 text-xs font-bold uppercase tracking-wide text-paper">
            <span className="h-2 w-2 rounded-full bg-neonemerald" aria-hidden="true" />
            Fase de teste
          </p>
        </div>
        <div className="flex flex-col items-center text-center">
          <div className="porta-balloon google-teste-rise google-teste-rise-1 mt-1" aria-hidden="true">
            <span className="block text-base font-semibold">Psst… a festa ainda tá em teste!</span>
          </div>
          <div className="google-teste-rise google-teste-rise-2 relative mt-8 flex justify-center" aria-hidden="true">
            {PETS.filter((pet) => pet.id !== hostPetId).map((pet, i) => {
              const pos = [
                'left-[2%] top-[38%]',
                'left-[10%] top-[6%]',
                'left-1/2 top-[-14%] -translate-x-1/2',
                'right-[10%] top-[6%]',
                'right-[2%] top-[38%]',
              ][i];
              return (
                <img
                  key={pet.id}
                  src={PET_IMAGES[pet.id]}
                  alt=""
                  title={pet.name}
                  className={`google-teste-pet absolute z-10 h-12 w-12 rounded-full object-cover ring-2 ${pos}`}
                  style={{ animationDelay: `${i * 0.18}s`, ['--tw-ring-color' as string]: pet.color }}
                />
              );
            })}
            <div className="google-teste-door flex flex-col items-center pt-5">
              <div className="google-teste-bars" aria-hidden="true">
                {[18, 28, 34, 24, 30, 16].map((h, i) => (
                  <span key={i} style={{ height: h, animationDelay: `${i * 0.12}s` }} />
                ))}
              </div>
              <div className="google-teste-glow mt-2">
                <img
                  src={hostImage}
                  alt="Pet do Fallou Chat Voice"
                  data-testid="login-pet"
                  className="porta-host relative h-28 w-28 rounded-full object-cover ring-2 ring-brand/60"
                />
              </div>
            </div>
          </div>
          <p className="google-teste-rise google-teste-rise-3 mt-3 text-xs font-semibold" aria-hidden="true">
            {PETS.map((pet, i) => (
              <span key={pet.id}>
                {i > 0 && <span className="text-faint/60"> · </span>}
                <span style={{ color: pet.color }}>{pet.name}</span>
              </span>
            ))}
          </p>
          <h1 className="google-teste-rise google-teste-rise-3 mt-3 text-[28px] font-bold leading-tight text-paper">
            A porta do Google
            <span className="google-teste-title-grad block">está entreaberta</span>
          </h1>
          <p className="mt-3 max-w-sm text-base leading-relaxed text-faint">
            O Fallou ainda está em <span className="font-semibold text-paper">fase de teste</span>. O login
            com Google só funciona para quem já foi{' '}
            <span className="font-semibold text-paper">aprovado pelo administrador</span>.
          </p>
          <p className="mt-2 max-w-sm text-sm leading-relaxed text-faint/80">
            Sem aprovação, o Google pode mostrar uma tela de acesso bloqueado.
          </p>
        </div>
        <section className="google-teste-card google-teste-rise google-teste-rise-4 mt-6 rounded-[24px] px-4 py-4 ring-1 ring-brand/35" aria-label="Pedir aprovação do e-mail Google">
          <label htmlFor="google-request-email" className="block text-base font-semibold text-paper">
            Ainda não foi aprovado?
          </label>
          <p className="mt-0.5 text-sm text-faint">Deixe seu e-mail Google e peça a liberação:</p>
          <div className="mt-2 flex min-h-[52px] items-center gap-2 rounded-2xl bg-ink px-3 ring-1 ring-paper/10 focus-within:ring-brand/70">
            <Icon name="mail" size={18} className="shrink-0 text-faint" />
            <input
              id="google-request-email"
              data-testid="input-google-request-email"
              type="email"
              autoComplete="email"
              inputMode="email"
              value={googleRequestEmail}
              onChange={(e) => { setGoogleRequestEmail(e.target.value); setGoogleRequestError(''); setGoogleRequestOpened(false); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); requestGoogleApproval(); } }}
              placeholder="seuemail@gmail.com"
              disabled={busy}
              className="min-w-0 flex-1 bg-transparent text-base text-paper outline-none placeholder:text-faint/50"
            />
          </div>
          {googleRequestError && <p role="alert" className="mt-2 text-sm font-medium text-rose-300">{googleRequestError}</p>}
          {googleRequestOpened && (
            <p role="status" className="mt-2 text-sm font-medium text-neonemerald">
              Se abriu seu e-mail com o pedido pronto, é só enviar. A equipe analisa e libera seu e-mail como testador.
            </p>
          )}
          <button
            type="button"
            data-testid="btn-google-teste-pedir"
            disabled={busy}
            onClick={requestGoogleApproval}
            className="google-teste-cta google-teste-cta-grad mt-3 min-h-[54px] w-full rounded-2xl py-3.5 text-base font-semibold text-paper active:scale-[0.98]"
          >
            Pedir aprovação
          </button>
          <p className="mt-2 text-center text-xs leading-relaxed text-faint/70">
            Abre seu e-mail com a mensagem pronta para a equipe do Fallou. É só tocar em enviar.
          </p>
        </section>
        {googleError && <p role="alert" className="mt-4 rounded-xl bg-ink px-4 py-3 text-sm font-medium text-rose-300 ring-1 ring-rose-400/40">{googleError}</p>}
        <button
          type="button"
          data-testid="btn-google-teste-continuar"
          onClick={() => void continueWithSocial('google')}
          disabled={busy}
          className="mt-3 flex min-h-[58px] w-full items-center justify-center gap-3 rounded-[24px] bg-ink px-4 py-3 text-base font-semibold text-paper ring-1 ring-paper/15 disabled:opacity-50 active:scale-[0.99]"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white"><GoogleMark /></span>
          {busy ? 'Abrindo o Google...' : 'Entendi, continuar com o Google'}
        </button>
        <button
          type="button"
          data-testid="btn-google-teste-email"
          disabled={busy}
          onClick={() => { if (googleNoticeFrom === 'porta') setEmailMode('create'); setEmailError(''); setPortaView('form'); }}
          className="mt-3 flex min-h-[54px] w-full items-center justify-center gap-2 rounded-[24px] bg-ink px-4 py-3 text-base font-semibold text-paper ring-1 ring-paper/15 active:scale-[0.99]"
        >
          <Icon name="mail" size={20} className="shrink-0" />
          <span className="flex-1 text-left">Criar conta com e-mail</span>
          <span className="text-sm font-semibold text-neonemerald">já funciona</span>
        </button>
        <p className="mt-4 text-center text-xs leading-relaxed text-faint/70">
          O pedido vai para mini-pudim@muse.ai — sem notificação.
          Você só entra pelo Google quando o administrador liberar.
        </p>
        <div className="mt-3">{acceptanceLine}</div>
      </RegistrationShell>
    );
  }

  if (portaView === 'porta') {
    return (
      <RegistrationShell>
        {portaHeader}
        <RegistrationSteps current={1} />
        {reloginNotice && (
          <p role="alert" className="mt-4 rounded-xl bg-ink px-4 py-3 text-center text-sm font-medium text-paper ring-1 ring-brand/50">{reloginNotice}</p>
        )}
        <button
          type="button"
          data-testid="btn-porta-create-email"
          onClick={() => { setEmailMode('create'); setEmailError(''); setPortaView('form'); }}
          className="mt-5 flex min-h-[58px] w-full items-center gap-3 rounded-[24px] bg-brand px-4 py-3 text-left text-paper active:scale-[0.99]"
        >
          <Icon name="mail" size={22} className="shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block text-base font-semibold">Criar conta com e-mail</span>
            <span className="block text-sm text-paper/85">Com e-mail e senha, para todo mundo</span>
          </span>
        </button>
        <button
          type="button"
          data-testid="btn-google"
          onClick={() => openGoogleTestNotice('porta')}
          disabled={busy}
          className="mt-3 flex min-h-[58px] w-full items-center gap-3 rounded-[24px] bg-ink px-4 py-3 text-left ring-1 ring-paper/15 disabled:opacity-50 active:scale-[0.99]"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white"><GoogleMark /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-base font-semibold text-paper">{googlePending ? 'Aguardando o Google...' : busy ? 'Abrindo o Google...' : 'Continuar com o Google'}</span>
            <span className="block text-sm text-faint">Entre com sua conta Google</span>
          </span>
        </button>
        {googleError && <p role="alert" className="mt-3 rounded-xl bg-ink px-4 py-3 text-sm font-medium text-rose-300 ring-1 ring-rose-400/40">{googleError}</p>}
        {legacyApple && (
          <div className="mt-4 rounded-2xl bg-ink px-4 py-4 ring-1 ring-brand/50">
            <p className="text-sm font-semibold text-paper">Conta antiga neste aparelho: {legacyApple.profile.name} · ID {legacyApple.uid}</p>
            <p className="mt-1 text-sm leading-relaxed text-faint/80">O acesso antigo sem senha saiu por segurança. Vincule um e-mail para manter o mesmo ID, perfil e itens.</p>
            <button data-testid="btn-link-legacy" onClick={() => { setEmailError(''); setStep('link-apple'); }} className="mt-3 min-h-[48px] w-full rounded-xl bg-brand py-3 text-sm font-semibold text-paper active:scale-[0.98]">
              Vincular e-mail e manter meu ID
            </button>
          </div>
        )}
        <p className="mt-4 rounded-2xl bg-brand/15 px-4 py-3 text-center text-sm text-mist ring-1 ring-brand/40" data-testid="welcome-chest-note">
          <span className="font-semibold text-paper">Baú no fim:</span> Moldura Constelação permanente + 1.000 cristais · 1 vez por conta
        </p>
        <button
          type="button"
          data-testid="btn-porta-login"
          onClick={() => { setEmailMode('login'); setEmailError(''); setPortaView('form'); }}
          className="mt-3 min-h-[44px] w-full py-2 text-center text-sm font-medium text-faint underline underline-offset-4 active:scale-95"
        >
          Já tenho conta · Entrar
        </button>
        <div className="mt-2">{acceptanceLine}</div>
      </RegistrationShell>
    );
  }

  return (
    <RegistrationShell onKeyDown={submitOnEnter(() => void continueWithEmail())}>
      <button type="button" onClick={() => { setEmailError(''); setPassword(''); setPortaView('porta'); }} className="flex min-h-[44px] items-center gap-1 text-sm font-medium text-faint active:scale-95">
        <Icon name="chevronLeft" size={16} /> Voltar
      </button>
      <div className="flex items-center gap-3">
        <img src={hostImage} alt="" data-testid="login-pet" className="h-14 w-14 shrink-0 rounded-full object-cover ring-2 ring-brand/50" />
        <div>
          <h1 className="text-xl font-bold text-paper">{emailMode === 'create' ? 'Criar conta com e-mail' : 'Entrar com e-mail'}</h1>
          <p className="text-sm text-faint">{emailMode === 'create' ? 'Com e-mail e senha, para todo mundo' : 'Use o e-mail e a senha da sua conta'}</p>
        </div>
      </div>
      <RegistrationSteps current={1} />
      {reloginNotice && (
        <p role="alert" className="mt-4 rounded-xl bg-ink px-4 py-3 text-center text-sm font-medium text-paper ring-1 ring-brand/50">{reloginNotice}</p>
      )}
      <section className="mt-4 rounded-[24px] bg-ink/90 px-4 py-4 ring-1 ring-paper/10" aria-label="Conta com e-mail">
        <EmailPasswordFields email={email} password={password} onEmail={setEmail} onPassword={setPassword} />
        {emailError && <p role="alert" className="mt-3 text-sm font-medium text-rose-300">{emailError}</p>}
        {needsConfirmation && (
          <button data-testid="btn-resend-confirmation" onClick={() => void resendConfirmation()} disabled={busy} className="mt-3 min-h-[48px] w-full rounded-xl bg-panel py-3 text-sm font-medium text-paper ring-1 ring-paper/25 disabled:opacity-50 active:scale-[0.98]">
            Reenviar e-mail de confirmação
          </button>
        )}
        <button data-testid="btn-email-continue" onClick={() => void continueWithEmail()} disabled={busy} className="mt-4 min-h-[52px] w-full rounded-2xl bg-brand py-3.5 text-base font-semibold text-paper disabled:opacity-50 active:scale-[0.98]">
          {busy ? 'Verificando...' : emailMode === 'create' ? 'Criar conta' : 'Entrar'}
        </button>
        <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-faint/80">
          <Icon name="shield" size={14} className="mt-0.5 shrink-0" />
          {emailMode === 'create' ? 'Enviamos um link de confirmação para o seu e-mail. Nada de spam.' : 'Sua senha é verificada com segurança — nem a equipe tem acesso a ela.'}
        </p>
        <button data-testid="link-forgot-password" onClick={() => { setEmailError(''); setForgotSent(false); setStep('forgot'); }} className="mt-1 min-h-[44px] w-full py-2 text-center text-sm font-medium text-faint underline underline-offset-4 active:scale-95">
          Esqueci minha senha
        </button>
      </section>
      <div className="my-4 flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-paper/15" /><span className="text-xs font-medium text-faint/70">ou</span><span className="h-px flex-1 bg-paper/15" />
      </div>
      <button data-testid="btn-google" onClick={() => openGoogleTestNotice('form')} disabled={busy} className="flex min-h-[58px] w-full items-center gap-3 rounded-[24px] bg-ink px-4 py-3 text-left ring-1 ring-paper/15 disabled:opacity-50 active:scale-[0.99]">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white"><GoogleMark /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold text-paper">{googlePending ? 'Aguardando o Google...' : busy ? 'Abrindo o Google...' : 'Continuar com o Google'}</span>
          <span className="block text-sm text-faint">Se sua conta tiver foto, ela já entra no cadastro — e você pode trocar</span>
        </span>
      </button>
      {googleError && <p role="alert" className="mt-3 text-sm font-medium text-rose-300">{googleError}</p>}
      <button
        type="button"
        data-testid="btn-toggle-email-mode"
        onClick={() => { setEmailMode((m) => (m === 'create' ? 'login' : 'create')); setEmailError(''); setNeedsConfirmation(false); }}
        className="mt-3 min-h-[44px] w-full py-2 text-center text-sm font-medium text-faint underline underline-offset-4 active:scale-95"
      >
        {emailMode === 'create' ? 'Já tenho conta · Entrar' : 'Ainda não tenho conta · Criar'}
      </button>
      <div className="mt-3">{acceptanceLine}</div>
    </RegistrationShell>
  );
}

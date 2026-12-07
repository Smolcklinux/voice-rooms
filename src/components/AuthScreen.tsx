import { useState } from 'react';
import type { AuthProvider, Language, Profile } from '../lib/types';
import { AGE_RANGES, AVATAR_COLORS, INTERESTS, LANGUAGES, VIBES, avatarInitial } from '../lib/types';
import {
  createEmailAccount,
  createSocialAccount,
  findAccountByEmail,
  findAccountByProvider,
  getLastMethod,
  setLastMethod,
  setSession,
  verifyPassword,
} from '../lib/auth';

type Step = 'main' | 'email' | 'socialName' | 'onboarding' | 'privacy' | 'terms';

type Pending =
  | { kind: 'email'; email: string; password: string }
  | { kind: 'social'; provider: AuthProvider }
  | null;

/** Arte da tela de acesso (SVG próprio, sem emoji): palco com vozes e ondas de som. */
function LoginArt() {
  return (
    <svg viewBox="0 0 390 300" className="h-full w-full" role="img" aria-label="Ilustração de uma sala de voz ao vivo">
      <defs>
        <linearGradient id="artBg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#2b1650" />
          <stop offset="55%" stopColor="#17102a" />
          <stop offset="100%" stopColor="#0b0713" />
        </linearGradient>
        <linearGradient id="artRing" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#a855f7" />
          <stop offset="100%" stopColor="#ec4899" />
        </linearGradient>
      </defs>
      <rect width="390" height="300" fill="url(#artBg)" />
      <circle cx="195" cy="150" r="118" fill="none" stroke="#a855f7" strokeOpacity="0.18" strokeWidth="1.5" />
      <circle cx="195" cy="150" r="88" fill="none" stroke="#ec4899" strokeOpacity="0.22" strokeWidth="1.5" />
      <circle cx="195" cy="150" r="58" fill="#a855f7" fillOpacity="0.14" />
      {/* palco central com microfone */}
      <circle cx="195" cy="150" r="44" fill="url(#artRing)" />
      <g stroke="#ffffff" strokeWidth="4" strokeLinecap="round" fill="none">
        <rect x="188" y="128" width="14" height="28" rx="7" fill="#ffffff" stroke="none" />
        <path d="M180 152v4a15 15 0 0 0 30 0v-4" />
        <line x1="195" y1="171" x2="195" y2="180" />
      </g>
      {/* participantes ao redor */}
      <g>
        <circle cx="92" cy="86" r="26" fill="#3b82f6" />
        <text x="92" y="95" textAnchor="middle" fontSize="24" fontWeight="bold" fill="#ffffff">A</text>
        <circle cx="298" cy="86" r="26" fill="#10b981" />
        <text x="298" y="95" textAnchor="middle" fontSize="24" fontWeight="bold" fill="#ffffff">B</text>
        <circle cx="72" cy="212" r="26" fill="#f59e0b" />
        <text x="72" y="221" textAnchor="middle" fontSize="24" fontWeight="bold" fill="#ffffff">C</text>
        <circle cx="318" cy="212" r="26" fill="#ef4444" />
        <text x="318" y="221" textAnchor="middle" fontSize="24" fontWeight="bold" fill="#ffffff">D</text>
      </g>
      {/* ondas de som */}
      <g fill="#a855f7">
        <rect x="150" y="228" width="6" height="18" rx="3" opacity="0.9" />
        <rect x="161" y="220" width="6" height="34" rx="3" opacity="0.7" />
        <rect x="172" y="232" width="6" height="12" rx="3" opacity="0.9" />
        <rect x="212" y="232" width="6" height="12" rx="3" opacity="0.9" />
        <rect x="223" y="220" width="6" height="34" rx="3" opacity="0.7" />
        <rect x="234" y="228" width="6" height="18" rx="3" opacity="0.9" />
      </g>
      {/* linhas de conexão */}
      <g stroke="#a855f7" strokeOpacity="0.45" strokeWidth="1.5" strokeDasharray="4 4">
        <line x1="112" y1="98" x2="158" y2="128" />
        <line x1="278" y1="98" x2="232" y2="128" />
        <line x1="92" y1="200" x2="158" y2="172" />
        <line x1="298" y1="200" x2="232" y2="172" />
      </g>
    </svg>
  );
}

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

function LastUsedBadge() {
  return (
    <span className="rounded-full bg-emerald-400/20 px-2 py-0.5 text-[11px] font-bold text-emerald-300 ring-1 ring-emerald-400/40">
      Último usado
    </span>
  );
}

const PRIVACY_TEXT = `Privacidade — Fallou Chat Voice

Esta é uma versão de demonstração com autenticação local: sua conta (e-mail e senha com hash, nome, faixa etária, interesses, idioma e vibe) fica guardada apenas neste aparelho, no armazenamento local do navegador. Nada é enviado para um servidor de contas, porque não existe um.

As salas usam conexão direta entre os participantes (WebRTC). Áudio, vídeo, chat e presentes trafegam entre os navegadores, sem gravação.

Você pode apagar todos os seus dados a qualquer momento limpando os dados do site no navegador.`;

const TERMS_TEXT = `Termos de Uso — Fallou Chat Voice

1. O app é uma demonstração de salas de voz e vídeo ao vivo. Presentes e moedas são simulados no seu aparelho — não há pagamento real, carteira nem valor monetário.
2. Você é responsável pelo que fala e compartilha nas salas. Respeite os outros participantes.
3. O host pode mutar e expulsar participantes da própria sala.
4. Não há moderação central nem gravação das salas nesta versão.
5. Cada usuário pode criar no máximo 1 sala por vez.
6. Os termos podem mudar nas próximas versões do app.`;

export default function AuthScreen({
  legacyName,
  onAuth,
}: {
  legacyName: string | null;
  onAuth: (profile: Profile) => void;
}) {
  const [step, setStep] = useState<Step>('main');
  const [lastMethod] = useState<AuthProvider | null>(() => getLastMethod());

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState('');

  const [socialProvider, setSocialProvider] = useState<AuthProvider>('google');
  const [pending, setPending] = useState<Pending>(null);

  const [name, setName] = useState(legacyName ?? '');
  const [ageRange, setAgeRange] = useState('');
  const [interests, setInterests] = useState<string[]>([]);
  const [language, setLanguage] = useState<Language>('pt-BR');
  const [vibe, setVibe] = useState('Descontraída');
  const [onboardingError, setOnboardingError] = useState('');

  const [busy, setBusy] = useState(false);

  const loginExisting = (account: { uid: string; profile: Profile; provider: AuthProvider }) => {
    setSession(account.uid);
    setLastMethod(account.provider);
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
    setBusy(true);
    const account = findAccountByEmail(em);
    if (account) {
      const ok = await verifyPassword(account, password);
      setBusy(false);
      if (!ok) {
        setEmailError('Senha incorreta para este e-mail.');
        return;
      }
      loginExisting(account);
      return;
    }
    setPending({ kind: 'email', email: em, password });
    setBusy(false);
    setStep('onboarding');
  };

  const continueWithSocial = (provider: AuthProvider) => {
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
    if (!ageRange) {
      setOnboardingError('Escolha sua faixa etária.');
      return;
    }
    if (interests.length === 0) {
      setOnboardingError('Escolha pelo menos um interesse.');
      return;
    }
    if (!pending) {
      setOnboardingError('Sessão expirada. Volte e tente de novo.');
      return;
    }
    setBusy(true);
    const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    const base = {
      name: nm,
      avatar: avatarInitial(nm),
      color,
      ageRange,
      interests,
      language,
      vibe,
    };
    let account;
    if (pending.kind === 'email') {
      account = await createEmailAccount(pending.email, pending.password, base);
    } else {
      account = createSocialAccount(pending.provider, base);
    }
    setBusy(false);
    loginExisting(account);
  };

  const toggleInterest = (tag: string) => {
    setInterests((cur) => (cur.includes(tag) ? cur.filter((t) => t !== tag) : [...cur, tag]));
  };

  const chip = (selected: boolean) =>
    `rounded-full px-3 py-2 text-sm font-bold ring-1 active:scale-95 ${
      selected ? 'bg-brand text-white ring-brand' : 'bg-panel text-purple-100 ring-white/10'
    }`;

  const goBack = () => {
    setEmailError('');
    setOnboardingError('');
    setStep('main');
  };

  /* ---------- telas de texto: Privacidade / Termos ---------- */
  if (step === 'privacy' || step === 'terms') {
    return (
      <div className="min-h-full bg-ink">
        <div className="mx-auto max-w-md px-5 py-6">
          <button onClick={goBack} className="text-sm font-bold text-purple-200/80 active:scale-95">
            ← Voltar para o acesso
          </button>
          <h1 className="mt-4 text-xl font-bold text-white">
            {step === 'privacy' ? 'Privacidade' : 'Termos de Uso'}
          </h1>
          <p className="mt-4 whitespace-pre-line text-sm leading-relaxed text-purple-100/80">
            {step === 'privacy' ? PRIVACY_TEXT : TERMS_TEXT}
          </p>
          <button
            onClick={goBack}
            className="mt-6 w-full rounded-xl bg-brand py-3 text-sm font-bold text-white active:scale-95"
          >
            Voltar
          </button>
        </div>
      </div>
    );
  }

  /* ---------- formulário de cadastro (primeira vez) ---------- */
  if (step === 'onboarding') {
    return (
      <div className="min-h-full bg-ink">
        <div className="mx-auto max-w-md px-5 py-6">
          <h1 className="text-xl font-bold text-white">Conte um pouco sobre você</h1>
          <p className="mt-1 text-sm text-purple-200/70">
            Usamos esses dados para mostrar as salas certas para você. Você pode mudar depois no perfil.
          </p>

          <label className="mt-5 block text-xs font-bold text-purple-200/70">NOME</label>
          <input
            data-testid="input-name"
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 20))}
            placeholder="Como você quer ser chamado?"
            maxLength={20}
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-white/10 focus:ring-brand"
          />

          <label className="mt-5 block text-xs font-bold text-purple-200/70">FAIXA ETÁRIA</label>
          <div className="mt-2 flex flex-wrap gap-2">
            {AGE_RANGES.map((a) => (
              <button key={a} data-testid={`age-${a}`} onClick={() => setAgeRange(a)} className={chip(ageRange === a)}>
                {a}
              </button>
            ))}
          </div>

          <label className="mt-5 block text-xs font-bold text-purple-200/70">INTERESSES</label>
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

          <label className="mt-5 block text-xs font-bold text-purple-200/70">IDIOMA</label>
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

          <label className="mt-5 block text-xs font-bold text-purple-200/70">VIBE DA SALA QUE VOCÊ PROCURA</label>
          <div className="mt-2 flex flex-wrap gap-2">
            {VIBES.map((v) => (
              <button key={v} data-testid={`vibe-${v}`} onClick={() => setVibe(v)} className={chip(vibe === v)}>
                {v}
              </button>
            ))}
          </div>

          {onboardingError && <p className="mt-4 text-sm text-rose-300">{onboardingError}</p>}
          <button
            data-testid="btn-finish-onboarding"
            onClick={() => void finishOnboarding()}
            disabled={busy}
            className="mt-6 w-full rounded-xl bg-brand py-3.5 text-sm font-bold text-white disabled:opacity-50 active:scale-95"
          >
            {busy ? 'Criando sua conta...' : 'Criar minha conta'}
          </button>
          <button onClick={goBack} className="mt-3 w-full py-2 text-sm font-bold text-purple-200/70 active:scale-95">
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
          <button onClick={goBack} className="text-sm font-bold text-purple-200/80 active:scale-95">
            ← Voltar
          </button>
          <h1 className="mt-4 text-xl font-bold text-white">
            Continuar com {socialProvider === 'google' ? 'Google' : 'Apple'}
          </h1>
          <p className="mt-1 text-sm text-purple-200/70">
            Login local de demonstração: informe seu nome para criar o perfil. O login social real via OAuth ainda
            não está conectado.
          </p>
          <label className="mt-5 block text-xs font-bold text-purple-200/70">NOME</label>
          <input
            data-testid="input-social-name"
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 20))}
            placeholder="Como você quer ser chamado?"
            maxLength={20}
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-white/10 focus:ring-brand"
          />
          <button
            data-testid="btn-social-name-continue"
            onClick={() => {
              if (name.trim().length < 2) return;
              setStep('onboarding');
            }}
            className="mt-5 w-full rounded-xl bg-brand py-3.5 text-sm font-bold text-white active:scale-95"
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
          <button onClick={goBack} className="text-sm font-bold text-purple-200/80 active:scale-95">
            ← Voltar
          </button>
          <h1 className="mt-4 text-xl font-bold text-white">Continuar com e-mail</h1>
          <p className="mt-1 text-sm text-purple-200/70">
            Se o e-mail já tiver conta, validamos a senha. Se não tiver, criamos a conta na hora.
          </p>
          <label className="mt-5 block text-xs font-bold text-purple-200/70">E-MAIL</label>
          <input
            data-testid="input-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="voce@exemplo.com"
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-white/10 focus:ring-brand"
          />
          <label className="mt-4 block text-xs font-bold text-purple-200/70">SENHA</label>
          <input
            data-testid="input-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Mínimo de 6 caracteres"
            className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-white/10 focus:ring-brand"
          />
          {emailError && <p className="mt-3 text-sm text-rose-300">{emailError}</p>}
          <button
            data-testid="btn-email-continue"
            onClick={() => void continueWithEmail()}
            disabled={busy}
            className="mt-5 w-full rounded-xl bg-brand py-3.5 text-sm font-bold text-white disabled:opacity-50 active:scale-95"
          >
            {busy ? 'Verificando...' : 'Continuar'}
          </button>
          <p className="mt-4 text-center text-xs leading-relaxed text-purple-200/50">
            Conta local de demonstração, guardada apenas neste aparelho. A senha é salva como hash, nunca em texto
            claro.
          </p>
        </div>
      </div>
    );
  }

  /* ---------- tela principal de acesso ---------- */
  return (
    <div className="min-h-full bg-ink">
      <div className="mx-auto flex min-h-full max-w-md flex-col">
        <div className="h-[300px] shrink-0">
          <LoginArt />
        </div>
        <div className="flex flex-1 flex-col px-5 pb-6 pt-2">
          <p className="text-center text-lg font-bold text-white">Fallou Chat Voice</p>
          <p className="mt-1 text-center text-sm text-purple-200/70">Salas de voz e vídeo ao vivo</p>

          <div className="mt-6 flex flex-col gap-3">
            <button
              data-testid="btn-google"
              onClick={() => continueWithSocial('google')}
              className="flex items-center justify-center gap-3 rounded-xl bg-white py-3.5 text-sm font-bold text-gray-800 active:scale-[0.98]"
            >
              <GoogleMark />
              Continuar com Google
              {lastMethod === 'google' && <LastUsedBadge />}
            </button>
            <button
              data-testid="btn-apple"
              onClick={() => continueWithSocial('apple')}
              className="flex items-center justify-center gap-3 rounded-xl bg-black py-3.5 text-sm font-bold text-white ring-1 ring-white/25 active:scale-[0.98]"
            >
              <AppleMark />
              Continuar com Apple
              {lastMethod === 'apple' && <LastUsedBadge />}
            </button>
          </div>

          <button
            data-testid="link-email"
            onClick={() => setStep('email')}
            className="mt-5 text-center text-sm font-bold text-purple-200/80 underline underline-offset-4 active:scale-95"
          >
            Continuar com e-mail
            {lastMethod === 'email' && (
              <span className="ml-2 no-underline">
                <LastUsedBadge />
              </span>
            )}
          </button>

          <div className="mt-auto pt-8 text-center text-xs text-purple-200/50">
            <button data-testid="link-privacy" onClick={() => setStep('privacy')} className="font-bold underline underline-offset-4">
              Privacidade
            </button>
            <span className="mx-2">•</span>
            <button data-testid="link-terms" onClick={() => setStep('terms')} className="font-bold underline underline-offset-4">
              Termos
            </button>
            <p className="mt-2">Seus dados ficam neste aparelho.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

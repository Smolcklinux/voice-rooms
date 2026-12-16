import { useRef, useState } from 'react';
import type { Gender } from '../lib/types';
import { GENDER_OPTIONS } from '../lib/types';
import { COUNTRIES } from '../lib/personality';
import {
  avatarImageUrl,
  isCloudinaryConfigured,
  uploadFailureMessage,
  uploadImageDetailed,
} from '../lib/cloudinary';
import type { LegalDoc } from '../lib/legal';
import { Icon } from './icons';

export const RAINBOW = 'linear-gradient(90deg,#ef4444,#f97316,#eab308,#22c55e,#3b82f6,#8b5cf6)';

export function genderStyle(g: Gender, selected: boolean): React.CSSProperties {
  if (!selected) return {};
  if (g === 'masculino') return { background: '#2563eb', color: '#fff' };
  if (g === 'feminino') return { background: '#db2777', color: '#fff' };
  if (g === 'outro') return { background: RAINBOW, color: '#fff', textShadow: '0 1px 3px rgba(0,0,0,.55)', boxShadow: '0 8px 24px rgba(139,92,246,.45)' };
  return { background: 'rgba(255,255,255,.16)', color: '#fff' };
}

export function GenderPicker({ value, onChange, testPrefix, disabled = false }: { value: Gender | ''; onChange: (g: Gender) => void; testPrefix: string; disabled?: boolean }) {
  return (
    <div className="mt-2 grid grid-cols-2 gap-2">
      {GENDER_OPTIONS.map((g) => (
        <button
          key={g.value}
          type="button"
          data-testid={`${testPrefix}-${g.value}`}
          disabled={disabled}
          aria-disabled={disabled}
          onClick={() => { if (!disabled) onChange(g.value); }}
          style={genderStyle(g.value, value === g.value)}
          className={`rounded-2xl px-3 py-3.5 text-sm font-semibold ring-1 transition ${disabled ? 'cursor-not-allowed opacity-70' : 'active:scale-95'} ${value === g.value ? 'ring-white/50' : 'bg-panel text-mist ring-paper/10'}`}
        >
          {g.label}
        </button>
      ))}
    </div>
  );
}

const CODES: Record<string, string> = {
  Brasil: 'BR', Portugal: 'PT', Angola: 'AO', 'Moçambique': 'MZ', Argentina: 'AR', 'Bolívia': 'BO',
  Chile: 'CL', 'Colômbia': 'CO', Equador: 'EC', Espanha: 'ES', 'Estados Unidos': 'US', 'França': 'FR',
  'Itália': 'IT', 'Japão': 'JP', 'México': 'MX', Paraguai: 'PY', Peru: 'PE', 'Reino Unido': 'GB',
  Uruguai: 'UY', Venezuela: 'VE', Alemanha: 'DE', 'Canadá': 'CA', 'Cabo Verde': 'CV',
  'Guiné-Bissau': 'GW', 'São Tomé e Príncipe': 'ST', 'Timor-Leste': 'TL', Outro: '--',
};

/** Bandeira desenhada em CSS (sem emoji): faixas/cores principais de cada país. */
const FLAGS: Record<string, string> = {
  BR: 'linear-gradient(135deg,#009739 55%,#fedD00 55% 72%,#012169 72%)',
  PT: 'linear-gradient(90deg,#046a38 40%,#da291c 40%)',
  AO: 'linear-gradient(180deg,#cc092f 50%,#000 50%)',
  MZ: 'linear-gradient(180deg,#009a44 33%,#000 33% 66%,#ef3340 66%)',
  AR: 'linear-gradient(180deg,#74acdf 33%,#fff 33% 66%,#74acdf 66%)',
  BO: 'linear-gradient(180deg,#d52b1e 33%,#f9e300 33% 66%,#007934 66%)',
  CL: 'linear-gradient(90deg,#0039a6 35%,#fff 35% 65%,#d52b1e 65%)',
  CO: 'linear-gradient(180deg,#fcd116 50%,#003893 50% 75%,#ce1126 75%)',
  EC: 'linear-gradient(180deg,#ffdd00 50%,#034ea2 50% 75%,#ed1c24 75%)',
  ES: 'linear-gradient(180deg,#aa151b 25%,#f1bf00 25% 75%,#aa151b 75%)',
  US: 'repeating-linear-gradient(180deg,#b22234 0 4px,#fff 4px 8px)',
  FR: 'linear-gradient(90deg,#0055a4 33%,#fff 33% 66%,#ef4135 66%)',
  IT: 'linear-gradient(90deg,#009246 33%,#fff 33% 66%,#ce2b37 66%)',
  JP: 'radial-gradient(circle at center,#bc002d 0 32%,#fff 34%)',
  MX: 'linear-gradient(90deg,#006847 33%,#fff 33% 66%,#ce1126 66%)',
  PY: 'linear-gradient(180deg,#d52b1e 33%,#fff 33% 66%,#0038a8 66%)',
  PE: 'linear-gradient(90deg,#d91023 33%,#fff 33% 66%,#d91023 66%)',
  GB: 'linear-gradient(135deg,#012169 45%,#fff 45% 55%,#c8102e 55%)',
  UY: 'repeating-linear-gradient(180deg,#fff 0 5px,#0038a8 5px 9px)',
  VE: 'linear-gradient(180deg,#fcd116 33%,#003893 33% 66%,#ce1126 66%)',
  DE: 'linear-gradient(180deg,#000 33%,#dd0000 33% 66%,#ffce00 66%)',
  CA: 'linear-gradient(90deg,#d80621 25%,#fff 25% 75%,#d80621 75%)',
  CV: 'linear-gradient(180deg,#003893 55%,#fff 55% 65%,#cf2027 65% 75%,#f7d116 75%)',
  GW: 'linear-gradient(90deg,#ce1126 35%,#fcd116 35% 67%,#009e49 67%)',
  ST: 'linear-gradient(180deg,#009739 33%,#fedD00 33% 66%,#009739 66%)',
  TL: 'linear-gradient(90deg,#000 25%,#ffc726 25% 45%,#dc241f 45%)',
};

export function CountryFlag({ country, size = 34 }: { country: string; size?: number }) {
  const code = CODES[country] ?? '--';
  return (
    <span
      aria-label={`Bandeira: ${country}`}
      className="relative inline-flex shrink-0 items-end justify-end overflow-hidden rounded-md ring-1 ring-white/30"
      style={{ width: size, height: Math.round(size * 0.72), background: FLAGS[code] ?? 'linear-gradient(135deg,#334155,#64748b)' }}
    >
      <span className="bg-black/55 px-0.5 text-[11px] font-bold leading-tight text-white">{code}</span>
    </span>
  );
}

export function CountrySelect({ value, onChange, testId }: { value: string; onChange: (c: string) => void; testId: string }) {
  return (
    <div className="mt-1 flex items-center gap-3 rounded-2xl bg-panel px-3 py-2 ring-1 ring-paper/10 focus-within:ring-paper/40">
      <CountryFlag country={value} size={40} />
      <select
        data-testid={testId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-w-0 flex-1 bg-transparent py-2 text-sm font-medium text-paper outline-none [&>option]:bg-panel"
      >
        {COUNTRIES.map((c) => (
          <option key={c} value={c}>{c}</option>
        ))}
      </select>
    </div>
  );
}

export function MusicToggle({ muted, toggle }: { muted: boolean; toggle: () => void }) {
  return (
    <button type="button" onClick={toggle} className="flex items-center gap-1.5 rounded-full bg-panel px-3 py-1.5 text-xs font-medium text-mist ring-1 ring-paper/10 active:scale-95">
      <Icon name={muted ? 'micOff' : 'music'} size={14} />
      {muted ? 'Música desligada' : 'Música calma'}
    </button>
  );
}

/**
 * Foto de perfil do cadastro SEM travar o avanço.
 *
 * Antes, o botão de continuar ficava desabilitado até o upload terminar
 * (rede lenta = cadastro parado esperando a foto). Agora o upload roda
 * em segundo plano: a pessoa avança na hora (prévia local já mostra a
 * foto), e quem conclui o cadastro chama `waitPhoto()` — que normalmente
 * já terminou durante o teste de personalidade — ou usa `pendingPhoto()`
 * para aplicar a foto depois de entrar, sem segurar a entrada.
 * Remover a foto cancela o aproveitamento do upload em andamento.
 */
export function usePhotoUpload(initialUrl?: string) {
  const [photoUrl, setPhotoUrl] = useState<string | undefined>(initialUrl);
  const [photoPreview, setPhotoPreview] = useState('');
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const tokenRef = useRef(0);
  const pendingRef = useRef<Promise<string | undefined> | null>(null);
  const cloudConfigured = isCloudinaryConfigured();

  const pickPhoto = (f: File | null) => {
    if (!f) return;
    const token = ++tokenRef.current;
    setPhotoError('');
    setPhotoPreview((old) => {
      if (old) URL.revokeObjectURL(old);
      return URL.createObjectURL(f);
    });
    setPhotoUploading(true);
    const pending = (async (): Promise<string | undefined> => {
      let result;
      try {
        result = await uploadImageDetailed(f);
      } catch {
        result = { ok: false as const, reason: 'network' as const, detail: undefined };
      } finally {
        if (token === tokenRef.current) setPhotoUploading(false);
      }
      if (token !== tokenRef.current) return undefined; // removida/trocada no meio
      if (!result.ok) {
        setPhotoError(uploadFailureMessage(result.reason));
        setPhotoPreview('');
        return undefined;
      }
      const url = avatarImageUrl(result.url);
      setPhotoUrl(url);
      return url;
    })();
    pendingRef.current = pending;
    void pending.finally(() => {
      if (pendingRef.current === pending) pendingRef.current = null;
    });
  };

  const removePhoto = () => {
    tokenRef.current += 1;
    pendingRef.current = null;
    setPhotoUrl(undefined);
    setPhotoPreview((old) => {
      if (old) URL.revokeObjectURL(old);
      return '';
    });
    setPhotoUploading(false);
    setPhotoError('');
  };

  /** URL final da foto: espera o upload em andamento (se houver). */
  const waitPhoto = async (): Promise<string | undefined> => {
    if (pendingRef.current) return pendingRef.current;
    return photoUrl;
  };

  /** Promise do upload em andamento, ou null se não há (foto tardia). */
  const pendingPhoto = (): Promise<string | undefined> | null => pendingRef.current;

  return {
    photoUrl,
    photoPreview,
    photoUploading,
    photoError,
    cloudConfigured,
    pickPhoto,
    removePhoto,
    waitPhoto,
    pendingPhoto,
  };
}

/**
 * Aceite explícito dos Termos/Privacidade com leitura dos textos sem
 * sair do cadastro. Os documentos (chunk pesado de texto legal) só
 * carregam ao tocar em ler — fora do caminho de quem só marca a caixa.
 * Usado no cadastro por e-mail e no "Complete seu cadastro" (Google),
 * para não sobrar uma tela de aceite separada depois.
 */
export function LegalAcceptance({
  checked,
  onChange,
  testId,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  testId: string;
}) {
  const [doc, setDoc] = useState<LegalDoc | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [docError, setDocError] = useState('');

  const openDoc = async (kind: 'terms' | 'privacy') => {
    setLoadingDoc(true);
    setDocError('');
    try {
      const legal = await import('../lib/legal');
      setDoc(kind === 'terms' ? legal.TERMS_DOC : legal.PRIVACY_DOC);
    } catch {
      setDoc(null);
      setDocError('Não consegui abrir o texto agora. Toque de novo para tentar.');
    } finally {
      setLoadingDoc(false);
    }
  };

  if (doc) {
    return (
      <div className="mt-6 rounded-2xl bg-panel px-4 py-4 ring-1 ring-paper/10">
        <button
          type="button"
          onClick={() => setDoc(null)}
          className="flex items-center gap-1 text-sm font-medium text-faint/80 active:scale-95"
        >
          <Icon name="chevronLeft" size={16} />
          Voltar ao cadastro
        </button>
        <h2 className="mt-3 text-base font-semibold text-paper">{doc.title}</h2>
        <p className="mt-1 text-xs text-faint/60">Última atualização: {doc.updatedAt}</p>
        <p className="mt-3 text-sm leading-relaxed text-mist/90">{doc.intro}</p>
        {doc.sections.map((section) => (
          <section key={section.heading} className="mt-4">
            <h3 className="text-sm font-semibold text-paper">{section.heading}</h3>
            {section.paragraphs.map((paragraph, i) => (
              <p key={i} className="mt-1.5 text-sm leading-relaxed text-mist/80">
                {paragraph}
              </p>
            ))}
          </section>
        ))}
        <button
          type="button"
          onClick={() => setDoc(null)}
          className="mt-6 w-full rounded-xl bg-ink py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95"
        >
          Voltar ao cadastro
        </button>
      </div>
    );
  }

  return (
    <label className="mt-6 flex cursor-pointer items-start gap-3 rounded-xl bg-panel px-4 py-3 ring-1 ring-paper/10">
      <input
        type="checkbox"
        data-testid={testId}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-5 w-5 shrink-0 accent-brand"
      />
      <span className="text-xs leading-relaxed text-mist/80">
        Li e concordo com os{' '}
        <button
          type="button"
          data-testid="link-terms-onboarding"
          onClick={(e) => {
            e.preventDefault();
            void openDoc('terms');
          }}
          className="font-medium text-paper underline underline-offset-4"
        >
          Termos de Uso
        </button>{' '}
        e a{' '}
        <button
          type="button"
          data-testid="link-privacy-onboarding"
          onClick={(e) => {
            e.preventDefault();
            void openDoc('privacy');
          }}
          className="font-medium text-paper underline underline-offset-4"
        >
          Política de Privacidade
        </button>
        . Declaro que tenho 18 anos ou mais. O Fallou Chat Voice é um aplicativo somente para
        maiores de idade.
        {loadingDoc && <span className="mt-1 block font-medium text-paper">Abrindo o texto...</span>}
        {docError && <span className="mt-1 block font-medium text-rose-300">{docError}</span>}
      </span>
    </label>
  );
}

/**
 * Bloco opcional recolhido do cadastro (bio, interesses, país...):
 * o essencial fica na frente e a pessoa entra sem rolar a tela toda;
 * quem quer caprichar no perfil abre e preenche.
 */
export function OptionalSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-6 rounded-2xl bg-panel/60 px-4 py-3 ring-1 ring-paper/10">
      <button
        type="button"
        data-testid="btn-optional-section"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 text-left text-sm font-medium text-paper active:scale-[0.99]"
      >
        {title}
        <span className="text-xs font-medium text-faint/70">{open ? 'Fechar' : 'Abrir'}</span>
      </button>
      {open && <div className="pb-2">{children}</div>}
    </div>
  );
}

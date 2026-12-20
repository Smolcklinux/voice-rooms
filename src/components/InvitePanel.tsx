import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useEffect, useState } from 'react';
import { useToast } from '../lib/useToast';
import type { ToastKind } from '../lib/useToast';
import type { Profile } from '../lib/types';
import {
  INVITE_CHESTS,
  INVITE_CRYSTALS,
  fetchInviteProgress,
  inviteLink,
  loadStarUntil,
  lookupInviter,
  normalizeInviteCode,
  openInviteChest,
  clearPendingInviteCode,
  savePendingInviteCode,
  type InviteProgress,
  type InviterInfo,
} from '../lib/invite';
import { AvatarBadge, Icon } from './icons';
import { copyTextRobust, isFallouAndroid, shareText } from '../lib/nativeShell';
import Pet from './Pet';
import Celebration, { celebration, type CelebrationData } from './Celebration';

/**
 * Selo + medalha Fallou Star (SVG próprio): estrela dourada com fitas,
 * ganha no último baú do Convide e Ganhe, vale 90 dias.
 */
export function FallouStarMedal({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-label="Fallou Star" role="img">
      <defs>
        <linearGradient id="fs-gold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fde68a" />
          <stop offset="0.55" stopColor="#f59e0b" />
          <stop offset="1" stopColor="#b45309" />
        </linearGradient>
        <linearGradient id="fs-ribbon" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8b5cf6" />
          <stop offset="1" stopColor="#7c3aed" />
        </linearGradient>
      </defs>
      <path d="M22 40 L16 60 L26 54 L30 62 L34 44 Z" fill="url(#fs-ribbon)" />
      <path d="M42 40 L48 60 L38 54 L34 62 L30 44 Z" fill="url(#fs-ribbon)" opacity="0.85" />
      <circle cx="32" cy="28" r="21" fill="none" stroke="url(#fs-gold)" strokeWidth="3" />
      <circle cx="32" cy="28" r="17.5" fill="#1e1633" stroke="#fbbf24" strokeWidth="1" opacity="0.95" />
      <path
        d="M32 13 L36.2 23.2 L47 24.4 L38.8 31.6 L41.4 42.2 L32 36.4 L22.6 42.2 L25.2 31.6 L17 24.4 L27.8 23.2 Z"
        fill="url(#fs-gold)"
        stroke="#92400e"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <circle cx="32" cy="28" r="3.2" fill="#fff7ed" opacity="0.9" />
    </svg>
  );
}

/** Medalhinha Fallou Star para listas (Planeta/busca), só enquanto válida. */
export function FallouStarIcon({ until, size = 14 }: { until?: number; size?: number }) {
  if (!until || until <= Date.now()) return null;
  return (
    <span
      className="inline-flex shrink-0"
      title={`Fallou Star até ${new Date(until).toLocaleDateString('pt-BR')}`}
      data-testid="fallou-star-icon"
    >
      <FallouStarMedal size={size} />
    </span>
  );
}

/** Selo Fallou Star junto ao nome (só enquanto válido). */
export function FallouStarBadge({ until }: { until?: number }) {
  const validUntil = until ?? loadStarUntil();
  if (!validUntil || validUntil <= Date.now()) return null;
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-solargold/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300 ring-1 ring-amber-400/50"
      title={`Fallou Star até ${new Date(validUntil).toLocaleDateString('pt-BR')}`}
    >
      <FallouStarMedal size={14} />
      Fallou Star
    </span>
  );
}

function ChestArt({ state }: { state: 'locked' | 'ready' | 'opened' }) {
  const [art, setArt] = useState('');
  useEffect(() => {
    let alive = true;
    void import('../assets/giftSceneArt').then((m) => {
      if (alive) setArt(m.GIFT_SCENE_ART.bauConvide);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  if (!art) return <span className="block h-20 w-20" aria-hidden />;
  return (
    <img
      src={art}
      alt=""
      draggable={false}
      className="h-20 w-20 object-contain"
      style={{
        filter:
          state === 'locked'
            ? 'grayscale(0.85) brightness(0.55)'
            : state === 'opened'
              ? 'brightness(0.8) saturate(0.7)'
              : 'drop-shadow(0 8px 18px rgba(245,158,11,0.45))',
      }}
    />
  );
}

/** Página Convide e Ganhe (aba Eu): link, progresso e os 7 baús. */
export default function InvitePanel({
  profile,
  onClose,
}: {
  profile: Profile;
  onClose: () => void;
}) {
  useBackClose(true, onClose, BACK_PRIORITY.screen, 'convide-e-ganhe');
  const [, showToast] = useToast();
  const [progress, setProgress] = useState<InviteProgress | null>(null);
  const [opening, setOpening] = useState(0);
  const [justOpened, setJustOpened] = useState(0);
  // Feedback fixo na tela (não só toast): copiar, compartilhar e baú
  // sempre deixam uma mensagem visível até a próxima ação.
  const [feedback, setFeedback] = useState('');
  const [party, setParty] = useState<CelebrationData | null>(null);
  const say = (msg: string, kind: ToastKind = 'info') => {
    setFeedback(msg);
    showToast(msg, { kind });
  };

  useEffect(() => {
    let alive = true;
    void fetchInviteProgress(profile.uid).then((p) => {
      if (!alive) return;
      setProgress(p);
      if (p.recoveredChest) {
        const chest = INVITE_CHESTS.find((c) => c.n === p.recoveredChest);
        say(`Baú ${p.recoveredChest} recuperado: ${chest?.rewardLabel ?? 'recompensa'} entrou na sua conta.`, 'success');
        setParty(celebration('crystal', 'Baú recuperado!', chest?.rewardLabel));
      }
    }).catch(() => {
      if (alive) say('Não consegui carregar seu link agora. Feche e abra de novo para tentar.', 'error');
    });
    return () => {
      alive = false;
    };
  }, [profile.uid]);

  const code = progress?.code ?? '';
  const link = code ? inviteLink(code) : '';
  const invited = progress?.invited ?? 0;
  const opened = progress?.openedChests ?? [];

  const copyLink = async () => {
    if (!link) {
      say('Seu link ainda não carregou. Feche e abra de novo para tentar.', 'warning');
      return;
    }
    if (await copyTextRobust(link)) {
      say('Link de convite copiado. Cole onde quiser e mande para os amigos.', 'success');
    } else {
      say('Não consegui copiar automaticamente. Segure o link acima para copiar.', 'warning');
    }
  };

  const shareLink = async () => {
    if (!link) {
      say('Seu link ainda não carregou. Feche e abra de novo para tentar.', 'warning');
      return;
    }
    // Sem o link dentro do texto: o campo url já leva o link (senão ele
    // aparecia duplicado no WhatsApp e afins).
    const text = `${profile.name} está te convidando para participar do Fallou. Entre com o link e ganhe ${INVITE_CRYSTALS.toLocaleString('pt-BR')} cristais.`;
    const outcome = await shareText({ title: 'Convite Fallou', text, url: link });
    if (outcome === 'shared') {
      // No APK a folha do sistema abre e a página não sabe se a
      // pessoa enviou ou cancelou lá dentro — texto honesto.
      say(
        isFallouAndroid()
          ? 'Escolha onde mandar o convite. Quando a pessoa criar a conta pelo link, ela ganha 1.000 cristais e você avança nos baús.'
          : 'Convite compartilhado. Quando a pessoa criar a conta pelo link, ela ganha 1.000 cristais e você avança nos baús.',
        'success',
      );
      return;
    }
    // Cancelar a folha de compartilhar não é erro nem copia nada.
    if (outcome !== 'cancelled') await copyLink();
  };

  const openChest = async (n: number) => {
    if (opening) return;
    setOpening(n);
    const result = await openInviteChest(n, profile.uid).catch(() => ({
      ok: false as const,
      error: 'Não consegui abrir o baú agora. Confira a internet e tente de novo.',
    }));
    setOpening(0);
    if (!result.ok) {
      say(result.error, 'error');
      return;
    }
    setJustOpened(n);
    setProgress((p) =>
      p
        ? {
            ...p,
            openedChests: [...p.openedChests, n],
            starUntil: result.starUntil || p.starUntil,
          }
        : p,
    );
    say(`Baú ${n} aberto: ${result.chest.rewardLabel}. Já entrou na sua conta neste aparelho.`, 'success');
    setParty(celebration(result.chest.crystals ? 'crystal' : 'star', `Baú ${n} aberto!`, result.chest.rewardLabel));
    window.setTimeout(() => setJustOpened(0), 2600);
  };

  const readyChest = INVITE_CHESTS.find((c) => invited >= c.goal && !opened.includes(c.n));
  const nextChest = INVITE_CHESTS.find((c) => invited < c.goal && !opened.includes(c.n));

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink pb-24">
      <header className="sticky top-0 z-10 border-b border-paper/10 bg-ink">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Voltar"
            data-testid="invite-back"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <h2 className="text-lg font-semibold text-paper">Convide e Ganhe</h2>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-5">
        {/* banner com o pet */}
        <div className="fallou-featured relative overflow-hidden rounded-[24px] p-5 ring-1 ring-brand/25">
          <div className="flex items-center gap-4">
            <Pet size={84} fullBody />
            <div className="min-w-0 flex-1">
              <p className="text-xl font-bold leading-tight text-paper">
                Convide amigos e ganhe recompensas
              </p>
              <p className="mt-1 text-sm leading-snug text-faint">
                Quem criar a conta pelo seu link ganha{' '}
                <span className="font-black text-amber-300">
                  {INVITE_CRYSTALS.toLocaleString('pt-BR')} cristais
                </span>{' '}
                e você avança nos baús.
              </p>
            </div>
          </div>
          <div className="mt-4 rounded-2xl bg-inkdeep/70 p-3 ring-1 ring-paper/10">
            <p className="text-[11px] font-medium text-faint">
              Seu código: <span className="text-paper">{code || '...'}</span>
            </p>
            <p className="mt-1 break-all text-sm font-medium text-voicecyan">{link || 'Gerando seu link...'}</p>
          </div>
          <div className="mt-3 flex gap-2">
            <button
              onClick={() => void shareLink()}
              data-testid="invite-share"
              className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-brand py-3 text-sm font-semibold text-white active:scale-95"
            >
              <Icon name="share" size={17} />
              Compartilhar
            </button>
            <button
              onClick={() => void copyLink()}
              data-testid="invite-copy"
              className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-paper/10 py-3 text-sm font-semibold text-paper ring-1 ring-paper/20 active:scale-95"
            >
              <Icon name="copy" size={17} />
              Copiar link
            </button>
          </div>
          {!progress?.fromServer && progress && (
            <p className="mt-3 text-xs leading-snug text-amber-300/90">
              Não consegui confirmar seu código no servidor agora. Este link de reserva
              pode NÃO contar quando o servidor gerar seu código oficial — confira a
              internet, feche e abra esta tela, e só compartilhe quando o aviso sumir.
            </p>
          )}
        </div>

        {/* progresso */}
        <div className="tab-card mt-4 rounded-3xl p-4">
          <div className="flex items-center justify-between">
            <p className="font-bold text-paper">
              {invited.toLocaleString('pt-BR')} amigo{invited === 1 ? '' : 's'} entraram pelo seu link
            </p>
            <FallouStarBadge until={progress?.starUntil} />
          </div>
          {readyChest && (
            <p className="mt-2 text-sm font-semibold text-amber-300" role="status">
              Baú {readyChest.n} pronto para abrir abaixo — ele já está esperando você.
            </p>
          )}
          {nextChest ? (
            <>
              <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-inkdeep/70">
                <div
                  className="h-full rounded-full bg-solargold transition-[background-color,border-color,color,opacity,transform]"
                  style={{ width: `${Math.min(100, (invited / nextChest.goal) * 100)}%` }}
                />
              </div>
              <p className="mt-2 text-sm text-faint">
                Faltam {(nextChest.goal - invited).toLocaleString('pt-BR')} para o baú {nextChest.n}:{' '}
                {nextChest.rewardLabel}.
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm text-faint">Você completou a escada de convites.</p>
          )}
        </div>

        {/* os 7 baús */}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {INVITE_CHESTS.map((chest) => {
            const isOpened = opened.includes(chest.n);
            const ready = !isOpened && invited >= chest.goal;
            const state = isOpened ? 'opened' : ready ? 'ready' : 'locked';
            return (
              <div
                key={chest.n}
                className={`relative flex flex-col items-center rounded-3xl p-4 text-center ring-1 ${
                  ready
                    ? 'invite-chest-ready bg-brand/15 ring-amber-400/60'
                    : 'tab-card ring-paper/10'
                } ${justOpened === chest.n ? 'invite-chest-opening' : ''}`}
              >
                <ChestArt state={state} />
                <p className="mt-2 text-sm font-semibold text-paper">Baú {chest.n}</p>
                <p className="text-xs font-medium text-faint">
                  {chest.goal} convidados
                </p>
                <p className="mt-1 min-h-8 text-xs leading-tight text-mist">{chest.rewardLabel}</p>
                {isOpened ? (
                  <span className="mt-2 rounded-full bg-emerald-500/20 px-3 py-1 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-400/40">
                    Aberto
                  </span>
                ) : ready ? (
                  <button
                    onClick={() => void openChest(chest.n)}
                    disabled={opening === chest.n}
                    data-testid={`invite-open-chest-${chest.n}`}
                    className="mt-2 min-h-11 rounded-full bg-solargold px-5 py-1.5 text-xs font-semibold text-amber-950 active:scale-95 disabled:opacity-60"
                  >
                    {opening === chest.n ? 'Abrindo...' : 'Abrir baú'}
                  </button>
                ) : (
                  <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-paper/10 px-3 py-1 text-xs font-medium text-faint">
                    <Icon name="lock" size={12} />
                    {invited}/{chest.goal}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <p className="mt-4 text-xs leading-relaxed text-faint/80">
          Só conta quem criar uma conta nova pelo seu link. Convite para si mesmo e
          contas que já existiam não contam. O selo e a medalha Fallou Star valem por
          90 dias a partir da abertura do último baú.
        </p>
        <p className="mt-2 text-xs leading-relaxed text-amber-300/90">
          Abra os baús no aparelho que você usa: a recompensa entra na carteira deste
          aparelho. Se o app fechar bem na hora de abrir, ela entra sozinha quando você
          voltar a esta tela neste mesmo aparelho; trocando de celular no meio do caminho,
          o baú já aberto não credita de novo no aparelho novo.
        </p>
        {feedback && (
          <p
            role="status"
            className="mt-4 rounded-2xl bg-emerald-500/15 px-4 py-3 text-sm font-medium leading-relaxed text-emerald-200 ring-1 ring-emerald-400/40"
          >
            {feedback}
          </p>
        )}
      </main>
      <Celebration data={party} onDone={() => setParty(null)} />
    </div>
  );
}

/**
 * Tela de quem abre o link de convite. Só promete os 1.000 cristais
 * quando o código tem formato válido E quem convidou foi confirmado;
 * formato inválido não é salvo nem prometido, e sem confirmação o
 * texto é honesto (o crédito só entra se o código valer no cadastro).
 */
export function InviteLanding({
  code,
  onCreateAccount,
  onSkip,
}: {
  code: string;
  onCreateAccount: () => void;
  onSkip: () => void;
}) {
  const cleanCode = normalizeInviteCode(code);
  const formatOk = cleanCode.length > 0;
  const [inviter, setInviter] = useState<InviterInfo | null>(null);
  const [lookupDone, setLookupDone] = useState(!formatOk);
  useEffect(() => {
    if (!formatOk) return;
    let alive = true;
    void lookupInviter(cleanCode)
      .then((info) => {
        if (!alive) return;
        setInviter(info);
        setLookupDone(true);
      })
      .catch(() => {
        if (alive) setLookupDone(true);
      });
    return () => {
      alive = false;
    };
  }, [cleanCode, formatOk]);

  const confirmed = formatOk && inviter !== null;
  const name = inviter?.name ?? 'Um amigo';
  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-ink px-6 py-10 text-center">
      <div className="fallou-featured w-full max-w-md overflow-hidden rounded-3xl p-6 ring-1 ring-brand/30">
        <p className="text-sm font-semibold text-voicecyan">Fallou Chat Voice</p>
        <div className="mt-4 flex items-end justify-center gap-3">
          <Pet size={120} fullBody petId={inviter?.petId ?? 'carismatico'} />
          {inviter?.avatarUrl && (
            <AvatarBadge name={name} color="#7c3aed" size={64} fontSize={26} imageUrl={inviter.avatarUrl} />
          )}
        </div>
        <h1 className="mt-4 text-2xl font-bold leading-tight text-paper">
          {confirmed
            ? `${name} está te convidando para participar do Fallou`
            : 'Você foi convidado para participar do Fallou'}
        </h1>
        <p className="mt-2 text-base leading-snug text-faint" role="status">
          {!formatOk ? (
            'Este link de convite parece incompleto ou inválido, então ele não garante cristais. Você ainda pode criar sua conta e entrar normalmente.'
          ) : !lookupDone ? (
            'Conferindo seu convite...'
          ) : confirmed ? (
            <>
              Entre com o link e ganhe{' '}
              <span className="font-black text-amber-300">
                {INVITE_CRYSTALS.toLocaleString('pt-BR')} cristais
              </span>{' '}
              ao criar sua conta.
            </>
          ) : (
            <>
              Não consegui confirmar este convite agora. Você pode criar a conta mesmo
              assim: os {INVITE_CRYSTALS.toLocaleString('pt-BR')} cristais só entram se o
              código for válido na hora do cadastro.
            </>
          )}
        </p>
        <button
          onClick={() => {
            if (formatOk) savePendingInviteCode(cleanCode);
            onCreateAccount();
          }}
          data-testid="invite-create-account"
          className="mt-6 min-h-11 w-full rounded-2xl bg-brand py-4 text-base font-semibold text-white active:scale-95"
        >
          {confirmed ? 'Criar conta e ganhar' : 'Criar conta'}
        </button>
        <button
          onClick={() => { clearPendingInviteCode(); onSkip(); }}
          className="mt-3 min-h-11 w-full rounded-2xl bg-paper/10 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95"
        >
          Já tenho conta
        </button>
      </div>
    </div>
  );
}

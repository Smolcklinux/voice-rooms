import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useRef, useState } from 'react';
import { useToast } from '../lib/useToast';
import type { Profile } from '../lib/types';
import {
  HEARTS_CYCLE_DAYS,
  HEARTS_GOAL,
  addCrystals,
  addHearts,
  addGold,
  claimTask,
  loadDayProgress,
  loadWallet,
  saveWallet,
  type DayProgress,
} from '../lib/social';
import { Icon } from './icons';
import {
  TASK_CYCLE_CRYSTALS,
  TASK_GOLD,
  cappedGoldReward,
  crystalsSpentTodayCount,
  goldEarnRemaining,
  markTaskCycleCrystalPending,
} from '../lib/economy';
import Celebration, { celebration, type CelebrationData } from './Celebration';
import CurrencyIcon from './CurrencyIcon';
import { claimGoldOnServer, claimXpOnServer, creditProvenSource } from '../lib/walletServer';

interface TaskDef {
  id: string;
  title: string;
  desc: string;
  goal: number;
  get: (p: DayProgress) => number;
  format: (v: number, goal: number) => string;
  hearts: number;
  xp: number;
  /** Rótulo do botão que leva ao lugar da tarefa (quando há destino). */
  goLabel: string;
}

const TASKS: TaskDef[] = [
  {
    id: 'friends',
    title: 'Interação com amigos',
    desc: 'Envie 5 mensagens aos amigos um ao outro',
    goal: 5,
    get: (p) => p.messagesSent,
    format: (v, g) => `${Math.min(v, g)}/${g}`,
    hearts: 10,
    xp: 20,
    goLabel: 'Ir conversar',
  },
  {
    id: 'party',
    title: 'Participar da festa',
    desc: 'Pegue o microfone na sala da festa e fale por mais de 1 minuto',
    goal: 60,
    get: (p) => p.stageSeconds,
    format: (v, g) => `${Math.min(v, g)}s/${g}s`,
    hearts: 15,
    xp: 30,
    goLabel: 'Ir para a sala',
  },
  {
    id: 'ludo',
    title: 'Tempo de jogo',
    desc: 'Participe de 1 jogo e ganhe a partida.',
    goal: 1,
    get: (p) => p.ludoGames,
    format: (v, g) => `${Math.min(v, g)}/${g}`,
    hearts: 10,
    xp: 20,
    goLabel: 'Ir jogar',
  },
];

/** Tarefas bônus do Upgrade Tips (exp extra, com limite por dia). */
const BONUS: TaskDef[] = [
  {
    id: 'tip-open',
    title: 'Abrir o app',
    desc: 'Abra o app 1 vez hoje',
    goal: 1,
    get: (p) => Math.min(p.appOpens, 1),
    format: (v, g) => `${v}/${g}`,
    hearts: 0,
    xp: 5,
    goLabel: 'Ir para a sala',
  },
  {
    id: 'tip-live',
    title: 'Assistir transmissão ao vivo',
    desc: 'Fique 5 minutos numa sala ao vivo',
    goal: 300,
    get: (p) => p.liveSeconds,
    format: (v, g) => `${Math.floor(Math.min(v, g) / 60)} min / ${Math.floor(g / 60)} min`,
    hearts: 0,
    xp: 10,
    goLabel: 'Ir para a sala',
  },
  {
    id: 'tip-spend',
    title: 'Gastar cristais',
    desc: 'Gaste 500 cristais hoje com presentes ou na loja e ganhe 50 XP (1 XP a cada 10 cristais). É bônus opcional: só resgata ao completar os 500.',
    goal: 500,
    // Gasto real de hoje (presente, loja, troca) vem do extrato.
    get: (p) => Math.max(p.crystalsSpentToday, crystalsSpentTodayCount()),
    format: (v, g) => `${Math.min(v, g)}/${g} cristais`,
    hearts: 0,
    xp: 50,
    goLabel: 'Ir presentear',
  },
];

/**
 * Tarefas diárias + Upgrade Tips (Parte 3).
 * Progresso real medido no app (mensagens, tempo no palco, partidas de
 * Ludo, tempo ao vivo, cristais gastos). Recompensas em corações: a meta
 * é 60 corações em 3 dias — ao completar, o ciclo concede 1 vale de
 * Match de Voz e 50 cristais. Reinicia à meia-noite.
 */
export default function TasksPanel({
  profile,
  onAwardXp,
  onClose,
  onGo,
}: {
  profile: Profile;
  onAwardXp: (n: number) => number | null;
  onClose: () => void;
  /** Leva ao lugar onde a tarefa se faz; sem destino, o botão some. */
  onGo?: (taskId: string) => void;
}) {
  useBackClose(true, onClose, BACK_PRIORITY.screen, 'tarefas');
  const [progress, setProgress] = useState<DayProgress>(() => loadDayProgress());
  const [toast, showToast] = useToast();
  const [party, setParty] = useState<CelebrationData | null>(null);
  const claimingRef = useRef<Set<string>>(new Set());


  const claim = async (t: TaskDef) => {
    if (claimingRef.current.has(t.id)) return;
    // Progresso fresco, não o da tela: conclusão real de hoje é a
    // prova do gold_claim (sem ela o servidor nem é chamado).
    const fresh = loadDayProgress();
    const value = t.get(fresh);
    const done = value >= t.goal;
    if (!done || fresh.claimed[t.id]) {
      setProgress(fresh);
      if (!done) showToast('Tarefa ainda não concluída — complete a meta de hoje para resgatar.');
      return;
    }
    claimingRef.current.add(t.id);
    try {
    // XP provado no servidor (065): fonte conhecida resgata por
    // xp_claim ANTES de marcar a tarefa — falha não resgata nada e a
    // pessoa tenta de novo. Sem a RPC (servidor de hoje) ou fonte sem
    // prova no servidor (ludo), XP local de sempre. granted 0 é
    // honesto: sem prova hoje/já resgatado, sem XP inventado na tela.
    let xpGranted = t.xp;
    let xpNote = '';
    if (t.xp > 0) {
      const xpClaim = await claimXpOnServer(profile.uid, t.id);
      if (xpClaim.status === 'failed') { showToast(xpClaim.message); return; }
      if (xpClaim.status === 'server') {
        xpGranted = xpClaim.granted;
        if (xpGranted === 0) {
          xpNote = xpClaim.duplicate
            ? ' (XP de hoje já tinha sido resgatado no servidor)'
            : ' (XP aguardando prova no servidor — nada inventado)';
        }
      }
    }
    const goldWanted = TASK_GOLD[t.id] ?? 0;
    // Ouro da tarefa no servidor (055): valor, uma vez por dia e
    // teto de 300 moram lá. Falha de rede não resgata local.
    let serverGold: number | null = null;
    if (goldWanted > 0) {
      const server = await claimGoldOnServer(profile.uid, 'task', t.id, `Tarefa: ${t.title}`, {
        kind: 'task',
        taskId: t.id,
        progress: value,
        goal: t.goal,
        date: fresh.date,
      });
      if (server.status === 'failed') { showToast(server.message); return; }
      if (server.status === 'server') {
        if (server.proof.status === 'capped') {
          // Teto de 300 cheio (072): tarefa NAO e consumida por 0 —
          // fica resgatavel amanha, sem marcar nada hoje.
          showToast('Teto de 300 ouros de hoje já atingido — a tarefa fica guardada para amanhã, sem perder o resgate.');
          return;
        }
        serverGold = server.proof.credited;
      }
    }
    if (!claimTask(t.id)) { showToast('Ainda não dá para resgatar: confira o progresso da tarefa.'); return; }
    let next = loadDayProgress();
    const goldReward = serverGold ?? cappedGoldReward(goldWanted);
    if (serverGold === null && goldReward > 0) addGold(goldReward, `Tarefa: ${t.title}`);
    const crystalsBeforeHearts = loadWallet().crystals;
    const rewardsBefore = next.rewardsGranted;
    if (t.hearts > 0) next = addHearts(t.hearts);
    // Ciclo completo: addHearts credita +50 só no aparelho. Em modo
    // servidor isso é cristal fantasma (some na sincronização, A4):
    // desfaz o crédito local e tenta a fonte provada; sem confirmação
    // fica pendente guardado, sem aparecer no saldo.
    let cycleCrystalNote = '';
    if (!rewardsBefore && next.rewardsGranted) {
      const after = loadWallet();
      const phantom = Math.min(
        TASK_CYCLE_CRYSTALS,
        Math.max(0, after.crystals - crystalsBeforeHearts),
      );
      if (phantom > 0) saveWallet({ ...after, crystals: after.crystals - phantom });
      const credit = await creditProvenSource(profile.uid, 'task_cycle', next.cycleStart);
      if (credit.status === 'server' && credit.credited > 0) {
        cycleCrystalNote = `+${credit.credited} cristais do ciclo na carteira.`;
      } else if (credit.status === 'local') {
        addCrystals(TASK_CYCLE_CRYSTALS, 'Ciclo de tarefas completo');
        cycleCrystalNote = `+${TASK_CYCLE_CRYSTALS} cristais do ciclo.`;
      } else {
        markTaskCycleCrystalPending(profile.uid, next.cycleStart);
        cycleCrystalNote =
          'Os 50 cristais do ciclo ficaram guardados para confirmar no servidor — nada fantasma no saldo.';
      }
    }
    const leveledUpTo = xpGranted > 0 ? onAwardXp(xpGranted) : null;
    setProgress(next);
    const parts = [
      goldReward > 0 ? `+${goldReward} ouros` : '',
      t.hearts > 0 ? `+${t.hearts} corações` : '',
      xpGranted > 0 ? `+${xpGranted} XP` : '',
    ].filter(Boolean);
    // Teto de ouros cortou a recompensa: avisa em vez de fingir o valor cheio.
    const capNote =
      goldWanted > goldReward
        ? ` (ouro cortado pelo teto diário de 300 — entrou ${goldReward} de ${goldWanted})`
        : '';
    showToast(`${parts.length > 0 ? parts.join(' e ') : 'Tarefa resgatada'}${capNote}${xpNote}${cycleCrystalNote ? ` ${cycleCrystalNote}` : ''}`);
    const cycleDone = !fresh.rewardsGranted && next.rewardsGranted;
    // Subiu de nível: o App já celebra (estrela) — não empilha outra.
    if (leveledUpTo) return;
    setParty(
      celebration(
        cycleDone ? 'crystal' : goldReward > 0 ? 'gold' : 'heart',
        cycleDone ? 'Ciclo completo!' : 'Tarefa resgatada!',
        cycleDone
          ? `Você ganhou 1 vale de Match de Voz. ${cycleCrystalNote}`
          : `${t.title}: ${parts.join(', ')}.${capNote}`,
      ),
    );
    } finally {
      claimingRef.current.delete(t.id);
    }
  };

  const remaining = Math.max(0, HEARTS_GOAL - progress.hearts);
  const cycleDay =
    Math.floor(
      (Date.parse(progress.date) - Date.parse(progress.cycleStart)) / 86400000,
    ) + 1;

  const renderTask = (t: TaskDef) => {
    const value = t.get(progress);
    const done = value >= t.goal;
    const claimed = !!progress.claimed[t.id];
    const pct = Math.min(100, Math.round((value / t.goal) * 100));
    return (
      <div key={t.id} className="rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-medium text-paper">
              {t.title}{' '}
              <span className="text-sm font-normal text-faint">{t.format(value, t.goal)}</span>
            </p>
            <p className="mt-1 text-sm leading-relaxed text-faint/80">{t.desc}</p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-paper/10">
              <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-2">
            {t.hearts > 0 && (
              <span className="flex items-center gap-1 text-sm font-medium text-paper">
                <Icon name="heart" size={16} />
                ×{t.hearts}
              </span>
            )}
            {(TASK_GOLD[t.id] ?? 0) > 0 && (
              <span className="flex items-center gap-1 text-xs font-semibold text-solargoldsoft">
                <CurrencyIcon kind="gold" size={14} />+{TASK_GOLD[t.id]} ouros
              </span>
            )}
            <span className="text-xs font-medium text-faint">+{t.xp} XP</span>
            {(claimed || done || onGo) && (
              <button
                onClick={() => {
                  if (claimed) return;
                  if (done) void claim(t);
                  else onGo?.(t.id);
                }}
                disabled={claimed}
                data-testid={`task-claim-${t.id}`}
                className={`min-h-11 rounded-full px-4 py-2 text-sm font-medium active:scale-95 ${
                  claimed
                    ? 'bg-paper/10 text-faint/60'
                    : done
                      ? 'bg-brand text-paper'
                      : 'bg-paper/10 text-paper ring-1 ring-paper/20'
                }`}
              >
                {claimed ? 'Resgatado' : done ? 'Resgatar' : t.goLabel}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink pb-24">
      <header className="sticky top-0 z-10 border-b border-paper/10 bg-ink">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Voltar"
            data-testid="tasks-back"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <h1 className="min-w-0 flex-1 text-lg font-semibold text-paper">Tarefas diárias</h1>
          <span className="rounded-full bg-paper/10 px-3 py-1 text-xs font-medium text-mist ring-1 ring-paper/20">
            Dia {cycleDay} de {HEARTS_CYCLE_DAYS}
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-4 px-4 pt-4">
        {/* meta de corações */}
        <div className="rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
          <p className="flex items-center gap-2 text-base font-semibold text-paper">
            <Icon name="heart" size={20} />
            Ainda precisa: ×{remaining} corações
          </p>
          <p className="mt-1 text-sm text-faint/70">
            Precisa ser concluída em {HEARTS_CYCLE_DAYS} dias — faltam {HEARTS_CYCLE_DAYS - cycleDay + 1} dia(s)
            neste ciclo.
          </p>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-paper/10">
            <div
              className="h-full rounded-full bg-paper/70"
              style={{ width: `${Math.min(100, Math.round((progress.hearts / HEARTS_GOAL) * 100))}%` }}
            />
          </div>
          <p className="mt-2 text-xs text-faint/70">
            {progress.hearts} / {HEARTS_GOAL} corações
            {progress.rewardsGranted
              ? ' — ciclo completo! Prêmio: 1 vale de Match de Voz e 50 cristais do ciclo.'
              : ''}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {['Match de Voz ×1', '50 cristais'].map((r) => (
              <span
                key={r}
                className="rounded-full bg-paper/10 px-3 py-1.5 text-xs font-medium text-mist ring-1 ring-paper/20"
              >
                {r}
              </span>
            ))}
          </div>
        </div>

        <p className="text-sm text-faint/70">
          Tarefas pagam ouros para a loja do pet e renovação de moldura.
          Hoje ainda dá para ganhar {goldEarnRemaining().toLocaleString('pt-BR')} ouros (limite diário de ganhos).
        </p>
        <h2 className="pt-2 text-base font-semibold text-paper">Tarefas de hoje</h2>
        {TASKS.map(renderTask)}

        <h2 className="pt-2 text-base font-semibold text-paper">Upgrade Tips — tarefas bônus</h2>
        <p className="text-sm leading-relaxed text-faint/70">
          Exp extra todos os dias: as três tarefas bônus somam{' '}
          {BONUS.reduce((sum, t) => sum + t.xp, 0)} XP por dia, e tudo reinicia à meia-noite.
        </p>
        {BONUS.map(renderTask)}
      </main>

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-semibold text-ink shadow-xl">
          {toast}
        </div>
      )}
      <Celebration data={party} onDone={() => setParty(null)} />
    </div>
  );
}

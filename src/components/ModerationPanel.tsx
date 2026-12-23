import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useEffect, useState } from 'react';
import { useToast } from '../lib/useToast';
import type { Profile } from '../lib/types';
import {
  REPORT_REASONS,
  decideReport,
  listReportsFromCloud,
  loadReportsLocal,
  mergeReportsWithoutDecided,
  type Report,
  type ReportStatus,
} from '../lib/reports';
import { blockUser } from '../lib/social';
import { isAppOwner } from '../lib/staff';
import { adminPanelAccess, resolveAdminPanelAccess, useAdminPanelAccess } from '../lib/admin';
import { AvatarBadge, Icon } from './icons';

const STATUS_LABEL: Record<ReportStatus, string> = {
  pendente: 'Pendente',
  analisada: 'Analisada',
  dispensada: 'Dispensada',
};

type Filter = 'todas' | ReportStatus;

/**
 * Moderação (item 6 — resto).
 *
 * Lista as denúncias enviadas pelos usuários: as da nuvem (tabela
 * `reports`) mescladas com as guardadas neste aparelho. Decidir
 * (dispensar/punir) é só do painel completo (UID 1–3); staff
 * 4–50 vê a fila em leitura, sem decidir — o painel limitado dela
 * é só remoção de foto e de Momentos.
 * Decisão pelo MESMO caminho do painel /pn (decideReport ->
 * admin_decide_report quando presente, ponte 091; fallback antigo
 * sem ela), sempre com motivo obrigatório: o Eu não troca só o
 * status furando motivo/Registro. "Punir" é ban de verdade com
 * prazo escolhido na tela (nunca ban silencioso); o bloqueio local
 * nas suas listas continua, depois da punição confirmada.
 */
export default function ModerationPanel({ me, onClose }: { me: Profile; onClose: () => void }) {
  useBackClose(true, onClose, BACK_PRIORITY.screen, 'moderacao');
  // Painel retirado (migração 024): moderação de denúncias também para.
  const panelAccess = useAdminPanelAccess(me.uid);
  // Nada carrega antes de confirmar staff: usuário comum (ou painel
  // retirado) nem busca a fila na nuvem, nem vê a cópia local.
  const [reports, setReports] = useState<Report[]>([]);
  const [cloudOk, setCloudOk] = useState<boolean | null>(null);
  const [filter, setFilter] = useState<Filter>('pendente');
  const [confirmBlockId, setConfirmBlockId] = useState<string | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [banDays, setBanDays] = useState<number | undefined>(7);
  const [actingId, setActingId] = useState<string | null>(null);
  const [, showToast] = useToast();

  useEffect(() => {
    if (!panelAccess.access) return;
    setReports(mergeReportsWithoutDecided(loadReportsLocal(), null));
    void listReportsFromCloud().then((cloud) => {
      setCloudOk(cloud !== null);
      if (!cloud) return;
      setReports(mergeReportsWithoutDecided(loadReportsLocal(), cloud));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelAccess.access]);


  const refreshLocal = (decidedId?: string) => {
    setReports((cur) => mergeReportsWithoutDecided(
      loadReportsLocal(),
      cur.filter((r) => r.id !== decidedId),
    ));
  };

  const canDecide = panelAccess.access === 'full';
  // Mesma hierarquia do painel: contra UID 1–3 só o UID 1 decide;
  // ninguém decide denúncia contra si mesmo.
  const canDecideReport = (r: Report): boolean =>
    canDecide && r.targetUid !== me.uid
    && (me.uid === '1' || Number(r.targetUid) > 3);

  const decide = async (r: Report, decision: 'punish' | 'dismiss') => {
    // Denúncia contra o UID 1 nunca pune (imunidade); só dispensar,
    // e só pelo próprio UID 1 — mas ninguém decide a própria, então
    // na prática ela fica para o painel conferir.
    if (decision === 'punish' && isAppOwner(r.targetUid)) {
      showToast('O dono do app não pode ser punido.', { kind: 'warning' });
      return;
    }
    if (!canDecide || (await resolveAdminPanelAccess(me.uid)) !== 'full') {
      showToast('Só o painel completo (UID 1, 2 ou 3) decide denúncias. Nada foi feito.', { kind: 'error' });
      return;
    }
    const reason = decisionReason.trim();
    if (!reason) {
      showToast('Digite o motivo da decisão — ele é obrigatório. Nada foi decidido.', { kind: 'error' });
      return;
    }
    setActingId(r.id);
    // Servidor primeiro (admin_decide_report na 091; fallback antigo
    // sem ela): sem decisão gravada, não bloqueia nem comemora.
    const result = await decideReport({
      report: r,
      decision,
      reason,
      banDays: decision === 'punish' ? banDays : undefined,
      byUid: me.uid,
    });
    if (!result.ok) {
      setActingId(null);
      setConfirmBlockId(null);
      showToast(result.error, { kind: 'error' });
      return;
    }
    if (decision === 'punish') {
      await blockUser({ uid: r.targetUid, name: r.targetName, color: '#7C5CFF' }, me.uid);
    }
    setActingId(null);
    setConfirmBlockId(null);
    setDecisionReason('');
    refreshLocal(r.id);
    showToast(
      decision === 'punish'
        ? `${r.targetName} foi ${banDays ? `suspenso por ${banDays} dias` : 'banido permanentemente'}${result.fallback ? ' pelo caminho antigo; o Registro aguardando a ponte 091' : ' e a decisão está no Registro'}.${result.warning ? ` ${result.warning}` : ''}`
        : `Denúncia dispensada${result.fallback ? ' pelo caminho antigo; o motivo e o Registro aguardando a ponte 091' : ' com motivo, no Registro'}`,
      { kind: 'success' },
    );
  };

  const pendingCount = reports.filter((r) => r.status === 'pendente').length;
  const visible = reports.filter((r) => filter === 'todas' || r.status === filter);

  if (panelAccess.checking || !panelAccess.access) {
    return (
      <div className="fixed inset-0 z-50 overflow-y-auto bg-ink pb-24">
        <main className="mx-auto max-w-3xl px-4 pt-16 text-center">
          <p className="text-base font-semibold text-paper">
            {panelAccess.checking
              ? 'Conferindo seu acesso...'
              : adminPanelAccess(me.uid)
                ? 'Acesso ao painel retirado'
                : 'Moderação é só para oficiais e staff'}
          </p>
          <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-faint/70">
            {panelAccess.checking
              ? 'Um instante.'
              : adminPanelAccess(me.uid)
                ? 'Seu acesso às ferramentas de moderação foi retirado. Sua conta, seu UID e sua TAG continuam os mesmos.'
                : 'Esta área é só para contas oficiais e staff do Fallou.'}
          </p>
          <button
            onClick={onClose}
            className="mt-6 rounded-xl bg-paper/10 px-6 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95"
          >
            Voltar
          </button>
        </main>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink pb-24">
      <header className="sticky top-0 z-10 border-b border-paper/10 bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Voltar"
            data-testid="moderation-back"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-lg font-semibold text-paper">
            Moderação · {pendingCount} {pendingCount === 1 ? 'pendente' : 'pendentes'}
          </h1>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-2">
        <p className="py-3 text-sm leading-relaxed text-faint/70">
          {canDecide
            ? 'Denúncias enviadas pelos usuários. Dispensar arquiva sem punição; punir suspende/bane a conta denunciada pelo prazo escolhido (e bloqueia nas suas listas). Motivo da decisão é obrigatório e vai para o Registro.'
            : 'Denúncias enviadas pelos usuários, em leitura. Decidir (dispensar ou punir) é só do painel completo (UID 1, 2 ou 3); seu painel (UID 4–50) é só remoção de foto e de Momentos.'}
        </p>
        {cloudOk === false && (
          <p className="mb-3 rounded-xl bg-panel px-4 py-3 text-sm leading-relaxed text-faint/80 ring-1 ring-paper/10">
            Sem conexão com o banco — mostrando só as denúncias guardadas neste aparelho. Para ver
            as denúncias de todos os usuários, rode a migração 004_reports.sql no SQL Editor do
            Supabase.
          </p>
        )}

        {canDecide && (
          <div className="mb-3 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
            <label className="text-sm font-medium text-paper" htmlFor="moderation-reason">
              Motivo da decisão (obrigatório)
            </label>
            <textarea
              id="moderation-reason"
              value={decisionReason}
              onChange={(e) => setDecisionReason(e.target.value.slice(0, 500))}
              rows={2}
              placeholder="Ex.: Ofensas repetidas em sala, prova conferida."
              data-testid="moderation-reason"
              className="mt-2 w-full rounded-xl bg-ink px-3 py-2 text-sm text-paper ring-1 ring-paper/20 placeholder:text-faint/50"
            />
            <p className="mt-3 text-sm font-medium text-paper">Se punir, por quanto tempo?</p>
            <div className="mt-2 flex flex-wrap gap-1">
              {[
                { label: '1 dia', days: 1 },
                { label: '3 dias', days: 3 },
                { label: '7 dias', days: 7 },
                { label: '30 dias', days: 30 },
                { label: 'Permanente', days: undefined },
              ].map((d) => (
                <button
                  key={d.label}
                  onClick={() => setBanDays(d.days)}
                  data-testid={`moderation-ban-days-${d.days ?? 'perm'}`}
                  className={`rounded-full px-3 py-1.5 text-sm font-medium ring-1 active:scale-95 ${banDays === d.days ? 'bg-paper/15 text-paper ring-paper/40' : 'bg-ink text-mist ring-paper/10'}`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex gap-2 overflow-x-auto pb-1">
          {(
            [
              { id: 'todas', label: 'Todas' },
              { id: 'pendente', label: 'Pendentes' },
              { id: 'analisada', label: 'Analisadas' },
              { id: 'dispensada', label: 'Dispensadas' },
            ] as { id: Filter; label: string }[]
          ).map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              data-testid={`moderation-filter-${f.id}`}
              className={`shrink-0 rounded-full px-4 py-2 text-sm font-medium ring-1 active:scale-95 ${
                filter === f.id ? 'bg-paper/15 text-paper ring-paper/40' : 'bg-panel text-mist ring-paper/10'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {visible.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-base font-semibold text-paper">Nenhuma denúncia por aqui</p>
            <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-faint/70">
              {filter === 'todas'
                ? 'Quando alguém denunciar um usuário ou uma sala, a denúncia aparece nesta tela.'
                : 'Não há denúncias com este status.'}
            </p>
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            {visible.map((r) => {
              const reason = REPORT_REASONS.find((x) => x.value === r.reason);
              const busy = actingId === r.id;
              return (
                <article
                  key={r.id}
                  className="rounded-2xl bg-panel p-4 ring-1 ring-paper/10"
                  data-testid={`moderation-report-${r.id}`}
                >
                  <div className="flex items-start gap-3">
                    <AvatarBadge name={r.targetName} color="#7C5CFF" size={44} fontSize={18} />
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-medium text-paper">
                        <span className="truncate">{r.targetName}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${
                            r.status === 'pendente'
                              ? 'bg-paper/15 text-paper ring-paper/30'
                              : 'bg-paper/5 text-faint ring-paper/10'
                          }`}
                        >
                          {STATUS_LABEL[r.status]}
                        </span>
                      </p>
                      <p className="mt-0.5 text-xs text-faint/70">
                        UID {r.targetUid} • {r.targetType === 'room' ? 'Sala' : 'Usuário'} •{' '}
                        {new Date(r.at).toLocaleDateString('pt-BR', {
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                        })}
                      </p>
                      <p className="mt-2 text-sm text-paper">
                        <span className="font-medium">{reason?.label ?? r.reason}</span>
                        {r.details ? <span className="text-faint/80"> — {r.details}</span> : null}
                      </p>
                      <p className="mt-1 text-xs text-faint/60">
                        Denunciado por UID {r.reporterUid}
                        {r.pendingSync ? ' • guardada só neste aparelho' : ''}
                      </p>
                    </div>
                  </div>
                  {r.status === 'pendente' && canDecideReport(r) && (
                    <div className="mt-3 flex gap-2">
                      {r.targetType === 'room' || isAppOwner(r.targetUid) ? (
                        <button
                          onClick={() => void decide(r, 'dismiss')}
                          disabled={busy}
                          data-testid={`moderation-dismiss-${r.id}`}
                          className="flex-1 rounded-xl bg-paper/10 py-2.5 text-sm font-medium text-paper ring-1 ring-paper/20 disabled:opacity-50 active:scale-95"
                        >
                          {busy ? 'Salvando...' : 'Dispensar'}
                        </button>
                      ) : confirmBlockId === r.id ? (
                        <>
                          <button
                            onClick={() => void decide(r, 'punish')}
                            disabled={busy}
                            data-testid={`moderation-block-confirm-${r.id}`}
                            className="flex-1 rounded-xl bg-brand py-2.5 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
                          >
                            {busy ? 'Punindo...' : `Confirmar punição (${banDays ? `${banDays} dias` : 'permanente'})`}
                          </button>
                          <button
                            onClick={() => setConfirmBlockId(null)}
                            disabled={busy}
                            className="flex-1 rounded-xl bg-paper/10 py-2.5 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95"
                          >
                            Cancelar
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            onClick={() => setConfirmBlockId(r.id)}
                            disabled={busy}
                            data-testid={`moderation-block-${r.id}`}
                            className="flex-1 rounded-xl bg-brand py-2.5 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
                          >
                            Punir usuário
                          </button>
                          <button
                            onClick={() => void decide(r, 'dismiss')}
                            disabled={busy}
                            data-testid={`moderation-dismiss-${r.id}`}
                            className="flex-1 rounded-xl bg-paper/10 py-2.5 text-sm font-medium text-paper ring-1 ring-paper/20 disabled:opacity-50 active:scale-95"
                          >
                            {busy ? 'Salvando...' : 'Dispensar'}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </main>

    </div>
  );
}

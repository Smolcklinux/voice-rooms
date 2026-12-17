import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useEffect, useState } from 'react';
import { useToast } from '../lib/useToast';
import type { Profile } from '../lib/types';
import {
  REPORT_REASONS,
  listReportsFromCloud,
  loadReportsLocal,
  setReportStatus,
  type Report,
  type ReportStatus,
} from '../lib/reports';
import { blockUser } from '../lib/social';
import { isAppOwner } from '../lib/staff';
import { resolveAdminPanelAccess, useAdminPanelAccess } from '../lib/admin';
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
 * Só o administrador (Gabriel, UID 1) vê esta tela. Lista as denúncias
 * enviadas pelos usuários: as da nuvem (tabela `reports`, migração
 * 004_reports.sql) mescladas com as guardadas neste aparelho. Cada
 * denúncia pode ser dispensada ou resolvida bloqueando o usuário
 * denunciado. Sem a migração, só aparecem as denúncias deste aparelho.
 */
export default function ModerationPanel({ me, onClose }: { me: Profile; onClose: () => void }) {
  useBackClose(true, onClose, BACK_PRIORITY.screen, 'moderacao');
  // Painel retirado (migração 024): moderação de denúncias também para.
  const panelAccess = useAdminPanelAccess(me.uid);
  const [reports, setReports] = useState<Report[]>(() => loadReportsLocal());
  const [cloudOk, setCloudOk] = useState<boolean | null>(null);
  const [filter, setFilter] = useState<Filter>('todas');
  const [confirmBlockId, setConfirmBlockId] = useState<string | null>(null);
  const [actingId, setActingId] = useState<string | null>(null);
  const [toast, showToast] = useToast();

  useEffect(() => {
    void listReportsFromCloud().then((cloud) => {
      setCloudOk(cloud !== null);
      if (!cloud) return;
      const map = new Map<string, Report>();
      for (const r of loadReportsLocal()) map.set(r.id, r);
      for (const r of cloud) map.set(r.id, r);
      setReports([...map.values()].sort((a, b) => b.at - a.at));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  const refreshLocal = () => {
    setReports((cur) => {
      const local = loadReportsLocal();
      const map = new Map(cur.map((r) => [r.id, r]));
      for (const r of local) map.set(r.id, r);
      return [...map.values()].sort((a, b) => b.at - a.at);
    });
  };

  const dismiss = async (r: Report) => {
    if (!(await resolveAdminPanelAccess(me.uid))) {
      showToast('Seu acesso ao painel foi retirado.');
      return;
    }
    setActingId(r.id);
    await setReportStatus(r.id, 'dispensada', me.uid);
    setActingId(null);
    refreshLocal();
    showToast('Denúncia dispensada');
  };

  const blockTarget = async (r: Report) => {
    // Denúncia contra o UID 1 não gera ação contra ele (imunidade).
    if (isAppOwner(r.targetUid)) {
      showToast('O dono do app não pode ser bloqueado.');
      return;
    }
    if (!(await resolveAdminPanelAccess(me.uid))) {
      showToast('Seu acesso ao painel foi retirado.');
      return;
    }
    setActingId(r.id);
    await blockUser({ uid: r.targetUid, name: r.targetName, color: '#7C5CFF' }, me.uid);
    await setReportStatus(r.id, 'analisada', me.uid);
    setActingId(null);
    setConfirmBlockId(null);
    refreshLocal();
    showToast(`${r.targetName} foi bloqueado`);
  };

  const pendingCount = reports.filter((r) => r.status === 'pendente').length;
  const visible = reports.filter((r) => filter === 'todas' || r.status === filter);

  if (panelAccess.checking || !panelAccess.access) {
    return (
      <div className="fixed inset-0 z-50 overflow-y-auto bg-ink pb-24">
        <main className="mx-auto max-w-3xl px-4 pt-16 text-center">
          <p className="text-base font-semibold text-paper">
            {panelAccess.checking ? 'Conferindo seu acesso...' : 'Acesso ao painel retirado'}
          </p>
          <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-faint/70">
            {panelAccess.checking
              ? 'Um instante.'
              : 'Seu acesso às ferramentas de moderação foi retirado. Sua conta, seu UID e sua TAG continuam os mesmos.'}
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
          Denúncias enviadas pelos usuários. Dispensar arquiva a denúncia sem punição; bloquear
          remove o usuário denunciado das suas listas, salas e mensagens.
        </p>
        {cloudOk === false && (
          <p className="mb-3 rounded-xl bg-panel px-4 py-3 text-sm leading-relaxed text-faint/80 ring-1 ring-paper/10">
            Sem conexão com o banco — mostrando só as denúncias guardadas neste aparelho. Para ver
            as denúncias de todos os usuários, rode a migração 004_reports.sql no SQL Editor do
            Supabase.
          </p>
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
                  {r.status === 'pendente' && (
                    <div className="mt-3 flex gap-2">
                      {r.targetType === 'room' || isAppOwner(r.targetUid) ? (
                        <button
                          onClick={() => void dismiss(r)}
                          disabled={busy}
                          data-testid={`moderation-dismiss-${r.id}`}
                          className="flex-1 rounded-xl bg-paper/10 py-2.5 text-sm font-medium text-paper ring-1 ring-paper/20 disabled:opacity-50 active:scale-95"
                        >
                          {busy ? 'Salvando...' : 'Dispensar'}
                        </button>
                      ) : confirmBlockId === r.id ? (
                        <>
                          <button
                            onClick={() => void blockTarget(r)}
                            disabled={busy}
                            data-testid={`moderation-block-confirm-${r.id}`}
                            className="flex-1 rounded-xl bg-brand py-2.5 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
                          >
                            {busy ? 'Bloqueando...' : 'Confirmar bloqueio'}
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
                            Bloquear usuário
                          </button>
                          <button
                            onClick={() => void dismiss(r)}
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

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-semibold text-ink shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}

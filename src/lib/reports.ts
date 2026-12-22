import { KEYS, store } from './store';
import { randomUid } from './types';
import * as db from './db';
import { recentDuplicateReport } from './baixosLogic';

export { REPORT_COOLDOWN_MS, recentDuplicateReport } from './baixosLogic';

/**
 * Denúncias (item 6 — o fluxo de envio já nasce aqui, no menu do perfil).
 *
 * O envio guarda local na hora e espelha no Supabase (tabela `reports`)
 * quando configurado (best-effort). Sem a migração, a denúncia fica só
 * neste aparelho e a tela avisa que ainda não foi sincronizada.
 * A análise das denúncias (Moderação) é só do administrador (Gabriel).
 */

export type ReportReason = 'spam' | 'assedio' | 'conteudo' | 'direitos-autorais' | 'outro';

export const REPORT_REASONS: { value: ReportReason; label: string; hint: string }[] = [
  { value: 'spam', label: 'Spam', hint: 'Propaganda, links suspeitos ou flood' },
  { value: 'assedio', label: 'Assédio', hint: 'Ofensas, ameaças ou perseguição' },
  { value: 'conteudo', label: 'Conteúdo impróprio', hint: 'Fotos, vídeos ou falas impróprias' },
  {
    value: 'direitos-autorais',
    label: 'Direitos autorais',
    hint: 'Uso da minha foto, música, texto ou obra sem permissão',
  },
  { value: 'outro', label: 'Outro', hint: 'Outro motivo — descreva abaixo' },
];

export type ReportStatus = 'pendente' | 'analisada' | 'dispensada';

export interface Report {
  id: string;
  reporterUid: string;
  targetUid: string;
  targetType: 'user' | 'room';
  targetName: string;
  reason: ReportReason;
  details: string;
  status: ReportStatus;
  at: number;
  /** true quando a denúncia ainda não foi sincronizada com a nuvem. */
  pendingSync?: boolean;
  /** Decisão do painel (migração 069): motivo, quem decidiu e punição. */
  decisionReason?: string;
  decidedBy?: string;
  decidedAt?: number;
  punishmentDays?: number;
}

export function loadReportsLocal(): Report[] {
  const list = store.getJson<Report[]>(KEYS.reports, []);
  return Array.isArray(list) ? list : [];
}

function saveReportsLocal(list: Report[]): void {
  store.setJson(KEYS.reports, list);
}

const DECIDED_REPORTS_KEY = `${KEYS.reports}.decided.v1`;

interface DecidedReportMark {
  id: string;
  status: Exclude<ReportStatus, 'pendente'>;
  at: number;
}

function loadDecidedReportMarks(): DecidedReportMark[] {
  const list = store.getJson<DecidedReportMark[]>(DECIDED_REPORTS_KEY, []);
  return Array.isArray(list)
    ? list.filter((m) => m && typeof m.id === 'string'
      && (m.status === 'analisada' || m.status === 'dispensada'))
    : [];
}

/** IDs já decididos neste aparelho: reload/realtime atrasado não ressuscita. */
export function loadDecidedReportIds(): Set<string> {
  return new Set(loadDecidedReportMarks().map((m) => m.id));
}

function sameReportContent(a: Report, b: Report): boolean {
  return a.reporterUid === b.reporterUid
    && a.targetUid === b.targetUid
    && a.targetType === b.targetType
    && a.reason === b.reason
    && a.details.trim() === b.details.trim()
    && Math.abs(a.at - b.at) <= 24 * 60 * 60 * 1000;
}

/**
 * Fila = só pendentes. A nuvem manda no status; cópia local antiga,
 * duplicata local da mesma denúncia já decidida na nuvem e ID com
 * marca de decisão neste aparelho nunca voltam para a fila/badge.
 */
export function mergePendingReports(
  local: Report[],
  cloud: Report[] | null,
  decidedIds: ReadonlySet<string> = loadDecidedReportIds(),
): Report[] {
  const cloudList = cloud ?? [];
  const decidedCloud = cloudList.filter((r) => r.status !== 'pendente');
  const map = new Map<string, Report>();
  for (const r of local) {
    if (r.status !== 'pendente' || decidedIds.has(r.id)) continue;
    if (decidedCloud.some((c) => sameReportContent(r, c))) continue;
    map.set(r.id, r);
  }
  for (const r of cloudList) {
    if (r.status !== 'pendente' || decidedIds.has(r.id)) {
      map.delete(r.id);
      continue;
    }
    map.set(r.id, r);
  }
  return [...map.values()].sort((a, b) => b.at - a.at);
}

/** Mescla com histórico, mas sem ressuscitar denúncia decidida aqui. */
export function mergeReportsWithoutDecided(
  local: Report[],
  cloud: Report[] | null,
  decidedIds: ReadonlySet<string> = loadDecidedReportIds(),
): Report[] {
  const decidedCloud = (cloud ?? []).filter((r) => r.status !== 'pendente');
  const map = new Map<string, Report>();
  for (const r of local) {
    if (decidedIds.has(r.id)) continue;
    if (r.status === 'pendente'
      && decidedCloud.some((c) => sameReportContent(r, c))) continue;
    map.set(r.id, r);
  }
  for (const r of cloud ?? []) {
    if (decidedIds.has(r.id)) map.delete(r.id);
    else map.set(r.id, r);
  }
  return [...map.values()].sort((a, b) => b.at - a.at);
}

/**
 * Só depois do servidor confirmar: tira da cópia local e grava a
 * marca de decisão. Erro do servidor nunca chama isto, então a
 * denúncia continua na fila para tentar de novo.
 */
export function markReportDecidedLocal(input: {
  report: Report;
  decision: 'punish' | 'dismiss';
}): void {
  const status = input.decision === 'punish' ? 'analisada' as const : 'dispensada' as const;
  saveReportsLocal(loadReportsLocal().filter((r) => r.id !== input.report.id));
  const marks = loadDecidedReportMarks().filter((m) => m.id !== input.report.id);
  store.setJson(DECIDED_REPORTS_KEY, [
    { id: input.report.id, status, at: Date.now() },
    ...marks,
  ].slice(0, 500));
}

/**
 * Tenta reenviar as denúncias que ficaram só neste aparelho (nuvem fora
 * do ar na hora do envio). Sem ela, o aviso "será sincronizada quando o
 * banco estiver disponível" era uma promessa vazia: nada nunca tentava
 * de novo. Chamado a cada novo envio — best-effort, nunca quebra.
 */
export async function retryPendingReports(): Promise<void> {
  const pending = loadReportsLocal().filter((r) => r.pendingSync && r.id.startsWith('local-'));
  if (pending.length === 0) return;
  const list = loadReportsLocal();
  let changed = false;
  for (const r of pending) {
    const synced = await db.submitReportOnCloud(r);
    if (!synced?.id) continue;
    const idx = list.findIndex((x) => x.id === r.id);
    if (idx >= 0) {
      list[idx] = { ...list[idx], id: synced.id, pendingSync: false };
      changed = true;
    }
  }
  if (changed) saveReportsLocal(list);
}

/**
 * Envia a denúncia. Devolve a denúncia salva e se ela chegou à nuvem
 * (false = guardada só neste aparelho; a Moderação ainda não a vê).
 * `duplicate` = já havia denúncia igual nas últimas 24h; nada novo foi
 * criado e a tela avisa em vez de fingir um envio novo.
 */
export async function submitReport(input: {
  reporterUid: string;
  targetUid: string;
  targetType: 'user' | 'room';
  targetName: string;
  reason: ReportReason;
  details: string;
}): Promise<{ report: Report; synced: boolean; duplicate?: boolean }> {
  const duplicate = recentDuplicateReport(loadReportsLocal(), input);
  if (duplicate) return { report: duplicate, synced: !duplicate.pendingSync, duplicate: true };
  // Primeiro tenta reenviar as pendentes antigas (a nuvem pode ter voltado).
  await retryPendingReports();
  const report: Report = {
    id: `local-${randomUid()}`,
    reporterUid: input.reporterUid,
    targetUid: input.targetUid,
    targetType: input.targetType,
    targetName: input.targetName.trim().slice(0, 40) || input.targetUid,
    reason: input.reason,
    details: input.details.trim().slice(0, 200),
    status: 'pendente',
    at: Date.now(),
    pendingSync: true,
  };
  const synced = await db.submitReportOnCloud(report);
  if (synced && synced.id) report.id = synced.id;
  report.pendingSync = !synced;
  saveReportsLocal([report, ...loadReportsLocal()].slice(0, 100));
  return { report, synced: !!synced };
}

/**
 * Decide a denúncia (Eu -> Moderação e painel usam o mesmo caminho):
 * admin_decide_report quando presente no servidor (ponte 091: motivo
 * + auditoria + punição na mesma transação); sem ela, o fallback de
 * decideReportOnCloud (ban + status antigos). Motivo é obrigatório
 * nos dois caminhos. Servidor primeiro: local só marca com a decisão
 * confirmada — nada de toast de sucesso falso.
 */
export async function decideReport(input: {
  report: Report;
  decision: 'punish' | 'dismiss';
  reason: string;
  banDays?: number;
  byUid: string;
}): Promise<db.DecideReportResult> {
  const result = await db.decideReportOnCloud({
    id: input.report.id,
    decision: input.decision,
    reason: input.reason,
    banDays: input.decision === 'punish' ? input.banDays : undefined,
    byUid: input.byUid,
    targetUid: input.report.targetUid,
    targetType: input.report.targetType,
  });
  if (!result.ok) return result;
  markReportDecidedLocal({ report: input.report, decision: input.decision });
  return result;
}

/** Denúncias da nuvem (para a Moderação do admin). Null = sem Supabase/falha. */
export async function listReportsFromCloud(): Promise<Report[] | null> {
  return db.listReportsOnCloud();
}

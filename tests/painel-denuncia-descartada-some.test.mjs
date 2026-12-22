import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const reports = read('src/lib/reports.ts');
const panel = read('src/components/AdminPanel.tsx');
const moderation = read('src/components/ModerationPanel.tsx');

// Fila do /pn só pendentes; badge deriva da mesma lista.
assert.match(panel, /setReports\(mergePendingReports\(loadReportsLocal\(\), cloud\)\)/);
assert.match(panel, /const pendingReports = \(reports \?\? \[\]\)\.filter\(\(r\) => r\.status === 'pendente'\)\.length/);

// Sucesso remove na hora, limpa seleção/prova; erro retorna antes.
const decide = panel.slice(panel.indexOf('const decideReport = async'));
assert.match(decide, /if \(!result\.ok\) \{[\s\S]{0,220}showNotice\(result\.error\);\s*return;/);
assert.ok(
  decide.indexOf('if (!result.ok)') < decide.indexOf('filter((r) => r.id !== report.id)'),
  'erro mantém na fila; remoção só depois do sucesso',
);
assert.match(decide, /setReports\(\(cur\) => \(cur \?\? \[\]\)\.filter\(\(r\) => r\.id !== report\.id\)\)/);
assert.match(decide, /setSelectedReportId\(''\);\s*setReportProof\(null\);/);
assert.match(panel, /decideReport as decideReportShared/);

// Marca local só após servidor confirmar; erro não marca.
assert.match(reports, /if \(!result\.ok\) return result;\s*markReportDecidedLocal/);
assert.match(reports, /DECIDED_REPORTS_KEY/);
assert.match(reports, /saveReportsLocal\(loadReportsLocal\(\)\.filter\(\(r\) => r\.id !== input\.report\.id\)\)/);

// Reload/realtime atrasado: pendente com marca ou já decidida na
// nuvem (inclusive duplicata local) não volta para fila/badge.
assert.match(reports, /export function mergePendingReports\(/);
assert.match(reports, /r\.status !== 'pendente' \|\| decidedIds\.has\(r\.id\)/);
assert.match(reports, /decidedCloud\.some\(\(c\) => sameReportContent\(r, c\)\)/);
assert.match(reports, /export function mergeReportsWithoutDecided\(/);

// Eu -> Moderação: abre em pendentes, sucesso tira da lista,
// erro mantém e mostra toast.
assert.match(moderation, /useState<Filter>\('pendente'\)/);
assert.match(moderation, /mergeReportsWithoutDecided\(loadReportsLocal\(\), cloud\)/);
assert.match(moderation, /refreshLocal\(r\.id\)/);
const modDecide = moderation.slice(moderation.indexOf('const decide = async'));
assert.match(modDecide, /if \(!result\.ok\) \{[\s\S]{0,260}showToast\(result\.error, \{ kind: 'error' \}\);\s*return;/);
assert.ok(
  modDecide.indexOf('if (!result.ok)') < modDecide.indexOf('refreshLocal(r.id)'),
  'erro na Moderação mantém a denúncia',
);

console.log('painel-denuncia-descartada-some: ok');

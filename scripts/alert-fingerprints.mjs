#!/usr/bin/env node
// alert-fingerprints.mjs — alerta do B sobre fingerprint do A
// (condição 1 do fiscal), ZERO-MENSAGEM: alerta carrega só
// fingerprint, kind, cause, context, code, release, rota-modelo e
// contagens. Nunca mensagem, nome, e-mail, UID, IP ou texto.
//
// Entrada: linhas do fallou_client_errors_list (JSON array ou
// {rows:[...]}), ex.: export da rota admin ou consulta agendada.
// Uso: node alert-fingerprints.mjs rows.json [--state estado.json]
// Saída: JSON {alerts, suppressed}; exit 2 crítico, 1 aviso, 0 ok.
// Sem rede/conta: quem entrega (e-mail/WhatsApp/Actions) é o runner
// que chama — corpo pronto em formatAlertText().
//
// Regras:
//  * fingerprint NOVO relevante: first_seen <= 60 min e
//    (occurrences >= 5, ou kind react/window com >= 2 — crash) E
//    ingestions_hour >= 2 (eventos distintos ingeridos na hora).
//  * PICO: occ_hour >= 50 na hora corrente (hour_bucket atual) E
//    ingestions_hour >= 5. `count` é declarado pelo cliente (teto
//    100/evento): um único evento forjado com count=100 infla
//    occurrences/occ_hour, mas ingestions_hour=1 — não dispara
//    pico nem novo sozinho. Linha sem ingestions_hour (export
//    antigo) conta 0: fail-closed, não alerta por count declarado.
//    Tradeoff declarado: loop de um aparelho só, agregado num
//    evento, também não vira pico — pico é sinal de vários
//    eventos/usuários, não de count autodeclarado.
//  * Silenciado (silenced_until futuro) e resolvido: sem alerta.
//    Resolvido que reaparece já reabre no banco (status open) e
//    volta a alertar como novo se first_seen for recente — na
//    prática first_seen é antigo, então alerta pelo pico.
//  * Cooldown por fingerprint+tipo (novo 6h, pico 1h) em estado
//    JSON do runner: mesmo fingerprint 50x = 1 alerta.

export const ALERT_RULES = {
  newWindowMin: 60,
  newMinOccurrences: 5,
  newCrashMinOccurrences: 2,
  newMinIngestions: 2,
  spikeOccPerHour: 50,
  spikeMinIngestions: 5,
  cooldownNewMin: 360,
  cooldownSpikeMin: 60,
};

const SAFE = /^[A-Za-z0-9_.:/-]{0,80}$/;
const safe = (v, fallback = '') =>
  typeof v === 'string' && SAFE.test(v) ? v : fallback;

export function evaluateFingerprints(rows, state = {}, now = Date.now(), rules = ALERT_RULES) {
  // Agrupa por fingerprint (várias releases/dias viram um alerta só).
  const byFp = new Map();
  for (const r of rows ?? []) {
    if (!r || typeof r.fingerprint !== 'string' ||
        !/^[0-9a-f]{14}$/.test(r.fingerprint)) continue;
    const cur = byFp.get(r.fingerprint) ?? {
      fingerprint: r.fingerprint, kind: safe(r.kind), cause: safe(r.cause),
      context: safe(r.context), code: safe(r.code), route: safe(r.route, '/'),
      releases: new Set(), occurrences: 0, occHour: 0, ingestionsHour: 0,
      firstSeen: Infinity, lastSeen: 0,
      status: r.status ?? 'open', silencedUntil: r.silenced_until ?? null,
    };
    cur.releases.add(safe(r.release, 'unknown'));
    cur.occurrences += Number(r.occurrences) || 0;
    const hourBucket = Date.parse(r.hour_bucket ?? '');
    if (Number.isFinite(hourBucket) && now - hourBucket < 3600_000 && hourBucket <= now) {
      // Soma entre releases/dias do mesmo fingerprint (linhas distintas).
      cur.occHour += Number(r.occ_hour) || 0;
      cur.ingestionsHour += Number(r.ingestions_hour) || 0;
    }
    const first = Date.parse(r.first_seen ?? '');
    const last = Date.parse(r.last_seen ?? '');
    if (Number.isFinite(first)) cur.firstSeen = Math.min(cur.firstSeen, first);
    if (Number.isFinite(last)) cur.lastSeen = Math.max(cur.lastSeen, last);
    if (r.status) cur.status = r.status;
    if (r.silenced_until) cur.silencedUntil = r.silenced_until;
    byFp.set(r.fingerprint, cur);
  }

  const alerts = [];
  let suppressed = 0;
  for (const g of byFp.values()) {
    if (g.status === 'resolved') continue;
    if (g.status === 'silenced' &&
        Date.parse(g.silencedUntil ?? '') > now) continue;
    const isCrash = g.kind === 'react' || g.kind === 'window';
    const isNew = now - g.firstSeen <= rules.newWindowMin * 60_000 &&
      g.occurrences >= (isCrash ? rules.newCrashMinOccurrences
                                : rules.newMinOccurrences) &&
      g.ingestionsHour >= rules.newMinIngestions;
    const isSpike = g.occHour >= rules.spikeOccPerHour &&
      g.ingestionsHour >= rules.spikeMinIngestions;
    const kinds = [];
    if (isNew) kinds.push(['novo', rules.cooldownNewMin]);
    if (isSpike) kinds.push(['pico', rules.cooldownSpikeMin]);
    for (const [type, cooldownMin] of kinds) {
      const key = `${type}:${g.fingerprint}`;
      if (now - (state[key] ?? 0) < cooldownMin * 60_000) {
        suppressed += 1;
        continue;
      }
      state[key] = now;
      alerts.push({
        severity: type === 'pico' || isCrash ? 'crit' : 'warn',
        type,
        fingerprint: g.fingerprint,
        kind: g.kind, cause: g.cause, context: g.context, code: g.code,
        route: g.route,
        releases: [...g.releases].sort(),
        occurrences: g.occurrences,
        occ_hour: g.occHour,
        ingestions_hour: g.ingestionsHour,
        first_seen: new Date(g.firstSeen).toISOString(),
        last_seen: new Date(g.lastSeen).toISOString(),
      });
    }
  }
  return {
    alerts, suppressed,
    worst: alerts.some((a) => a.severity === 'crit') ? 'crit'
      : alerts.length ? 'warn' : 'ok',
  };
}

/** Corpo do alerta p/ Gabriel: curto, sem PII, sem mensagem de erro. */
export function formatAlertText(a) {
  const titulo = a.type === 'pico' ? 'Pico de erro no Fallou' : 'Erro novo no Fallou';
  return [
    `${titulo} (${a.kind}/${a.context}, causa ${a.cause}${a.code ? `, código ${a.code}` : ''})`,
    `Versão: ${a.releases.join(', ')} · Rota: ${a.route}`,
    `Ocorrências: ${a.occurrences} (última hora: ${a.occ_hour}, eventos distintos na hora: ${a.ingestions_hour})`,
    // Sem promessa de painel/runbook: leitura hoje é só a API admin
    // (UID 1); tela no /pn é lote futuro, não existe neste lote.
    `Fingerprint: ${a.fingerprint} (leitura agregada só UID 1 via API admin).`,
  ].join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { readFileSync, writeFileSync, existsSync } = await import('node:fs');
  const file = process.argv[2];
  if (!file) {
    console.error('uso: alert-fingerprints.mjs <rows.json> [--state estado.json]');
    process.exit(64);
  }
  const stateIdx = process.argv.indexOf('--state');
  const stateFile = stateIdx >= 0 ? process.argv[stateIdx + 1] : null;
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  const rows = Array.isArray(parsed) ? parsed : parsed.rows ?? [];
  const state = stateFile && existsSync(stateFile)
    ? JSON.parse(readFileSync(stateFile, 'utf8')) : {};
  const result = evaluateFingerprints(rows, state);
  if (stateFile) writeFileSync(stateFile, JSON.stringify(state));
  console.log(JSON.stringify(
    { ...result, texts: result.alerts.map(formatAlertText) }, null, 2));
  process.exit(result.worst === 'crit' ? 2 : result.worst === 'warn' ? 1 : 0);
}

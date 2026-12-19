// Perguntas/feedback/sugestões (Gabriel, 2026-12-17): fila segura no
// painel do marketing, encaminhamento ao WhatsApp pessoal do Gabriel
// só com número cadastrado pelo UID 1, sem número no código/cliente.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const eu = read('src/components/EuTab.tsx');
const lib = read('src/lib/feedback.ts');
const queue = read('src/components/AdminFeedbackQueue.tsx');
const panel = read('src/components/AdminPanel.tsx');
const migration = read('supabase/migrations/077_feedback_marketing_whatsapp.sql');
const rollback = read('supabase/migrations/077_feedback_marketing_whatsapp_rollback.sql');

/* Caixa no Eu: categoria, envio real, sucesso só após confirmação */
assert.match(eu, /FEEDBACK_CATEGORIES\.map/, 'Eu: pergunta/feedback/sugestão tocáveis');
assert.match(eu, /submitFeedback\(\{/, 'Eu: envia pela RPC');
assert.match(eu, /if \(!result\.ok\) \{[\s\S]*?showToast\(result\.error, \{ kind: 'error' \}\)/, 'Eu: falha visível');
assert.ok(
  eu.indexOf('const result = await submitFeedback') <
    eu.indexOf("showToast('Enviado para a equipe."),
  'Eu: só comemora depois do servidor confirmar',
);
assert.match(eu, /feedbackBusy/, 'Eu: toque duplo travado');
assert.doesNotMatch(eu, /wa\.me|whatsapp/i, 'Eu: usuário comum não vê WhatsApp');

/* Cliente: número só vem da RPC do painel; link só com número válido */
assert.match(lib, /admin_list_feedback/, 'cliente: fila pela RPC do painel');
assert.match(lib, /admin_set_feedback_whatsapp/, 'cliente: cadastro pela RPC');
assert.match(lib, /normalizeWhatsappNumber/, 'cliente: valida número');
assert.match(lib, /if \(!digits\) return null/, 'cliente: sem número, sem link');
assert.doesNotMatch(lib, /wa\.me\/\d/, 'cliente: nenhum número gravado no código');
assert.doesNotMatch(queue, /wa\.me\/\d/, 'fila: nenhum número gravado no código');

/* Painel: fila só completo, botão só configurado, número não escrito */
assert.match(panel, /view === 'feedback' && access === 'full'/, 'painel: fila só UID 1–3');
assert.match(panel, /view === 'feedback' && access !== 'full'/, 'painel: staff trancada');
assert.match(queue, /whatsappConfigured && Boolean\(whatsappFeedbackUrl/, 'fila: botão só com número cadastrado');
assert.match(queue, /Abrir no WhatsApp/, 'fila: botão de encaminhar');
assert.match(queue, /canConfigure/, 'fila: cadastro só para quem pode');
assert.doesNotMatch(queue, /\{whatsappNumber\}/, 'fila: número não aparece escrito');

/* Servidor: tabelas fechadas, RPCs verificadas, anti-spam, sem número */
assert.match(migration, /create table if not exists public\.feedback_messages/, '077: tabela da fila');
assert.match(migration, /create table if not exists public\.feedback_whatsapp_config/, '077: configuração singleton');
assert.match(migration, /revoke all on public\.feedback_messages from public, anon, authenticated/, '077: fila fechada');
assert.match(migration, /revoke all on public\.feedback_whatsapp_config from public, anon, authenticated/, '077: número fechado');
assert.match(migration, /author_uid bigint := public\.falou_my_uid\(\)/, '077: autor é a sessão');
assert.match(migration, /falou_verified_actor_uid\(3\)/, '077: fila só painel completo verificado');
assert.match(migration, /falou_verified_actor_uid\(1\)/, '077: só UID 1 cadastra WhatsApp');
assert.match(migration, /Limite de 5 mensagens por hora/, '077: anti-spam por hora');
assert.match(migration, /idempotency_key text not null unique/, '077: retry não duplica');
assert.match(migration, /pg_advisory_xact_lock/, '077: anti-spam atômico por autor');
assert.match(queue, /const opened = window\.open/, 'fila: popup bloqueado não marca encaminhado');
assert.match(queue, /confirmConfig/, 'fila: apagar/trocar número pede confirmação');
assert.match(queue, /statusFilter/, 'fila: filtro por status');
assert.doesNotMatch(migration, /insert into public\.feedback_whatsapp_config[\s\S]*?'[0-9]{10,15}'/, '077: nenhum número semeado');
assert.match(rollback, /drop table if exists public\.feedback_messages/, 'rollback: remove fila');

console.log('feedback-marketing-whatsapp: ok');

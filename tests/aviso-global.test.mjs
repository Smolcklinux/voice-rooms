// Aviso global do painel (Gabriel, 2026-12-16): servidor 069 seção E +
// endurecimento 070, bolha em todas as telas, fechar só local.
// Nenhuma migração foi aplicada e nenhum aviso real foi enviado por
// esta entrega — este teste só confere o contrato no código.
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const m069 = read('supabase/migrations/069_painel_refinado_enviar.sql');
const m070 = read('supabase/migrations/070_aviso_global.sql');
const rb070 = read('supabase/migrations/070_aviso_global_rollback.sql');
const db = read('src/lib/db.ts');
const lib = read('src/lib/announcements.ts');
const bubble = read('src/components/GlobalAnnouncementBubble.tsx');
const panel = read('src/components/AdminPanel.tsx');
const app = read('src/App.tsx');

// --- Servidor: tabela e contrato (069 seção E) ---
assert.match(m069, /create table if not exists public\.global_announcements/);
assert.match(m069, /kind in \('maintenance', 'activity', 'general'\)/, 'tipos manutenção/atividade/geral');
assert.match(m069, /created_by bigint not null/, 'quem enviou (UID) gravado');
assert.match(m069, /cancelled_at timestamptz/, 'cancelado gravado');
assert.match(m069, /starts_at timestamptz not null/, 'início gravado');
assert.match(m069, /expires_at timestamptz not null/, 'expiração gravada');
assert.match(m069, /alter table public\.global_announcements enable row level security/);

// --- Servidor: quem envia/cancela é UID 1–3 verificado ---
assert.ok(
  (m070.match(/falou_verified_actor_uid\(3\)/g) ?? []).length >= 3,
  'criar/listar/cancelar exigem ator verificado UID 1–3',
);
assert.match(m070, /actor_uid <> 1 and ann\.created_by <> actor_uid/, 'UID 2/3 só cancelam os próprios; UID 1 cancela qualquer um');
assert.match(m070, /announcement_create/, 'envio entra no Registro (auditoria)');
assert.match(m070, /announcement_cancel/, 'cancelamento entra no Registro (auditoria)');
assert.match(m070, /falou_admin_audit\(/, 'auditoria pela função da 069');

// --- Servidor: leitura só de logado, sem vazar chave, expiração no banco ---
assert.match(m070, /revoke all on function public\.active_announcements\(\) from public, anon/, 'anon não lê aviso ativo');
assert.match(m070, /grant execute on function public\.active_announcements\(\) to authenticated/);
assert.match(m070, /falou_my_uid\(\) is null/, 'leitura exige sessão vinculada a perfil');
assert.match(m070, /starts_at <= now\(\)/, 'janela comparada com now() do servidor');
assert.match(m070, /expires_at > now\(\)/, 'expiração do servidor, não do relógio do celular');
assert.match(m070, /cancelled_at is null/, 'cancelado some da leitura ativa');
assert.ok(
  (m070.match(/to_jsonb\((created|existing)\) - 'idempotency_key'/g) ?? []).length >= 3,
  'chave de idempotência nunca sai do banco nas respostas',
);
assert.doesNotMatch(m070, /returns setof public\.global_announcements/, 'leitura não devolve a linha inteira');
assert.match(m070, /revoke all on public\.global_announcements\s+from public, anon, authenticated/, 'sem acesso direto à tabela');

// --- Servidor: limites e validação (070) ---
assert.match(m070, />= 5 then/, 'teto de 5 avisos ativos/agendados');
assert.match(m070, />= 10 then/, 'teto de 10 envios por hora por ator');
assert.match(m070, /char_length\(clean_title\) not between 3 and 80/, 'título 3–80 sem truncar em silêncio');
assert.match(m070, /char_length\(clean_body\) not between 3 and 280/, 'texto 3–280 sem truncar em silêncio');
assert.match(m070, /interval '7 days'/, 'duração máxima de 7 dias');
assert.match(m070, /interval '30 days'/, 'agendamento máximo de 30 dias');
assert.match(m070, /created_by between 1 and 3/, 'constraint de quem enviou');
assert.match(m070, /on conflict \(idempotency_key\)/, 'idempotência: toque duplo não duplica');
assert.match(m070, /'already', true/, 'retry devolve o mesmo aviso');

// --- Rollback da 070 restaura a 069 e tira as constraints ---
assert.match(rb070, /drop constraint if exists global_announcements_created_by_check/);
assert.match(rb070, /create or replace function public\.admin_create_announcement/);
assert.match(rb070, /drop function if exists public\.active_announcements\(\)/);

// --- Cliente: contrato com as RPCs ---
assert.match(db, /sb\.rpc\('active_announcements'\)/);
assert.match(db, /sb\.rpc\('admin_create_announcement'/);
assert.match(db, /sb\.rpc\('admin_list_announcements'/);
assert.match(db, /sb\.rpc\('admin_cancel_announcement'/);
assert.match(db, /actorHasPanelAccess\(input\.byUid, 'full'\)/, 'envio só do painel completo no cliente também');
assert.match(db, /ainda não está ativo no servidor/, 'sem migração, envio falha fechado com erro visível');

// --- Cliente: bolha em todas as telas, fechar só local ---
assert.ok(
  (app.match(/<GlobalAnnouncementBubble/g) ?? []).length >= 2,
  'bolha no lobby e dentro da sala',
);
assert.match(bubble, /dismissAnnouncement\(uid, current\.id\)/, 'fechar guarda só neste aparelho/conta');
assert.doesNotMatch(bubble, /cancelGlobalAnnouncement|admin_cancel/, 'fechar a bolha NÃO cancela para os outros');
assert.match(lib, /fallou\.announcements\.dismissed\.v1/, 'fechados persistidos por UID');
assert.match(bubble, /30_000/, 'reconferência periódica (cobre agendado e ping perdido)');
assert.match(bubble, /visibilitychange/, 'reconferência ao voltar para a aba');
assert.match(bubble, /subscribeAnnouncementPings/, 'ping Realtime manda reler');
assert.match(lib, /o texto nunca vem do broadcast|nunca vem do broadcast/, 'ping forjado não injeta texto de aviso');
assert.match(bubble, /current\.expiresAt - Date\.now\(\)/, 'some na hora da expiração sem esperar polling');
assert.match(lib, /return a\.signature;/, 'assinatura exibida é a signature do servidor já conferida (095)');

// --- Painel: horário/duração, confirmação e cancelamento confirmado ---
assert.match(panel, /announcementWindow/, 'janela início+duração montada no painel');
assert.match(panel, /ANNOUNCE_DURATIONS/, 'durações oferecidas no painel');
assert.match(panel, /annScheduled/, 'agendamento de horário no painel');
assert.match(panel, /Prévia — é assim que todo mundo vê/, 'prévia da bolha antes de enviar');
assert.match(panel, /pn-announce-preview/, 'prévia com o desenho da bolha');
assert.match(panel, /Revisar antes de enviar/, 'revisão antes da confirmação');
assert.match(panel, /Confirmar aviso para todo o app\?/, 'confirmação explícita antes de enviar');
assert.match(panel, /datetime-local/, 'horário agendável no painel');
assert.match(panel, /Avisos recentes/, 'lista de avisos com estado no painel');
assert.match(panel, /confirmCancelAnn/, 'cancelamento pede confirmação');
assert.match(panel, /pingAnnouncementsChanged\(\)/, 'enviar/cancelar avisa os aparelhos na hora');

console.log('aviso-global: ok');

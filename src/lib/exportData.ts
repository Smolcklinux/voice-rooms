import { getSessionUid, listAccounts } from './auth';
import { getProfileOnCloud } from './db';
import { loadLedger } from './economy';
import { fetchInviteProgress } from './invite';
import { KEYS, store } from './store';
import { getSupabase } from './supabase';

/**
 * Exportação dos próprios dados (LGPD, art. 18: acesso e portabilidade).
 * Gera um JSON legível com o que o app guarda da pessoa neste aparelho
 * (conta sem hash/salt da senha, perfil, carteira, itens, conversas
 * locais, Momento local, relações, denúncias enviadas, tarefas etc.) e,
 * quando há Supabase, o perfil como está na nuvem. O arquivo é gerado
 * no aparelho e baixado pelo navegador — nada é enviado a terceiros.
 *
 * Nuvem: além do perfil, busca as linhas do próprio UID nas tabelas do
 * app (sala, mensagens, DMs, Momento, presentes, tarefas, relações,
 * bloqueios, denúncias enviadas, convite). O que a RLS não deixar ler
 * vem marcado como indisponível em vez de fingir que não existe.
 * Chaves de push (p256dh/auth) nunca entram no arquivo.
 */

interface CloudTableSpec {
  label: string;
  table: string;
  columns: string;
  filters: [string, string][];
}

async function fetchCloudData(uid: string): Promise<Record<string, unknown>> {
  const sb = getSupabase();
  if (!sb) return { disponivel: false, motivo: 'Sem conexão com a nuvem neste aparelho.' };
  const n = Number(uid);
  const specs: CloudTableSpec[] = [
    { label: 'minhaSala', table: 'rooms', columns: '*', filters: [['owner_uid', String(n)]] },
    { label: 'mensagensDeSala', table: 'messages', columns: '*', filters: [['uid', String(n)]] },
    { label: 'presentesEnviados', table: 'gifts_log', columns: '*', filters: [['from_uid', String(n)]] },
    { label: 'presentesRecebidos', table: 'gifts_log', columns: '*', filters: [['to_uid', String(n)]] },
    { label: 'momentos', table: 'moments_posts', columns: '*', filters: [['uid', String(n)]] },
    { label: 'comentariosMomento', table: 'moment_comments', columns: 'id,post_id,uid,display_name,body,created_at', filters: [['uid', String(n)]] },
    { label: 'curtidasMomento', table: 'moment_likes', columns: 'post_id,uid,created_at', filters: [['uid', String(n)]] },
    { label: 'seguindo', table: 'follows', columns: '*', filters: [['follower_uid', String(n)]] },
    { label: 'seguidores', table: 'follows', columns: '*', filters: [['following_uid', String(n)]] },
    { label: 'bloqueados', table: 'blocked_users', columns: '*', filters: [['blocker_uid', String(n)]] },
    { label: 'apelidosQueDei', table: 'user_remarks', columns: '*', filters: [['owner_uid', String(n)]] },
    { label: 'tarefasDiarias', table: 'daily_tasks', columns: '*', filters: [['uid', String(n)]] },
    { label: 'acessorios', table: 'accessories_owned', columns: '*', filters: [['uid', String(n)]] },
    { label: 'denunciasEnviadas', table: 'reports', columns: '*', filters: [['reporter_uid', String(n)]] },
    // Só tipos/data da inscrição push — endpoint e chaves ficam fora.
    { label: 'notificacoesPush', table: 'push_subscriptions', columns: 'types,created_at', filters: [['uid', String(n)]] },
  ];
  const out: Record<string, unknown> = { disponivel: true };
  await Promise.all(
    specs.map(async (spec) => {
      try {
        let query = sb.from(spec.table).select(spec.columns).limit(1000);
        for (const [col, value] of spec.filters) query = query.eq(col, value);
        const { data, error } = await query;
        out[spec.label] = error
          ? { indisponivel: true, motivo: error.message }
          : (data ?? []);
      } catch {
        out[spec.label] = { indisponivel: true, motivo: 'Falha ao buscar na nuvem.' };
      }
    }),
  );
  // DMs enviadas e recebidas (duas buscas, sem misturar com terceiros).
  // Colunas explícitas: grants por coluna da 089 (select * quebraria
  // com kind/megaphone_key fora do grant do cliente).
  // Canal Fallou Oficial (enxerto B): o recebido já vem em
  // mensagensPrivadasRecebidas (to_uid = eu, from_uid = 0) e ganha
  // campo próprio filtrado dessas linhas; o enviado pelo UID 1
  // (from_uid = 0, não 1) entra em canalFallouOficialEnviado — a RLS
  // da 089 só devolve essas linhas ao próprio UID 1 verificado, e
  // para qualquer outro usuário a busca nem é feita. Nada de oficial
  // alheio: pós-089 o servidor só entrega participante + UID 1.
  try {
    const dmColumns = 'id,from_uid,to_uid,text,audio_url,audio_duration,created_at,read_at';
    const [sent, received, officialSent] = await Promise.all([
      sb.from('direct_messages').select(dmColumns).eq('from_uid', n).limit(1000),
      sb.from('direct_messages').select(dmColumns).eq('to_uid', n).limit(1000),
      n === 1
        ? sb.from('direct_messages').select(dmColumns).eq('from_uid', 0).limit(1000)
        : Promise.resolve(null),
    ]);
    out.mensagensPrivadasEnviadas = sent.error
      ? { indisponivel: true, motivo: sent.error.message }
      : (sent.data ?? []);
    out.mensagensPrivadasRecebidas = received.error
      ? { indisponivel: true, motivo: received.error.message }
      : (received.data ?? []);
    out.canalFallouOficialRecebido = received.error
      ? { indisponivel: true, motivo: received.error.message }
      : (received.data ?? []).filter(
          (row) => (row as { from_uid?: unknown }).from_uid === 0,
        );
    if (officialSent) {
      out.canalFallouOficialEnviado = officialSent.error
        ? { indisponivel: true, motivo: officialSent.error.message }
        : (officialSent.data ?? []);
    }
  } catch {
    out.mensagensPrivadas = { indisponivel: true, motivo: 'Falha ao buscar na nuvem.' };
  }
  // Convide e Ganhe pelo RPC (código, contagem, baús, selo).
  try {
    const progress = await fetchInviteProgress(uid);
    out.convideEGanhe = progress.fromServer
      ? {
          codigo: progress.code,
          convidados: progress.invited,
          bausAbertos: progress.openedChests,
          fallouStarAte: progress.starUntil
            ? new Date(progress.starUntil).toISOString()
            : null,
        }
      : { indisponivel: true, motivo: 'Progresso do convite não veio do servidor.' };
  } catch {
    out.convideEGanhe = { indisponivel: true, motivo: 'Falha ao buscar na nuvem.' };
  }
  out.limitePorTabela = 1000;
  return out;
}
export async function buildMyDataExport(uid: string): Promise<Record<string, unknown>> {
  const account = listAccounts().find((a) => a.uid === uid);
  const [cloudProfile, cloudData] = await Promise.all([
    getProfileOnCloud(uid, { allowIncomplete: true }).catch(() => null),
    fetchCloudData(uid).catch(() => ({ disponivel: false })),
  ]);
  // Dados locais são por conta: só exporta os da sessão atual.
  const read = (key: string) => (getSessionUid() === uid ? store.getJson<unknown>(key, null) : null);
  return {
    exportadoEm: new Date().toISOString(),
    aplicativo: 'Fallou Chat Voice',
    conta: account
      ? {
          uid: account.uid,
          email: account.email || null,
          provedor: account.provider,
          criadaEm: new Date(account.createdAt).toISOString(),
          aceiteDosTermos: account.termsAcceptedAt
            ? {
                aceitoEm: new Date(account.termsAcceptedAt).toISOString(),
                versao: account.termsVersion ?? null,
              }
            : null,
          perfil: account.profile,
        }
      : null,
    perfilNaNuvem: cloudProfile,
    dadosNaNuvem: cloudData,
    carteira: read(KEYS.wallet),
    extratoDaCarteira: getSessionUid() === uid ? loadLedger() : null,
    acessorios: read(KEYS.accessories),
    conversasPrivadasLocais: read(KEYS.dmThreads),
    momentosLocais: read(KEYS.moments),
    curtidasMomento: read(KEYS.momentLikes),
    relacoes: read(KEYS.follows),
    contatos: read(KEYS.contacts),
    bloqueados: read(KEYS.blocked),
    apelidosQueDei: read(KEYS.remarks),
    denunciasEnviadas: read(KEYS.reports),
    tarefas: read(KEYS.tasks),
    presentesRecebidos: read(KEYS.receivedGifts),
    familia: read(KEYS.family),
    salasFavoritas: read(KEYS.favorites),
    salasVisitadas: read(KEYS.joinedRooms),
    regiaoAproximada: read(KEYS.myRegion),
    preferenciasNotificacoes: read(KEYS.notif),
    consentimentoMarketing: read(KEYS.marketingConsent),
  };
}

/** Baixa o JSON dos próprios dados (meus-dados-fallou-<uid>.json). */
export async function downloadMyData(uid: string): Promise<void> {
  const data = await buildMyDataExport(uid);
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `meus-dados-fallou-${uid}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

import { getSessionUid, listAccounts } from './auth';
import { getProfileOnCloud } from './db';
import { KEYS, store } from './store';

/**
 * Exportação dos próprios dados (LGPD, art. 18: acesso e portabilidade).
 * Gera um JSON legível com o que o app guarda da pessoa neste aparelho
 * (conta sem hash/salt da senha, perfil, carteira, itens, conversas
 * locais, Momento local, relações, denúncias enviadas, tarefas etc.) e,
 * quando há Supabase, o perfil como está na nuvem. O arquivo é gerado
 * no aparelho e baixado pelo navegador — nada é enviado a terceiros.
 */
export async function buildMyDataExport(uid: string): Promise<Record<string, unknown>> {
  const account = listAccounts().find((a) => a.uid === uid);
  const cloudProfile = await getProfileOnCloud(uid).catch(() => null);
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
    carteira: read(KEYS.wallet),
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

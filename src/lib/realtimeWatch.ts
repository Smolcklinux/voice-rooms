import { getSupabase, uniqueChannelTopic } from './supabase';

/**
 * Vigia em tempo real do painel /pn (entregas de cristais/moldura).
 *
 * Causa raiz do atraso antigo: o App só conferia entregas e banimento
 * na abertura, a cada 60 s e ao voltar para a aba — quem recebia
 * cristais ou era banido só via ao recarregar (ou até 1 min depois).
 *
 * Aqui o Realtime (postgres_changes) avisa NA HORA o INSERT em
 * admin_grants para o meu UID (entrega do painel).
 *
 * `profiles` NÃO é mais assinada (ponte 087): a tabela sai da
 * publication supabase_realtime e as colunas de banimento
 * (ban_reason/banned_by/ban_protocol) saem do grant do cliente —
 * assinar pedindo essas colunas só gerava erro/payload vazio e a
 * ilusão de vigia instantâneo. Banimento/desbanimento e remoção de
 * foto são cobertos pelo polling curto do App (15 s visível, volta
 * para a aba/foco/online, conferência completa ~1x por minuto),
 * que relê o estado pelas vias seguras (getBanStatusResult via
 * my_ban_status/panel_profile_details e getPhotoRemovalStatus via
 * photo_removed_at seguro + my_cloud_profile). Nada no cliente
 * depende do evento de profiles.
 *
 * O evento é só o GATILHO: nenhum valor do payload é usado para
 * creditar saldo. Quem chama reconfere pela leitura normal
 * (redeemPendingGrants, com resgate condicional anti-duplicidade)
 * — payload forjado ou repetido não credita nada em dobro.
 *
 * Pré-requisito no banco: admin_grants na publication
 * supabase_realtime (migração 050). Sem ela, a assinatura falha em
 * silêncio e o polling curto do App continua cobrindo (reserva).
 */
/** 'profile' fica no tipo por compatibilidade com quem chama, mas
 * não é mais emitido: profiles fora da publication pós-087. */
export type PanelEventKind = 'grant' | 'profile';

export function subscribePanelEvents(
  uid: string,
  onEvent: (kind: PanelEventKind) => void,
): () => void {
  const sb = getSupabase();
  const numericUid = Number(uid);
  if (!sb || !Number.isFinite(numericUid) || numericUid <= 0) return () => undefined;
  try {
    const channel = sb
      .channel(uniqueChannelTopic(`fallou-panel-${uid}`))
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'admin_grants',
          filter: `to_uid=eq.${numericUid}`,
          select: ['id', 'to_uid', 'kind', 'amount', 'item_id', 'created_at'],
        },
        () => onEvent('grant'),
      )
      .subscribe();
    return () => {
      void sb.removeChannel(channel);
    };
  } catch {
    // Realtime nunca pode derrubar o app: sem assinatura, o polling
    // curto do App (15 s + voltar para a aba) continua valendo.
    return () => undefined;
  }
}

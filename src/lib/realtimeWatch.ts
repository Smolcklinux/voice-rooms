import { getSupabase, uniqueChannelTopic } from './supabase';

/**
 * Vigia em tempo real do painel /pn (cristais/moldura e banimento).
 *
 * Causa raiz do atraso antigo: o App só conferia entregas e banimento
 * na abertura, a cada 60 s e ao voltar para a aba — quem recebia
 * cristais ou era banido só via ao recarregar (ou até 1 min depois).
 *
 * Aqui o Realtime (postgres_changes) avisa NA HORA:
 * - INSERT em admin_grants para o meu UID (entrega do painel);
 * - UPDATE na minha linha de profiles (banimento/desbanimento e
 *   remoção de foto pela staff).
 *
 * O evento é só o GATILHO: nenhum valor do payload é usado para
 * creditar saldo ou decidir banimento. Quem chama reconfere pela
 * leitura normal (getBanStatus / redeemPendingGrants, com resgate
 * condicional anti-duplicidade) — payload forjado ou repetido não
 * credita nada em dobro. O `select` limita as colunas do payload às
 * do banimento/entrega (nada de e-mail/nascimento, fechados na
 * migração 048).
 *
 * Pré-requisito no banco: migração 050 (profiles e admin_grants na
 * publication supabase_realtime). Sem ela, a assinatura falha em
 * silêncio e o polling curto do App continua cobrindo (reserva).
 */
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
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'profiles',
          filter: `uid=eq.${numericUid}`,
          select: [
            'uid',
            'banned_at',
            'banned_until',
            'ban_reason',
            'banned_by',
            'ban_protocol',
            'photo_removed_at',
          ],
        },
        () => onEvent('profile'),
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

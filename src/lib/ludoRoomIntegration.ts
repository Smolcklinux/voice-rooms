/**
 * Ponte RoomView <-> lobby do Ludo (fusão A+B, fiscal nº 2) — pura,
 * sem React/rede, p/ o RoomView só executar o plano e os testes
 * provarem sucessão/prune sem aparelho.
 *
 * O RoomView NÃO decide regra aqui: ele informa quem está presente
 * (lista já convergida, com a mesma folga da posse do jogo) e
 * retransmite o estado devolvido quando `action === 'retransmit'`,
 * ou fecha a mesa p/ todos quando `action === 'close'`.
 */
import {
  lobbyHostLeft,
  lobbyPruneAbsent,
  lobbyPruneExpired,
  lobbySuccessor,
  type LudoLobbyState,
} from './ludoLobby.ts';

export type LudoLobbyPlan =
  | { action: 'none'; state: LudoLobbyState }
  | { action: 'retransmit'; state: LudoLobbyState }
  | { action: 'close'; state: null };

/**
 * Tick de 1s da AUTORIDADE (hostUid vigente): limpa convite/
 * "querendo" vencidos e cadeirinhas de quem saiu da sala.
 * Sem mudança devolve a mesma referência (não vira broadcast).
 * Quem não é autoridade não chama — só exibe os segundos.
 */
export function planLobbyPruneTick(
  lobby: LudoLobbyState,
  myUid: string,
  presentUids: string[],
  now: number = Date.now(),
): LudoLobbyPlan {
  if (lobby.hostUid !== myUid) return { action: 'none', state: lobby };
  const pruned = lobbyPruneAbsent(lobbyPruneExpired(lobby, now), presentUids, now);
  return pruned === lobby
    ? { action: 'none', state: lobby }
    : { action: 'retransmit', state: pruned };
}

/**
 * Dono ausente CONFIRMADO (folga p/ a lista de presentes convergir
 * já aplicada pelo RoomView, como na posse do jogo): só o sucessor
 * determinístico calculado aplica `lobbyHostLeft` (epoch+1) e
 * retransmite; os demais esperam o estado novo (sanitize recusa o
 * epoch antigo). Sem sucessor presente, quem detectou fecha a mesa
 * p/ todos — nunca fica mesa órfã que ninguém comanda/cancela.
 */
export function planLobbyHostSuccession(
  lobby: LudoLobbyState,
  myUid: string,
  presentUids: string[],
  moderatorUids: string[] = [],
  hostAbsentConfirmed: boolean = false,
  now: number = Date.now(),
): LudoLobbyPlan {
  if (!hostAbsentConfirmed || presentUids.includes(lobby.hostUid)) {
    return { action: 'none', state: lobby };
  }
  const successor = lobbySuccessor(lobby, presentUids, moderatorUids, now);
  if (!successor) return { action: 'close', state: null };
  if (successor !== myUid) return { action: 'none', state: lobby };
  const next = lobbyHostLeft(lobby, presentUids, moderatorUids, now);
  return next
    ? { action: 'retransmit', state: next }
    : { action: 'close', state: null };
}

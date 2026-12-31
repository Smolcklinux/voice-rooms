/** Decisão pura do preflight de criação de sala (correção sala de
 * voz 30/12): só sessão comprovadamente de OUTRO UID barra antes do
 * insert. Sessão null/anônima/sem vínculo (falou_my_uid -> null),
 * erro de rede/RPC ou resposta estranha NÃO barram — quem decide é
 * a RLS do insert, como antes do preflight (usuário novo comum,
 * entrada aberta, não pode regredir). */

export type RoomCreateSession = 'linked' | 'mismatch' | 'unknown';

export function classifyRoomCreateSession(
  myUid: string,
  serverUid: unknown,
  hasError: boolean,
): RoomCreateSession {
  if (hasError) return 'unknown';
  if (serverUid === null || serverUid === undefined || serverUid === '') {
    return 'unknown';
  }
  return String(serverUid) === myUid ? 'linked' : 'mismatch';
}

/** Barra a criação antes do insert só no mismatch comprovado que
 * continua mismatch depois da tentativa de vínculo. */
export function roomCreateBlocked(session: RoomCreateSession): boolean {
  return session === 'mismatch';
}

/** Tenta vincular a sessão atual sempre que ela ainda não é a do
 * perfil — inclusive 'unknown' (falou_my_uid null: perfil vinculado
 * a sessão antiga ou sem auth_id, caso UID 3 em 30/12). Sem isso o
 * insert caía na RLS/trigger e a usuária ouvia "saia e entre de
 * novo", que não resolve. Falha do vínculo NÃO barra sozinha:
 * conta comum sem vínculo continua podendo criar (insert decide). */
export function shouldAttemptRoomCreateLink(session: RoomCreateSession): boolean {
  return session !== 'linked';
}

/** Mensagem acionável quando o servidor recusa criar a sala depois
 * da tentativa automática de vínculo. Nunca manda sair/entrar:
 * sair não muda e-mail confirmado, e-mail do perfil nem cadastro. */
export function roomCreateRefusalMessage(linkErrorMessage: string | null): string {
  const msg = linkErrorMessage ?? '';
  if (/não confirmado|nao confirmado/i.test(msg)) {
    return 'Sua conta ainda precisa confirmar o e-mail para criar a sala. Confirme pelo link enviado ao seu e-mail e toque em criar de novo — não precisa sair da conta.';
  }
  if (/não confere com o perfil|nao confere com o perfil/i.test(msg)) {
    return 'O e-mail desta sessão é diferente do e-mail cadastrado na sua conta, então a sala não foi criada. Use o e-mail da conta ou fale com o suporte Fallou para corrigir o cadastro.';
  }
  if (/perfil de equipe/i.test(msg)) {
    return 'Sua sessão está vinculada a um perfil de equipe e precisa de diagnóstico do painel para criar a sala. Fale com o suporte Fallou — sair e entrar de novo não resolve.';
  }
  if (/sessão verificada necessária|sessao verificada necessaria|sessão sem e-mail|sessao sem e-mail/i.test(msg)) {
    return 'Falta a sessão verificada da sua conta para criar a sala. Entre com o e-mail da conta e toque em criar de novo.';
  }
  return 'O servidor recusou criar a sala nesta conta agora. Toque em criar de novo; se continuar, fale com o suporte Fallou.';
}

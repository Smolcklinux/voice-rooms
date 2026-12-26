/**
 * Identidade da voz (frente sala do UID 1 / vínculo, 2026-12-18):
 * o erro do token LiveKit nunca mais colapsa sala inexistente,
 * sessão, vínculo e bloqueio na mesma frase mandando sair e
 * entrar de novo. Cada código do servidor tem motivo e caminho
 * próprios, e recusa terminal nunca vira caminho sem token (senha,
 * ban e bloqueio valem sempre: não há caminho de voz sem token).
 */

export type VoiceTokenReason =
  | 'not-configured'
  | 'room-not-found'
  | 'room-invalid'
  | 'session-required'
  | 'session-invalid'
  | 'profile-not-linked'
  | 'email-mismatch'
  | 'uid-mismatch'
  | 'registration-incomplete'
  | 'blocked'
  | 'rate-limited'
  | 'password-required'
  | 'network'
  | 'error';

/** Códigos que valem uma tentativa de reparo de vínculo + retry. */
export const VOICE_REPAIRABLE_CODES = new Set([
  'session_required',
  'session_invalid',
  'profile_not_linked',
  'email_mismatch',
  'uid_mismatch',
]);

export function voiceReasonForCode(
  code: string,
  status: number,
  terminal: boolean,
): VoiceTokenReason {
  switch (code) {
    case 'livekit_not_configured':
      return 'not-configured';
    case 'server_not_configured':
      return 'blocked';
    case 'room_not_found':
      return 'room-not-found';
    case 'room_invalid':
      return 'room-invalid';
    case 'session_required':
      return 'session-required';
    case 'session_invalid':
      return 'session-invalid';
    case 'profile_not_linked':
    case 'profile_link_conflict':
      return 'profile-not-linked';
    case 'email_mismatch':
      return 'email-mismatch';
    case 'uid_mismatch':
      return 'uid-mismatch';
    case 'registration_incomplete':
      return 'registration-incomplete';
    case 'password_required':
      return 'password-required';
    case 'rate_limited':
      return 'rate-limited';
    case 'lookup_failed':
    case 'token_failed':
      // Falha de leitura/assinatura no servidor (503): transitória,
      // reconecta com backoff — não é recusa da pessoa nem da sala.
      return 'error';
    case 'room_blacklisted':
    case 'blocked_by_owner':
    case 'room_banned':
    case 'private_room':
    case 'banned':
    case 'uid1_immune':
    case 'owner_immune':
      return 'blocked';
    default:
      break;
  }
  // F2: código desconhecido com 4xx é recusa do servidor
  // (antes de senha/ban inclusive) — terminal, sem alternativa
  // por cima furando a recusa. 5xx/rede seguem compatíveis.
  if (status === 429) return 'rate-limited';
  if (terminal || (status >= 400 && status < 500)) return 'blocked';
  return 'error';
}

/** Recusa terminal: mostrar o erro real, sem alternativa sem token. */
export function isTerminalVoiceReason(reason: VoiceTokenReason): boolean {
  return reason !== 'network' && reason !== 'error' && reason !== 'not-configured';
}

/**
 * Mensagem da tela por motivo — causa real e caminho, sem o
 * genérico "sua sessão expirou, saia e entre de novo" para tudo.
 * `detail` é o motivo já escrito pelo servidor, quando houver.
 */
export function voiceTokenErrorMessage(
  reason: VoiceTokenReason,
  detail?: string,
): string {
  switch (reason) {
    case 'room-not-found':
      return 'Não consegui ligar a voz: esta sala não existe no servidor (pode ser uma sala só deste aparelho). Volte à Festa e tente reparar a sala ou entrar pelo ID atual.';
    case 'room-invalid':
      return 'Não consegui ligar a voz: o código desta sala é inválido. Confira o ID da sala e tente de novo.';
    case 'session-required':
      return 'Não consegui ligar a voz: falta a sessão verificada neste aparelho. Entre com o Google (ou e-mail) da sua conta e tente de novo — sair da conta local não cria essa sessão.';
    case 'session-invalid':
      return 'Não consegui ligar a voz: a sessão verificada expirou ou o e-mail ainda não foi confirmado. Entre de novo com o Google (ou confirme o e-mail) e tente outra vez.';
    case 'profile-not-linked':
      return 'Não consegui ligar a voz: sua sessão ainda não está vinculada a este perfil e o reparo automático não confirmou o vínculo. Confira na aba Vínculo do painel (UID 1) ou entre com o e-mail da conta.';
    case 'email-mismatch':
      return 'Não consegui ligar a voz: o e-mail da sessão aberta é diferente do e-mail deste perfil. Entre com o Google/e-mail da conta — não vinculei nada para não misturar contas.';
    case 'uid-mismatch':
      return 'Não consegui ligar a voz: a sessão aberta pertence a outro usuário do Fallou. Entre com a conta deste perfil; se o vínculo estiver preso em outro perfil, o reparo é na aba Vínculo do painel.';
    case 'registration-incomplete':
      return 'Não consegui ligar a voz: complete seu cadastro para entrar nas salas.';
    case 'password-required':
      return 'Esta sala é protegida por senha. Saia e entre de novo digitando o PIN do dono da sala.';
    case 'rate-limited':
      return 'Não consegui ligar a voz: muitas tentativas seguidas. Espere um minuto e tente de novo.';
    case 'blocked':
      return detail && detail.trim()
        ? `Não consegui ligar a voz: ${detail.trim()}`
        : 'Não consegui ligar a voz: o servidor recusou sua entrada nesta sala.';
    default:
      return 'Não consegui ligar a voz da sala agora. Confira a internet e tente de novo.';
  }
}

export type IdentityPreflight =
  | { kind: 'ready' }
  | { kind: 'no-session' }
  | { kind: 'email-mismatch'; sessionEmail: string }
  | { kind: 'link'; sessionEmail: string };

/**
 * Preflight de identidade antes de pedir o token (e antes do
 * reset de ID do UID 1 no painel): sem sessão, não vincula;
 * sessão de outro e-mail, para sem vincular (nunca mistura
 * contas); mesmo e-mail, chama link_my_auth_id aguardado.
 * UID 1 com sessão do dono vincula mesmo com e-mail local
 * errado; sem e-mail local, o servidor decide com prova.
 */
export const OWNER_SESSION_EMAIL = 'gabrieln0661@gmail.com';

export function identityPreflight(input: {
  uid: string;
  accountEmail?: string | null;
  sessionEmail?: string | null;
}): IdentityPreflight {
  const sessionEmail = (input.sessionEmail ?? '').trim().toLowerCase();
  if (!sessionEmail) return { kind: 'no-session' };
  const accountEmail = (input.accountEmail ?? '').trim().toLowerCase();
  // F6: UID 1 com sessão confirmada do dono vincula mesmo com
  // e-mail local gravado errado — o servidor força a linha do
  // dono pela prova forte; bloquear aqui impedia o reparo.
  if (input.uid === '1' && sessionEmail === OWNER_SESSION_EMAIL) {
    return { kind: 'link', sessionEmail };
  }
  if (accountEmail && accountEmail !== sessionEmail) {
    return { kind: 'email-mismatch', sessionEmail };
  }
  // Sem e-mail local: quem decide é o servidor (link_my_auth_id
  // só vincula com e-mail confirmado igual ao do perfil; sessão
  // de outra pessoa é recusada lá, sem misturar contas).
  return { kind: 'link', sessionEmail };
}

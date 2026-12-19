/**
 * Regras puras da sala no painel /pn (frente sala do UID 1,
 * 2026-12-18) — espelho cliente da matriz do servidor
 * (migração-ponte 086; 066/074 reaplicam idêntico). O servidor
 * continua a autoridade: isto só decide o que a tela habilita e
 * qual explicação escrita aparece quando algo está indisponível.
 * Nenhum botão habilitado pode chamar RPC inexistente nem gerar
 * ID com letras: sem a ponte 086 (legacy_code) o reset fica
 * desabilitado com o motivo, e banir/desbanir sala só existem
 * depois da 074 (colunas banned_*).
 */

export type RoomPanelAction =
  | 'reset-id'
  | 'delete-room'
  | 'ban-room'
  | 'unban-room';

export interface RoomPanelContext {
  /** UID de quem está no painel (sessão aberta neste aparelho). */
  meUid: string;
  /** UID do usuário selecionado; vazio = ninguém selecionado. */
  targetUid: string;
  /**
   * Servidor já tem a implementação numérica
   * (falou_admin_new_room_code_impl da ponte 086/066/074):
   * true = reset gera numérico; false = servidor antigo (033)
   * geraria letras — reset proibido; null = não conferido.
   * legacy_code sozinho NÃO prova: a 063 cria a coluna sem
   * trocar o gerador.
   */
  numericIdReady: boolean | null;
  /**
   * Servidor já tem as colunas banned_* da 074:
   * true = banir/desbanir existem; false = pré-074, RPC
   * inexistente; null = não conferido.
   */
  roomBanReady: boolean | null;
  /**
   * Estado conhecido da sala do alvo: true = banida agora,
   * false = não banida, null = desconhecido (sem sala visível,
   * leitura recusada ou ainda carregando).
   */
  targetRoomBanned: boolean | null;
  /** true = sala existe; false = não tem sala; null = ? */
  targetRoomExists: boolean | null;
}

export interface RoomPanelDecision {
  allowed: boolean;
  /** Explicação escrita quando indisponível; vazia se permitido. */
  reason: string;
}

const ok: RoomPanelDecision = { allowed: true, reason: '' };
const no = (reason: string): RoomPanelDecision => ({ allowed: false, reason });

function isFullPanel(me: number): boolean {
  return me >= 1 && me <= 3;
}

/**
 * Matriz única (cliente e servidor):
 * - Resetar ID: alvo 1 só o próprio UID 1; alvo 2/3 só UID 1;
 *   alvo comum UID 1–3.
 * - Apagar sala: alvo 1 ninguém; alvo 2/3 só UID 1; comum 1–3.
 * - Banir sala: alvo 1 ninguém; alvo 2/3 só UID 1; ninguém bane
 *   a própria sala pelo painel; comum UID 1–3.
 * - Desbanir sala: alvo 1 nunca; alvo 2/3 só UID 1; só quando a
 *   sala está sabidamente banida.
 */
export function roomPanelDecision(
  action: RoomPanelAction,
  ctx: RoomPanelContext,
): RoomPanelDecision {
  const me = Number(ctx.meUid);
  const target = Number(ctx.targetUid);
  if (!ctx.targetUid || !Number.isInteger(target) || target <= 0) {
    return no('Busque e escolha o usuário acima primeiro.');
  }
  if (!isFullPanel(me)) {
    return no('Sala do usuário é só do painel completo (UID 1, 2 ou 3).');
  }

  if (action === 'reset-id') {
    if (target === 1 && me !== 1) {
      return no('Só o próprio UID 1, com a sessão confirmada do dono, reseta o ID da própria sala.');
    }
    if (target >= 2 && target <= 3 && me !== 1) {
      return no('UID 2 e 3 não resetam o ID da sala de UID 2 e 3; só o UID 1.');
    }
    if (target !== 1 && ctx.targetRoomExists === false) {
      return no('Este usuário não tem sala para resetar o ID.');
    }
    if (target !== 1 && ctx.targetRoomExists === null) {
      return no('Ainda não confirmei se este usuário tem sala; aguardando o estado da sala.');
    }
    if (ctx.numericIdReady === false) {
      return no('Reset de ID indisponível: o servidor ainda não recebeu a ponte 086 e geraria um código com letras, divergindo o ID da conta. Nada é gerado até a ponte entrar.');
    }
    if (ctx.numericIdReady === null) {
      return no('Conferindo o servidor antes de liberar o reset de ID…');
    }
    return ok;
  }

  if (action === 'delete-room') {
    if (target === 1) {
      return no('A sala do UID 1 nunca é apagada pelo painel. Para trocar o ID dela, use Resetar ID.');
    }
    if (target >= 2 && target <= 3 && me !== 1) {
      return no('UID 2 e 3 não apagam a sala de UID 2 e 3; só o UID 1.');
    }
    if (ctx.targetRoomExists === false) {
      return no('Este usuário não tem sala para apagar.');
    }
    if (ctx.targetRoomExists === null) {
      return no('Ainda não confirmei se este usuário tem sala; aguardando o estado da sala.');
    }
    if (ctx.numericIdReady === false) {
      return no('Apagar sala indisponível: o servidor ainda não recebeu a ponte 086 e o apagar antigo deixaria o ID preso à conta. Nada é apagado até a ponte entrar.');
    }
    if (ctx.numericIdReady === null) {
      return no('Conferindo o servidor antes de liberar apagar a sala…');
    }
    return ok;
  }

  // Banir/desbanir sala só existem depois da 074: antes disso o
  // botão era fantasma (RPC inexistente) — indisponível escrito.
  if (ctx.roomBanReady === false) {
    return no(action === 'ban-room'
      ? 'Banir só a sala ainda não existe neste servidor (migração 074 pendente). Nada é banido por aqui até ela entrar.'
      : 'Desbanir sala ainda não existe neste servidor (migração 074 pendente) — e a sala do UID 1 nunca é banida.');
  }
  if (ctx.roomBanReady === null) {
    return no('Conferindo o servidor antes de liberar banir/desbanir a sala…');
  }

  if (ctx.targetRoomExists === false) {
    return no('Este usuário não tem sala para banir ou desbanir.');
  }
  if (ctx.targetRoomExists === null && target !== 1) {
    return no('Ainda não confirmei se este usuário tem sala; aguardando o estado da sala.');
  }

  if (action === 'ban-room') {
    if (target === 1) {
      return no('A sala do UID 1 nunca é banida.');
    }
    if (target === me) {
      return no('Você não bane a própria sala pelo painel.');
    }
    if (target >= 2 && target <= 3 && me !== 1) {
      return no('UID 2 e 3 não banem a sala de UID 2 e 3; só o UID 1.');
    }
    if (ctx.targetRoomBanned === true) {
      return no('Esta sala já está suspensa. Para liberar, use Desbanir a sala.');
    }
    if (ctx.targetRoomBanned === null) {
      return no('Não consegui confirmar o estado desta sala no servidor; banir fica indisponível até conferir.');
    }
    return ok;
  }

  // unban-room
  if (target === 1) {
    return no('A sala do UID 1 nunca é banida, então não há o que desbanir.');
  }
  if (target >= 2 && target <= 3 && me !== 1) {
    return no('UID 2 e 3 não mexem no ban da sala de UID 2 e 3; só o UID 1.');
  }
  if (ctx.targetRoomBanned === false) {
    return no('Esta sala não está banida; não há o que desbanir.');
  }
  if (ctx.targetRoomBanned === null) {
    return no('Não consegui confirmar se esta sala está banida; desbanir fica indisponível até conferir.');
  }
  return ok;
}

/** ID de sala novo válido: só números, 6 dígitos. */
export function isNumericRoomCode(code: unknown): code is string {
  return typeof code === 'string' && /^[0-9]{6}$/.test(code);
}

export type PanelRpcErrorKind =
  | 'missing-migration'
  | 'session-link'
  | 'hierarchy'
  | 'no-room'
  | 'other';

/**
 * Classifica o erro da RPC do painel sem achatar tudo no mesmo
 * genérico: função ausente (migração pendente), sessão/vínculo,
 * hierarquia e sem-sala têm caminhos diferentes na tela.
 */
export function classifyPanelRpcError(message: string): PanelRpcErrorKind {
  const m = (message ?? '').toLowerCase();
  if (
    /could not find the function|function .* does not exist|pgrst202|schema cache/.test(m)
  ) {
    return 'missing-migration';
  }
  if (
    /sessão verificada|dono confirmado|não confere com o perfil|já vinculada a outro perfil|vínculo|permission denied|jwt|not authenticated/.test(m)
  ) {
    return 'session-link';
  }
  if (
    /só o próprio uid 1|só o uid 1|uid 2 e 3 não|nunca é|não bane a própria|só o painel|indisponível neste servidor|ponte 086 revertida/.test(m)
  ) {
    return 'hierarchy';
  }
  if (/não tem sala|sala não encontrada|perfil não encontrado/.test(m)) {
    return 'no-room';
  }
  return 'other';
}

/** Mensagem honesta por classe de erro, sem texto técnico cru. */
export function panelRpcErrorMessage(
  message: string,
  fallback: string,
): string {
  const kind = classifyPanelRpcError(message);
  if (kind === 'missing-migration') {
    return 'Esta ação ainda não está ativa no servidor (migração pendente). Nada foi feito.';
  }
  if (kind === 'session-link') {
    return 'Sua sessão verificada não foi aceita para esta ação. Confira o vínculo na aba Vínculo do painel e entre com o Google da conta; nada foi feito.';
  }
  // Hierarquia e sem-sala já vêm escritos em português pelo
  // servidor: mostrar a regra real, não um genérico.
  const clean = (message ?? '').trim();
  if (
    (kind === 'hierarchy' || kind === 'no-room') &&
    clean.length > 0 &&
    clean.length <= 240 &&
    !/supabase|postgres|postgrest|schema|relation|does not exist|violates|duplicate key|syntax|column|table|function|rpc|sql|jwt|auth/i.test(clean)
  ) {
    return clean;
  }
  return fallback;
}

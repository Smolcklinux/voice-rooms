/**
 * Decisões puras do cadastro (sem Supabase, sem storage) — testáveis
 * isoladas em tests/cadastro-uid1-conta-existente.test.mjs.
 *
 * Causa raiz do bug "conta resetada barra no cadastro" (2026-12-17):
 * o UID 1 era tratado como "sempre completo" no cliente
 * (isProfileIncomplete, loadGoogleSessionProfile e
 * syncSessionProfileToCloud tinham isenção para o UID 1). Depois do
 * reset, o dono entrava pelo Google, ganhava o UID 1 com nome vazio,
 * pulava a tela "Complete seu cadastro" e caía no app sem cadastro —
 * ou, tentando cadastrar pelo e-mail, batia na trava de e-mail
 * reservado / "já tem conta". Conta comum incompleta existente neste
 * aparelho também era barrada com "já tem conta" ao refazer o
 * cadastro, em vez de completar o mesmo UID.
 *
 * Regras aqui:
 * - Dono VERIFICADO (sessão Google com o e-mail reservado) recria e
 *   completa sempre como UID 1 — nuvem/local/alocação divergente
 *   nunca rebaixa o dono para UID comum.
 * - Usuário comum NUNCA vira UID 1: nuvem/local/alocação apontando
 *   UID 1 para outro e-mail é inconsistência com erro específico
 *   visível, nunca adoção silenciosa nem null mudo.
 * - Completude do cadastro é igual para todos, UID 1 inclusive:
 *   nome, gênero, nascimento 18+, país e foto (só a bio é opcional).
 *   Quem já tem tudo não vê a tela; quem foi resetado completa.
 * - Erro de sincronização do cadastro vira mensagem específica
 *   (UID reservado, UID aposentado, e-mail vinculado, sessão não
 *   verificada), nunca "sem conexão" genérico para recusa de regra.
 */

/** E-mail do Gabriel (dono, UID 1). Só o login Google verificado
 * com este e-mail prova o dono; e-mail digitado nunca prova. */
export const OWNER_EMAIL = 'gabrieln0661@gmail.com';
export const OWNER_UID = '1';
/** Piso do UID comum (reset aprovado por Gabriel em 2026-12-16). */
export const FIRST_USER_UID = 100000;

export const RESERVED_OWNER_MESSAGE =
  'Este e-mail é do dono do app (UID 1). Toque em "Continuar com o Google" para recriar ou completar sua conta — cadastro por senha não cria o UID 1.';

export function isOwnerEmail(email: string | null | undefined): boolean {
  return (email ?? '').trim().toLowerCase() === OWNER_EMAIL;
}

/** UID que um usuário comum pode ter: equipe 2–50 ou comum ≥ piso. */
export function isCommonOrStaffUid(uid: string | null | undefined): boolean {
  if (!uid || !/^\d+$/.test(uid)) return false;
  const n = Number(uid);
  return (n >= 2 && n <= 50) || n >= FIRST_USER_UID;
}

export type NormalizedGender =
  | 'masculino'
  | 'feminino'
  | 'outro'
  | 'prefiro-nao-dizer';

/**
 * Gênero como o cliente usa (lowercase), lendo também o formato
 * capitalizado que a produção anterior gravou ('Masculino',
 * 'Feminino', 'Outro', 'Prefiro não dizer'). Escrita nova é sempre
 * este valor lowercase — a ponte 087 normaliza no servidor, mas o
 * cliente não manda capitalizado para bater no check dela.
 */
export function normalizeGender(
  value: string | null | undefined,
): NormalizedGender | undefined {
  const v = (value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s_]+/g, '-');
  if (v === 'masculino' || v === 'feminino' || v === 'outro') return v;
  if (v === 'prefiro-nao-dizer') return v;
  return undefined;
}

export type RegistrationUidDecision =
  | {
      ok: true;
      uid: string;
      isOwner: boolean;
      /** UID divergente que a conta tinha (nuvem/local) e deve ser
       * abandonado em favor do UID decidido — só para o dono, cujo
       * UID certo é sempre o 1. Nada é apagado: dados locais são
       * remapeados para o UID 1 por quem chama. */
      staleUid?: string;
    }
  | { ok: false; code: 'uid1-not-owner' | 'uid-invalid' | 'uid-unavailable'; message: string };

/**
 * Decide o UID do cadastro/login Google a partir do que já existe.
 * `allocatedUid` é o UID recém-alocado no servidor (quando não havia
 * nuvem nem conta local); para o dono ele nem é consultado.
 */
export function decideRegistrationUid(input: {
  /** E-mail da sessão verificada (Google/Auth), nunca o digitado. */
  verifiedEmail: string;
  cloudUid?: string | null;
  localUid?: string | null;
  allocatedUid?: string | null;
}): RegistrationUidDecision {
  if (isOwnerEmail(input.verifiedEmail)) {
    const stale = [input.cloudUid, input.localUid, input.allocatedUid].find(
      (u) => u && u !== OWNER_UID,
    );
    return { ok: true, uid: OWNER_UID, isOwner: true, staleUid: stale ?? undefined };
  }
  const candidate = input.cloudUid ?? input.localUid ?? input.allocatedUid ?? null;
  if (candidate === OWNER_UID) {
    return {
      ok: false,
      code: 'uid1-not-owner',
      message:
        'Encontramos um cadastro com o ID 1 (dono do app) ligado a esta conta, mas este login não é o do dono. Saia, entre com a sua conta e, se continuar, avise o suporte — nenhum dado foi apagado.',
    };
  }
  if (!candidate) {
    return {
      ok: false,
      code: 'uid-unavailable',
      message:
        'Não consegui reservar seu ID no servidor agora. Confira a conexão e toque em entrar de novo — sua conta não foi duplicada.',
    };
  }
  if (!isCommonOrStaffUid(candidate)) {
    return {
      ok: false,
      code: 'uid-invalid',
      message: `O ID ${candidate} desta conta não é válido no Fallou. Entre de novo e, se continuar, avise o suporte — nenhum dado foi apagado.`,
    };
  }
  return { ok: true, uid: candidate, isOwner: false };
}

/**
 * O servidor devolveu um UID diferente do pedido no cadastro
 * (register_profile da migração 061 ou colisão): adotar só é seguro
 * quando ninguém cruza a fronteira do UID 1. Dono rebaixado para
 * comum (ex.: UID 1 aposentado no reset) e comum promovido a UID 1
 * são recusados com erro específico — nunca adoção silenciosa.
 */
export function decideServerUidChange(input: {
  email: string;
  requestedUid: string;
  serverUid: string;
}): { adopt: true } | { adopt: false; message: string } {
  const owner = isOwnerEmail(input.email);
  if (!owner && (input.serverUid === OWNER_UID || input.requestedUid === OWNER_UID)) {
    return {
      adopt: false,
      message:
        'O servidor tentou entregar o ID 1 (dono do app) para uma conta comum. O cadastro foi interrompido por segurança; entre de novo e avise o suporte se continuar.',
    };
  }
  if (input.serverUid === input.requestedUid) return { adopt: true };
  if (owner && input.serverUid !== OWNER_UID) {
    return {
      adopt: false,
      message:
        'O servidor não devolveu o ID 1 para a conta do dono (ele pode estar aposentado depois do reset). Nada foi criado como usuário comum; avise o suporte para liberar o ID 1.',
    };
  }
  if (!isCommonOrStaffUid(input.serverUid) && input.serverUid !== OWNER_UID) {
    return {
      adopt: false,
      message: `O servidor devolveu um ID inválido (${input.serverUid}). Tente de novo; se continuar, avise o suporte.`,
    };
  }
  return { adopt: true };
}

export interface RegistrationFields {
  name?: string | null;
  gender?: string | null;
  birthDate?: string | null;
  /** Idade guardada (conta antiga menor de idade não trava de novo). */
  age?: number | null;
  country?: string | null;
  avatarUrl?: string | null;
}

/**
 * Campos que faltam para o cadastro estar completo — mesma regra
 * para UID 1 e usuário comum. `ageFromBirthDate` e `isValidCountry`
 * entram por parâmetro para este módulo continuar puro.
 */
export function registrationMissingFields(
  p: RegistrationFields,
  helpers: {
    ageFromBirthDate: (birthDate?: string) => number | null;
    isValidCountry: (country: string | null | undefined) => boolean;
    /** Gate de foto estrita do avatar (safeImageUrl no auth):
     * vídeo/voz/gif/svg no lugar da foto não completa cadastro.
     * Ausente = só presença, para chamador antigo não quebrar. */
    isValidPhotoUrl?: (url: string | null | undefined) => boolean;
  },
): string[] {
  const missing: string[] = [];
  if ((p.name ?? '').trim().length < 2) missing.push('nome');
  if (!normalizeGender(p.gender)) missing.push('gênero');
  const age = helpers.ageFromBirthDate(p.birthDate ?? undefined);
  if (age == null || (age < 18 && age !== p.age)) missing.push('data de nascimento (18+)');
  if (!helpers.isValidCountry(p.country)) missing.push('país');
  if (!p.avatarUrl || (helpers.isValidPhotoUrl && !helpers.isValidPhotoUrl(p.avatarUrl))) {
    missing.push('foto');
  }
  return missing;
}

/**
 * Recusa de regra do servidor ao gravar o cadastro -> mensagem
 * específica para a tela. Null = não é recusa conhecida (rede etc.),
 * quem chama usa a mensagem genérica de conexão.
 */
export function classifyRegistrationSyncError(
  message: string | null | undefined,
  code?: string | null,
): string | null {
  const m = (message ?? '').toLowerCase();
  const c = (code ?? '').trim().toUpperCase();
  if (!m && !c) return null;
  // Schema da ponte ainda não aplicado (coluna/função ausente no
  // PostgREST): não é internet nem dado errado — o cadastro fica
  // pendente neste aparelho até o servidor receber a atualização.
  if (
    c === 'PGRST204' || c === '42703' || c === 'PGRST202' || c === '42883' ||
    /could not find the .* (column|function)|column .* does not exist|function .* does not exist|schema cache/.test(m)
  ) {
    return 'O servidor ainda não recebeu a atualização do cadastro (ponte 087). Seu cadastro ficou guardado neste aparelho; tente concluir de novo depois da atualização — não crie outra conta.';
  }
  // Frases EXATAS da ponte 087 (register_profile/link_my_auth_id)
  // vêm ANTES do 42501 genérico: quase toda recusa de regra dela
  // usa errcode 42501, e cair no genérico de sessão mandava a
  // pessoa sair/entrar em loop por um dado que ela pode corrigir.
  // UID ocupado ANTES de "outro e-mail": "O UID 1 já existe ligado
  // a outro e-mail" é ID ocupado (diagnóstico do painel), não
  // e-mail divergente da sessão — cair no divergente mandava o
  // dono sair/entrar com outra conta em loop.
  if (
    /uid 1 já existe ligado a outro e-?mail|uid ocupado|id ocupado|uid já (existe|está)|id já (existe|está)|profiles_pkey|duplicate key.*\buid\b/.test(m) ||
    // 23505 de e-mail (profiles_email_key) NÃO é UID ocupado: ele
    // cai no "já existe conta com este e-mail" mais abaixo.
    (c === '23505' && /\buid\b|profiles_pkey/.test(m) && !/email/.test(m))
  ) {
    return 'Este ID já está ocupado por outra conta no servidor. Nada foi gravado por cima dela; saia e entre com a sua conta — se continuar, avise o suporte.';
  }
  // Corrida de cadastro: transitório de verdade — o cliente
  // retenta uma vez (db.ts) e, se persistir, a tela manda tentar
  // de novo agora, nunca tratar como dado errado/permanente.
  if (/cadastro concorrente/.test(m)) {
    return 'Cadastro concorrente no servidor: outra tentativa chegou ao mesmo tempo. É transitório — tente concluir de novo agora; nenhum dado foi apagado e não crie outra conta.';
  }
  // A conta desta sessão já nasceu na corrida: idempotente —
  // reabrir entra nela, nunca criar outra por cima.
  if (/conta já cadastrada nesta sessão|conta ja cadastrada nesta sessao/.test(m)) {
    return 'Conta já cadastrada nesta sessão: reabra o aplicativo para entrar nela. O cadastro já existe; não crie outra conta e nenhum dado foi apagado.';
  }
  // Rollback da 087: cadastro indisponível no servidor (regra do
  // servidor, não sessão nem internet) — pendente guardado neste
  // aparelho, tentar mais tarde, sem loop de sair/entrar.
  if (/cadastro temporariamente indisponível|cadastro temporariamente indisponivel/.test(m)) {
    return 'Cadastro temporariamente indisponível no servidor (ponte 087 revertida). Seu cadastro ficou guardado neste aparelho; tente de novo mais tarde — não crie outra conta e nenhum dado foi apagado.';
  }
  // Vínculo preso em perfil de equipe / vínculo indisponível no
  // rollback: diagnóstico do painel / esperar o servidor, nunca
  // sair/entrar em loop (o auth classifica o link; aqui cobre
  // quem classifica pelo cadastro).
  if (/sessão vinculada a perfil de equipe|sessao vinculada a perfil de equipe/.test(m)) {
    return 'Esta sessão está vinculada a perfil de equipe: o vínculo precisa de diagnóstico do painel. Avise o suporte; sair e entrar de novo não resolve e nenhum dado foi apagado.';
  }
  if (/vínculo de sessão temporariamente indisponível|vinculo de sessao temporariamente indisponivel/.test(m)) {
    return 'Vínculo de sessão temporariamente indisponível no servidor (ponte 087 revertida). Nenhum dado foi apagado; o vínculo entra quando o servidor voltar — sair e entrar de novo não resolve agora.';
  }
  // E-mail divergente da sessão: a correção é entrar com a conta
  // certa, não só "entrar de novo".
  if (
    /e-?mail da sessão não confere com o perfil|e-?mail da sessao nao confere com o perfil|não confere com o perfil|nao confere com o perfil|sessão e e-?mail apontam para perfis diferentes|sessao e e-?mail apontam para perfis diferentes|e-?mail divergente|e-?mail diferente|diverge da sessão|não corresponde à sessão|nao corresponde a sessao|session email|email mismatch|já está vinculado a outra sessão|ja esta vinculado a outra sessao|vinculado a outra|outro e-?mail/.test(m)
  ) {
    return 'O e-mail deste cadastro é diferente do e-mail da sessão aberta. Saia, entre com a conta certa para completar o cadastro dela — não crie outra conta e nenhum dado foi apagado.';
  }
  if (/o gênero é escolhido no cadastro e não pode ser alterado|gênero.*não pode ser alterado|gênero é escolhido|genero.*nao pode ser alterado/.test(m)) {
    return 'O gênero já foi escolhido neste cadastro e não pode ser alterado. Os outros dados foram mantidos.';
  }
  if (/gênero inválido|genero invalido/.test(m)) {
    return 'Escolha um gênero válido para concluir o cadastro.';
  }
  if (/esse nome é reservado ao fallou oficial|nome.*reservado|reservado ao fallou/.test(m)) {
    return 'Esse nome é reservado ao Fallou Oficial. Escolha outro nome de usuário para concluir o cadastro.';
  }
  if (/nome precisa de pelo menos 2 letras/.test(m)) {
    return 'O nome precisa de pelo menos 2 letras para concluir o cadastro.';
  }
  if (/a data de nascimento não pode ser alterada|data de nascimento não pode ser alterada|data de nascimento nao pode ser alterada/.test(m)) {
    return 'A data de nascimento já foi registrada neste cadastro e não pode ser alterada pelo aplicativo.';
  }
  if (/o fallou é só para maiores de 18 anos|maiores de 18/.test(m)) {
    return 'O Fallou é só para maiores de 18 anos.';
  }
  if (/país inválido|pais invalido/.test(m)) {
    return 'País inválido: escolha um país da lista para concluir o cadastro.';
  }
  if (/pet inválido|pet invalido/.test(m)) {
    return 'Pet inválido: escolha um dos pets do Fallou para concluir o cadastro.';
  }
  if (/foto inválida|foto invalida/.test(m)) {
    return 'Foto inválida: envie a foto pelo aplicativo para concluir o cadastro.';
  }
  if (/versão dos termos inválida|versao dos termos invalida|aceite os termos atuais/.test(m)) {
    return 'Aceite os termos atuais para concluir o cadastro.';
  }
  if (/idioma inválido|idioma invalido/.test(m)) {
    return 'Idioma inválido: escolha um idioma da lista para concluir o cadastro.';
  }
  if (/vibe inválida|vibe invalida/.test(m)) {
    return 'Vibe inválida: escolha uma vibe da lista para concluir o cadastro.';
  }
  if (/interesses demais/.test(m)) {
    return 'Interesses demais ou longos demais: reduza a lista para concluir o cadastro.';
  }
  if (/uid 1 só é do dono confirmado|uid 1 so e do dono confirmado|conta do dono só grava como uid 1|uid de equipe não nasce pelo cadastro|staff novo é impossível/.test(m)) {
    return 'O servidor recusou gravar este ID: ele é reservado. Se você é o dono, entre com o botão Google (a sessão verificada é a prova do UID 1); usuário comum nunca recebe ID de administrador.';
  }
  if (/uid reservado|reservado para administradores/.test(m)) {
    return 'O servidor recusou gravar este ID: ele é reservado. Se você é o dono, entre com o botão Google (a sessão verificada é a prova do UID 1); usuário comum nunca recebe ID de administrador.';
  }
  if (/aposentado/.test(m)) {
    return 'Este ID foi aposentado no reset e o servidor não deixa reutilizá-lo. Se você é o dono (UID 1), avise o suporte para liberar o ID 1; nenhum dado foi apagado.';
  }
  if (/e-?mail da sessão não confirmado|e-?mail da sessao nao confirmado|sessão sem e-?mail real|sessao sem e-?mail real/.test(m)) {
    return 'Sua sessão ainda não tem o e-mail confirmado para concluir o cadastro. Confirme seu e-mail pelo link enviado e tente outra vez; nenhum dado foi apagado.';
  }
  if ((/duplicate key|already exists|unique/.test(m) && /email/.test(m)) || /e-?mail já (existe|cadastrado)/.test(m)) {
    return 'Já existe uma conta com este e-mail. Entre com ela para completar o cadastro no mesmo ID — não é preciso criar outra.';
  }
  // UID ocupado já foi classificado no topo (antes de "outro
  // e-mail"): nunca grava por cima nem inventa outro ID em
  // silêncio neste aparelho.
  // Check do servidor (23514): dado fora da regra (gênero, país,
  // nascimento, termos) — repetir igual não resolve.
  if (c === '23514' || /check constraint|violates check|check_violation/.test(m)) {
    return 'Uma regra do servidor recusou um dado do cadastro (gênero, país, nascimento ou termos). Confira os dados e tente concluir de novo; nenhum dado foi apagado.';
  }
  if (c === '23505') {
    return 'Já existe um cadastro com estes dados no servidor. Entre com a sua conta para completar o cadastro no mesmo ID — não crie outra.';
  }
  // Genérico de sessão/permissão por ÚLTIMO: só o que não casou
  // com nenhuma frase específica acima.
  if (/sessão verificada necessária|sessao verificada necessaria|sessão verificada|not authenticated|jwt|permission denied|row-level security|row level security/.test(m) || c === '42501') {
    return 'Sua sessão ainda não está verificada/vinculada para concluir o cadastro. Entre de novo com a sua conta (ou confirme seu e-mail pelo link enviado) e tente outra vez; nenhum dado foi apagado.';
  }
  return null;
}

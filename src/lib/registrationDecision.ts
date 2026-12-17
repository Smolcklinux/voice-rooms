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
  },
): string[] {
  const missing: string[] = [];
  if ((p.name ?? '').trim().length < 2) missing.push('nome');
  if (!p.gender) missing.push('gênero');
  const age = helpers.ageFromBirthDate(p.birthDate ?? undefined);
  if (age == null || (age < 18 && age !== p.age)) missing.push('data de nascimento (18+)');
  if (!helpers.isValidCountry(p.country)) missing.push('país');
  if (!p.avatarUrl) missing.push('foto');
  return missing;
}

/**
 * Recusa de regra do servidor ao gravar o cadastro -> mensagem
 * específica para a tela. Null = não é recusa conhecida (rede etc.),
 * quem chama usa a mensagem genérica de conexão.
 */
export function classifyRegistrationSyncError(
  message: string | null | undefined,
): string | null {
  const m = (message ?? '').toLowerCase();
  if (!m) return null;
  if (/uid reservado|reservado para administradores/.test(m)) {
    return 'O servidor recusou gravar este ID: ele é reservado. Se você é o dono, entre com o botão Google (a sessão verificada é a prova do UID 1); usuário comum nunca recebe ID de administrador.';
  }
  if (/aposentado/.test(m)) {
    return 'Este ID foi aposentado no reset e o servidor não deixa reutilizá-lo. Se você é o dono (UID 1), avise o suporte para liberar o ID 1; nenhum dado foi apagado.';
  }
  if (/já está vinculado a outra sessão|vinculado a outra/.test(m)) {
    return 'Este e-mail já está vinculado a outra sessão. Saia e entre com a conta certa para completar o cadastro dela — não crie outra conta.';
  }
  if (/sessão verificada necessária|confirme seu e-mail para se cadastrar/.test(m)) {
    return 'Sua sessão ainda não está verificada para concluir o cadastro. Confirme seu e-mail pelo link enviado (ou entre com o Google) e tente de novo.';
  }
  if (/duplicate key|already exists|unique/.test(m) && /email/.test(m)) {
    return 'Já existe uma conta com este e-mail. Entre com ela para completar o cadastro no mesmo ID — não é preciso criar outra.';
  }
  if (/nome.*reservado|reservado ao fallou/.test(m)) {
    return 'Esse nome é reservado ao Fallou Oficial. Escolha outro nome de usuário para concluir o cadastro.';
  }
  if (/gênero.*não pode ser alterado|gênero é escolhido/.test(m)) {
    return 'O gênero já foi escolhido neste cadastro e não pode ser alterado. Os outros dados foram mantidos.';
  }
  if (/data de nascimento não pode ser alterada/.test(m)) {
    return 'A data de nascimento já foi registrada neste cadastro e não pode ser alterada pelo aplicativo.';
  }
  if (/maiores de 18/.test(m)) {
    return 'O Fallou é só para maiores de 18 anos.';
  }
  return null;
}

/**
 * Assinatura do aviso global (ponte 095): quem assina é o SERVIDOR.
 *
 * `active_announcements` e `admin_list_announcements` devolvem
 * `signature` calculada no banco a partir de `created_by`:
 * UID 1 assina "Fallou Oficial" puro; UID 2/3 assinam
 * "Equipe Fallou · UID n" — nunca oficial puro.
 *
 * O cliente consome essa assinatura, mas confere o par
 * (created_by, signature) antes de mostrar: assinatura presente e
 * divergente do autor, ou autor fora de 1–3, descarta o aviso
 * inteiro (fail-closed — nenhum caminho exibe "Fallou Oficial"
 * sem UID 1 por trás). Servidor anterior à 095 não manda
 * `signature`: aí a assinatura é derivada de `created_by`, que
 * já vinha só da RPC do painel (comportamento de hoje, sem
 * regressão antes da janela da 095).
 */

export const OFFICIAL_SIGNATURE = 'Fallou Oficial';

/** Assinatura esperada para o autor, ou null fora de UID 1–3. */
export function expectedAnnouncementSignature(createdBy: string): string | null {
  if (createdBy === '1') return OFFICIAL_SIGNATURE;
  if (createdBy === '2' || createdBy === '3') return `Equipe Fallou · UID ${createdBy}`;
  return null;
}

/**
 * Resolve a assinatura exibível do aviso:
 * - autor fora de 1–3 → null (descartar o aviso);
 * - `signature` do servidor presente → só vale se for EXATAMENTE a
 *   esperada para o autor; divergente → null (descartar);
 * - sem `signature` (servidor pré-095) → deriva do autor.
 */
export function resolveAnnouncementSignature(
  createdBy: string,
  serverSignature: unknown,
): string | null {
  const expected = expectedAnnouncementSignature(createdBy);
  if (!expected) return null;
  if (serverSignature === undefined || serverSignature === null) return expected;
  return serverSignature === expected ? expected : null;
}

/** Selo oficial só com a assinatura oficial resolvida (UID 1). */
export function isOfficialAnnouncementSignature(signature: string): boolean {
  return signature === OFFICIAL_SIGNATURE;
}

import { canonicalUid } from '../lib/staff';

/**
 * Selos de administrador: check de verificado (como o das redes sociais)
 * + selo "Admin" ao lado do nome. Só aparece para UID canônico 1–50
 * (o Gabriel é o UID 1). Usuário comum não tem selo nenhum, e a prop
 * `isAdmin` NÃO cria selo: boolean vindo de cache/nuvem/wire não
 * sobrescreve UID comum nem UID não canônico ("01", "1e1", " 1") —
 * check-up 2026-12-16, M1. `isAdmin={false}` explícito continua
 * escondendo (ex.: painel retirado confirmado por quem chama).
 * É só visual — quem é admin continua sendo definido pelo UID.
 */
/** Emblema "Oficial" — o mesmo selo do canal Fallou Oficial na DM.
 * Gabriel pediu (2026-12-12) que a conta do ID 1 apareça na DM igual ao
 * Fallou Oficial, com esse emblema do lado do nome. Quando quem chama
 * passa o `uid` da pessoa, o emblema só aparece para o UID 1 canônico;
 * sem `uid`, é o selo do próprio canal oficial. */
export function OfficialBadge({ uid }: { uid?: string } = {}) {
  if (uid !== undefined && canonicalUid(uid) !== 1) return null;
  return (
    <span className="shrink-0 rounded-full bg-paper/10 px-2 py-0.5 text-[11px] font-medium leading-none text-mist ring-1 ring-paper/20">
      Oficial
    </span>
  );
}

export function AdminBadges({
  uid,
  isAdmin,
  size = 16,
}: {
  uid: string;
  isAdmin?: boolean;
  size?: number;
}) {
  const n = canonicalUid(uid);
  const admin = n !== null && n >= 1 && n <= 50 && isAdmin !== false;
  if (!admin) return null;
  // UID 1 já tem o check de verificado + a TAG Oficial: o selo azul "Admin"
  // é redundante, então para ele só aparece o check. Os outros admins
  // (UID 2–50) continuam com check + selo "Admin".
  const showAdminPill = n !== 1;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 align-middle" aria-label="Administrador verificado">
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <path
          d="M12 1.8 14.5 4l3.2-.3 1 3.1 2.9 1.4-1.4 2.9 1.4 2.9-2.9 1.4-1 3.1-3.2-.3L12 20.2 9.5 18l-3.2.3-1-3.1-2.9-1.4L3.8 11 2.4 8.1l2.9-1.4 1-3.1 3.2.3L12 1.8Z"
          fill="#3b82f6"
        />
        <path
          d="m8.2 12.2 2.5 2.5 5.1-5.4"
          stroke="#fff"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </svg>
      {showAdminPill && (
        <span className="rounded-full bg-[#3b82f6]/20 px-2 py-0.5 text-[11px] font-medium leading-none text-[#7cb3ff] ring-1 ring-[#3b82f6]/40">
          Admin
        </span>
      )}
    </span>
  );
}

import { canonicalUid } from '../lib/staff';
import { SealBadge, type SealKind } from './SealBadge';

export { SealBadge, type SealKind };

/**
 * Hierarquia do servidor ao lado do nome, com os selos reais do Gemini
 * aprovados por Gabriel em 2026-12-16 (`src/assets/sealArt.ts`, via
 * SealBadge preguiçoso). Selo deriva SÓ do UID canônico/canal/cargo na
 * sala — nunca de nome, bio ou item comprável:
 * - UID 1 (dono): selo `dono` + "Dono do Fallou";
 * - UID 2/3 (Super Admin): selo `equipe` + "Super Admin";
 * - UID 4–50 (staff): selo `staff` + "Equipe" (Admin 4–10 /
 *   Moderador 11–50 no texto acessível/tooltip);
 * - canal Fallou Oficial (UID 0, sem pessoa): selo `oficial` +
 *   "Oficial" — pessoa nenhuma recebe o selo oficial, nem o UID 1
 *   (ele já tem o selo de dono; sem duplicar);
 * - dono/admin daquela sala: selo `sala` via RoomSealBadge;
 * - comum: nenhum selo de cargo.
 * A prop `isAdmin` NÃO cria selo: boolean vindo de cache/nuvem/wire
 * não sobrescreve UID comum nem UID não canônico ("01", "1e1", " 1")
 * — check-up 2026-12-16, M1. `isAdmin={false}` explícito continua
 * escondendo (ex.: painel retirado confirmado por quem chama).
 * É só visual — quem é admin continua sendo definido pelo UID.
 * O selo real substitui o check SVG e a pílula antiga não duplica:
 * fica selo pequeno (14–20px) + rótulo textual, legível em fundo
 * escuro e claro (pílula escura com texto claro).
 */

/** Emblema "Oficial" — só do canal Fallou Oficial (UID 0 / sem `uid`
 * de pessoa, como a thread oficial da DM). Passando `uid` de pessoa,
 * só o canal "0" mostra; qualquer pessoa (inclusive UID 1, que usa o
 * selo de dono do AdminBadges) não recebe selo oficial. */
export function OfficialBadge({
  uid,
  size = 16,
}: { uid?: string; size?: number } = {}) {
  if (uid !== undefined && uid !== '0') return null;
  return (
    <SealBadge
      kind="oficial"
      label="Oficial"
      aria="Canal oficial do Fallou"
      size={size}
      labelClassName="bg-[#2a2438] text-[#e9e4f5] ring-violet-300/40"
    />
  );
}

export function AdminBadges({
  uid,
  isAdmin,
  size = 18,
}: {
  uid: string;
  isAdmin?: boolean;
  size?: number;
}) {
  const n = canonicalUid(uid);
  const admin = n !== null && n >= 1 && n <= 50 && isAdmin !== false;
  if (!admin) return null;
  const tier: { kind: SealKind; label: string; aria: string; cls: string } =
    n === 1
      ? {
          kind: 'dono',
          label: 'Dono do Fallou',
          aria: 'Dono do Fallou verificado',
          cls: 'bg-[#3b1470] text-[#ddd6fe] ring-[#8b5cf6]/70',
        }
      : n <= 3
        ? {
            kind: 'equipe',
            label: 'Super Admin',
            aria: 'Super Admin verificado',
            cls: 'bg-[#4c1d95] text-[#ddd6fe] ring-[#8b5cf6]/60',
          }
        : {
            kind: 'staff',
            label: 'Equipe',
            aria:
              n <= 10
                ? 'Admin da Equipe Fallou verificado'
                : 'Moderador da Equipe Fallou verificado',
            cls: 'bg-[#1e3a5f] text-[#bfdbfe] ring-[#3b82f6]/50',
          };
  return (
    <SealBadge
      kind={tier.kind}
      label={tier.label}
      aria={tier.aria}
      size={size}
      labelClassName={tier.cls}
    />
  );
}

/** Cargo dentro daquela sala (não é cargo do servidor): dono da sala
 * ou admin da sala. Quem chama confirma o cargo na sala e passa
 * `role` (ou `isOwner`/`isRoomAdmin`); sem cargo, nada aparece.
 * Não confundir com AdminBadges (UID 1–50). */
export type RoomSealRole = 'owner' | 'admin' | 'dono' | 'host' | 'administrador';

export function RoomSealBadge({
  role,
  isOwner = false,
  isRoomAdmin = false,
  size = 16,
  showLabel = true,
  label,
}: {
  role?: RoomSealRole | null;
  isOwner?: boolean;
  isRoomAdmin?: boolean;
  size?: number;
  showLabel?: boolean;
  /** Rótulo alternativo; padrão "Dono da sala" / "Admin da sala". */
  label?: string;
} = {}) {
  const owner = isOwner || role === 'owner' || role === 'dono' || role === 'host';
  const roomAdmin = isRoomAdmin || role === 'admin' || role === 'administrador';
  if (!owner && !roomAdmin) return null;
  return (
    <SealBadge
      kind="sala"
      label={label ?? (owner ? 'Dono da sala' : 'Admin da sala')}
      aria={owner ? 'Dono desta sala' : 'Administrador desta sala'}
      size={size}
      showLabel={showLabel}
      labelClassName="bg-[#312e4b] text-[#d6d3f0] ring-violet-300/40"
    />
  );
}

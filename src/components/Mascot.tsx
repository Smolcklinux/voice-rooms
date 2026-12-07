/**
 * Mascote do Fallou — um rostinho com fones de ouvido.
 * Usa NO MÁXIMO 3 cores:
 *   1. #7c3aed — roxo profundo (rosto; mesma cor de destaque do app)
 *   2. #eef1f6 — off-white (olhos e sorriso)
 *   3. #141a24 — cinza-azulado profundo (fones e pupilas)
 * Sem preto nem branco puros em nenhum traço.
 */
export default function Mascot({ size = 96, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      className={className}
      role="img"
      aria-label="Mascote do Fallou"
    >
      {/* arco dos fones */}
      <path d="M24 64 Q24 20 60 20 Q96 20 96 64" fill="none" stroke="#141a24" strokeWidth="7" strokeLinecap="round" />
      {/* conchas dos fones */}
      <rect x="15" y="56" width="13" height="26" rx="6.5" fill="#141a24" />
      <rect x="92" y="56" width="13" height="26" rx="6.5" fill="#141a24" />
      {/* rosto */}
      <circle cx="60" cy="70" r="38" fill="#7c3aed" />
      {/* olhos */}
      <circle cx="46" cy="66" r="6.5" fill="#eef1f6" />
      <circle cx="74" cy="66" r="6.5" fill="#eef1f6" />
      <circle cx="46" cy="66" r="2.8" fill="#141a24" />
      <circle cx="74" cy="66" r="2.8" fill="#141a24" />
      {/* sorriso */}
      <path d="M48 82 Q60 92 72 82" fill="none" stroke="#eef1f6" strokeWidth="4" strokeLinecap="round" />
      {/* haste do microfone */}
      <path d="M98 78 Q100 94 86 96" fill="none" stroke="#141a24" strokeWidth="4" strokeLinecap="round" />
      <circle cx="84" cy="96" r="5" fill="#141a24" />
    </svg>
  );
}

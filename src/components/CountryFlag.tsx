import { useId } from 'react';
import { countryByName } from '../lib/countries';

/**
 * Bandeira do país DESENHADA em vetor 4:3 (Rota A aprovada por
 * Gabriel em 2026-12-16): preenche o chip inteiro, sem emoji, sem
 * corte e igual em todo aparelho (emoji vira "BR" no Windows).
 * Desenho simplificado só no detalhe invisível em tamanho pequeno
 * (texto da faixa do Brasil, quinas de Portugal, livro de
 * Moçambique); cores, faixas e símbolos principais são os oficiais.
 * Sem biblioteca externa: são 26 países da lista fechada, vetor
 * inline pesa menos que baixar um pacote de bandeiras.
 */

function star(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    const rad = i % 2 === 0 ? r : r * 0.45;
    const a = (Math.PI / 5) * i - Math.PI / 2;
    pts.push(`${(cx + rad * Math.cos(a)).toFixed(2)},${(cy + rad * Math.sin(a)).toFixed(2)}`);
  }
  return pts.join(' ');
}

const H = ({ colors, weights }: { colors: string[]; weights?: number[] }) => {
  const w = weights ?? colors.map(() => 1);
  const total = w.reduce((a, b) => a + b, 0);
  let y = 0;
  return (
    <>
      {colors.map((c, i) => {
        const h = (30 * w[i]) / total;
        const rect = <rect key={i} x={0} y={y} width={40} height={h + 0.05} fill={c} />;
        y += h;
        return rect;
      })}
    </>
  );
};

const V = ({ colors, weights }: { colors: string[]; weights?: number[] }) => {
  const w = weights ?? colors.map(() => 1);
  const total = w.reduce((a, b) => a + b, 0);
  let x = 0;
  return (
    <>
      {colors.map((c, i) => {
        const wd = (40 * w[i]) / total;
        const rect = <rect key={i} x={x} y={0} width={wd + 0.05} height={30} fill={c} />;
        x += wd;
        return rect;
      })}
    </>
  );
};

function FlagArt({ code, clipId }: { code: string; clipId: string }) {
  switch (code) {
    case 'BR':
      return (
        <>
          <rect width={40} height={30} fill="#009739" />
          <polygon points="20,2.5 37,15 20,27.5 3,15" fill="#fedD00" />
          <circle cx={20} cy={15} r={6.4} fill="#012169" />
          <clipPath id={clipId}><circle cx={20} cy={15} r={6.4} /></clipPath>
          <g clipPath={`url(#${clipId})`}>
            <path d="M12.5 19.5 Q20 12.5 27.5 11.5 L28.5 13.8 Q20 15.2 13.5 21.5 Z" fill="#fff" />
            <circle cx={17.5} cy={17.5} r={0.7} fill="#fff" />
            <circle cx={21} cy={18.5} r={0.6} fill="#fff" />
            <circle cx={19.5} cy={13.5} r={0.55} fill="#fff" />
          </g>
        </>
      );
    case 'PT':
      return (
        <>
          <V colors={['#046a38', '#da291c']} weights={[2, 3]} />
          <circle cx={16} cy={15} r={6} fill="#ffe900" />
          <circle cx={16} cy={15} r={3.6} fill="#da291c" />
          <rect x={14.2} y={12.2} width={3.6} height={5.6} rx={1.4} fill="#fff" />
          <circle cx={16} cy={13.6} r={0.55} fill="#012169" />
          <circle cx={16} cy={15.4} r={0.55} fill="#012169" />
          <circle cx={16} cy={17.2} r={0.55} fill="#012169" />
        </>
      );
    case 'AO':
      return (
        <>
          <H colors={['#cc092f', '#000']} />
          <path d="M14 20 A7 7 0 0 1 26 20" fill="none" stroke="#f7d116" strokeWidth={1.8} />
          <polygon points={star(20, 14.5, 2.6)} fill="#f7d116" />
          <rect x={24.6} y={9} width={1.6} height={11} fill="#f7d116" transform="rotate(18 25.4 14.5)" />
        </>
      );
    case 'MZ':
      return (
        <>
          <H colors={['#009a44', '#fff', '#000', '#fff', '#ef3340']} weights={[9, 1.2, 9.6, 1.2, 9]} />
          <polygon points="0,0 15,15 0,30" fill="#ef3340" />
          <polygon points={star(5.5, 15, 3.4)} fill="#f7d116" />
        </>
      );
    case 'AR':
      return (
        <>
          <H colors={['#74acdf', '#fff', '#74acdf']} />
          <circle cx={20} cy={15} r={3.2} fill="#f6b40e" stroke="#d99a06" strokeWidth={0.6} />
        </>
      );
    case 'BO':
      return <H colors={['#d52b1e', '#f9e300', '#007934']} />;
    case 'CL':
      return (
        <>
          <H colors={['#fff', '#d52b1e']} />
          <rect width={14} height={15} fill="#0039a6" />
          <polygon points={star(7, 7.5, 3)} fill="#fff" />
        </>
      );
    case 'CO':
      return <H colors={['#fcd116', '#003893', '#ce1126']} weights={[2, 1, 1]} />;
    case 'EC':
      return (
        <>
          <H colors={['#ffdd00', '#034ea2', '#ed1c24']} weights={[2, 1, 1]} />
          <ellipse cx={20} cy={15} rx={4.4} ry={3.4} fill="#8a6d1f" />
          <ellipse cx={20} cy={15} rx={3} ry={2.3} fill="#d9b23a" />
        </>
      );
    case 'ES':
      return (
        <>
          <H colors={['#aa151b', '#f1bf00', '#aa151b']} weights={[1, 2, 1]} />
          <rect x={9} y={10.5} width={5} height={9} rx={1.6} fill="#aa151b" stroke="#7a0e12" strokeWidth={0.5} />
          <rect x={10} y={12} width={3} height={4} fill="#f1bf00" />
        </>
      );
    case 'US': {
      const sh = 30 / 13;
      return (
        <>
          {Array.from({ length: 13 }, (_, i) => (
            <rect key={i} x={0} y={i * sh} width={40} height={sh + 0.05} fill={i % 2 === 0 ? '#b22234' : '#fff'} />
          ))}
          <rect width={17} height={sh * 7} fill="#3c3b6e" />
          {[0, 1, 2, 3].map((r) =>
            [0, 1, 2, 3, 4].map((c) => (
              <circle key={`${r}-${c}`} cx={2 + c * 3.4} cy={2.2 + r * 3.6} r={0.85} fill="#fff" />
            )),
          )}
        </>
      );
    }
    case 'FR':
      return <V colors={['#0055a4', '#fff', '#ef4135']} />;
    case 'IT':
      return <V colors={['#009246', '#fff', '#ce2b37']} />;
    case 'JP':
      return (
        <>
          <rect width={40} height={30} fill="#fff" />
          <circle cx={20} cy={15} r={6} fill="#bc002d" />
        </>
      );
    case 'MX':
      return (
        <>
          <V colors={['#006847', '#fff', '#ce1126']} />
          <circle cx={20} cy={15} r={3.4} fill="#8a6d1f" />
          <path d="M16.8 17.5 Q20 13.5 23.2 17.5 L21.8 18.6 L18.2 18.6 Z" fill="#2e7d32" />
        </>
      );
    case 'PY':
      return (
        <>
          <H colors={['#d52b1e', '#fff', '#0038a8']} />
          <circle cx={20} cy={15} r={3.2} fill="none" stroke="#2e7d32" strokeWidth={1.1} />
          <polygon points={star(20, 15, 1.7)} fill="#f7d116" />
        </>
      );
    case 'PE':
      return <V colors={['#d91023', '#fff', '#d91023']} />;
    case 'GB':
      return (
        <>
          <rect width={40} height={30} fill="#012169" />
          <path d="M0 0 L40 30 M40 0 L0 30" stroke="#fff" strokeWidth={6} />
          <path d="M0 0 L40 30 M40 0 L0 30" stroke="#c8102e" strokeWidth={2.2} />
          <rect x={16} width={8} height={30} fill="#fff" />
          <rect y={11} width={40} height={8} fill="#fff" />
          <rect x={17.6} width={4.8} height={30} fill="#c8102e" />
          <rect y={12.6} width={40} height={4.8} fill="#c8102e" />
        </>
      );
    case 'UY': {
      const sh = 30 / 9;
      return (
        <>
          {Array.from({ length: 9 }, (_, i) => (
            <rect key={i} x={0} y={i * sh} width={40} height={sh + 0.05} fill={i % 2 === 0 ? '#fff' : '#0038a8'} />
          ))}
          <rect width={16} height={sh * 5} fill="#fff" />
          <circle cx={8} cy={sh * 2.5} r={3.6} fill="#fcd116" stroke="#d99a06" strokeWidth={0.6} />
        </>
      );
    }
    case 'VE':
      return (
        <>
          <H colors={['#fcd116', '#003893', '#ce1126']} />
          {[13, 16.5, 20, 23.5, 27].map((x, i) => (
            <polygon key={x} points={star(x, i === 2 ? 13.4 : 15.4, 1.15)} fill="#fff" />
          ))}
        </>
      );
    case 'DE':
      return <H colors={['#000', '#dd0000', '#ffce00']} />;
    case 'CA':
      return (
        <>
          <V colors={['#d80621', '#fff', '#d80621']} weights={[1, 2, 1]} />
          <path
            d="M20 6 L21.6 10.5 L25 8.6 L24 12.8 L27 13.4 L23.8 16.4 L25.4 19.6 L21.4 18.6 L21.4 23 L18.6 23 L18.6 18.6 L14.6 19.6 L16.2 16.4 L13 13.4 L16 12.8 L15 8.6 L18.4 10.5 Z"
            fill="#d80621"
          />
        </>
      );
    case 'CV':
      return (
        <>
          <rect width={40} height={30} fill="#003893" />
          <rect y={17.5} width={40} height={2.6} fill="#fff" />
          <rect y={20.1} width={40} height={2.6} fill="#cf2027" />
          <rect y={22.7} width={40} height={2.6} fill="#fff" />
          {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => {
            const a = (Math.PI * 2 * i) / 10 - Math.PI / 2;
            return (
              <polygon
                key={i}
                points={star(11 + 4.6 * Math.cos(a), 15 + 4.6 * Math.sin(a), 1.05)}
                fill="#f7d116"
              />
            );
          })}
        </>
      );
    case 'GW':
      return (
        <>
          <rect width={40} height={30} fill="#fcd116" />
          <rect y={15} width={40} height={15} fill="#009e49" />
          <rect width={13.5} height={30} fill="#ce1126" />
          <polygon points={star(6.75, 15, 3.6)} fill="#000" />
        </>
      );
    case 'ST':
      return (
        <>
          <H colors={['#009739', '#fedD00', '#009739']} />
          <polygon points="0,0 13,15 0,30" fill="#ef3340" />
          <polygon points={star(19, 15, 2.2)} fill="#000" />
          <polygon points={star(27, 15, 2.2)} fill="#000" />
        </>
      );
    case 'TL':
      return (
        <>
          <rect width={40} height={30} fill="#dc241f" />
          <polygon points="0,0 20,15 0,30" fill="#ffc726" />
          <polygon points="0,0 14,15 0,30" fill="#000" />
          <polygon points={star(4.8, 15, 2.4)} fill="#fff" />
        </>
      );
    default:
      // Outro / desconhecido: globo neutro, sem inventar bandeira.
      return (
        <>
          <rect width={40} height={30} fill="#1e273a" />
          <circle cx={20} cy={15} r={8.5} fill="none" stroke="#93a1b5" strokeWidth={1.6} />
          <ellipse cx={20} cy={15} rx={4} ry={8.5} fill="none" stroke="#93a1b5" strokeWidth={1.2} />
          <line x1={11.5} y1={15} x2={28.5} y2={15} stroke="#93a1b5" strokeWidth={1.2} />
        </>
      );
  }
}

/**
 * Chip da bandeira: vetor 4:3 preenchendo tudo, borda fina de 1px e
 * raio pequeno (tamanhos do modelo: campo 40×30, lista 48×36,
 * perfil/cadeira 24×18 — passe `size` = largura).
 */
export function CountryFlag({ country, size = 24 }: { country?: string | null; size?: number }) {
  const clipId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const option = countryByName(country);
  const code = option?.code ?? '--';
  return (
    <span
      role="img"
      aria-label={country ? `Bandeira: ${country}` : 'Bandeira do país'}
      data-testid={`country-flag-${code}`}
      className="inline-block shrink-0 overflow-hidden rounded-[4px] ring-1 ring-white/25"
      style={{ width: size, height: Math.round((size * 3) / 4), lineHeight: 0 }}
    >
      <svg viewBox="0 0 40 30" width={size} height={Math.round((size * 3) / 4)} preserveAspectRatio="none" aria-hidden="true">
        <FlagArt code={code} clipId={clipId} />
      </svg>
    </span>
  );
}

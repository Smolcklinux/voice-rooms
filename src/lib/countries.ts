import { COUNTRIES } from './personality';

/**
 * Lista fechada de países do cadastro (Gabriel, 2026-12-16): país é
 * obrigatório e a bandeirinha aparece no perfil/cadeira. O perfil
 * grava o NOME (formato que a nuvem e a migração 061 já aceitam);
 * código ISO e DDI são derivados daqui — nunca texto livre do usuário.
 * Os 5 primeiros são os "Sugeridos para você" do modelo aprovado.
 */
export interface CountryOption {
  name: string;
  /** ISO 3166-1 alfa-2 ('--' = Outro, sem bandeira própria). */
  code: string;
  /** Código de discagem internacional, sem o '+'. */
  ddi: string;
  suggested?: boolean;
}

const META: Record<string, { code: string; ddi: string }> = {
  Brasil: { code: 'BR', ddi: '55' },
  Portugal: { code: 'PT', ddi: '351' },
  Angola: { code: 'AO', ddi: '244' },
  'Moçambique': { code: 'MZ', ddi: '258' },
  Argentina: { code: 'AR', ddi: '54' },
  'Bolívia': { code: 'BO', ddi: '591' },
  Chile: { code: 'CL', ddi: '56' },
  'Colômbia': { code: 'CO', ddi: '57' },
  Equador: { code: 'EC', ddi: '593' },
  Espanha: { code: 'ES', ddi: '34' },
  'Estados Unidos': { code: 'US', ddi: '1' },
  'França': { code: 'FR', ddi: '33' },
  'Itália': { code: 'IT', ddi: '39' },
  'Japão': { code: 'JP', ddi: '81' },
  'México': { code: 'MX', ddi: '52' },
  Paraguai: { code: 'PY', ddi: '595' },
  Peru: { code: 'PE', ddi: '51' },
  'Reino Unido': { code: 'GB', ddi: '44' },
  Uruguai: { code: 'UY', ddi: '598' },
  Venezuela: { code: 'VE', ddi: '58' },
  Alemanha: { code: 'DE', ddi: '49' },
  'Canadá': { code: 'CA', ddi: '1' },
  'Cabo Verde': { code: 'CV', ddi: '238' },
  'Guiné-Bissau': { code: 'GW', ddi: '245' },
  'São Tomé e Príncipe': { code: 'ST', ddi: '239' },
  'Timor-Leste': { code: 'TL', ddi: '670' },
  Outro: { code: '--', ddi: '' },
};

/** Sugeridos do modelo aprovado, nesta ordem. */
export const SUGGESTED_COUNTRIES = ['Brasil', 'Portugal', 'Angola', 'Moçambique', 'Estados Unidos'];

export const COUNTRY_OPTIONS: CountryOption[] = COUNTRIES.map((name) => ({
  name,
  code: META[name]?.code ?? '--',
  ddi: META[name]?.ddi ?? '',
  suggested: SUGGESTED_COUNTRIES.includes(name),
}));

export function countryByName(name?: string | null): CountryOption | null {
  if (!name) return null;
  return COUNTRY_OPTIONS.find((c) => c.name === name) ?? null;
}

/** País válido = um dos nomes da lista fechada (espelha a whitelist da 061). */
export function isValidCountry(name?: string | null): boolean {
  return countryByName(name) !== null;
}

const normalize = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Busca da folha de países: nome sem acento, código ISO ou DDI. */
export function searchCountries(query: string): CountryOption[] {
  const q = normalize(query);
  if (!q) return COUNTRY_OPTIONS;
  return COUNTRY_OPTIONS.filter(
    (c) =>
      normalize(c.name).includes(q) ||
      c.code.toLowerCase() === q ||
      (c.ddi !== '' && `+${c.ddi}`.startsWith(q.startsWith('+') ? q : `+${q}`)),
  );
}

export type PetId = 'astuto' | 'carismatico' | 'apaixonado' | 'energetico' | 'misterioso' | 'ousado';

export const PETS: { id: PetId; name: string; color: string; universe: string; desc: string }[] = [
  { id: 'astuto', name: 'Astuto', color: '#22c55e', universe: 'Universo da Estratégia', desc: 'Você observa, pensa antes de agir e sempre encontra o melhor caminho.' },
  { id: 'carismatico', name: 'Carismático', color: '#a855f7', universe: 'Universo do Brilho', desc: 'Você ilumina a sala: gente nova vira amigo em minutos.' },
  { id: 'apaixonado', name: 'Apaixonado', color: '#ec4899', universe: 'Universo do Coração', desc: 'Você sente tudo intensamente e valoriza conexões de verdade.' },
  { id: 'energetico', name: 'Energético', color: '#f59e0b', universe: 'Universo da Energia', desc: 'Você é movimento: festa, jogo e conversa animada são o seu lugar.' },
  { id: 'misterioso', name: 'Misterioso', color: '#3b82f6', universe: 'Universo do Mistério', desc: 'Você é profundo e seletivo: poucas palavras, muita presença.' },
  { id: 'ousado', name: 'Ousado', color: '#ef4444', universe: 'Universo da Coragem', desc: 'Você encara qualquer desafio de frente, sem medo de tentar.' },
];

/**
 * Teste de personalidade: 6 perguntas (antes 12 — cadastro mais rápido),
 * com os 6 pets como opção em TODAS as perguntas.
 *
 * Justiça do desenho (verificado por teste exaustivo em
 * tests/personality-pet-6.test.mjs):
 * - Cada pet aparece 6 vezes, uma em cada posição da lista (rotação),
 *   então posição na tela não favorece ninguém.
 * - Como toda pergunta oferece todos os pets, o espaço de respostas é
 *   simétrico entre os pets: nos 6^6 = 46.656 caminhos possíveis, cada
 *   pet vence exatamente 7.776 (1/6), com o desempate abaixo. No
 *   desenho antigo (12 perguntas, 4 opções, pets faltando em perguntas
 *   diferentes e desempate pela ordem fixa da lista), pets como o
 *   Astuto venciam empate só por virem primeiro em PETS.
 * - Desempate: entre os pets com a maior pontuação, vence o que a
 *   pessoa escolheu primeiro (primeira impressão), nunca uma ordem
 *   fixa de pets.
 */
export const PET_QUESTIONS: { q: string; options: { label: string; pet: PetId }[] }[] = [
  { q: 'Numa sala de voz nova, você primeiro...', options: [
    { label: 'Observo o clima antes de falar', pet: 'astuto' },
    { label: 'Já chego cumprimentando todo mundo', pet: 'carismatico' },
    { label: 'Procuro uma conversa de verdade', pet: 'apaixonado' },
    { label: 'Chamo o pessoal pra um jogo', pet: 'energetico' },
    { label: 'Fico ouvindo até me sentir à vontade', pet: 'misterioso' },
    { label: 'Entro falando, sem medo de errar', pet: 'ousado' },
  ]},
  { q: 'Seu fim de semana perfeito é...', options: [
    { label: 'Festa com muita gente', pet: 'carismatico' },
    { label: 'Tempo de qualidade com quem amo', pet: 'apaixonado' },
    { label: 'Um dia cheio de movimento e diversão', pet: 'energetico' },
    { label: 'Meu canto, minhas músicas e silêncio', pet: 'misterioso' },
    { label: 'Aventura e adrenalina', pet: 'ousado' },
    { label: 'Um plano bem pensado, sem imprevisto', pet: 'astuto' },
  ]},
  { q: 'Num jogo em grupo, seu papel é...', options: [
    { label: 'O que joga pelo coração', pet: 'apaixonado' },
    { label: 'O que anima e motiva o time', pet: 'energetico' },
    { label: 'O que observa e aparece na hora certa', pet: 'misterioso' },
    { label: 'O que arrisca a jogada impossível', pet: 'ousado' },
    { label: 'O estrategista que calcula cada jogada', pet: 'astuto' },
    { label: 'O que junta todo mundo e faz o grupo rir', pet: 'carismatico' },
  ]},
  { q: 'As pessoas dizem que você é...', options: [
    { label: 'Animado e cheio de energia', pet: 'energetico' },
    { label: 'Calmo e difícil de decifrar', pet: 'misterioso' },
    { label: 'Corajoso e direto', pet: 'ousado' },
    { label: 'Inteligente e observador', pet: 'astuto' },
    { label: 'Divertido e comunicativo', pet: 'carismatico' },
    { label: 'Carinhoso e intenso', pet: 'apaixonado' },
  ]},
  { q: 'Quando surge um problema, você...', options: [
    { label: 'Se afasta um pouco para pensar sozinho', pet: 'misterioso' },
    { label: 'Assume o risco e resolve do meu jeito', pet: 'ousado' },
    { label: 'Analisa todas as opções com calma', pet: 'astuto' },
    { label: 'Pede ajuda e resolve em grupo', pet: 'carismatico' },
    { label: 'Segue o que o coração manda', pet: 'apaixonado' },
    { label: 'Não para até resolver, com energia total', pet: 'energetico' },
  ]},
  { q: 'Pra fechar: seu lema é...', options: [
    { label: 'Quem não arrisca, não petisca', pet: 'ousado' },
    { label: 'Quem pensa, vence', pet: 'astuto' },
    { label: 'A vida é pra ser vivida junto', pet: 'carismatico' },
    { label: 'Amar é o que importa', pet: 'apaixonado' },
    { label: 'Parado eu não fico', pet: 'energetico' },
    { label: 'Silêncio também diz muito', pet: 'misterioso' },
  ]},
];

export function petFromAnswers(answers: PetId[]): PetId {
  const score = new Map<PetId, number>();
  answers.forEach((p) => score.set(p, (score.get(p) ?? 0) + 1));
  const bestScore = Math.max(0, ...score.values());
  // Sem respostas (não acontece no fluxo do teste, que exige as 6):
  // mantém o padrão histórico em vez de quebrar o cadastro.
  if (bestScore === 0) return 'carismatico';
  // Desempate justo: entre os mais pontuados, o escolhido primeiro.
  // A ordem fixa de PETS não decide mais empate nenhum.
  for (const pet of answers) {
    if (score.get(pet) === bestScore) return pet;
  }
  return 'carismatico';
}

/** Mesmo pet = compatibilidade maior. */
export function petCompatBonus(myPet?: string, otherPet?: string): number {
  if (!myPet || !otherPet) return 0;
  return myPet === otherPet ? 7 : 2;
}

export const COUNTRIES = [
  'Brasil', 'Portugal', 'Angola', 'Moçambique', 'Argentina', 'Bolívia', 'Chile', 'Colômbia',
  'Equador', 'Espanha', 'Estados Unidos', 'França', 'Itália', 'Japão', 'México', 'Paraguai',
  'Peru', 'Reino Unido', 'Uruguai', 'Venezuela', 'Alemanha', 'Canadá', 'Cabo Verde',
  'Guiné-Bissau', 'São Tomé e Príncipe', 'Timor-Leste', 'Outro',
];

/** Teto de idade aceito em TODOS os cadastros (antes: 120 aqui, 100 no CompleteProfile). */
export const MAX_AGE = 100;

export type BirthDateProblem = 'vazia' | 'invalida' | 'futura' | 'acima-do-teto';

/**
 * Por que a data não serve (null = serve). Parse estrito AAAA-MM-DD com
 * conferência de calendário: 30/02 NÃO rola para março (o `new Date`
 * antigo aceitava e calculava idade), data futura e idade acima do teto
 * têm motivo próprio para a tela não dizer só "informe sua data".
 */
export function birthDateProblem(birthDate?: string, now = new Date()): BirthDateProblem | null {
  if (!birthDate) return 'vazia';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate.trim());
  if (!m) return 'invalida';
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d, 12);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) {
    return 'invalida';
  }
  if (date.getTime() > now.getTime()) return 'futura';
  return ageOn(date, now) > MAX_AGE ? 'acima-do-teto' : null;
}

function ageOn(birth: Date, now: Date): number {
  let age = now.getFullYear() - birth.getFullYear();
  const m = now.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < birth.getDate())) age -= 1;
  return age;
}

export function ageFromBirthDate(birthDate?: string, now = new Date()): number | null {
  if (birthDateProblem(birthDate, now)) return null;
  const [y, mo, d] = birthDate!.trim().split('-').map(Number);
  return ageOn(new Date(y, mo - 1, d, 12), now);
}

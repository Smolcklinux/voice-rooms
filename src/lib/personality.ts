export type PetId = 'astuto' | 'carismatico' | 'apaixonado' | 'energetico' | 'misterioso' | 'ousado';

export const PETS: { id: PetId; name: string; color: string; universe: string; desc: string }[] = [
  { id: 'astuto', name: 'Astuto', color: '#22c55e', universe: 'Universo da Estratégia', desc: 'Você observa, pensa antes de agir e sempre encontra o melhor caminho.' },
  { id: 'carismatico', name: 'Carismático', color: '#a855f7', universe: 'Universo do Brilho', desc: 'Você ilumina a sala: gente nova vira amigo em minutos.' },
  { id: 'apaixonado', name: 'Apaixonado', color: '#ec4899', universe: 'Universo do Coração', desc: 'Você sente tudo intensamente e valoriza conexões de verdade.' },
  { id: 'energetico', name: 'Energético', color: '#f59e0b', universe: 'Universo da Energia', desc: 'Você é movimento: festa, jogo e conversa animada são o seu lugar.' },
  { id: 'misterioso', name: 'Misterioso', color: '#3b82f6', universe: 'Universo do Mistério', desc: 'Você é profundo e seletivo: poucas palavras, muita presença.' },
  { id: 'ousado', name: 'Ousado', color: '#ef4444', universe: 'Universo da Coragem', desc: 'Você encara qualquer desafio de frente, sem medo de tentar.' },
];

export const PET_QUESTIONS: { q: string; options: { label: string; pet: PetId }[] }[] = [
  { q: 'Numa sala de voz nova, você primeiro...', options: [
    { label: 'Observo o clima antes de falar', pet: 'astuto' },
    { label: 'Já chego cumprimentando todo mundo', pet: 'carismatico' },
    { label: 'Procuro uma conversa de verdade', pet: 'apaixonado' },
    { label: 'Chamo o pessoal pra um jogo', pet: 'energetico' },
  ]},
  { q: 'Seu fim de semana perfeito é...', options: [
    { label: 'Um plano bem pensado, sem imprevisto', pet: 'astuto' },
    { label: 'Festa com muita gente', pet: 'carismatico' },
    { label: 'Tempo de qualidade com quem amo', pet: 'apaixonado' },
    { label: 'Aventura e adrenalina', pet: 'ousado' },
  ]},
  { q: 'Num jogo em grupo, seu papel é...', options: [
    { label: 'O estrategista que calcula cada jogada', pet: 'astuto' },
    { label: 'O que anima e motiva o time', pet: 'energetico' },
    { label: 'O que joga pelo coração', pet: 'apaixonado' },
    { label: 'O que arrisca a jogada impossível', pet: 'ousado' },
  ]},
  { q: 'As pessoas dizem que você é...', options: [
    { label: 'Inteligente e observador', pet: 'astuto' },
    { label: 'Divertido e comunicativo', pet: 'carismatico' },
    { label: 'Calmo e difícil de decifrar', pet: 'misterioso' },
    { label: 'Corajoso e direto', pet: 'ousado' },
  ]},
  { q: 'Quando surge um problema, você...', options: [
    { label: 'Analisa todas as opções com calma', pet: 'astuto' },
    { label: 'Pede ajuda e resolve em grupo', pet: 'carismatico' },
    { label: 'Segue o que o coração manda', pet: 'apaixonado' },
    { label: 'Age rápido, sem pensar duas vezes', pet: 'energetico' },
  ]},
  { q: 'Sua música ideal pra relaxar é...', options: [
    { label: 'Algo instrumental e tranquilo', pet: 'misterioso' },
    { label: 'Romântica, que mexe comigo', pet: 'apaixonado' },
    { label: 'Animada, pra cantar junto', pet: 'energetico' },
    { label: 'A que todo mundo conhece e canta', pet: 'carismatico' },
  ]},
  { q: 'Numa conversa, você prefere...', options: [
    { label: 'Assuntos profundos, de madrugada', pet: 'misterioso' },
    { label: 'Histórias e sentimentos', pet: 'apaixonado' },
    { label: 'Brincadeira e risada', pet: 'carismatico' },
    { label: 'Debate e desafio de ideias', pet: 'ousado' },
  ]},
  { q: 'Se ganhasse um dia livre do nada, você...', options: [
    { label: 'Organizaria algo produtivo', pet: 'astuto' },
    { label: 'Chamaria os amigos pra sair', pet: 'energetico' },
    { label: 'Ficaria no meu canto, recarregando', pet: 'misterioso' },
    { label: 'Faria algo que nunca fiz', pet: 'ousado' },
  ]},
  { q: 'O que mais te atrai numa pessoa?', options: [
    { label: 'Inteligência', pet: 'astuto' },
    { label: 'Carinho e atenção', pet: 'apaixonado' },
    { label: 'Mistério', pet: 'misterioso' },
    { label: 'Confiança', pet: 'ousado' },
  ]},
  { q: 'Na hora de escolher um presente, você...', options: [
    { label: 'Pesquisa o melhor custo-benefício', pet: 'astuto' },
    { label: 'Escolhe o mais chamativo', pet: 'carismatico' },
    { label: 'Pensa no significado pra pessoa', pet: 'apaixonado' },
    { label: 'Compra na hora, sem enrolar', pet: 'energetico' },
  ]},
  { q: 'Seu maior medo numa sala nova é...', options: [
    { label: 'Falar algo sem pensar', pet: 'misterioso' },
    { label: 'Ninguém me notar', pet: 'carismatico' },
    { label: 'Não criar conexão com ninguém', pet: 'apaixonado' },
    { label: 'A conversa ficar parada', pet: 'energetico' },
  ]},
  { q: 'Pra fechar: seu lema é...', options: [
    { label: 'Quem pensa, vence', pet: 'astuto' },
    { label: 'A vida é pra ser vivida junto', pet: 'carismatico' },
    { label: 'Amar é o que importa', pet: 'apaixonado' },
    { label: 'Quem não arrisca, não petisca', pet: 'ousado' },
  ]},
];

export function petFromAnswers(answers: PetId[]): PetId {
  const score = new Map<PetId, number>();
  answers.forEach((p) => score.set(p, (score.get(p) ?? 0) + 1));
  let best: PetId = 'carismatico';
  let bestScore = -1;
  for (const pet of PETS) {
    const s = score.get(pet.id) ?? 0;
    if (s > bestScore) { best = pet.id; bestScore = s; }
  }
  return best;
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

export function ageFromBirthDate(birthDate?: string): number | null {
  if (!birthDate) return null;
  const d = new Date(`${birthDate}T12:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age -= 1;
  return age >= 0 && age <= 120 ? age : null;
}

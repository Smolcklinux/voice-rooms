// Regressão QUESTIONÁRIO DO PET (2026-12-15): de 12 para 6 perguntas,
// 6 pets alcançáveis e resultado justo. Este teste executa o código real
// de src/lib/personality.ts (extraído da fonte, sem cópia da lógica) e
// enumera TODOS os caminhos de resposta possíveis.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const src = readFileSync('src/lib/personality.ts', 'utf8');
const screen = readFileSync('src/components/PersonalityTest.tsx', 'utf8');

// Extrai PET_QUESTIONS e petFromAnswers da fonte e executa de verdade.
const questionsLiteral = src.match(/export const PET_QUESTIONS[^=]*= (\[[\s\S]*?\n\]);/);
assert.ok(questionsLiteral, 'PET_QUESTIONS encontrado na fonte');
const fnLiteral = src.match(/export function petFromAnswers[\s\S]*?\n\}/);
assert.ok(fnLiteral, 'petFromAnswers encontrado na fonte');
const PET_QUESTIONS = new Function(`return ${questionsLiteral[1]}`)();
const petFromAnswers = new Function(
  `${fnLiteral[0]
    .replace('export function petFromAnswers(answers: PetId[]): PetId', 'function petFromAnswers(answers)')
    .replace('new Map<PetId, number>()', 'new Map()')}; return petFromAnswers;`,
)();

const PET_IDS = ['astuto', 'carismatico', 'apaixonado', 'energetico', 'misterioso', 'ousado'];

// 6 perguntas, cadastro mais rápido; 6 opções, todos os pets em todas
assert.equal(PET_QUESTIONS.length, 6, 'questionário tem 6 perguntas');
for (const [i, q] of PET_QUESTIONS.entries()) {
  assert.equal(q.options.length, 6, `pergunta ${i + 1} tem 6 opções`);
  assert.deepEqual(
    q.options.map((o) => o.pet).sort(),
    [...PET_IDS].sort(),
    `pergunta ${i + 1} oferece os 6 pets, sem repetir`,
  );
  const labels = q.options.map((o) => o.label.trim());
  assert.ok(labels.every((l) => l.length >= 8), `pergunta ${i + 1} sem opção vazia/curta demais`);
  assert.equal(new Set(labels).size, 6, `pergunta ${i + 1} sem opção repetida`);
}

// Posição na tela não favorece ninguém: cada pet ocupa cada posição
// exatamente uma vez ao longo das 6 perguntas.
for (const pet of PET_IDS) {
  const positions = PET_QUESTIONS.map((q) => q.options.findIndex((o) => o.pet === pet));
  assert.deepEqual(
    [...positions].sort((a, b) => a - b),
    [0, 1, 2, 3, 4, 5],
    `${pet} aparece uma vez em cada posição`,
  );
}

// Cada pet vence: escolher sempre o mesmo pet entrega esse pet.
for (const pet of PET_IDS) {
  assert.equal(petFromAnswers(Array(6).fill(pet)), pet, `${pet} vence com 6 respostas suas`);
  // E vence também sem unanimidade: 3 respostas suas + 3 espalhadas.
  const others = PET_IDS.filter((p) => p !== pet).slice(0, 3);
  assert.equal(
    petFromAnswers([pet, others[0], pet, others[1], pet, others[2]]),
    pet,
    `${pet} vence com 3 respostas suas`,
  );
}

// Desempate justo: vence o escolhido primeiro, não a ordem fixa da
// lista (antes o Astuto ganhava todo empate por vir primeiro em PETS).
assert.equal(petFromAnswers(['ousado', 'astuto']), 'ousado', 'empate: primeira escolha vence');
assert.equal(petFromAnswers(['astuto', 'ousado']), 'astuto', 'empate invertido: primeira escolha vence');
assert.equal(
  petFromAnswers(['misterioso', 'astuto', 'misterioso', 'astuto', 'carismatico', 'apaixonado']),
  'misterioso',
  'empate 2x2: quem foi escolhido primeiro vence',
);
assert.equal(
  petFromAnswers(['astuto', 'misterioso', 'astuto', 'misterioso', 'carismatico', 'apaixonado']),
  'astuto',
  'empate 2x2 invertido: quem foi escolhido primeiro vence',
);

// Justiça exaustiva: nos 6^6 = 46.656 caminhos, cada pet vence
// exatamente 1/6 das vezes. Nem um caminho a mais para ninguém.
const wins = Object.fromEntries(PET_IDS.map((p) => [p, 0]));
const answers = new Array(6);
const walk = (i) => {
  if (i === 6) {
    wins[petFromAnswers(answers)] += 1;
    return;
  }
  for (const option of PET_QUESTIONS[i].options) {
    answers[i] = option.pet;
    walk(i + 1);
  }
};
walk(0);
const totalPaths = 6 ** 6;
assert.equal(
  Object.values(wins).reduce((a, b) => a + b, 0),
  totalPaths,
  'todos os caminhos enumerados',
);
for (const pet of PET_IDS) {
  assert.equal(wins[pet], totalPaths / 6, `${pet} vence exatamente 1/6 dos caminhos`);
}

// Tela: sem menção às 12 perguntas, com trava anti toque-duplo
assert.doesNotMatch(screen, /12 respostas|de 12|12 perguntas/, 'tela não fala mais em 12 perguntas');
assert.match(screen, /if \(lockRef\.current \|\| stage !== 'pergunta'\) return;/, 'trava anti toque-duplo na resposta');
assert.match(screen, /PERGUNTA \{step \+ 1\} DE \{total\}/, 'contador usa o total real (6)');

console.log(`personality-pet-6: ok (vitórias por pet: ${JSON.stringify(wins)})`);

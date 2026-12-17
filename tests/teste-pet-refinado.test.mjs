// Teste do pet refinado 2 (91/100, aprovado 2026-12-16): executa a
// lógica REAL de src/components/PersonalityTest.tsx (extraída da
// fonte) e enumera as 46.656 combinações (6^6): exatamente 7.776
// caminhos para cada pet, sem sorteio e sem ordem fixa.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const src = readFileSync('src/components/PersonalityTest.tsx', 'utf8');

const questionsLiteral = src.match(/export const PET_TEST_QUESTIONS[^=]*= (\[[\s\S]*?\n\]);/);
assert.ok(questionsLiteral, 'PET_TEST_QUESTIONS encontrado na fonte');
const orderLiteral = src.match(/const ORDER[^=]*= (\[[^\]]*\]);/);
const cycleLiteral = src.match(/const CYCLE[^=]*= (\[[^\]]*\]);/);
assert.ok(orderLiteral && cycleLiteral, 'ORDER/CYCLE encontrados');
const fnLiteral = src.match(/export function petFromTestAnswers[\s\S]*?\n\}/);
assert.ok(fnLiteral, 'petFromTestAnswers encontrado na fonte');

const PET_TEST_QUESTIONS = new Function(`return ${questionsLiteral[1]}`)();
const petFromTestAnswers = new Function(
  `const ORDER = ${orderLiteral[1]}; const CYCLE = ${cycleLiteral[1]};
   ${fnLiteral[0]
     .replace('export function petFromTestAnswers(answers: PetId[]): { pet: PetId; phraseConfirmed: boolean }',
       'function petFromTestAnswers(answers)')
     .replace(/new Map<PetId, number>/g, 'new Map').replace('(p: PetId)', '(p)')}
   return petFromTestAnswers;`,
)();

const PET_IDS = ['astuto', 'carismatico', 'apaixonado', 'energetico', 'misterioso', 'ousado'];

// Estrutura: 6 perguntas de sala de voz, 6 opções tocáveis, uma por pet
assert.equal(PET_TEST_QUESTIONS.length, 6, '6 perguntas, nenhuma a mais');
for (const [i, q] of PET_TEST_QUESTIONS.entries()) {
  assert.equal(q.options.length, 6, `pergunta ${i + 1} tem 6 opções`);
  assert.deepEqual(q.options.map((o) => o.pet).sort(), [...PET_IDS].sort(),
    `pergunta ${i + 1}: um principal para cada pet oficial, sem repetir`);
  assert.ok(q.options.every((o) => o.label.trim().length >= 8), 'opção pronta, sem campo livre');
}

// Enumeração completa: igualdade matemática exata, determinística
const counts = Object.fromEntries(PET_IDS.map((p) => [p, 0]));
let total = 0;
const answers = new Array(6);
const walk = (i) => {
  if (i === 6) {
    const r1 = petFromTestAnswers([...answers]);
    const r2 = petFromTestAnswers([...answers]);
    assert.deepEqual(r1, r2, 'mesmas respostas, mesmo pet (nunca sorteio)');
    counts[r1.pet] += 1;
    total += 1;
    return;
  }
  for (const option of PET_TEST_QUESTIONS[i].options) {
    answers[i] = option.pet;
    walk(i + 1);
  }
};
walk(0);
assert.equal(total, 46656, '46.656 combinações');
for (const pet of PET_IDS) {
  assert.equal(counts[pet], 7776, `${pet}: exatamente 7.776 caminhos`);
}

// Cada pet vence com respostas coerentes dele
for (const pet of PET_IDS) {
  assert.equal(petFromTestAnswers(Array(6).fill(pet)).pet, pet, `${pet} vence unânime`);
}

// Regras da casa na tela
assert.ok(!/épico|raro|lendário/i.test(src), 'sem épico/raro/lendário');
assert.ok(!/>Vídeo</.test(src), 'sem selo Vídeo');
assert.ok(src.includes("aria-label={playing ? 'Parar a música' : 'Tocar a música'}"),
  'música: ícone simples, clica para, clica volta');
// Ícone como PRIMEIRO toque começa num clique: o pointerdown no ícone
// não dispara o auto-start (senão o click do toggle desligava na hora).
assert.ok(src.includes('data-pet-music=""'), 'botão de música marcado');
assert.ok(src.includes("target?.closest?.('[data-pet-music]')"),
  'auto-start ignora o pointerdown do próprio ícone');
assert.ok(src.includes('welcomeChest'), 'baú só no nascimento (prop)');
assert.ok(src.includes('fallou.testePet.v1'), 'respostas guardadas e relidas p/ retomar');
assert.ok(src.includes('PET_FULL_IMAGES'), 'artes transparentes, sem quadrado preto');

console.log('teste-pet-refinado: ok', counts);

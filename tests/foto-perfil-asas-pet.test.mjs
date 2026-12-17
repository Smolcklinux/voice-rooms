// Regressão FOTO DE PERFIL + ASAS DO PET (2026-12-15):
// 1) usuário não conseguia trocar a foto: foto de celular > 5 MB era
//    recusada sem compressão, MIME vazio da galeria era recusado, conta
//    sem sessão verificada era recusada pelo upload assinado, o input
//    não resetava (mesma foto de novo = nada acontecia), sem variáveis
//    do Cloudinary o botão nascia desativado e a falha de sync na nuvem
//    era invisível (foto nova nunca chegava para os outros).
// 2) asa deslocada/de fora fora do Estúdio: no pet pequeno o círculo
//    opaco cobria as asas e só as pontas vazavam; no palco as asas
//    tinham 102% e as pontas eram cortadas pelos contêineres.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => readFileSync(p, 'utf8');
const cloud = read('src/lib/cloudinary.ts');
const picker = read('src/components/AvatarPicker.tsx');
const profile = read('src/components/UserProfile.tsx');
const db = read('src/lib/db.ts');
const pet = read('src/components/Pet.tsx');
const css = read('src/index.css');

// --- foto: validação e compressão ---
assert.match(cloud, /MAX_SOURCE_IMAGE_BYTES = 25 \* 1024 \* 1024/, 'foto original grande é aceita p/ comprimir');
assert.match(cloud, /prepareImageForUpload/, 'compressão no aparelho antes de subir');
assert.match(cloud, /createImageBitmap\(file, \{ imageOrientation: 'from-image' \}\)/, 'orientação EXIF respeitada');
assert.match(cloud, /MAX_IMAGE_DIMENSION = 1600/, 'foto reduzida a 1600px');
assert.doesNotMatch(cloud, /if \(!file\.type\.startsWith\('image\/'\)\) return \{ ok: false, reason: 'not-image' \}/,
  'MIME vazio/genérico da galeria não recusa foto válida');
assert.match(cloud, /hasImageSignature\(await readHead\(file\)\)/, 'validação pela assinatura dos bytes');
assert.match(cloud, /heic\|heix\|hevc/, 'marcas HEIC ampliadas');

// --- foto: configuração nunca desativa o botão ---
assert.match(cloud, /DEFAULT_CLOUD_NAME = 'dz6aer3tp'/, 'cloud oficial como padrão público');
assert.match(cloud, /uploadPreset === 'falou' \? DEFAULT_UPLOAD_PRESET/, 'preset digitado errado é corrigido');
assert.doesNotMatch(picker, /cloudConfigured/, 'botão de foto nunca nasce desativado por configuração');

// --- foto: upload assinado não barra conta sem sessão verificada ---
assert.match(cloud, /signed !== 'unauthorized'/, '401 do upload-sign cai para o preset unsigned');
assert.doesNotMatch(cloud, /if \(signed === 'unauthorized'\) return null/, 'sem recusa total no 401');
assert.match(cloud, /AbortController\(\);\s*\n\s*const timer = window\.setTimeout\(\(\) => ctrl\.abort\(\), 8000\)/,
  'pedido de assinatura com timeout (não trava no Enviando)');

// --- foto: erro real visível e input reutilizável ---
assert.match(cloud, /detail\?: string/, 'erro real do servidor é devolvido');
assert.match(cloud, /Não consegui enviar a foto: \$\{real\}/, 'erro real entra na mensagem');
assert.match(picker, /e\.target\.value = ''/, 'input limpa: mesma foto pode ser escolhida de novo');
assert.match(picker, /role="alert"/, 'erro visível na folha, não só toast que some');
assert.match(picker, /uploadFailureMessage\(result\.reason, result\.detail\)/, 'picker mostra o erro real');
assert.match(profile, /uploadImageDetailed\(file\)/, 'capa usa o mesmo upload detalhado');
assert.match(profile, /uploadFailureMessage\(result\.reason, result\.detail\)/, 'capa mostra o erro real');

// --- foto: salvar na nuvem confirmado (perfil/sala/Planeta/DM dos outros) ---
assert.match(db, /export type ProfileSyncResult/, 'sync devolve resultado');
assert.match(db, /const \{ error: coreError \}/, 'núcleo nome/cor/foto em update próprio');
assert.match(db, /const safeAvatarUrl = safeImageUrl\(profile\.avatarUrl\) \?\? null/,
  'foto gravada é a URL validada (V32), não a crua do aparelho');
assert.match(db, /\.select\('avatar_url'\)[\s\S]{0,400}saved !== safeAvatarUrl/,
  'confirma a foto lendo de volta (RLS 0 linhas não passa em silêncio)');
assert.match(picker, /const synced = await syncProfileFields\(next\)/, 'picker aguarda a nuvem');
assert.match(picker, /if \(!synced\.ok\)/, 'falha na nuvem mantém a folha aberta p/ tentar de novo');
assert.match(profile, /Salvo neste aparelho, mas ainda não vale para todo mundo/, 'perfil avisa falha de sync com o erro');

// --- asas: composição transparente fora do Estúdio ---
assert.match(pet, /if \(fullBody \|\| behind\.length > 0\)/,
  'item atrás (asas) usa a composição transparente do palco em qualquer contexto');
assert.doesNotMatch(css, /\.pet-layer-asas \{ top:-2%; width:137%/, 'asa de 137% atrás do círculo opaco acabou');
assert.match(pet, /const ownId = myDisplayPetId\(\) \?\? myPetId\(\)/,
  'sem petId o encaixe é o do meu pet, não sempre o carismático');

// --- asas: encaixe dentro da caixa nos 6 pets ---
const fits = [...pet.matchAll(/asas: \{ top: ([\d.]+), width: ([\d.]+) \}/g)];
assert.equal(fits.length, 6, 'encaixe das asas definido nos 6 pets oficiais');
for (const [, top, width] of fits) {
  assert.ok(Number(width) <= 98, `asas com ${width}% não vazam da caixa`);
  assert.ok(Number(top) + Number(width) * 0.536 <= 100, 'asas terminam dentro da caixa');
}
for (const id of ['carismatico', 'astuto', 'apaixonado', 'energetico', 'misterioso', 'ousado']) {
  assert.ok(pet.includes(`${id}: {`), `pet oficial ${id} no PET_FIT`);
}

console.log('foto-perfil-asas-pet: OK');

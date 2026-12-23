// Regressão CAPA DO PERFIL travada em "Enviando..." (Gabriel,
// 2026-12-17): escolher a imagem, só ficar enviando e não mudar.
// Causa: só o POST tinha prazo — preparar a foto no aparelho
// (decodificar/recodificar), ler a sessão e pedir assinatura
// podiam pendurar para sempre, sem prévia e sem erro na tela.
// O fundo meio desfocado/preto da capa FICA (Gabriel aprovou);
// esta frente não mexe no visual, só no travamento.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const cloud = read('src/lib/cloudinary.ts');
const profile = read('src/components/UserProfile.tsx');
const css = read('src/perfil-palco.css');

// Toda etapa do envio tem prazo e devolve 'timeout' honesto.
assert.match(cloud, /PREPARE_TIMEOUT_MS = 12000/, 'preparar a foto tem prazo');
assert.match(cloud, /SESSION_TIMEOUT_MS = 3000/, 'ler a sessão tem prazo');
assert.match(cloud, /UPLOAD_TIMEOUT_MS = 25000/, 'POST tem prazo');
assert.match(cloud, /const got = await withDeadline\(pending, left\(\)\)/,
  'decodificar a foto corre contra o prazo');
assert.match(cloud, /decode\(\{ imageOrientation: 'from-image' \}\)/,
  'orientação EXIF respeitada na decodificação com prazo');
assert.match(cloud, /canvas\.toBlob\(resolve, type, quality\)/,
  'recodificar também corre contra o prazo');
assert.match(cloud, /reason: 'timeout'/, 'prazo estourado vira erro timeout visível');
assert.match(cloud, /withDeadline\(sb\.auth\.getSession\(\), SESSION_TIMEOUT_MS\)/,
  'getSession pendurado não trava o envio');
assert.match(cloud, /const data = \(await res\.json\(\)\.catch[\s\S]*?\} finally \{\s*window\.clearTimeout\(timer\)/,
  'prazo da assinatura cobre o corpo da resposta, não só os headers');
assert.match(cloud, /pending\.then\(\(late\) => late\.close\(\)\)/,
  'bitmap abandonado pelo prazo é fechado quando resolve');
assert.doesNotMatch(cloud, /bitmap = await createImageBitmap/,
  'nenhuma decodificação sem prazo sobrou');
assert.doesNotMatch(cloud, /await new Promise<Blob \| null>\(\(resolve\) =>\s*canvas\.toBlob/,
  'nenhuma recodificação sem prazo sobrou');

// Capa: prévia imediata, erro fixo na tela, botão sempre liberado.
assert.match(profile, /URL\.createObjectURL\(file\)/, 'prévia local imediata da foto escolhida');
assert.match(profile, /\(isMe && coverPreview\) \|\| optimizedImageUrl\(safeImageUrl\(cover as string\)\)/,
  'prévia aparece no palco enquanto sobe');
assert.match(profile, /Foto de capa escolhida, enviando/, 'miniatura da prévia nomeada');
assert.match(profile, /uploadImageDetailed\(file, 'cover'\)/,
  'capa sobe com finalidade cover (whitelist da migração 066)');
assert.match(profile, /setCoverError\(`\$\{message\} Toque em Adicionar para tentar de novo\.`\)/,
  'erro fica fixo na tela com caminho de tentar de novo');
assert.match(profile, /role="alert"[\s\S]{0,300}\{coverError\}/, 'erro da capa é alerta visível');
assert.match(profile, /\} finally \{\s*\/\/ Aconteça o que acontecer, o botão sai do "Enviando\.\.\."\.[\s\S]{0,200}setUploadingCover\(false\)/,
  'finally libera o botão em sucesso e em falha');
assert.match(profile, /URL\.revokeObjectURL\(preview\)/, 'prévia local é liberada ao fim');
assert.match(profile, /if \(!file \|\| !isMe \|\| uploadingCover\) return;/,
  'toque duplo não dispara dois envios');
assert.match(profile, /Não consegui trocar a foto de capa agora/,
  'falha inesperada também mostra erro na tela, nunca some em silêncio');
assert.match(profile, /onError=\{\(\) => coverPreview && setCoverPreview\(''\)\}/,
  'prévia não renderizável some e a capa anterior fica');

// Visual aprovado por Gabriel fica: capa meio desfocada/preta.
assert.match(css, /\.perfil-palco-capa \{[^}]*filter: blur\(18px\) brightness\(0\.5\)/,
  'blur/preto da capa mantido como Gabriel aprovou');
assert.match(css, /\.perfil-palco-veu \{[^}]*rgba\(11, 14, 20, 0\.72\)/,
  'véu da capa mantido');

console.log('capa-perfil-enviando: ok');

// Contrato do lote upload-final: fail-closed, sem unsigned, matriz
// finalidade x formato, cadastro sem deadlock. Só leitura local.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

const cloud = read('src/lib/cloudinary.ts');
assert.doesNotMatch(cloud, /append\('upload_preset', cfg/, 'sem fallback unsigned');
assert.doesNotMatch(cloud, /DEFAULT_UPLOAD_PRESET|VITE_CLOUDINARY_UPLOAD_PRESET/, 'preset unsigned fora do cliente');
assert.match(cloud, /Authorization: `Bearer \$\{accessToken\}`/, 'token no cabeçalho');
assert.doesNotMatch(cloud, /body: JSON\.stringify\(\{ accessToken/, 'token fora do corpo');
assert.match(cloud, /'session-required'/, 'sem sessão = erro, não unsigned');
assert.match(cloud, /uploadFormatOf/, 'formato real por tipo');
assert.match(cloud, /t\.includes\('webm'\)\) return 'webm'/, 'áudio webm não vira jpg');
assert.match(cloud, /expectedPublicId/, 'resposta amarrada ao public_id reservado');
assert.match(cloud, /purpose: UploadPurpose = 'dm'/, 'áudio padrão dm');
assert.match(cloud, /purpose: UploadPurpose = 'moment'/, 'vídeo padrão moment');

const api = read('api/upload-sign.ts');
assert.match(api, /bearerToken\(req\)/, 'API lê token do cabeçalho');
assert.doesNotMatch(api, /body\.accessToken/, 'API ignora token no corpo');
assert.match(api, /PURPOSE_FORMATS/, 'matriz finalidade x formato na API');
assert.match(api, /story: \['jpg'/, 'story só foto');
assert.match(api, /upload_preset: uploadPreset/, 'preset signed assinado');
assert.match(api, /CLOUDINARY_PRESET_IMAGE/, 'preset imagem por env');
assert.match(api, /configured: false/, 'sem config = 503 fail-closed');
assert.match(api, /allowIncomplete: isAvatar/, 'avatar incompleto só cadastro');
assert.match(api, /profile_not_linked/, 'sem perfil só foto de cadastro');

const sql = read('supabase/migrations/096_ponte_upload_assinado.sql');
assert.match(sql, /upload_sign_reserve/, 'reserva no banco');
assert.match(sql, /pg_advisory_xact_lock/, 'cota sem corrida');
assert.match(sql, /fallou\/registration\//, 'pasta própria do cadastro');
assert.match(sql, /return query select v_public_id, v_folder, fmt;/, 'allowed_formats só o declarado');
assert.match(sql, /Conta suspensa/, 'banido não reserva');
assert.match(sql, /grant execute on function public\.upload_sign_reserve\(text, text\)\s+to authenticated;/, 'RPC só authenticated');

const reg = read('src/components/registration.tsx');
assert.match(reg, /deferredRef/, 'foto adiada sem conta');
assert.match(reg, /session-required/, 'adiamento só sem sessão');
assert.match(reg, /uploadDeferred/, 'sobe depois da conta');

const auth = read('src/lib/auth.ts');
assert.match(auth, /ensureEmailAuthSession/, 'conta Auth antes da foto');
assert.match(auth, /if \(!pending\.profile\.avatarUrl\) return null;/, 'pendente sem foto não conclui');

const screen = read('src/components/AuthScreen.tsx');
assert.match(screen, /ensureEmailAuthSession\(pending\.email/, 'cadastro cria sessão antes da foto');
assert.match(screen, /uploadDeferred\(\)/, 'foto adiada sobe assinada');

const momento = read('src/components/Momento.tsx');
assert.match(momento, /uploadVideoDetailed\(file as File, 'moment'\)/, 'vídeo moment');
assert.match(momento, /'story' : 'moment'/, 'story/moment separados');

console.log('upload-assinado-final: OK');

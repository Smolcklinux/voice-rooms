// Tela nossa antes do login Google (Gabriel, 2026-12-25): avisa fase
// de teste + aprovação do administrador, campo de e-mail que pede
// aprovação via mini-pudim@muse.ai, sem notificação.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const auth = readFileSync(new URL('../src/components/AuthScreen.tsx', import.meta.url), 'utf8');

assert.match(auth, /'google-teste'/, 'existe a vista google-teste');
assert.match(auth, /fase de teste/, 'avisa fase de teste');
assert.match(auth, /aprovado pelo administrador/, 'avisa aprovação do administrador');
assert.match(auth, /data-testid="input-google-request-email"/, 'campo de e-mail do pedido');
assert.match(auth, /data-testid="btn-google-teste-pedir"/, 'botão pedir aprovação');
assert.match(auth, /mailto:mini-pudim@muse\.ai/, 'pedido vai para mini-pudim@muse.ai');
assert.doesNotMatch(auth, /mailto:\$\{OWNER_EMAIL\}/, 'não vai para o Gmail do Gabriel');
assert.match(auth, /openGoogleTestNotice\('porta'\)/, 'porta abre o aviso antes do Google');
assert.match(auth, /openGoogleTestNotice\('form'\)/, 'formulário abre o aviso antes do Google');
assert.match(auth, /data-testid="btn-google-teste-continuar"/, 'continuar com Google após aviso');
assert.match(auth, /data-testid="btn-google-teste-email"/, 'alternativa e-mail e senha');
// Quem já tem conta Google neste aparelho entra direto (volta):
const voltaStart = auth.indexOf('if (showVolta && remembered)');
const volta = auth.slice(voltaStart, auth.indexOf("if (portaView === 'google-teste')", voltaStart));
assert.match(volta, /continueWithSocial\('google'\)/, 'volta Google direto, sem aviso');
assert.doesNotMatch(auth, /Notification|requestPermission/, 'sem notificação');
console.log('google-teste-tela: ok');

import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const auth = read('src/components/AuthScreen.tsx');
const css = read('src/login-porta.css');
assert.match(auth, /Olá, seja bem-vindo ao Fallou/, 'balão de boas-vindas');
assert.match(auth, /data-testid="porta-balloon"/, 'balão focável/pulável');
assert.match(auth, /btn-porta-create-email/, 'novato direto para cadastrar em destaque');
assert.match(auth, /Já tenho conta · Entrar/, 'já tenho conta discreto');
assert.match(auth, /btn-switch-account/, 'trocar de conta');
assert.match(auth, /listAccounts\(\)/, 'conta lembrada deste aparelho');
assert.match(auth, /Seu pet \$\{hostPetName\} te espera na porta/, 'pet certo de quem volta');
assert.match(auth, /Digite a senha para entrar/, 'CTA expirada nasce desativado dizendo o porquê');
assert.ok(!auth.includes('btn-apple') && !auth.includes('Continuar com Apple'), 'Apple fora');
// Gabriel 2026-12-25: aviso de fase de teste existe, mas SÓ na tela
// google-teste (antes do Google) — porta/formulário sem texto de teste.
assert.match(auth, /portaView === 'google-teste'[\s\S]*fase de teste/, 'aviso de teste na tela google-teste');
assert.ok(!/épico|raro|lendário/i.test(auth), 'sem raridade');
assert.match(css, /prefers-reduced-motion/, 'movimento reduzido');
console.log('login-porta-da-casa ok');

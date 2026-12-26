// Regressão 2026-12-17: produção /api/* retornava 500
// FUNCTION_INVOCATION_FAILED — pacote ESM ("type":"module") com
// import relativo sem extensão não carrega na Vercel; sem token
// LiveKit a sala caía no compatível com aviso "modo principal".
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

for (const f of readdirSync(new URL('../api', import.meta.url))) {
  if (!f.endsWith('.ts')) continue;
  const src = readFileSync(new URL(`../api/${f}`, import.meta.url), 'utf8');
  for (const m of src.matchAll(/from\s+'(\.[^']+)'/g)) {
    assert.ok(m[1].endsWith('.js'), `${f}: import relativo sem extensão: ${m[1]}`);
  }
  assert.ok(!/import\s+\w+\s+from\s+'web-push'/.test(src), `${f}: web-push sem default em ESM`);
}

const tokens = readFileSync(new URL('../src/lib/voice-sdk/tokens.ts', import.meta.url), 'utf8');
// Mapa código->motivo mora em voiceIdentity (PeerJS aposentado);
// tokens delega para ele.
const voiceIdentity = readFileSync(new URL('../src/lib/voiceIdentity.ts', import.meta.url), 'utf8');
assert.match(voiceIdentity, /livekit_not_configured/, 'cliente mapeia código do servidor');
assert.match(voiceIdentity, /password_required/, 'senha terminal pelo código');
assert.match(tokens, /voiceReasonForCode/, 'tokens usa o mapa de códigos');

const sdk = readFileSync(new URL('../src/lib/voice-sdk/index.ts', import.meta.url), 'utf8');
assert.ok(!sdk.includes('O modo de voz principal não está configurado'), 'sem aviso de modo principal');
assert.ok(!sdk.includes('Continuo no modo compatível'), 'sem aviso ao fim das voltas');
assert.ok(!/enterStage\(\)\) \?\? false;\s*\n\s*if \(!ok\) void this\.seats\.leaveSeat/.test(sdk),
  'troca de motor não derruba da cadeira');

console.log('api-esm-imports-voz ok');

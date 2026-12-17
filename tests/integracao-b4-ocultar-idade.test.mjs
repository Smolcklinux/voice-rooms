// Integração B4 — ocultar idade (correção total 2026-12-16).
// Caminho real: db.syncProfileFields devolve {ok} (com leitura de volta
// de hide_age) -> roomsApi.syncProfile repassa (exceção vira {ok:false})
// -> EuTab só aplica/mostra "Oculta" após {ok:true}; falha/sem rede
// reverte o hideAge na tela e mostra toast de erro.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const read = (p) => readFileSync(p, 'utf8');
const roomsApi = read('src/lib/roomsApi.ts');
const euTab = read('src/components/EuTab.tsx');
const db = read('src/lib/db.ts');

// db (dono, lote 4): falha ao gravar/conferir hide_age não volta ok.
assert.match(db, /select\('hide_age'\)[\s\S]{0,300}hide_age[^)]*!== profile\.hideAge[\s\S]{0,120}ok: false/,
  'db confere hide_age lendo de volta e falha fechado');

// Exceção no bloco pet/nascimento/país (ex.: leitura de volta lançando
// em vez de retornar erro) também falha fechado quando hideAge foi
// pedido — nunca cai no {ok:true} final sem confirmação.
assert.match(db, /catch \(e\) \{\s*logDbError\('perfil: pet\/nascimento\/país não sincronizado', e\);[\s\S]{0,800}if \(profile\.hideAge !== undefined\) \{\s*return \{ ok: false, error: 'a nuvem não confirmou a privacidade da idade/,
  'exceção no bloco pet/nascimento/país com hideAge pedido vira {ok:false}');

// roomsApi: devolve o {ok} do db em vez de Promise<void> descartado,
// e exceção/sem rede também vira {ok:false} (nunca sucesso presumido).
const syncFn = roomsApi.slice(roomsApi.indexOf('export async function syncProfile'));
assert.match(syncFn, /Promise<db\.ProfileSyncResult>/, 'syncProfile tipado com o resultado');
assert.match(syncFn, /return await db\.syncProfileFields\(profile\)/, 'repassa o {ok} do db');
assert.match(syncFn, /catch[\s\S]{0,300}return \{ ok: false/, 'exceção vira {ok:false}');
assert.doesNotMatch(syncFn.slice(0, 600), /Promise<void>/, 'não descarta mais o retorno');

// EuTab: recorta o handler do botão de idade e confere a ORDEM —
// sync primeiro, aplicação do novo estado só dentro do ramo ok.
const start = euTab.indexOf('Mostrar minha idade no perfil');
assert.ok(start > 0, 'botão de idade existe');
const handler = euTab.slice(euTab.lastIndexOf('<button', start), start);
const iSync = handler.indexOf('syncProfile(next)');
const iApply = handler.indexOf('hideAge: next.hideAge');
assert.ok(iSync >= 0 && iApply > iSync, 'novo hideAge só é aplicado depois do sync');
assert.doesNotMatch(handler.slice(0, iSync), /onProfileChange\(/,
  'sem otimismo: tela/perfil não mudam antes da confirmação da nuvem');
assert.match(handler, /if \(r\.ok\) \{[\s\S]{0,200}hideAge: next\.hideAge/,
  'aplicação dentro do ramo {ok:true}');
assert.match(handler, /Idade oculta para outros usuários\./, 'toast de sucesso só no ok');

// Falha ({ok:false}) e exceção: revertem o hideAge anterior + toast.
const reverts = handler.match(/hideAge: previousHideAge/g) || [];
assert.strictEqual(reverts.length, 2, 'reversão no {ok:false} e no catch');
const errorToasts = handler.match(/Não consegui salvar na nuvem — a idade continua como estava/g) || [];
assert.strictEqual(errorToasts.length, 2, 'toast de erro nos dois caminhos de falha');

// Enquanto salva: toque travado e selo não afirma o novo estado.
assert.match(handler, /disabled=\{hideAgeSaving\}/, 'toque duplo travado');
assert.match(euTab, /hideAgeSaving \? 'Salvando…' : profile\.hideAge \? 'Oculta' : 'Visível'/,
  'selo mostra Salvando… em vez de Oculta sem confirmação');
assert.match(euTab, /hideAgeSaving \? 'Salvando na nuvem…'/, 'subtítulo honesto enquanto salva');

console.log('integracao-b4-ocultar-idade: ok');

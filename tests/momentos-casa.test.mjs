import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const momento = readFileSync('src/components/Momento.tsx', 'utf8');
const reacoes = readFileSync('src/lib/momentReactions.ts', 'utf8');
const css = readFileSync('src/momentos-casa.css', 'utf8');
const app = readFileSync('src/App.tsx', 'utf8');
const mig = readFileSync('supabase/migrations/067_momentos_casa.sql', 'utf8');
const rollback = readFileSync('supabase/migrations/067_momentos_casa_rollback.sql', 'utf8');

// Casa: abas turma/Descobrir/Novatos, grade densa só em Descobrir.
assert.match(momento, /Sua turma/);
assert.match(momento, /momento-aba-\$\{t\.id\}/);
assert.match(momento, /id: 'novatos', label: 'Novatos'/);
assert.match(momento, /momento-grade-descobrir/);
assert.match(momento, /thumbUrl/, 'miniatura leve na grade');
assert.match(momento, /preload="none"/, 'vídeo não baixa inteiro no cartão');

// Diário do Pet: anfitrião compacto 1x/dia com Depois, linguagem, 6 reações.
assert.match(momento, /momento-anfitriao-depois/);
assert.match(momento, /Guardar no diário/);
assert.match(momento, /Só hoje/);
for (const pet of ['astuto', 'carismatico', 'apaixonado', 'energetico', 'misterioso', 'ousado']) {
  assert.match(reacoes, new RegExp(`pet: '${pet}'`), `reação do pet ${pet}`);
  assert.match(mig, new RegExp(`'${pet}'`), `migração aceita ${pet}`);
}

// Gabriel 2026-12-25/26: Momentos (diário também) SÓ foto.
assert.doesNotMatch(momento, /uploadVideoDetailed|uploadAudioDetailed/, 'sem vídeo/voz no diário');
assert.doesNotMatch(momento, /Gravar voz para publicar/, 'sem gravar voz para publicar');
assert.match(momento, /Momentos é só foto/);
assert.match(momento, /story-responder-texto/, 'responder story é texto');
assert.doesNotMatch(momento, /Responder por voz|responder por voz|comentar por voz/i, 'sem responder por voz nos Momentos');
assert.doesNotMatch(momento, /sendDmVoice/, 'resposta de story não usa voz');

// Presença: só sala pública, senha sem ocupantes, Entrar pelo App.
assert.match(momento, /listRooms\(\)/, 'presença nasce da lista pública');
assert.match(momento, /hasPassword \? undefined : room\.participants/, 'sala com senha não mostra ocupantes');
assert.match(momento, /está agora na sala/);
assert.match(app, /<Momento profile=\{profile\} onJoinRoom=/, 'App liga o Entrar ao joinRoom (senha/bloqueio)');

// Dono UID 1 derivado do uid, sem escudo genérico, um fixado só.
assert.match(momento, /canonicalUid\(uid\) === 1/);
assert.match(momento, /Dono do Fallou · UID 1/);
assert.match(momento, /DONO DO FALLOU · UID 1/, 'placa no story');
assert.match(momento, /Equipe Fallou · UID/, 'UID 2/3 distinguível e menor');
assert.doesNotMatch(momento, /Icon name="shield"/, 'sem escudo genérico novo');
assert.match(mig, /falou_is_verified_owner\(\)/, 'fixar só dono verificado');
assert.match(mig, /check \(id = 1\)/, 'um comunicado fixado por vez');

// Denúncia completa + ocultar + bloquear; dono não é bloqueável.
for (const label of ['Nudez ou conteúdo sexual', 'Menor de idade', 'Golpe ou fraude', 'Ódio ou discriminação']) {
  assert.match(momento, new RegExp(label), `motivo: ${label}`);
}
assert.match(momento, /Ocultar este momento/);
assert.match(momento, /Bloquear pessoa/);
assert.match(momento, /dono do Fallou não pode ser bloqueado/);

// Servidor: RPCs com sessão verificada, realtime, rollback honesto.
assert.match(mig, /set_moment_reaction/);
assert.match(mig, /moment_reaction_counts/);
assert.match(mig, /falou_my_uid\(\)/, 'reação amarrada à sessão');
assert.match(mig, /supabase_realtime/);
assert.match(rollback, /drop table if exists public\.moment_reactions/);
assert.match(momento, /postgres_changes/, 'tempo real sem recarregar');
assert.match(momento, /mom-fly/, 'reação que voa');
assert.match(css, /prefers-reduced-motion/, 'movimento reduzido respeitado');

// Regras da casa: sem raridade, sem selo de formato.
assert.doesNotMatch(momento, /épico|lendário|\braro\b/i);
assert.doesNotMatch(momento, />Vídeo</);

console.log('momentos-casa: ok');
assert.match(momento, /Stories de hoje/, 'stories visível com título mesmo vazio');
assert.match(momento, /Seu story/, 'botão de publicar story nomeado');
assert.doesNotMatch(momento, /stories-vazio|Nenhum story/, 'sem aviso de nenhum story');

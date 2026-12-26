import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const momento = readFileSync('src/components/Momento.tsx', 'utf8');
const css = readFileSync('src/momentos-casa.css', 'utf8');
const reacoes = readFileSync('src/lib/momentReactions.ts', 'utf8');

// Final criativa 2x (88): dobra compacta — sem subtítulo, anfitrião
// em linha fina dispensável (1x/dia), pet do autor 24px, foto maior.
assert.doesNotMatch(momento, /Sua turma, stories de hoje e salas ao vivo/, 'subtítulo saiu');
assert.match(momento, /mom-hostline/, 'anfitrião em linha fina');
assert.match(momento, /momento-anfitriao-depois/, 'anfitrião dispensável');
assert.match(momento, /post\.authorPetId && <Pet size=\{24\}/, 'pet do autor 24px');
assert.match(momento, /mom-card-photo/, 'foto do cartão maior');
assert.match(css, /\.mom-card-photo \{[^}]*aspect-ratio: 3 \/ 2/, 'foto 3:2 no CSS');
assert.match(css, /\.mom-hostline/, 'linha do anfitrião no CSS');
assert.match(css, /\.mom-story-online-dot/, 'ponto online do story no CSS');

// Reações em linha única: principal + top-2 + "+ pets" abre os 6.
assert.match(momento, /topReactions/, 'top-2 reações na linha');
assert.match(momento, /\.slice\(0, 2\)/, 'só top-2 fora do "+ pets"');
assert.match(momento, /momento-mais-pets-/, 'botão + pets');
assert.match(momento, /showAllReactions && \(/, 'os 6 abrem no toque');
for (const pet of ['astuto', 'carismatico', 'apaixonado', 'energetico', 'misterioso', 'ousado']) {
  assert.match(reacoes, new RegExp(`pet: '${pet}'`), `reação do pet ${pet} continua`);
}

// Stories só foto 24h, com motivo visível e ponto online; sem aviso de vazio.
assert.match(momento, /storyReason/, 'motivo do story calculado');
for (const label of ['na sala agora', 'online ·', 'popular ·', 'seguindo ·', 'já viu']) {
  assert.match(momento, new RegExp(label.replace('·', '·')), `rótulo do story: ${label}`);
}
assert.match(momento, /story-motivo-/, 'rótulo do story na tela');
assert.match(momento, /mom-story-online-dot/, 'ponto verde online/na sala');
assert.match(momento, /24 \* 3600000/, 'tempo restante das 24h');
assert.match(momento, /accept="image\/jpeg,image\/png,image\/webp"/, 'story e diário só foto');
assert.match(momento, /story-responder-texto/, 'responder story continua texto');
assert.doesNotMatch(momento, /Responder por voz|sendDmVoice/, 'sem responder por voz');

// Sem aviso de vazio nas 3 abas: gente real + grade; erro de conexão fica.
assert.doesNotMatch(momento, /Sua turma ainda está quieta|Nada novo para descobrir|Nenhum novato publicou|Seja o primeiro a comentar/);
assert.match(momento, /Gente para conhecer/, 'gente real no lugar do vazio');
assert.match(momento, /peopleToMeet/, 'pessoas ordenadas por sinal real');
assert.match(momento, /presence\.has\(c\.uid\) \? 4000/, 'na sala primeiro');
assert.match(momento, /storyOnlineUids\.has\(c\.uid\) \? 2000/, 'online depois');
assert.match(momento, /momento-gente-entrar-/, 'Entrar na sala da pessoa');
assert.match(momento, /renderQuietTab\(peopleToMeet\)/, 'turma/descobrir quietos viram gente+grade');
assert.match(momento, /Sem conexão para carregar/, 'erro de conexão continua honesto');
assert.match(momento, /Tentar de novo/, 'erro tem ação real');

// Sem botão fantasma: Entrar só existe com destino; mídia só com
// envio configurado; apagar pelo detalhe fecha o detalhe.
assert.match(momento, /\{onJoin && \(/, 'Entrar da presença só com onJoin');
assert.doesNotMatch(momento, /disabled=\{!onJoin\}/, 'sem Entrar desabilitado fantasma');
assert.match(momento, /cloudConfigured && <label/, 'câmera/galeria só com envio configurado');
assert.match(momento, /setDetail\(\(cur\) => \(cur\?\.id === id \? null : cur\)\)/, 'apagar fecha o detalhe');

console.log('momentos-final-88: ok');

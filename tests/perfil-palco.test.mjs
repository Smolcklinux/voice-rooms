// Frente Perfil — Palco do Pet (aprovado por Gabriel em 2026-12-16).
// Conferência estática do contrato: ações nomeadas funcionais,
// hierarquia do servidor, banido só Voltar, sem ×0, sem moderação
// contra o UID 1, respiro final de rolagem.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const profile = read('src/components/UserProfile.tsx');
const menu = read('src/components/ProfileMenu.tsx');
const badge = read('src/components/AdminBadge.tsx');
const css = read('src/perfil-palco.css');
const euTab = read('src/components/EuTab.tsx');

// Palco + identidade
assert.match(profile, /userprofile-stage/, 'palco do pet');
assert.match(profile, /Pet \{petDef\.name\}/, 'pet oficial nomeado no palco');
assert.match(profile, /CountryFlag country=\{shownCountry\}/, 'bandeirinha desenhada, sem emoji');
// Próprio perfil com país/bandeira e pet: EuTab passa country/petId e
// o perfil cai para o cadastro (me) se o contato/nuvem vier sem eles.
assert.match(euTab, /country: profile\.country/, 'EuTab passa o país ao próprio perfil');
assert.match(euTab, /petId: profile\.petId/, 'EuTab passa o pet ao próprio perfil');
assert.match(profile, /shownCountry = person\.country \?\? \(isMe \? me\.country/, 'país próprio não some');
assert.match(profile, /shownPetId = person\.petId \?\? \(isMe \? me\.petId/, 'pet próprio não some');
// Carisma (recebidos) rotulado separado de Riqueza (enviados), nos
// dois perfis; riqueza alheia e carisma sem dado são "—", não número.
assert.match(profile, /userprofile-wealth-chip/, 'chip de Riqueza');
assert.match(profile, /userprofile-charisma-chip/, 'chip de Carisma separado');
assert.match(profile, /Carisma \{charisma \? `nível \$\{charisma\.level\}` : '—'\}/, 'carisma honesto sem dado');
assert.match(profile, /charisma = giftsState === 'ok' \? levelFromXp\(giftsTotal\) : null/, 'carisma = presentes recebidos carregados');
// Forma nova (Eu A): rótulo e nível em spans separados no mesmo
// cartão, com a origem dita — mesma função, sem o texto colado antigo.
assert.match(
  euTab,
  /Carisma<\/span>[\s\S]{0,200}Lv\. \{charisma\.level\}[\s\S]{0,200}presentes que você recebeu/,
  'aba Eu com Carisma rotulado, nível e origem (recebeu)',
);
assert.match(
  euTab,
  /Riqueza<\/span>[\s\S]{0,200}Lv\. \{wealth\.level\}[\s\S]{0,200}presentes que você enviou/,
  'aba Eu com Riqueza separada do Carisma, origem (enviou)',
);
assert.doesNotMatch(profile, /countryFlag\(/, 'sem bandeira emoji no perfil');
assert.match(profile, /Idade oculta/, 'idade oculta rotulada');
// Forma nova (Eu A): chip nomeado "Nível Social", honesto sem dado.
assert.match(profile, />\s*Nível Social\s*</, 'nível social dentro do cartão de nível');
assert.doesNotMatch(profile, /Progresso no Fallou/, 'progresso não fica solto com título próprio');
assert.match(profile, /para o próximo nível|Nível \{level\.level\} →/, 'nível sem ambiguidade no cartão');

// Ações nomeadas e funcionais
for (const label of ['Seguir', 'Denunciar', 'Editar perfil', 'Compartilhar', 'Entrar na sala']) {
  assert.ok(profile.includes(label), `ação nomeada: ${label}`);
}
assert.match(profile, /sendGiftOnServer\(me\.uid/, 'presentear pelo servidor, entre aparelhos');
assert.match(profile, /userprofile-report-btn/, 'denunciar visível no perfil alheio');
assert.match(profile, /followUser\(person, me\.uid\)/, 'seguir real');
assert.match(profile, /unfollowUser\(person\.uid, me\.uid\)/, 'desseguir real');
assert.doesNotMatch(profile, /userprofile-wallet-btn|WalletPanel/, 'carteira fora do perfil, só no Eu');
assert.match(profile, /fallou:join-room/, 'entrar pede o portão do App quando não há handler');
assert.match(profile, /cloud.isPrivate && !isMe/, 'sala privada de outra pessoa não vaza');
assert.doesNotMatch(profile, /Sala com PIN|Entrar com PIN|aria-label="com senha"/,
  'perfil não anuncia PIN/senha; PIN só na tela de entrada (Gabriel, 2026-12-22)');

// Hierarquia do servidor
assert.match(profile, /CEO · DONO DO FALLOU/, 'faixa do dono');
assert.match(profile, /Dono online agora/, 'presença do dono');
assert.match(profile, /SUPER ADMIN · PAINEL COMPLETO/, 'faixa Super Admin');
assert.match(profile, /Equipe Fallou/, 'staff com selo menor');
assert.match(profile, /Concedido pelo Fallou: painel completo/, 'texto oficial UID 2/3');
assert.match(profile, /só remove foto e Momentos/, 'texto oficial staff');
assert.match(badge, /canonicalUid\(uid\)/, 'selo só pelo UID canônico');
assert.doesNotMatch(profile, /épico|raro|lendário/i, 'sem épico/raro/lendário');
assert.doesNotMatch(profile, />Vídeo</, 'sem selo Vídeo');

// UID 1 sem moderação em nenhuma camada do perfil/menu
assert.match(profile, /tier !== 'dono'/, 'denunciar nunca contra o UID 1; kebab só deixar de seguir');
assert.match(menu, /hidden: !security\.block/, 'bloquear some para o UID 1');
assert.match(menu, /hidden: !security\.report/, 'denunciar some para o UID 1');
assert.match(menu, /profileKebabVisibility\(\{ isOwner \}\)/, 'visibilidade de segurança vem do kebab');

// Banido todo cinza, só Voltar
assert.match(profile, /userprofile-banned/, 'estado banido');
assert.match(profile, /Perfil indisponível/, 'banido indisponível');
assert.match(css, /\.perfil-banido \{[^}]*grayscale/, 'banido todo cinza');
assert.match(css, /\.perfil-rolagem \{[^}]*padding-bottom/, 'respiro final sobre a navegação');
assert.match(css, /\.perfil-faixa-dono \{[^}]*linear-gradient\(90deg, #3b1470/, 'faixa do dono violeta→dourado escuro, sem laranja chapado');

// Vitrine honesta
assert.match(profile, /Total recebido:/, 'presentes com total em cristais');
assert.doesNotMatch(profile, /Parede de presentes|presentes acesos/, 'sem parede com presente não recebido');
assert.match(profile, /Primeiros passos/, 'novato com primeiros passos');
assert.match(profile, /Ainda sem medalhas/, 'medalha só merecida, vazio honesto');

console.log('perfil-palco: ok');

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const m = readFileSync('src/components/Mensagem.tsx', 'utf8');

// Oficial: pet institucional anterior (Carismático) é a foto; selo nunca avatar.
assert.match(m, /OFFICIAL_PET_AVATAR = PET_IMAGES\.carismatico/);
assert.match(m, /function OfficialPetAvatar/);
assert.match(m, /<OfficialPetAvatar size=\{52\} \/>/);
assert.match(m, /<OfficialPetAvatar size=\{44\} \/>/);
assert.doesNotMatch(m, /selo-oficial|SEAL_ART\.oficial|kind="oficial"/, 'selo oficial não vira avatar aqui');
// Cartão de canal fixo com alfinete + FIXO, selo só etiqueta pequena.
assert.match(m, /FIXO/);
assert.match(m, /<Icon name="pin" size=\{12\} \/>/);
assert.match(m, /Canal da plataforma · só leitura/);
assert.match(m, /<OfficialBadge size=\{18\} \/>/);

// Lista legível: prévia até 2 linhas, dono sem truncar, selo legível com etiqueta.
assert.match(m, /-webkit-line-clamp:2/);
assert.match(m, /isOwner \? 'font-bold text-paper/);
assert.match(m, /sealSizeForUid/);
assert.match(m, /n === 1\) return place === 'header' \? 24 : 30/, 'dono 30 lista / 24 cabeçalho');
assert.match(m, /canonicalUid\(uid\)/, 'selo pelo UID canônico');
assert.doesNotMatch(m, /AdminBadges[^>]*size=\{14\}/, 'selo de 14px (borrão) saiu das Mensagens');

// Entrar 44px+ na lista e no rodapé da sala.
assert.match(m, /msg-room-enter-/);
assert.match(m, /min-h-11 items-center rounded-full bg-brand px-4/);
assert.match(m, /min-h-11 w-full rounded-xl bg-brand/);

// Composer 360px: enviar 48, campo encolhe, microfone presente.
assert.match(m, /<VoiceRecorder onSend=\{sendVoiceDm\}/);
assert.match(m, /h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand/);
assert.match(m, /min-h-11 min-w-0 flex-1 rounded-full bg-panel/);

// Offline honesto + lote 059 preservado (ticks, dia, não lidas).
assert.match(m, /function useOnline/);
assert.match(m, /Sem conexão agora/);
assert.match(m, /aria-label="Lido"/);
assert.match(m, /aria-label="Enviado"/);
assert.match(m, /function dayLabel/);
assert.match(m, /bg-neonemerald/);
assert.match(m, /subscribeDirectMessages/);
assert.match(m, /markDirectMessagesRead/);

// Sem laranja/dourado novo neste arquivo, sem emoji de UI.
assert.doesNotMatch(m, /orange|amber|#f59e0b|#c9a227|#f2d492/i);

console.log('mensagens combinado A ok');

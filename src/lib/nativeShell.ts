/**
 * Fronteira web <-> casca Android (APK) — escapes para o navegador.
 *
 * O APK é uma WebView cuja UA contém "FallouAndroid/". A casca
 * (frente do Criador B) injeta navigator.share/clipboard quando
 * ausentes, salva download blob em Downloads e roteia navegação
 * externa com gesto para o aplicativo/navegador do aparelho.
 *
 * Regra do produto (Gabriel): a plataforma inteira fica dentro do
 * APK; só sai o realmente externo e intencional (WhatsApp/Gmail de
 * apelação, busca no YouTube), sempre com retorno claro e reserva
 * de copiar. Todo link compartilhável é https do host oficial —
 * com App Link, tocar nele volta para dentro do aplicativo; sem o
 * aplicativo, abre o Fallou no navegador e o parâmetro (?sala=,
 * ?convite=, ?perfil=) é tratado pelo App.
 */

/** Host oficial único dos links compartilháveis. */
export const FALLOU_ORIGIN = 'https://voice-rooms-nine.vercel.app';

export function isFallouAndroid(
  ua: string = typeof navigator !== 'undefined' ? navigator.userAgent : '',
): boolean {
  return ua.includes('FallouAndroid/');
}

/** Link que abre a sala direto (App.tsx trata ?sala=CÓDIGO). */
export function roomLink(code: string): string {
  return `${FALLOU_ORIGIN}/?sala=${encodeURIComponent(code.trim().toUpperCase())}`;
}

/** Link que abre o perfil direto (App.tsx trata ?perfil=UID). */
export function profileLink(uid: string): string {
  return `${FALLOU_ORIGIN}/?perfil=${encodeURIComponent(uid.trim())}`;
}

/** Link de convite Convide e Ganhe (App.tsx trata ?convite=CÓDIGO). */
export function inviteShareLink(code: string): string {
  return `${FALLOU_ORIGIN}/?convite=${encodeURIComponent(code)}`;
}

export function homeLink(): string {
  return `${FALLOU_ORIGIN}/`;
}

/** Busca externa do Cinema: o YouTube não deixa embutir a busca. */
export function youtubeSearchUrl(query: string): string {
  const q = query.trim() || 'filme';
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
}

/**
 * Copiar com reserva (textarea). Na casca, navigator.clipboard é a
 * ponte nativa (texto truncado em 2.000 caracteres do lado Android);
 * todos os textos copiados hoje são curtos. Devolve false só quando
 * nenhuma via funcionou — quem chamou mostra o texto/ID na tela.
 */
export async function copyTextRobust(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('sem área de transferência');
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export type ShareOutcome = 'shared' | 'cancelled' | 'unavailable' | 'failed';

/**
 * Compartilhar pela folha do sistema: no APK é a ponte da casca
 * (ACTION_SEND), no navegador é o Web Share. Na casca a promessa
 * resolve ao ABRIR a folha (cancelar lá dentro não volta para a
 * página) — por isso quem chamou não deve afirmar "compartilhado"
 * dentro do APK, só que a folha abriu.
 * O link vai no campo url e fora do texto (senão duplica no
 * WhatsApp); a reserva de copiar junta texto + link.
 */
export async function shareText(input: {
  title: string;
  text: string;
  url?: string;
}): Promise<ShareOutcome> {
  if (typeof navigator === 'undefined' || !navigator.share) return 'unavailable';
  try {
    await navigator.share({ title: input.title, text: input.text, url: input.url });
    return 'shared';
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
    if ((e as { name?: string })?.name === 'AbortError') return 'cancelled';
    return 'failed';
  }
}

/** Texto completo para a reserva de copiar (texto + link, sem duplicar). */
export function shareFallbackText(text: string, url?: string): string {
  if (!url || text.includes(url)) return text;
  return `${text} — ${url}`;
}

/**
 * Saída intencional e declarada (YouTube/WhatsApp/Gmail): nova aba
 * no navegador; na casca, o aplicativo correspondente. Só chamar
 * a partir de gesto do usuário e depois de avisar que sai do
 * Fallou e como voltar. Devolve false se a abertura foi bloqueada.
 */
export function openExternal(url: string): boolean {
  try {
    return window.open(url, '_blank', 'noopener,noreferrer') !== null;
  } catch {
    return false;
  }
}

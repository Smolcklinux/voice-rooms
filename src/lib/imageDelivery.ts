/**
 * Entrega negociada de imagem (Gabriel, 2026-12-23 — JPEG XL).
 *
 * JPEG XL já decodifica no Chrome/WebView 155+ e Safari 17+, mas NÃO em
 * WebView antigo, Edge nem Samsung Internet: forçar f_jxl quebraria foto
 * para parte dos usuários. O caminho seguro é f_auto na ENTREGA: o
 * Cloudinary escolhe pelo navegador (JXL/AVIF onde a conta/navegador
 * permitem, WebP no resto, JPEG de fallback). q_auto equilibra tamanho.
 *
 * Só exibição: nunca persistir a URL resultante, nunca tocar no upload.
 * GIF fica intacto (animação), URL de outro host volta como veio.
 */
const TRANSFORM_PARAM =
  /^(w|h|c|g|q|f|ar|dpr|e|r|so|eo|du|fl|o|b|bo|co|dn|pg|sp|t|u|l|a|x|y|z|vc|ac|br|fps|ki|vs)_[^,/]+$/;

export function optimizedImageUrl(url?: string | null): string | undefined {
  if (!url) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'res.cloudinary.com') {
    return url;
  }
  const marker = '/image/upload/';
  const at = parsed.pathname.indexOf(marker);
  if (at === -1) return url;
  const rest = parsed.pathname.slice(at + marker.length);
  if (!rest || /\.gif($|\?)/i.test(rest)) return url;
  const segments = rest.split('/');
  const first = segments[0] ?? '';
  const params = first.split(',');
  const isTransform =
    params.length > 0 && params.every((p) => TRANSFORM_PARAM.test(p)) && !/^v\d+$/.test(first);
  if (isTransform) {
    const hasFormat = params.some((p) => p.startsWith('f_'));
    const hasQuality = params.some((p) => p.startsWith('q_'));
    if (hasFormat && hasQuality) return url;
    const merged = [
      ...params,
      ...(hasQuality ? [] : ['q_auto']),
      ...(hasFormat ? [] : ['f_auto']),
    ].join(',');
    segments[0] = merged;
  } else {
    segments.unshift('q_auto,f_auto');
  }
  parsed.pathname = `${parsed.pathname.slice(0, at + marker.length)}${segments.join('/')}`;
  return parsed.toString();
}

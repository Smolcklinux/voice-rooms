import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { fetchWithTimeout } from './withTimeout';

/**
 * Cliente Supabase (plano gratuito) — criado preguiçosamente.
 *
 * As chaves vêm das variáveis de ambiente VITE_SUPABASE_URL e
 * VITE_SUPABASE_ANON_KEY (arquivo `.env.local` no dev, ou variáveis de
 * ambiente do projeto na Vercel). Sem elas, `getSupabase()` retorna null
 * e o app continua no modo local atual — nunca quebra sem chaves.
 */

let client: SupabaseClient | null | undefined;

let channelSeq = 0;

/**
 * Tópico de canal Realtime ÚNICO por assinatura.
 *
 * O supabase-js reaproveita o canal quando o tópico já existe: a segunda
 * chamada com o mesmo nome devolve o canal que já deu subscribe(), e o
 * `.on('postgres_changes', ...)` seguinte LANÇA "cannot add
 * postgres_changes callbacks ... after subscribe()". Foi o que derrubou
 * o app (tela preta ao abrir a DM): a assinatura global do App e a da
 * conversa aberta usavam o mesmo tópico `fallou-dm-<uid>`.
 *
 * Com sufixo único, cada assinatura tem o seu canal (a global e a da
 * conversa coexistem; a deduplicação de mensagem já existia) e remontar
 * uma tela antes de o removeChannel terminar também não quebra.
 */
export function uniqueChannelTopic(base: string): string {
  channelSeq += 1;
  return `${base}-${channelSeq}-${Math.random().toString(36).slice(2, 8)}`;
}

export function isSupabaseConfigured(): boolean {
  return getSupabase() !== null;
}

export function getSupabase(): SupabaseClient | null {
  if (client !== undefined) return client;
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (!url || !key) {
    client = null;
    return null;
  }
  // Toda chamada REST/Auth do Supabase com teto de 15s (lote 2 do
  // check-up): rede pendurada vira erro visível, não tela travada.
  //
  // flowType 'pkce' (2026-12-20): é o que permite voltar logado ao APK —
  // o Google roda no navegador do sistema e o Supabase devolve só um
  // ?code= de uso único pelo deep link fallou://auth-callback, trocado
  // pela sessão no WebView com o code_verifier gravado aqui. Token de
  // sessão nunca viaja na URL. Sessão antiga (implicit) já salva no
  // aparelho continua válida: o formato gravado é o mesmo e o refresh
  // não depende do flowType. Recuperação/confirmação por e-mail também
  // voltam com ?code= e precisam ser abertas no mesmo aparelho/
  // navegador onde foram pedidas (ver oauthReturn.ts).
  //
  // detectSessionInUrl false: quem trata a volta (?code=, ?error= e o
  // #access_token= antigo) é ensureAuthCallbackHandled() em auth.ts,
  // com deduplicação, limpeza da URL e mensagem de erro visível — a
  // detecção automática engolia erro/verifier ausente em silêncio.
  client = createClient(url, key, {
    auth: { flowType: 'pkce', detectSessionInUrl: false },
    global: { fetch: (input, init) => fetchWithTimeout(input as RequestInfo, init, 15000) },
  });
  return client;
}

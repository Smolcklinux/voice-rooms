import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Cliente Supabase (plano gratuito) — criado preguiçosamente.
 *
 * As chaves vêm das variáveis de ambiente VITE_SUPABASE_URL e
 * VITE_SUPABASE_ANON_KEY (arquivo `.env.local` no dev, ou variáveis de
 * ambiente do projeto na Vercel). Sem elas, `getSupabase()` retorna null
 * e o app continua no modo local atual — nunca quebra sem chaves.
 */

let client: SupabaseClient | null | undefined;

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
  client = createClient(url, key);
  return client;
}

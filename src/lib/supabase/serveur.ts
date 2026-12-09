import 'server-only';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import type { EnvironnementServeur } from '@/lib/env/serveur';

/**
 * Client Supabase du serveur, avec la clé secrète (rôle `service_role`, qui
 * contourne la RLS). Ne doit jamais être importé par un composant client :
 * `server-only` fait échouer le build si cela arrive.
 */
export function creerClientSupabaseServeur(env: EnvironnementServeur): SupabaseClient {
  return createClient(env.supabaseUrl, env.supabaseSecretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

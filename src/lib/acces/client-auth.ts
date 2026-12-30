import 'server-only';

import { createServerClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';

import type { EnvironnementAuth } from '@/lib/env/serveur';

import { fetchRenouvellementUnique, fetchSansRenouvellement } from './renouvellement';

/**
 * Cookies de la session Supabase (lot 7).
 * - httpOnly : aucun script de la page ne les lit (le navigateur n'utilise jamais Supabase ;
 *   @supabase/ssr 0.12.7 pose httpOnly: false par défaut, utils/constants.js:7).
 * - secure : HTTPS seulement (localhost est un contexte sûr pour les navigateurs).
 * - sameSite lax : pas envoyés sur une requête POST venue d'un autre site.
 * - maxAge 7 jours : chaque rafraîchissement du jeton (au plus toutes les heures d'usage)
 *   réécrit les cookies ; une semaine sans visite et la session est perdue côté
 *   navigateur. Le plan gratuit de Supabase n'a ni durée maximale ni délai d'inactivité
 *   de session (« only available on Pro Plans and up », doc « User sessions »).
 */
export const OPTIONS_COOKIES_SESSION = {
  path: '/',
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  maxAge: 7 * 24 * 60 * 60,
} as const;

export type CookieAEcrire = { name: string; value: string; options?: Record<string, unknown> };
export type AccesCookies = {
  getAll(): { name: string; value: string }[];
  /** `entetes` : à poser sur la réponse qui écrit la session, pour qu'aucun cache partagé ne la garde. */
  setAll(cookies: CookieAEcrire[], entetes?: Record<string, string>): void;
};

/** Client Supabase Auth du serveur, un par requête (doc de createServerClient). */
export function creerClientAuth(env: EnvironnementAuth, acces: AccesCookies, reseau: typeof fetch = fetchRenouvellementUnique): SupabaseClient {
  return createServerClient(env.supabaseUrl, env.supabasePublishableKey, {
    cookies: acces,
    cookieOptions: OPTIONS_COOKIES_SESSION,
    global: { fetch: reseau },
  });
}

/**
 * Pour les pages (Server Components) : elles ne peuvent pas écrire de cookie. Le jeton
 * rafraîchi est écrit par le proxy (src/proxy.ts), qui passe avant chaque page ; ici,
 * aucune écriture ni aucun renouvellement n'est tenté, donc aucune erreur n'est avalée.
 */
export async function creerClientAuthLecture(env: EnvironnementAuth): Promise<SupabaseClient> {
  const magasin = await cookies();
  return creerClientAuth(env, { getAll: () => magasin.getAll(), setAll: () => undefined }, fetchSansRenouvellement);
}

/** Pour les actions serveur et les routes : les cookies de session sont écrits sur la réponse. */
export async function creerClientAuthEcriture(env: EnvironnementAuth): Promise<SupabaseClient> {
  const magasin = await cookies();
  return creerClientAuth(env, {
    getAll: () => magasin.getAll(),
    setAll: (liste) => {
      for (const c of liste) magasin.set(c.name, c.value, c.options);
    },
  });
}

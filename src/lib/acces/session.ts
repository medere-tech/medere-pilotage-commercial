import type { SupabaseClient } from '@supabase/supabase-js';

import { estEmailAutorise, lireListeAutorisee } from './liste';

/**
 * Email de la session, lu par getClaims() : le jeton est vérifié (signature, expiration)
 * avant d'être cru. Jamais getSession() côté serveur (doc Supabase, « Never trust
 * supabase.auth.getSession() inside server code »). Erreur : aucune session, et le
 * motif est journalisé par son code, jamais par une donnée de la personne.
 */
export async function emailDeSession(client: Pick<SupabaseClient, 'auth'>): Promise<string | null> {
  const { data, error } = await client.auth.getClaims();
  if (error) {
    const e = error as { name?: string; code?: string; status?: number };
    console.error(`accès : jeton de session refusé (${e.name ?? 'erreur'}, code ${e.code ?? 'inconnu'}, statut ${e.status ?? 'inconnu'})`);
    return null;
  }
  const email = data?.claims?.email;
  return typeof email === 'string' && email.length > 0 ? email : null;
}

export type EtatSession = { statut: 'autorise'; email: string } | { statut: 'sans_session' } | { statut: 'refuse' };

/** Session + liste DASHBOARD_EMAILS relue à chaque appel + domaine (ADR-004 amendée). */
export async function evaluerSession(client: Pick<SupabaseClient, 'auth'>, env: Record<string, string | undefined>): Promise<EtatSession> {
  const email = await emailDeSession(client);
  if (!email) return { statut: 'sans_session' };
  return estEmailAutorise(email, lireListeAutorisee(env)) ? { statut: 'autorise', email } : { statut: 'refuse' };
}

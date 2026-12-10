import type { AppelRpc } from './lecteur';

type Fetch = (url: URL, init: RequestInit) => Promise<Response>;

const HOTES_LOCAUX = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Recette locale des écrans (lot 2) : tant que les migrations du lot ne sont pas
 * appliquées en production (ADR-007), `scripts/recette-ca.ts` charge les vraies
 * données Airtable dans une base PGlite et sert ses fonctions SQL sur une adresse
 * locale, au format de PostgREST. Ce transport n'existe que hors production.
 */
export function transportRecette(env: Record<string, string | undefined>, fetchRecette: Fetch = fetch): AppelRpc | null {
  const valeur = env.RECETTE_RPC_URL?.trim();
  if (!valeur) return null;
  if (env.NODE_ENV === 'production') throw new Error('variable d’environnement RECETTE_RPC_URL interdite en production');
  const base = new URL(valeur);
  if (base.protocol !== 'http:' || !HOTES_LOCAUX.has(base.hostname)) {
    throw new Error('variable d’environnement RECETTE_RPC_URL : adresse locale attendue');
  }
  return async (fonction, args) => {
    const reponse = await fetchRecette(new URL(`/rpc/${fonction}`, base), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(args),
      cache: 'no-store',
    });
    if (!reponse.ok) throw new Error(`base de recette : réponse ${reponse.status}`);
    return (await reponse.json()) as unknown[];
  };
}

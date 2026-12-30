import 'server-only';

import type { AppelRpc } from '@/lib/ca/lecteur';
import { transportRecette } from '@/lib/ca/transport-recette';
import { lireEnvironnementServeur } from '@/lib/env/serveur';

import { creerClientSupabaseServeur } from './serveur';

/**
 * La base coupe une lecture à 8 secondes. Au-delà de ce délai, c'est la réponse qui s'est perdue : sans limite,
 * elle garderait sa place dans la file commune à toutes les pages (src/lib/lectures-gardees.ts).
 */
const SANS_REPONSE_MS = 15_000;

/**
 * Transport des lecteurs d'écran : fonctions SQL appelées par l'API Supabase, avec la clé secrète du
 * serveur. Hors production seulement, RECETTE_RPC_URL le redirige vers la base de recette locale
 * (src/lib/ca/transport-recette.ts).
 */
export function creerTransportEcrans(): AppelRpc {
  const recette = transportRecette(process.env);
  if (recette) return recette;
  const client = creerClientSupabaseServeur(lireEnvironnementServeur(process.env));
  return async (fonction, args) => {
    const { data, error } = await client.rpc(fonction, args).abortSignal(AbortSignal.timeout(SANS_REPONSE_MS));
    if (error) throw new Error(error.message);
    if (!Array.isArray(data)) throw new Error('réponse qui n’est pas une liste de lignes');
    return data;
  };
}

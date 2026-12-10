import 'server-only';

import { lireEnvironnementServeur } from '@/lib/env/serveur';
import { creerClientSupabaseServeur } from '@/lib/supabase/serveur';

import { creerLecteurTableauDeBord, type LecteurTableauDeBord } from './lecteur';
import { transportRecette } from './transport-recette';

/**
 * Lecteur des écrans : fonctions SQL appelées par l'API Supabase, avec la clé
 * secrète du serveur. Hors production seulement, RECETTE_RPC_URL le redirige vers
 * la base de recette locale (transport-recette.ts).
 */
export function creerLecteurSupabase(): LecteurTableauDeBord {
  const recette = transportRecette(process.env);
  if (recette) return creerLecteurTableauDeBord(recette);
  const client = creerClientSupabaseServeur(lireEnvironnementServeur(process.env));
  return creerLecteurTableauDeBord(async (fonction, args) => {
    const { data, error } = await client.rpc(fonction, args);
    if (error) throw new Error(error.message);
    if (!Array.isArray(data)) throw new Error('réponse qui n’est pas une liste de lignes');
    return data;
  });
}

import 'server-only';

import { transportRecette } from '@/lib/ca/transport-recette';
import { lireEnvironnementServeur } from '@/lib/env/serveur';
import { creerClientSupabaseServeur } from '@/lib/supabase/serveur';

import { creerDepotReglages, type DepotReglages } from './depot-reglages';

/** Dépôt des réglages : clé secrète, côté serveur ; même transport que les autres écrans. */
export function creerDepotReglagesSupabase(): DepotReglages {
  const recette = transportRecette(process.env);
  if (recette) return creerDepotReglages(recette);
  const client = creerClientSupabaseServeur(lireEnvironnementServeur(process.env));
  return creerDepotReglages(async (fonction, args) => {
    const { data, error } = await client.rpc(fonction, args);
    if (error) throw new Error(`${fonction} : ${error.message}`);
    // L'écriture ne rend rien ; une lecture rend toujours une liste.
    if (fonction === 'enregistrer_reglages_ecran') return [];
    if (!Array.isArray(data)) throw new Error(`${fonction} : réponse qui n’est pas une liste de lignes`);
    return data;
  });
}

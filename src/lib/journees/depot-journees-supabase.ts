import 'server-only';

import { transportRecette } from '@/lib/ca/transport-recette';
import { lireEnvironnementServeur } from '@/lib/env/serveur';
import { creerClientSupabaseServeur } from '@/lib/supabase/serveur';

import { creerDepotJournees, type DepotJournees } from './depot-journees';

/**
 * Dépôt des journées spéciales : clé secrète, côté serveur ; même transport que les réglages. Les
 * fonctions d'écriture rendent une valeur seule (identifiant) ou rien : la réponse est
 * ramenée à une liste d'une ligne, comme le fait le transport des tests.
 */
export function creerDepotJourneesSupabase(): DepotJournees {
  const recette = transportRecette(process.env);
  if (recette) return creerDepotJournees(recette);
  const client = creerClientSupabaseServeur(lireEnvironnementServeur(process.env));
  return creerDepotJournees(async (fonction, args) => {
    const { data, error } = await client.rpc(fonction, args);
    if (error) throw new Error(`${fonction} : ${error.message}`);
    return Array.isArray(data) ? data : [data];
  });
}

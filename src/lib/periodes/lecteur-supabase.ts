import 'server-only';

import { transportRecette } from '@/lib/ca/transport-recette';
import { lireEnvironnementServeur } from '@/lib/env/serveur';
import { creerClientSupabaseServeur } from '@/lib/supabase/serveur';

import { creerLecteurPeriodes, type LecteurPeriodes } from './lecteur';

/** Lecteur de Semaine, Mois et Historique (lot 9.2b) : même transport que celui du CA (lecteur-supabase.ts). */
export function creerLecteurPeriodesSupabase(): LecteurPeriodes {
  const recette = transportRecette(process.env);
  if (recette) return creerLecteurPeriodes(recette);
  const client = creerClientSupabaseServeur(lireEnvironnementServeur(process.env));
  return creerLecteurPeriodes(async (fonction, args) => {
    const { data, error } = await client.rpc(fonction, args);
    if (error) throw new Error(error.message);
    if (!Array.isArray(data)) throw new Error('réponse qui n’est pas une liste de lignes');
    return data;
  });
}

import 'server-only';

import { transportRecette } from '@/lib/ca/transport-recette';
import { lireEnvironnementServeur } from '@/lib/env/serveur';
import { creerClientSupabaseServeur } from '@/lib/supabase/serveur';

import { creerLecteurKpi, type LecteurKpi } from './lecteur-kpi';

/** Lecteur de la vue détaillée (lot 6) : même transport que celui du CA (lecteur-supabase.ts). */
export function creerLecteurKpiSupabase(): LecteurKpi {
  const recette = transportRecette(process.env);
  if (recette) return creerLecteurKpi(recette);
  const client = creerClientSupabaseServeur(lireEnvironnementServeur(process.env));
  return creerLecteurKpi(async (fonction, args) => {
    const { data, error } = await client.rpc(fonction, args);
    if (error) throw new Error(error.message);
    if (!Array.isArray(data)) throw new Error('réponse qui n’est pas une liste de lignes');
    return data;
  });
}

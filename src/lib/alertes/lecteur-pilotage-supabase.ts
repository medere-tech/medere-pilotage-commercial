import 'server-only';

import { transportRecette } from '@/lib/ca/transport-recette';
import { lireEnvironnementServeur } from '@/lib/env/serveur';
import { creerClientSupabaseServeur } from '@/lib/supabase/serveur';

import { creerLecteurPilotage, type LecteurPilotage } from './lecteur-pilotage';

/** Lecteur des écrans du lot 5 : même transport que celui du CA (lecteur-supabase.ts). */
export function creerLecteurPilotageSupabase(): LecteurPilotage {
  const recette = transportRecette(process.env);
  if (recette) return creerLecteurPilotage(recette);
  const client = creerClientSupabaseServeur(lireEnvironnementServeur(process.env));
  return creerLecteurPilotage(async (fonction, args) => {
    const { data, error } = await client.rpc(fonction, args);
    if (error) throw new Error(error.message);
    if (!Array.isArray(data)) throw new Error('réponse qui n’est pas une liste de lignes');
    return data;
  });
}

import 'server-only';

import { transportRecette } from '@/lib/ca/transport-recette';
import { lireEnvironnementServeur } from '@/lib/env/serveur';
import { creerClientSupabaseServeur } from '@/lib/supabase/serveur';

import { creerLecteurAujourdhui, type LecteurAujourdhui } from './lecteur';

/** Lecteur de l’écran Aujourd’hui (lot 9.1b) : même transport que celui du CA (lecteur-supabase.ts). */
export function creerLecteurAujourdhuiSupabase(): LecteurAujourdhui {
  const recette = transportRecette(process.env);
  if (recette) return creerLecteurAujourdhui(recette);
  const client = creerClientSupabaseServeur(lireEnvironnementServeur(process.env));
  return creerLecteurAujourdhui(async (fonction, args) => {
    const { data, error } = await client.rpc(fonction, args);
    if (error) throw new Error(error.message);
    if (!Array.isArray(data)) throw new Error('réponse qui n’est pas une liste de lignes');
    return data;
  });
}

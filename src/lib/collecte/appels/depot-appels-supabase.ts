import 'server-only';

import { lireEnvironnementServeur } from '@/lib/env/serveur';
import { creerClientSupabaseServeur } from '@/lib/supabase/serveur';

import type { DepotAppels } from './depot-appels';
import { creerDepotAppelsDepuisClient } from './depot-appels-client';

/** Dépôt des appels de la route de collecte, avec le client Supabase du serveur. */
export function creerDepotAppelsSupabase(): DepotAppels {
  return creerDepotAppelsDepuisClient(creerClientSupabaseServeur(lireEnvironnementServeur(process.env)));
}

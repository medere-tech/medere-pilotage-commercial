import 'server-only';

import { lireEnvironnementServeur } from '@/lib/env/serveur';
import { creerClientSupabaseServeur } from '@/lib/supabase/serveur';

import type { DepotCollectes } from './depot';
import { creerDepotCollectesDepuisClient } from './depot-collectes-client';

/** Journal des collectes de la route, avec le client Supabase du serveur. */
export function creerDepotSupabase(): DepotCollectes {
  return creerDepotCollectesDepuisClient(creerClientSupabaseServeur(lireEnvironnementServeur(process.env)));
}

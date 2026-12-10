/*
 * Reprise UNIQUE de l'historique Aircall depuis HubSpot (décision D2), lancée à
 * la main par Déthié, une fois l'API Aircall branchée et collectée au moins une fois.
 *
 *   npm run reprise:hubspot-aircall -- --depuis 2025-01-01
 *
 * Lit HubSpot (recherche d'appels, lecture seule) entre --depuis et la bascule
 * (premier appel collecté par l'API Aircall, fonction SQL bascule_aircall) ; écrit
 * dans la base Supabase du projet (hubspot_aircall_calls), et seulement là.
 * Idempotente : relancée, elle ne crée aucun doublon (upsert par identifiant HubSpot).
 * Journalisée dans collect_runs (source « hubspot », mode « complete »).
 * N'affiche que des comptes et des dates, jamais un nom ni un numéro.
 */
import { createClient } from '@supabase/supabase-js';

import { creerDepotAppelsDepuisClient } from '../src/lib/collecte/appels/depot-appels-client.ts';
import { executerRepriseHubspotAircall } from '../src/lib/collecte/appels/hubspot-aircall.ts';
import { creerDepotCollectesDepuisClient } from '../src/lib/collecte/depot-collectes-client.ts';
import { lireEnvironnementServeur } from '../src/lib/env/serveur.ts';

function exiger(nom: string): string {
  const valeur = process.env[nom]?.trim();
  if (!valeur) throw new Error(`reprise hubspot : variable d’environnement ${nom} absente (lancer avec --env-file=.env.local)`);
  return valeur;
}

const indice = process.argv.indexOf('--depuis');
const depuisTexte = indice > 0 ? process.argv[indice + 1] : undefined;
if (!depuisTexte || !/^\d{4}-\d{2}-\d{2}$/.test(depuisTexte)) {
  throw new Error('reprise hubspot : argument --depuis AAAA-MM-JJ obligatoire (premier jour d’historique à reprendre)');
}

const env = lireEnvironnementServeur(process.env);
const client = createClient(env.supabaseUrl, env.supabaseSecretKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
const debut = Date.now();
const resultat = await executerRepriseHubspotAircall({
  depotCollectes: creerDepotCollectesDepuisClient(client),
  depot: creerDepotAppelsDepuisClient(client),
  jeton: exiger('HUBSPOT_PRIVATE_APP_TOKEN'),
  secretHachage: exiger('PHONE_HASH_SECRET'),
  depuis: new Date(`${depuisTexte}T00:00:00Z`),
});
console.log(
  `reprise hubspot (aircall) : exécution ${resultat.executionId}, ${resultat.lignes} appels sortants repris du ${depuisTexte} à la bascule ${resultat.bascule.toISOString()}, en ${((Date.now() - debut) / 1000).toFixed(0)} s`,
);

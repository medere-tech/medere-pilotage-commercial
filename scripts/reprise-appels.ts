/*
 * Reprise longue des appels, lancée à la main par Déthié :
 *
 *   npm run reprise:appels -- --source flunter --jours 200   historique Flunter (depuis le 11/06/2026)
 *   npm run reprise:appels -- --source aircall --jours 183   6 mois accessibles par l'API Aircall
 *
 * Aircall : « Only six months of history is available » (documentation officielle de
 * l'API) ; au-delà, l'historique vient de HubSpot (npm run reprise:hubspot-aircall).
 * Trop longue pour la route de collecte (Vercel coupe à 300 s ; Aircall : ~1 000
 * requêtes à 120 par minute). Sert aussi après une rotation de PHONE_HASH_SECRET
 * (docs/mise-en-service.md).
 *
 * Même code que la collecte horaire (executerCollecteFlunter / executerCollecteAircall),
 * en mode « complete » sur --jours jours ; écrit dans la base Supabase du projet, et
 * seulement là. Lecture seule sur la source. Idempotente (upsert par identifiant de
 * la source). Le verrou de collecte empêche de la lancer pendant une collecte horaire
 * de la même source. Type « reprise » (correctif 6 bis) : elle bat tant qu'elle lit, et
 * la collecte horaire lancée pendant elle est « reportée », sans la clore. Ne stocke que
 * les appels des utilisateurs rattachés à un commercial actif (C25) : à relancer après
 * l'ajout d'une personne à la table Commerciaux pour charger son historique.
 * N'affiche que des comptes, jamais un nom ni un numéro.
 */
import { createClient } from '@supabase/supabase-js';

import { executerCollecteAircall, executerCollecteFlunter } from '../src/lib/collecte/appels/collecte-appels.ts';
import { creerDepotAppelsDepuisClient } from '../src/lib/collecte/appels/depot-appels-client.ts';
import { creerDepotCollectesDepuisClient } from '../src/lib/collecte/depot-collectes-client.ts';
import { lireEnvironnementServeur } from '../src/lib/env/serveur.ts';

function argument(nom: string): string | undefined {
  const i = process.argv.indexOf(nom);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const source = argument('--source');
if (source !== 'flunter' && source !== 'aircall') {
  throw new Error('reprise appels : argument --source flunter ou --source aircall obligatoire');
}
const jours = Number(argument('--jours'));
if (!Number.isInteger(jours) || jours < 1 || jours > 400) {
  throw new Error('reprise appels : argument --jours obligatoire, entier de 1 à 400');
}

const env = lireEnvironnementServeur(process.env);
const client = createClient(env.supabaseUrl, env.supabaseSecretKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
const executer = source === 'flunter' ? executerCollecteFlunter : executerCollecteAircall;
const debut = Date.now();
const resultat = await executer({
  depotCollectes: creerDepotCollectesDepuisClient(client),
  creerDepot: () => creerDepotAppelsDepuisClient(client),
  env: process.env,
  repriseJours: jours,
});
if (resultat.statut !== 'succes') {
  console.log(resultat.message);
  process.exitCode = 1;
} else {
  console.log(
    `reprise ${source} : exécution ${resultat.executionId}, ${resultat.lignes} appels sortants sur ${jours} jours, en ${((Date.now() - debut) / 1000).toFixed(0)} s ; avertissement : ${resultat.avertissement ?? 'aucun'}`,
  );
}

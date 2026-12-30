import 'server-only';

import { redirect } from 'next/navigation';
import { cache } from 'react';

import { lireEnvironnementAuth, type EnvironnementAuth } from '@/lib/env/serveur';

import { creerClientAuthLecture } from './client-auth';
import { evaluerSession } from './session';

/**
 * Contrôle d'accès qui fait foi (lot 7, ADR-004 amendée). Appelé en tête de chaque page,
 * avant toute lecture de données, et au début de chaque action serveur : le proxy ne
 * fait qu'une redirection rapide (doc Next.js, guide « Authentication » : vérifier au
 * plus près des données ; une action serveur est un point d'entrée public).
 * - pas de session : page de connexion ;
 * - session d'un email hors liste ou hors domaine : refus (le proxy ferme la session) ;
 * - configuration absente : refus, jamais d'accès (fail-closed).
 * Rend l'email de la personne autorisée (auteur du journal des réglages). `cache` : une seule vérification
 * par requête, jamais partagée entre deux requêtes.
 */
export const exigerAcces = cache(async (): Promise<string> => {
  let env: EnvironnementAuth;
  try {
    env = lireEnvironnementAuth(process.env);
  } catch (erreur) {
    // Le message nomme la variable fautive, jamais sa valeur (src/lib/env/serveur.ts).
    console.error(`accès : configuration de la connexion invalide : ${(erreur as Error).message}`);
    redirect('/connexion?motif=indisponible');
  }
  const etat = await evaluerSession(await creerClientAuthLecture(env), process.env);
  if (etat.statut === 'sans_session') redirect('/connexion');
  if (etat.statut === 'refuse') redirect('/connexion?motif=refuse');
  return etat.email;
});

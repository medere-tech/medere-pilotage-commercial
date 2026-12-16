'use server';

import { redirect } from 'next/navigation';

import { creerClientAuthEcriture } from '@/lib/acces/client-auth';
import { demanderConnexion, verifierCode } from '@/lib/acces/connexion';
import { lireListeAutorisee } from '@/lib/acces/liste';
import { lireEnvironnementAuth } from '@/lib/env/serveur';

export type EtatConnexion = { message: string | null; erreur: boolean };

const INDISPONIBLE: EtatConnexion = { message: 'Connexion indisponible : configuration du serveur incomplète.', erreur: true };

async function clientAuth() {
  try {
    return await creerClientAuthEcriture(lireEnvironnementAuth(process.env));
  } catch (erreur) {
    // Le message nomme la variable fautive, jamais sa valeur (src/lib/env/serveur.ts).
    console.error(`connexion : ${(erreur as Error).message}`);
    return null;
  }
}

/** Demande d'un lien et d'un code : même message que l'adresse soit autorisée ou non. */
export async function demanderConnexionAction(_precedent: EtatConnexion, formulaire: FormData): Promise<EtatConnexion> {
  const client = await clientAuth();
  if (!client) return INDISPONIBLE;
  const { message } = await demanderConnexion({ saisie: String(formulaire.get('email') ?? ''), liste: lireListeAutorisee(process.env), auth: client.auth });
  return { message, erreur: false };
}

/** Code reçu par email : connexion, puis tableau de bord. */
export async function verifierCodeAction(_precedent: EtatConnexion, formulaire: FormData): Promise<EtatConnexion> {
  const client = await clientAuth();
  if (!client) return INDISPONIBLE;
  const resultat = await verifierCode({
    saisieEmail: String(formulaire.get('email') ?? ''),
    saisieCode: String(formulaire.get('code') ?? ''),
    liste: lireListeAutorisee(process.env),
    auth: client.auth,
  });
  if (resultat.ok) redirect('/');
  return { message: resultat.message, erreur: true };
}

/** Déconnexion de ce navigateur (session locale), puis page de connexion. */
export async function deconnexionAction(): Promise<void> {
  const client = await clientAuth();
  if (client) {
    const { error } = await client.auth.signOut({ scope: 'local' });
    if (error) console.error(`déconnexion : refusée par Supabase Auth (${error.name}, code ${error.code ?? 'inconnu'})`);
  }
  redirect('/connexion');
}

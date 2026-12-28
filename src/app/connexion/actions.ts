'use server';

import { redirect } from 'next/navigation';

import { creerClientAuthEcriture } from '@/lib/acces/client-auth';
import { demanderConnexion, MESSAGE_INDISPONIBLE, verifierCode } from '@/lib/acces/connexion';
import { lireListeAutorisee } from '@/lib/acces/liste';
import { lireEnvironnementAuth } from '@/lib/env/serveur';

/** Étape affichée, adresse saisie (gardée d'une étape à l'autre) et réponse à la dernière action. */
export type EtatConnexion = { etape: 'adresse' | 'code'; email: string; message: { ton: 'erreur' | 'info'; texte: string } | null };

async function clientAuth() {
  try {
    return await creerClientAuthEcriture(lireEnvironnementAuth(process.env));
  } catch (erreur) {
    // Le message nomme la variable fautive, jamais sa valeur (src/lib/env/serveur.ts).
    console.error(`connexion : ${(erreur as Error).message}`);
    return null;
  }
}

/** Même texte pour toutes les adresses, que l'email soit parti ou non (ADR-004). */
const MESSAGE_RENVOI = 'Si cette adresse est autorisée, un nouveau code vient de partir. Si rien n’arrive, saisissez le dernier code reçu.';

/** Les quatre boutons de la page Connexion : demander ou renvoyer un code, le vérifier, changer d'adresse. */
export async function connexionAction(precedent: EtatConnexion, formulaire: FormData): Promise<EtatConnexion> {
  const intention = String(formulaire.get('intention') ?? '');
  const email = String(formulaire.get('email') ?? '').trim();
  const erreur = (etape: EtatConnexion['etape'], texte: string): EtatConnexion => ({ etape, email, message: { ton: 'erreur', texte } });
  if (intention === 'changer') return { etape: 'adresse', email, message: null };

  const client = await clientAuth();
  if (!client) return erreur(precedent.etape, MESSAGE_INDISPONIBLE);
  const commun = { liste: lireListeAutorisee(process.env), auth: client.auth };
  if (intention === 'verifier') {
    const resultat = await verifierCode({ saisieEmail: email, saisieCode: formulaire.getAll('code').join(''), ...commun });
    if (resultat.ok) redirect('/');
    return erreur('code', resultat.message);
  }
  const resultat = await demanderConnexion({ saisie: email, ...commun });
  if (!resultat.ok) return erreur('adresse', resultat.message);
  return { etape: 'code', email, message: intention === 'renvoyer' ? { ton: 'info', texte: MESSAGE_RENVOI } : null };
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

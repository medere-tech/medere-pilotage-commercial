import { redirect } from 'next/navigation';

import { creerClientAuthEcriture } from '@/lib/acces/client-auth';
import { confirmerLien } from '@/lib/acces/connexion';
import { lireListeAutorisee } from '@/lib/acces/liste';
import { lireEnvironnementAuth } from '@/lib/env/serveur';

export const dynamic = 'force-dynamic';

/**
 * Lien du courriel de connexion (modèle Supabase « Magic link » réécrit vers cette route,
 * docs/mise-en-service.md, §9). Le jeton est vérifié côté serveur, puis l'email de la
 * session est contrôlé contre DASHBOARD_EMAILS et le domaine.
 */
export async function GET(request: Request): Promise<never> {
  let env;
  try {
    env = lireEnvironnementAuth(process.env);
  } catch (erreur) {
    // Le message nomme la variable fautive, jamais sa valeur (src/lib/env/serveur.ts).
    console.error(`confirmation du lien : ${(erreur as Error).message}`);
    redirect('/connexion?motif=indisponible');
  }
  const parametres = new URL(request.url).searchParams;
  const client = await creerClientAuthEcriture(env);
  const resultat = await confirmerLien({
    tokenHash: parametres.get('token_hash'),
    type: parametres.get('type'),
    liste: lireListeAutorisee(process.env),
    auth: client.auth,
  });
  redirect(resultat.ok ? '/' : `/connexion?motif=${resultat.motif}`);
}

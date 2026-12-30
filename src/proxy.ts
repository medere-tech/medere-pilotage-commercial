import { NextResponse, type NextRequest } from 'next/server';

import { creerClientAuth } from '@/lib/acces/client-auth';
import { evaluerSession } from '@/lib/acces/session';
import { lireEnvironnementAuth } from '@/lib/env/serveur';

/**
 * Proxy de Next.js 16 (convention `proxy.ts`, qui remplace `middleware.ts` :
 * node_modules/next/dist/docs/app/api-reference/file-conventions/proxy.md:11 ; doc
 * Supabase « Setting up Server-Side Auth for Next.js » : « Create the proxy.ts file »).
 *
 * Rôle : rafraîchir le jeton de session (seul endroit où les cookies peuvent être
 * réécrits avant une page) et rediriger tôt une requête sans session autorisée. Ce n'est
 * PAS le contrôle qui fait foi : chaque page et chaque action appelle exigerAcces()
 * (src/lib/acces/garde.ts), comme le recommande le guide « Authentication » de Next.js.
 * Une session valide d'un email hors liste ou hors domaine est fermée ici.
 */
const PUBLICS = new Set(['/connexion', '/auth/confirm']);

function rediriger(request: NextRequest, chemin: string, depuis: NextResponse): NextResponse {
  const reponse = NextResponse.redirect(new URL(chemin, request.url));
  for (const cookie of depuis.cookies.getAll()) reponse.cookies.set(cookie);
  reponse.headers.set('Cache-Control', 'private, no-store');
  return reponse;
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const publique = PUBLICS.has(request.nextUrl.pathname);
  let reponse = NextResponse.next({ request });

  let env;
  try {
    env = lireEnvironnementAuth(process.env);
  } catch (erreur) {
    // Le message nomme la variable fautive, jamais sa valeur (src/lib/env/serveur.ts).
    console.error(`proxy : configuration de la connexion invalide : ${(erreur as Error).message}`);
    return publique ? reponse : rediriger(request, '/connexion?motif=indisponible', reponse);
  }

  const client = creerClientAuth(env, {
    getAll: () => request.cookies.getAll(),
    setAll: (liste, entetes = {}) => {
      for (const c of liste) request.cookies.set(c.name, c.value);
      reponse = NextResponse.next({ request });
      for (const c of liste) reponse.cookies.set(c.name, c.value, c.options);
      for (const [nom, valeur] of Object.entries(entetes)) reponse.headers.set(nom, valeur);
    },
  });

  const etat = await evaluerSession(client, process.env);
  if (etat.statut === 'refuse') {
    await client.auth.signOut({ scope: 'local' });
    return publique ? reponse : rediriger(request, '/connexion?motif=refuse', reponse);
  }
  if (etat.statut === 'sans_session' && !publique) return rediriger(request, '/connexion', reponse);
  return reponse;
}

/*
 * Tout passe par le proxy, sauf les fichiers de Next, les icônes et les trois routes de pg_cron,
 * protégées par CRON_SECRET seul (ADR-003) : elles ne doivent jamais être redirigées
 * vers une page de connexion (une icône non plus). Exclusion exacte, pas par préfixe.
 */
export const config = {
  matcher: ['/((?!_next/static/|_next/image/|favicon\\.ico$|icon\\.png$|apple-icon\\.png$|api/collecte/[^/]+$|api/alertes$|api/controle-brief$).*)'],
};

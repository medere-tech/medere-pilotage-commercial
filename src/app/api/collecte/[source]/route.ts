import { creerDepotSupabase } from '@/lib/collecte/depot-supabase';
import { traiterRequeteCollecte } from '@/lib/collecte/traiter-requete';
import { lireEnvironnementServeur } from '@/lib/env/serveur';

export const dynamic = 'force-dynamic';

/**
 * Appelée chaque heure par `pg_cron` + `pg_net` (ADR-003), une fois par source,
 * avec `Authorization: Bearer <CRON_SECRET>`. Seule la méthode POST existe :
 * Next répond 405 à toute autre.
 */
export async function POST(request: Request, context: { params: Promise<{ source: string }> }): Promise<Response> {
  let cronSecret: string;
  try {
    cronSecret = lireEnvironnementServeur(process.env).cronSecret;
  } catch (erreur) {
    // Le message nomme la variable fautive, jamais sa valeur (src/lib/env/serveur.ts).
    console.error(`route de collecte : ${(erreur as Error).message}`);
    return Response.json({ erreur: 'configuration du serveur invalide' }, { status: 500 });
  }

  const { source } = await context.params;
  const authorization = request.headers.get('authorization');
  const reponse = await traiterRequeteCollecte({ authorization, source, cronSecret, creerDepot: creerDepotSupabase });
  return Response.json(reponse.body, { status: reponse.status });
}

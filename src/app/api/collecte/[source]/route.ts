import { revalidateTag } from 'next/cache';

import { executerCollecteAirtable, hacheurClientsDepuisEnv } from '@/lib/collecte/airtable/collecte-airtable';
import { creerDepotAirtableSupabase } from '@/lib/collecte/airtable/depot-airtable-supabase';
import { executerCollecteAircall, executerCollecteFlunter } from '@/lib/collecte/appels/collecte-appels';
import { creerDepotAppelsSupabase } from '@/lib/collecte/appels/depot-appels-supabase';
import { creerDepotSupabase } from '@/lib/collecte/depot-supabase';
import { traiterRequeteCollecte } from '@/lib/collecte/traiter-requete';
import { lireEnvironnementServeur, lireJetonAirtable } from '@/lib/env/serveur';
import { ETIQUETTE_LECTURES } from '@/lib/lectures-gardees';

export const dynamic = 'force-dynamic';

/**
 * Plafond de Vercel Hobby avec Fluid compute (300 s, docs Vercel « Configuring
 * Maximum Duration »). Une reprise complète Airtable a pris 33 s au lot 0 ;
 * pg_net attend jusqu'à 300 s (migration du lot 2). Une reprise Flunter de 7 jours
 * tient en une dizaine de pages ; la reprise des 6 mois Aircall, elle, se lance à
 * la main (scripts/reprise-appels.ts), jamais par cette route.
 */
export const maxDuration = 300;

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
  const reponse = await traiterRequeteCollecte({
    authorization,
    source,
    cronSecret,
    creerDepot: creerDepotSupabase,
    executeurs: {
      airtable: (depotCollectes) =>
        executerCollecteAirtable({
          depotCollectes,
          creerDepot: creerDepotAirtableSupabase,
          lireJeton: () => lireJetonAirtable(process.env),
          hacherNumero: hacheurClientsDepuisEnv(process.env),
        }),
      flunter: (depotCollectes) => executerCollecteFlunter({ depotCollectes, creerDepot: creerDepotAppelsSupabase, env: process.env }),
      aircall: (depotCollectes) => executerCollecteAircall({ depotCollectes, creerDepot: creerDepotAppelsSupabase, env: process.env }),
    },
  });
  // Nouvelles données : ce que les écrans gardaient est effacé, tout de suite (`expire: 0`).
  if (reponse.body.statut === 'succes') {
    try {
      revalidateTag(ETIQUETTE_LECTURES, { expire: 0 });
    } catch (erreur) {
      // La collecte est faite et ses données sont en base : la clé des lectures, qui porte leur heure, suffit.
      console.error(`collecte ${source}, effacement des lectures gardées : ${(erreur as Error).message}`);
    }
  }
  return Response.json(reponse.body, { status: reponse.status });
}

import { executerControleBrief } from '@/lib/alertes/controle-brief';
import { creerDepotControleBriefSupabase } from '@/lib/alertes/depot-controle-brief-supabase';
import { creerEnvoiSlack } from '@/lib/alertes/slack';
import { estAppelCronAutorise } from '@/lib/collecte/autorisation';
import { lireConfigControleBrief, lireEnvironnementServeur } from '@/lib/env/serveur';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Appelée à 10 h 30, heure de Paris, par la tâche pg_cron « controle-brief » (ADR-003 amendée
 * au lot 9.5), avec `Authorization: Bearer <CRON_SECRET>`, vérifié avant tout le reste.
 */
export async function POST(request: Request): Promise<Response> {
  let cronSecret: string;
  try {
    cronSecret = lireEnvironnementServeur(process.env).cronSecret;
  } catch (erreur) {
    // Le message nomme la variable fautive, jamais sa valeur (src/lib/env/serveur.ts).
    console.error(`route du contrôle du brief : ${(erreur as Error).message}`);
    return Response.json({ erreur: 'configuration du serveur invalide' }, { status: 500 });
  }
  if (!estAppelCronAutorise(request.headers.get('authorization'), cronSecret)) {
    return Response.json({ erreur: 'non autorisé' }, { status: 401 });
  }

  const config = lireConfigControleBrief(process.env);
  const slack = 'absentes' in config ? config : creerEnvoiSlack(config);
  try {
    return Response.json(await executerControleBrief({ depot: creerDepotControleBriefSupabase(), slack }), { status: 200 });
  } catch (erreur) {
    const texte = erreur instanceof Error ? erreur.message : String(erreur);
    console.error(texte);
    return Response.json({ erreur: texte }, { status: 500 });
  }
}

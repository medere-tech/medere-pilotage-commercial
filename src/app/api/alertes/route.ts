import { creerDepotAlertesSupabase } from '@/lib/alertes/depot-alertes-supabase';
import { executerAlertes } from '@/lib/alertes/executer-alertes';
import { creerEnvoiSlack } from '@/lib/alertes/slack';
import { estAppelCronAutorise } from '@/lib/collecte/autorisation';
import { lireConfigSlack, lireEnvironnementServeur } from '@/lib/env/serveur';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Appelée chaque heure à la minute 10 par `pg_cron` + `pg_net` (tâche « alertes »,
 * ADR-003 amendée au lot 5), avec `Authorization: Bearer <CRON_SECRET>`. Seule la
 * méthode POST existe. Le secret est vérifié avant tout le reste.
 */
export async function POST(request: Request): Promise<Response> {
  let cronSecret: string;
  try {
    cronSecret = lireEnvironnementServeur(process.env).cronSecret;
  } catch (erreur) {
    // Le message nomme la variable fautive, jamais sa valeur (src/lib/env/serveur.ts).
    console.error(`route des alertes : ${(erreur as Error).message}`);
    return Response.json({ erreur: 'configuration du serveur invalide' }, { status: 500 });
  }
  if (!estAppelCronAutorise(request.headers.get('authorization'), cronSecret)) {
    return Response.json({ erreur: 'non autorisé' }, { status: 401 });
  }

  const config = lireConfigSlack(process.env);
  const slack = 'absentes' in config ? config : creerEnvoiSlack({ jeton: config.jeton, destinataire: config.destinataire });
  try {
    // Origine de l'appel de pg_cron (secret Vault collecte_url_base) : adresse du dashboard pour le lien du brief.
    const resultat = await executerAlertes({ depot: creerDepotAlertesSupabase(), slack, adresseDashboard: new URL(request.url).origin });
    return Response.json(resultat, { status: 200 });
  } catch (erreur) {
    const texte = erreur instanceof Error ? erreur.message : String(erreur);
    console.error(texte);
    return Response.json({ erreur: texte }, { status: 500 });
  }
}

import type { VariablesAbsentes } from '../env/serveur.ts';

import { accorder } from '../format/accords.ts';
import type { DepotAlertes } from './depot-alertes.ts';
import { formaterMessage } from './message.ts';
import type { EnvoiSlack } from './slack.ts';

export type ResultatAlertes = {
  statut: 'succes';
  executionId: number;
  bloquee: boolean;
  nbCreees: number;
  nbEnvoyees: number;
  nbEchecs: number;
  slackConfigure: boolean;
  motifs: string[];
};

function message(erreur: unknown): string {
  return erreur instanceof Error ? erreur.message : String(erreur);
}

/**
 * Exécution du moteur d'alertes (route `POST /api/alertes`, chaque heure, ADR-003) :
 *  1. ouvre l'exécution (verrou en base : une seule à la fois) ;
 *  2. fait évaluer les règles PAR LA BASE (evaluer_alertes) : fail-closed si la
 *     collecte Airtable est en retard, aucun doublon (contrainte unique) ;
 *  3. si rien n'est bloqué et que Slack est configuré, prend en charge ce qui est à
 *     envoyer (une seule fois, en base) et l'envoie. Sans variables Slack, l'exécution est
 *     ouverte « Slack non configuré » : ce qu'elle évalue naît « non_configure » et ne
 *     partira jamais, même quand Slack sera branché (C19) ; rien n'est pris en charge ;
 *  4. clôt l'exécution. Toute erreur la clôt en échec avec son contexte.
 * Un échec d'envoi n'arrête pas les autres envois ; il est retenté à l'exécution suivante.
 */
export async function executerAlertes(entree: {
  depot: DepotAlertes;
  slack: EnvoiSlack | VariablesAbsentes;
  /** Origine du dashboard (ex. « https://… »), pour le lien du brief vers la page Devis et clients. */
  adresseDashboard?: string;
  maintenant?: () => Date;
}): Promise<ResultatAlertes> {
  const maintenant = entree.maintenant ?? (() => new Date());
  const { depot, slack } = entree;

  let executionId: number;
  try {
    executionId = await depot.ouvrir(maintenant(), typeof slack === 'function');
  } catch (erreur) {
    throw new Error(`alertes : ouverture de l’exécution impossible : ${message(erreur)}`, { cause: erreur });
  }

  let etape = 'évaluation des règles';
  let nbEnvoyees = 0;
  try {
    const evaluation = await depot.evaluer(executionId, maintenant());
    let nbEchecs = 0;
    if (!evaluation.bloquee && typeof slack === 'function') {
      etape = 'prise en charge des envois';
      const aEnvoyer = await depot.aEnvoyer(maintenant());
      for (const alerte of aEnvoyer) {
        etape = `envoi de l’alerte ${alerte.id}`;
        let texte: string;
        try {
          texte = formaterMessage(alerte, entree.adresseDashboard);
          await slack(texte);
        } catch (erreur) {
          await depot.marquer(alerte.id, 'echec', message(erreur), maintenant());
          nbEchecs += 1;
          continue;
        }
        await depot.marquer(alerte.id, 'envoye', null, maintenant());
        nbEnvoyees += 1;
      }
    }
    etape = 'clôture';
    const bilan = nbEchecs > 0 ? `${accorder(nbEchecs, 'envoi en échec, retenté', 'envois en échec, retentés')} à l’exécution suivante` : null;
    await depot.terminer(executionId, 'succes', bilan, nbEnvoyees, maintenant());
    return {
      statut: 'succes',
      executionId,
      bloquee: evaluation.bloquee,
      nbCreees: evaluation.nbCreees,
      nbEnvoyees,
      nbEchecs,
      slackConfigure: typeof slack === 'function',
      motifs: evaluation.motifs,
    };
  } catch (erreur) {
    const texte = `alertes, exécution ${executionId}, ${etape} : ${message(erreur)}`;
    if (etape !== 'clôture') {
      try {
        await depot.terminer(executionId, 'echec', texte, nbEnvoyees, maintenant());
      } catch (erreurCloture) {
        throw new Error(`${texte} ; clôture en échec impossible : ${message(erreurCloture)}`, { cause: erreur });
      }
    }
    throw new Error(texte, { cause: erreur });
  }
}

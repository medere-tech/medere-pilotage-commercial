import type { DepotCollectes } from './depot';
import type { Source } from './sources';

function message(erreur: unknown): string {
  return erreur instanceof Error ? erreur.message : String(erreur);
}

/**
 * Collecte du lot 1 : elle ne lit aucune source et n'écrit qu'une ligne dans
 * `collect_runs`, ouverte « en_cours » puis terminée en succès avec 0 ligne.
 * Les lots 2 et 3 remplacent le corps par la vraie collecte.
 */
export async function executerCollecteVide(source: Source, depot: DepotCollectes): Promise<{ executionId: number }> {
  let executionId: number;
  try {
    executionId = await depot.ouvrirExecution(source);
  } catch (erreur) {
    throw new Error(`collecte ${source} : ouverture de l’exécution impossible : ${message(erreur)}`, { cause: erreur });
  }
  try {
    await depot.terminerExecution(executionId, { statut: 'succes', lignes: 0 });
  } catch (erreur) {
    throw new Error(`collecte ${source} : clôture de l’exécution ${executionId} impossible : ${message(erreur)}`, {
      cause: erreur,
    });
  }
  return { executionId };
}

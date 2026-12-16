import { estAppelCronAutorise } from './autorisation';
import type { DepotCollectes, ModeCollecte } from './depot';
import { estSource, type Source } from './sources';

export type ReponseCollecte = { status: number; body: Record<string, unknown> };

/**
 * Collecte réelle d'une source ; elle ouvre et termine elle-même son exécution dans
 * `collect_runs`. « non_configuree » : la clé manque, rien n'a été lu (lot 3).
 */
export type Executeur = (
  depot: DepotCollectes,
) => Promise<
  | { statut: 'succes'; executionId: number; mode: ModeCollecte; lignes: number; avertissement: string | null }
  | { statut: 'non_configuree'; executionId: number; message: string }
  /** Collecte horaire lancée pendant une reprise manuelle vivante (correctif 6 bis) : motif au journal. */
  | { statut: 'reportee'; executionId: number; message: string }
>;

function message(erreur: unknown): string {
  return erreur instanceof Error ? erreur.message : String(erreur);
}

/** Source sans exécuteur : une exécution « non configurée », JAMAIS « succès, 0 ligne » (trompeur, lots 1 et 2). */
async function inscrireNonBranchee(source: Source, depot: DepotCollectes): Promise<{ executionId: number; message: string }> {
  const texte = `collecte ${source} : aucune collecte branchée pour cette source`;
  let executionId: number;
  try {
    executionId = await depot.ouvrirExecution(source);
  } catch (erreur) {
    throw new Error(`collecte ${source} : ouverture de l’exécution impossible : ${message(erreur)}`, { cause: erreur });
  }
  try {
    await depot.terminerExecution(executionId, { statut: 'non_configuree', message: texte });
  } catch (erreur) {
    throw new Error(`collecte ${source} : clôture de l’exécution ${executionId} impossible : ${message(erreur)}`, { cause: erreur });
  }
  return { executionId, message: texte };
}

/**
 * Logique de la route `POST /api/collecte/[source]`, sans dépendance à HTTP.
 * Le secret est vérifié avant tout le reste : un appelant non autorisé
 * n'apprend même pas quelles sources existent. Une source sans exécuteur est
 * inscrite « non configurée ».
 */
export async function traiterRequeteCollecte(entree: {
  authorization: string | null;
  source: string;
  cronSecret: string;
  /** Appelée seulement après le contrôle du secret : un appel refusé n'ouvre aucune connexion. */
  creerDepot: () => DepotCollectes;
  executeurs?: Partial<Record<Source, Executeur>>;
}): Promise<ReponseCollecte> {
  if (!estAppelCronAutorise(entree.authorization, entree.cronSecret)) {
    return { status: 401, body: { erreur: 'non autorisé' } };
  }
  if (!estSource(entree.source)) {
    return { status: 404, body: { erreur: 'source inconnue' } };
  }
  const source = entree.source;
  try {
    const depot = entree.creerDepot();
    const executeur = entree.executeurs?.[source];
    if (executeur) {
      const { statut, ...resultat } = await executeur(depot);
      return { status: 200, body: { source, statut, ...resultat } };
    }
    const { executionId, message: texte } = await inscrireNonBranchee(source, depot);
    return { status: 200, body: { source, executionId, statut: 'non_configuree', message: texte } };
  } catch (erreur) {
    const texte = erreur instanceof Error ? erreur.message : String(erreur);
    console.error(texte);
    return { status: 500, body: { erreur: texte } };
  }
}

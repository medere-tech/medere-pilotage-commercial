import { estAppelCronAutorise } from './autorisation';
import { executerCollecteVide } from './collecte-vide';
import type { DepotCollectes, ModeCollecte } from './depot';
import { estSource, type Source } from './sources';

export type ReponseCollecte = { status: number; body: Record<string, unknown> };

/** Collecte réelle d'une source ; elle ouvre et termine elle-même son exécution dans `collect_runs`. */
export type Executeur = (
  depot: DepotCollectes,
) => Promise<{ executionId: number; mode: ModeCollecte; lignes: number; avertissement: string | null }>;

/**
 * Logique de la route `POST /api/collecte/[source]`, sans dépendance à HTTP.
 * Le secret est vérifié avant tout le reste : un appelant non autorisé
 * n'apprend même pas quelles sources existent. Une source sans exécuteur
 * garde la collecte vide du lot 1 (Aircall et HubSpot jusqu'au lot 3).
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
      const { executionId, mode, lignes, avertissement } = await executeur(depot);
      return { status: 200, body: { source, executionId, statut: 'succes', mode, lignes, avertissement } };
    }
    const { executionId } = await executerCollecteVide(source, depot);
    return { status: 200, body: { source, executionId, statut: 'succes', lignes: 0 } };
  } catch (erreur) {
    const texte = erreur instanceof Error ? erreur.message : String(erreur);
    console.error(texte);
    return { status: 500, body: { erreur: texte } };
  }
}

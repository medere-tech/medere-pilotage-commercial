import { estAppelCronAutorise } from './autorisation';
import { executerCollecteVide } from './collecte-vide';
import type { DepotCollectes } from './depot';
import { estSource } from './sources';

export type ReponseCollecte = { status: number; body: Record<string, unknown> };

/**
 * Logique de la route `POST /api/collecte/[source]`, sans dépendance à HTTP.
 * Le secret est vérifié avant tout le reste : un appelant non autorisé
 * n'apprend même pas quelles sources existent.
 */
export async function traiterRequeteCollecte(entree: {
  authorization: string | null;
  source: string;
  cronSecret: string;
  /** Appelée seulement après le contrôle du secret : un appel refusé n'ouvre aucune connexion. */
  creerDepot: () => DepotCollectes;
}): Promise<ReponseCollecte> {
  if (!estAppelCronAutorise(entree.authorization, entree.cronSecret)) {
    return { status: 401, body: { erreur: 'non autorisé' } };
  }
  if (!estSource(entree.source)) {
    return { status: 404, body: { erreur: 'source inconnue' } };
  }
  try {
    const { executionId } = await executerCollecteVide(entree.source, entree.creerDepot());
    return { status: 200, body: { source: entree.source, executionId, statut: 'succes', lignes: 0 } };
  } catch (erreur) {
    const texte = erreur instanceof Error ? erreur.message : String(erreur);
    console.error(texte);
    return { status: 500, body: { erreur: texte } };
  }
}

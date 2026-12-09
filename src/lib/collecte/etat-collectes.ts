import { formaterDateHeureParis } from '@/lib/temps/paris';

import type { DerniereReussite } from './depot';
import { LIBELLES_SOURCES, SOURCES, type Source } from './sources';

export type LigneEtatCollecte = { source: Source; libelle: string; derniereReussite: string | null };

/**
 * Met en forme, pour l'accueil, ce que rend la vue `derniere_collecte_reussie` :
 * une ligne par source connue, dans l'ordre fixe, `null` si aucune réussite.
 */
export function lignesEtatCollectes(reussites: DerniereReussite[]): LigneEtatCollecte[] {
  return SOURCES.map((source) => {
    const reussite = reussites.find((r) => r.source === source);
    return {
      source,
      libelle: LIBELLES_SOURCES[source],
      derniereReussite: reussite ? formaterDateHeureParis(reussite.termineeLe) : null,
    };
  });
}

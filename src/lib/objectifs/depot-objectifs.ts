import { montantOuNull, type AppelRpc } from '@/lib/ca/lecteur';

import type { Objectif } from './validation';

/**
 * Accès aux objectifs mensuels (C35) par les fonctions SQL de la tranche 9.2a. Lecture seule : l'écriture
 * passe par src/lib/reglages/depot-reglages.ts.
 */
export type DepotObjectifs = {
  /** Toute l'équipe, dans l'ordre de l'écran ; montant null : pas d'objectif saisi. */
  lister(mois: string): Promise<Objectif[]>;
};

export function creerDepotObjectifs(appeler: AppelRpc): DepotObjectifs {
  return {
    async lister(mois) {
      return ((await appeler('liste_objectifs', { p_mois: mois })) as Record<string, unknown>[]).map((l) => {
        const id = String(l.commercial_record_id);
        return { commercialRecordId: id, nom: (l.nom as string | null) ?? null, montant: montantOuNull(l.montant, `liste_objectifs (${id})`) };
      });
    },
  };
}

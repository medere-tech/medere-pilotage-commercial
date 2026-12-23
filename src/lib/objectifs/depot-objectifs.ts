import { montantOuNull, type AppelRpc } from '@/lib/ca/lecteur';

import type { Objectif } from './validation';

/**
 * Accès aux objectifs mensuels (C35) par les fonctions SQL de la tranche 9.2a. L'écriture passe
 * par deux fonctions qui posent l'auteur ; le journal est rempli par la base seule.
 */
export type TotalObjectifs = { objectif: string | null; nbSaisis: number; nbPersonnes: number };
export type DepotObjectifs = {
  /** Toute l'équipe, dans l'ordre de l'écran ; montant null : pas d'objectif saisi. */
  lister(mois: string): Promise<Objectif[]>;
  /** Total de l'équipe : null tant qu'il manque un objectif. */
  total(mois: string): Promise<TotalObjectifs>;
  enregistrer(auteur: string, commercial: string, mois: string, montant: number): Promise<void>;
  supprimer(auteur: string, commercial: string, mois: string): Promise<void>;
};

export function creerDepotObjectifs(appeler: AppelRpc): DepotObjectifs {
  return {
    async lister(mois) {
      return ((await appeler('liste_objectifs', { p_mois: mois })) as Record<string, unknown>[]).map((l) => {
        const id = String(l.commercial_record_id);
        return { commercialRecordId: id, nom: (l.nom as string | null) ?? null, montant: montantOuNull(l.montant, `liste_objectifs (${id})`) };
      });
    },
    async total(mois) {
      const [l] = (await appeler('objectif_equipe_mois', { p_mois: mois })) as Record<string, unknown>[];
      if (!l) throw new Error('objectif_equipe_mois : aucune ligne');
      return { objectif: montantOuNull(l.objectif, 'objectif_equipe_mois'), nbSaisis: Number(l.nb_saisis), nbPersonnes: Number(l.nb_personnes) };
    },
    async enregistrer(auteur, commercial, mois, montant) {
      await appeler('enregistrer_objectif', { p_auteur: auteur, p_commercial: commercial, p_mois: mois, p_montant: montant });
    },
    async supprimer(auteur, commercial, mois) {
      await appeler('supprimer_objectif', { p_auteur: auteur, p_commercial: commercial, p_mois: mois });
    },
  };
}

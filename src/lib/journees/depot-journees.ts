import { jour, type AppelRpc } from '@/lib/ca/lecteur';

import type { Journee } from './validation';

/**
 * Accès aux journées spéciales (C34) par les fonctions SQL du lot 9.1a. L'écriture passe par
 * trois fonctions qui posent l'auteur ; le journal est rempli par la base seule.
 */
export type DepotJournees = {
  lister(): Promise<Journee[]>;
  ajouter(auteur: string, jour: string, libelle: string): Promise<number>;
  modifier(auteur: string, id: number, jour: string, libelle: string): Promise<void>;
  supprimer(auteur: string, id: number): Promise<void>;
};

export function creerDepotJournees(appeler: AppelRpc): DepotJournees {
  return {
    async lister() {
      return ((await appeler('liste_journees_speciales', {})) as Record<string, unknown>[]).map((l) => {
        const contexte = `liste_journees_speciales (${String(l.id)})`;
        if (typeof l.libelle !== 'string') throw new Error(`${contexte} : libellé attendu`);
        return { id: Number(l.id), jour: jour(l.jour, contexte), libelle: l.libelle };
      });
    },
    async ajouter(auteur, date, libelle) {
      const [id] = await appeler('ajouter_journee_speciale', { p_auteur: auteur, p_jour: date, p_libelle: libelle });
      if (!Number.isInteger(Number(id))) throw new Error('ajouter_journee_speciale : identifiant attendu');
      return Number(id);
    },
    async modifier(auteur, id, date, libelle) {
      await appeler('modifier_journee_speciale', { p_auteur: auteur, p_id: id, p_jour: date, p_libelle: libelle });
    },
    async supprimer(auteur, id) {
      await appeler('supprimer_journee_speciale', { p_auteur: auteur, p_id: id });
    },
  };
}

import { jour, type AppelRpc } from '@/lib/ca/lecteur';

import type { Journee } from './validation';

/**
 * Accès aux journées spéciales (C34) par les fonctions SQL du lot 9.1a. Lecture seule :
 * l'écriture passe par src/lib/reglages/depot-reglages.ts.
 */
export type DepotJournees = {
  lister(): Promise<Journee[]>;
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
  };
}

import type { AppelRpc } from '@/lib/ca/lecteur';

import type { AbsenceExistante } from './validation';

/**
 * Accès aux absences par les fonctions SQL du lot 8 bis (migration
 * …_absences_alertes_activite.sql). L'écriture passe par trois fonctions qui posent
 * l'auteur ; le journal est rempli par la base seule.
 */
export type Absence = AbsenceExistante & { nom: string | null; retour: string };
export type CommercialAbsence = { recordId: string; nom: string };

export type DepotAbsences = {
  commerciaux(): Promise<CommercialAbsence[]>;
  lister(): Promise<Absence[]>;
  ajouter(auteur: string, commercial: string, du: string, au: string): Promise<number>;
  modifier(auteur: string, id: number, du: string, au: string): Promise<void>;
  supprimer(auteur: string, id: number): Promise<void>;
};

type Ligne = Record<string, unknown>;

function texte(v: unknown, contexte: string): string {
  if (typeof v !== 'string') throw new Error(`${contexte} : texte attendu`);
  return v;
}

export function creerDepotAbsences(appeler: AppelRpc): DepotAbsences {
  return {
    async commerciaux() {
      return ((await appeler('commerciaux_absences', {})) as Ligne[]).map((l) => ({
        recordId: texte(l.record_id, 'commerciaux_absences'),
        nom: texte(l.nom, `commerciaux_absences (${String(l.record_id)})`),
      }));
    },
    async lister() {
      return ((await appeler('liste_absences', {})) as Ligne[]).map((l) => ({
        id: Number(l.id),
        commercialRecordId: texte(l.commercial_record_id, 'liste_absences'),
        nom: typeof l.nom === 'string' ? l.nom : null,
        du: texte(l.du, `liste_absences (${String(l.id)})`),
        au: texte(l.au, `liste_absences (${String(l.id)})`),
        retour: texte(l.retour, `liste_absences (${String(l.id)})`),
      }));
    },
    async ajouter(auteur, commercial, du, au) {
      const [id] = await appeler('ajouter_absence', { p_auteur: auteur, p_commercial: commercial, p_du: du, p_au: au });
      if (!Number.isInteger(Number(id))) throw new Error('ajouter_absence : identifiant de l’absence attendu');
      return Number(id);
    },
    async modifier(auteur, id, du, au) {
      await appeler('modifier_absence', { p_auteur: auteur, p_id: id, p_du: du, p_au: au });
    },
    async supprimer(auteur, id) {
      await appeler('supprimer_absence', { p_auteur: auteur, p_id: id });
    },
  };
}

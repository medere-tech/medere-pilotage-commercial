import type { DepotAbsences } from './depot-absences';
import { validerAbsence } from './validation';

/** État des formulaires d'absence, rendu par les actions serveur. */
export type EtatAbsence = {
  statut: 'initial' | 'enregistre' | 'refuse';
  message: string | null;
  erreurs: Record<string, string>;
  /** Saisies renvoyées après un refus, pour ne rien faire retaper. */
  saisies: Record<string, string>;
};

type Entree = { auteur: string; saisies: Record<string, string>; depot: DepotAbsences };

export function refus(saisies: Record<string, string>, erreurs: Record<string, string>): EtatAbsence {
  return { statut: 'refuse', message: 'Rien n’a été enregistré : corrigez la saisie signalée.', erreurs, saisies };
}

/** La base refait chaque contrôle ; un refus de sa part ne modifie rien, son détail technique va dans les journaux du serveur. */
export async function ecrire(quoi: string, saisies: Record<string, string>, ok: string, action: () => Promise<unknown>): Promise<EtatAbsence> {
  try {
    await action();
    return { statut: 'enregistre', message: ok, erreurs: {}, saisies: {} };
  } catch (erreur) {
    const texte = erreur instanceof Error ? erreur.message : String(erreur);
    console.error(`réglages : ${quoi} refusé par la base : ${texte}`);
    return { statut: 'refuse', message: 'La base a refusé l’enregistrement, rien n’a été modifié.', erreurs: {}, saisies };
  }
}

export function identifiant(saisie: string | undefined): number | null {
  const n = Number(saisie);
  return saisie && Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Ajout (C27) : validation serveur sur les commerciaux et absences lus en base, puis écriture journalisée. */
export async function ajouterAbsence({ auteur, saisies, depot }: Entree): Promise<EtatAbsence> {
  const [commerciaux, existantes] = await Promise.all([depot.commerciaux(), depot.lister()]);
  const v = validerAbsence(
    { commercial: saisies.commercial ?? '', du: saisies.du ?? '', au: saisies.au ?? '' },
    commerciaux.map((c) => c.recordId),
    existantes,
  );
  if (!v.ok) return refus(saisies, v.erreurs);
  return ecrire(`ajout pour ${v.valeurs.commercial}`, saisies, 'Absence enregistrée.', () => depot.ajouter(auteur, v.valeurs.commercial, v.valeurs.du, v.valeurs.au));
}

/** Modification des dates d'une absence existante (le commercial ne change pas). */
export async function modifierAbsence({ auteur, saisies, depot }: Entree): Promise<EtatAbsence> {
  const id = identifiant(saisies.id);
  const existantes = await depot.lister();
  const absence = existantes.find((a) => a.id === id);
  if (id === null || !absence) return refus(saisies, { id: 'Absence introuvable : rechargez la page.' });
  const v = validerAbsence({ id, commercial: absence.commercialRecordId, du: saisies.du ?? '', au: saisies.au ?? '' }, [absence.commercialRecordId], existantes);
  if (!v.ok) return refus(saisies, v.erreurs);
  return ecrire(`modification de l’absence ${id}`, saisies, 'Absence modifiée.', () => depot.modifier(auteur, id, v.valeurs.du, v.valeurs.au));
}

/** Suppression : la base dit si l'absence n'existe plus. */
export async function supprimerAbsence({ auteur, saisies, depot }: Entree): Promise<EtatAbsence> {
  const id = identifiant(saisies.id);
  if (id === null) return refus(saisies, { id: 'Absence introuvable : rechargez la page.' });
  return ecrire(`suppression de l’absence ${id}`, saisies, 'Absence supprimée.', () => depot.supprimer(auteur, id));
}

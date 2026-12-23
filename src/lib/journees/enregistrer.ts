import { ecrire, identifiant, refus, type EtatAbsence } from '../absences/enregistrer';

import type { DepotJournees } from './depot-journees';
import { validerJournee } from './validation';

/** Même forme que l'état des formulaires d'absence : statut, message, erreurs et saisies rendues. */
export type EtatJournee = EtatAbsence;

type Entree = { auteur: string; saisies: Record<string, string>; depot: DepotJournees };

const INTROUVABLE = { id: 'Journée introuvable : rechargez la page.' };

/** Ajout (C34) : validation serveur sur les journées lues en base, puis écriture journalisée. */
export async function ajouterJournee({ auteur, saisies, depot }: Entree): Promise<EtatJournee> {
  const v = validerJournee({ jour: saisies.jour ?? '', libelle: saisies.libelle ?? '' }, await depot.lister());
  if (!v.ok) return refus(saisies, v.erreurs);
  return ecrire(`ajout de la journée spéciale du ${v.valeurs.jour}`, saisies, 'Journée spéciale enregistrée.', () => depot.ajouter(auteur, v.valeurs.jour, v.valeurs.libelle));
}

export async function modifierJournee({ auteur, saisies, depot }: Entree): Promise<EtatJournee> {
  const id = identifiant(saisies.id);
  const existantes = await depot.lister();
  if (id === null || !existantes.some((j) => j.id === id)) return refus(saisies, INTROUVABLE);
  const v = validerJournee({ id, jour: saisies.jour ?? '', libelle: saisies.libelle ?? '' }, existantes);
  if (!v.ok) return refus(saisies, v.erreurs);
  return ecrire(`modification de la journée spéciale ${id}`, saisies, 'Journée spéciale modifiée.', () => depot.modifier(auteur, id, v.valeurs.jour, v.valeurs.libelle));
}

export async function supprimerJournee({ auteur, saisies, depot }: Entree): Promise<EtatJournee> {
  const id = identifiant(saisies.id);
  if (id === null) return refus(saisies, INTROUVABLE);
  return ecrire(`suppression de la journée spéciale ${id}`, saisies, 'Journée spéciale supprimée.', () => depot.supprimer(auteur, id));
}

import { estDate } from '../absences/validation.ts';
import { formaterJour } from '../format/affichage.ts';

/**
 * Validation serveur d'une journée spéciale (C34), identique aux contraintes de la table
 * journees_speciales : date réelle, une seule fois par date, libellé rogné de 1 à 100
 * caractères. La base refait chaque contrôle : elle seule fait foi.
 */
export type Journee = { id: number; jour: string; libelle: string };
export type ResultatJournee = { ok: true; valeurs: { jour: string; libelle: string } } | { ok: false; erreurs: Partial<Record<'jour' | 'libelle', string>> };

export const LONGUEUR_LIBELLE = 100;

export function validerJournee(saisie: { id?: number; jour: string; libelle: string }, existantes: readonly Journee[]): ResultatJournee {
  const erreurs: Partial<Record<'jour' | 'libelle', string>> = {};
  const libelle = saisie.libelle.trim();
  if (!estDate(saisie.jour)) erreurs.jour = 'Date attendue (jour, mois, année).';
  else if (existantes.some((j) => j.jour === saisie.jour && j.id !== saisie.id)) erreurs.jour = `Une journée spéciale existe déjà le ${formaterJour(saisie.jour)}.`;
  // La base compte les caractères (char_length), pas les unités UTF-16.
  if (libelle === '' || [...libelle].length > LONGUEUR_LIBELLE) erreurs.libelle = `Libellé attendu, ${LONGUEUR_LIBELLE} caractères au plus.`;
  return Object.keys(erreurs).length > 0 ? { ok: false, erreurs } : { ok: true, valeurs: { jour: saisie.jour, libelle } };
}

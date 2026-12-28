import { BORNES_OBJECTIF, lireBorne } from '../reglages/validation.ts';

/** Objectif du mois d'une personne (C35) ; montant null : pas d'objectif saisi. */
export type Objectif = { commercialRecordId: string; nom: string | null; montant: string | null };

const MOIS = /^(20\d{2})-(0[1-9]|1[0-2])$/;

/** « 2026-12 » → « 2026-12-01 » ; null si illisible. */
export function moisDemande(valeur: string | string[] | undefined): string | null {
  return typeof valeur === 'string' && MOIS.test(valeur) ? `${valeur}-01` : null;
}

/** « 2026-12-01 », 1 → « 2027-01-01 ». */
export function moisDecale(mois: string, n: number): string {
  const d = new Date(`${mois}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}

/** Montant saisi, null si le champ est vidé (objectif retiré), ou le message à écrire sous le champ. */
export function lireObjectif(saisie: string): { montant: number | null } | { erreur: string } {
  if (saisie.trim() === '') return { montant: null };
  const n = lireBorne(saisie, BORNES_OBJECTIF);
  return typeof n === 'number' ? { montant: n } : { erreur: n };
}

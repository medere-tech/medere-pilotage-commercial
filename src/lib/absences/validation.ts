/**
 * Lot 8 bis (C27) : validation serveur d'une absence, identique aux contraintes de la base
 * (migration …_absences_alertes_activite.sql) : dates réelles, au >= du (dates incluses,
 * jours entiers), commercial éligible (actif, hors « Hors dashboard »), pas de chevauchement
 * pour un même commercial. La base refait chaque contrôle : elle seule fait foi.
 */
export type AbsenceExistante = { id: number; commercialRecordId: string; du: string; au: string };
export type SaisieAbsence = { id?: number; commercial: string; du: string; au: string };
export type ResultatAbsence =
  | { ok: true; valeurs: { commercial: string; du: string; au: string } }
  | { ok: false; erreurs: Partial<Record<'commercial' | 'du' | 'au', string>> };

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Date « AAAA-MM-JJ » qui existe au calendrier (le 30/02 est refusé). */
export function estDate(saisie: string): boolean {
  const m = DATE.exec(saisie);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === saisie;
}

const francaise = (jour: string) => jour.split('-').reverse().join('/');

export function validerAbsence(saisie: SaisieAbsence, eligibles: readonly string[], existantes: readonly AbsenceExistante[]): ResultatAbsence {
  const erreurs: Partial<Record<'commercial' | 'du' | 'au', string>> = {};
  if (!eligibles.includes(saisie.commercial)) erreurs.commercial = 'Choisissez un commercial de la liste.';
  if (!estDate(saisie.du)) erreurs.du = 'Date attendue (jour, mois, année).';
  if (!estDate(saisie.au)) erreurs.au = 'Date attendue (jour, mois, année).';
  if (!erreurs.du && !erreurs.au && saisie.au < saisie.du) erreurs.au = 'La date de fin doit être le même jour ou après la date de début.';
  if (Object.keys(erreurs).length === 0) {
    const autre = existantes.find((a) => a.id !== saisie.id && a.commercialRecordId === saisie.commercial && a.du <= saisie.au && saisie.du <= a.au);
    if (autre) erreurs.du = `Chevauche l’absence du ${francaise(autre.du)} au ${francaise(autre.au)} de ce commercial.`;
  }
  if (Object.keys(erreurs).length > 0) return { ok: false, erreurs };
  return { ok: true, valeurs: { commercial: saisie.commercial, du: saisie.du, au: saisie.au } };
}

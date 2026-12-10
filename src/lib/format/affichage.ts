/*
 * Mise en forme pour l'écran, en français. Aucun calcul d'indicateur : les
 * montants arrivent exacts de la base, en texte à deux décimales.
 */

const EUROS = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 });

const MONTANT = /^-?\d+\.\d{2}$/;

/** « 12345.60 » → « 12 345,60 € ». */
export function formaterEuros(montant: string): string {
  if (!MONTANT.test(montant)) throw new Error(`formaterEuros : montant « ${montant} » illisible`);
  return EUROS.format(Number(montant));
}

// Un jour AAAA-MM-JJ n'a pas d'heure : on le place à midi UTC et on formate en UTC,
// pour qu'aucun fuseau ne le fasse glisser d'un jour.
function midiUtc(jour: string): Date {
  return new Date(`${jour}T12:00:00Z`);
}

const JOUR_LONG = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const JOUR_COURT = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit' });

/** « 2026-11-23 » → « lundi 23 novembre 2026 ». */
export function formaterJourLong(jour: string): string {
  return JOUR_LONG.format(midiUtc(jour));
}

/** « 2026-11-23 » → « lun. 23/11 ». */
export function formaterJourCourt(jour: string): string {
  return JOUR_COURT.format(midiUtc(jour));
}

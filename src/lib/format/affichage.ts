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

const JOUR_ET_DATE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: '2-digit', month: '2-digit' });

const DATE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' });

/** « 2026-02-01 » → « 01/02/2026 ». */
export function formaterDate(jour: string): string {
  return DATE.format(midiUtc(jour));
}

/** « 2026-11-23 » → « lundi 23 novembre 2026 ». */
export function formaterJourLong(jour: string): string {
  return JOUR_LONG.format(midiUtc(jour));
}

/** « 2026-12-11 » → « vendredi 11/12 » (C21, libellé du brief du matin). */
export function formaterJourEtDate(jour: string): string {
  return JOUR_ET_DATE.format(midiUtc(jour));
}

/** « 2026-11-23 » → « lun. 23/11 ». */
export function formaterJourCourt(jour: string): string {
  return JOUR_COURT.format(midiUtc(jour));
}

/** Secondes entières → « 45 s », « 9 min 15 s », « 1 h 02 min ». Mise en forme seule : la durée vient de la base. */
export function formaterDuree(secondes: number): string {
  if (!Number.isInteger(secondes) || secondes < 0) throw new Error(`formaterDuree : durée « ${secondes} » illisible`);
  const deux = (n: number) => String(n).padStart(2, '0');
  if (secondes < 60) return `${secondes} s`;
  if (secondes < 3600) return `${Math.floor(secondes / 60)} min ${deux(secondes % 60)} s`;
  return `${Math.floor(secondes / 3600)} h ${deux(Math.floor((secondes % 3600) / 60))} min`;
}

/** Écart en euros avec son signe : « 200.00 » → « +200,00 € », « -59.00 » → « -59,00 € », « 0.00 » → « 0,00 € ». */
export function formaterEcartEuros(montant: string): string {
  const texte = formaterEuros(montant);
  return Number(montant) > 0 ? `+${texte}` : texte;
}

const UNE_DECIMALE = /^-?\d+\.\d$/;

/** Valeur à une décimale venue de la base : « 0.8 » → « 0,8 ». */
export function formaterDecimale(valeur: string): string {
  if (!UNE_DECIMALE.test(valeur)) throw new Error(`formaterDecimale : valeur « ${valeur} » illisible`);
  return valeur.replace('.', ',');
}

/** Écart en pourcentage avec son signe : « 45.4 » → « +45,4 % ». */
export function formaterEcartPct(pct: string): string {
  if (!UNE_DECIMALE.test(pct)) throw new Error(`formaterEcartPct : pourcentage « ${pct} » illisible`);
  return `${Number(pct) > 0 ? '+' : ''}${formaterDecimale(pct)} %`;
}

/** Valeur de réglage venue de la base (numeric(12,2)) : « 120.00 » → « 120 », « 5.50 » → « 5,5 ». Mise en forme seule. */
export function formaterReglage(valeur: string): string {
  if (!MONTANT.test(valeur)) throw new Error(`formaterReglage : valeur « ${valeur} » illisible`);
  return valeur.replace(/\.?0+$/, '').replace('.', ',');
}

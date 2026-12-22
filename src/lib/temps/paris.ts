const FORMAT_HEURE_PARIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** Heure de Paris d'un instant, « HH:MM » (règle C5) ; mise en forme pour l'écran : formaterInstant. */
export function heureParis(instant: Date): string {
  const parties = Object.fromEntries(FORMAT_HEURE_PARIS.formatToParts(instant).map((p) => [p.type, p.value]));
  return `${parties.hour}:${parties.minute}`;
}

const FORMAT_JOUR_PARIS = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Jour calendaire de Paris d'un instant, au format AAAA-MM-JJ (règle C5). */
export function jourParis(instant: Date): string {
  const parties = Object.fromEntries(FORMAT_JOUR_PARIS.formatToParts(instant).map((p) => [p.type, p.value]));
  return `${parties.year}-${parties.month}-${parties.day}`;
}

const JOUR = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Ajoute `n` jours calendaires à un jour AAAA-MM-JJ (calcul en UTC, sans heure : aucun effet du changement d'heure). */
export function decalerJour(jour: string, n: number): string {
  const m = JOUR.exec(jour);
  const date = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== jour) {
    throw new Error(`decalerJour : date « ${jour} » invalide (AAAA-MM-JJ attendu)`);
  }
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
}

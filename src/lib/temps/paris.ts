const FORMAT_PARIS = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** « JJ/MM/AAAA HH:mm » à l'heure de Paris, quel que soit le fuseau de la machine (règle C5). */
export function formaterDateHeureParis(instant: Date): string {
  const parties = Object.fromEntries(FORMAT_PARIS.formatToParts(instant).map((p) => [p.type, p.value]));
  return `${parties.day}/${parties.month}/${parties.year} ${parties.hour}:${parties.minute}`;
}

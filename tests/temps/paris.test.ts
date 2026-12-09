import { describe, expect, it } from 'vitest';

import { formaterDateHeureParis } from '@/lib/temps/paris';

describe('formaterDateHeureParis', () => {
  it.each([
    ['hiver (UTC+1)', '2026-12-08T14:05:00Z', '08/12/2026 15:05'],
    ['été (UTC+2)', '2026-07-14T08:00:00Z', '14/07/2026 10:00'],
    ['après minuit à Paris, veille en UTC (hiver)', '2026-12-07T23:30:00Z', '08/12/2026 00:30'],
    ['après minuit à Paris, veille en UTC (été)', '2026-07-14T22:15:00Z', '15/07/2026 00:15'],
    ['dernière minute avant le passage à l’heure d’été', '2026-03-29T00:59:00Z', '29/03/2026 01:59'],
    ['première minute après le passage à l’heure d’été', '2026-03-29T01:00:00Z', '29/03/2026 03:00'],
    ['dernière minute avant le retour à l’heure d’hiver', '2026-10-25T00:59:00Z', '25/10/2026 02:59'],
    ['première minute après le retour à l’heure d’hiver', '2026-10-25T01:00:00Z', '25/10/2026 02:00'],
    ['dernier jour du mois, fin de soirée', '2026-11-30T22:59:00Z', '30/11/2026 23:59'],
    ['premier jour du mois, début de journée', '2026-11-30T23:00:00Z', '01/12/2026 00:00'],
    ['changement d’année', '2026-12-31T23:00:00Z', '01/01/2027 00:00'],
  ])('%s', (_cas, utc, attendu) => {
    expect(formaterDateHeureParis(new Date(utc))).toBe(attendu);
  });

  it('ne dépend pas du fuseau de la machine qui l’exécute', () => {
    const avant = process.env.TZ;
    try {
      process.env.TZ = 'America/New_York';
      expect(formaterDateHeureParis(new Date('2026-12-08T14:05:00Z'))).toBe('08/12/2026 15:05');
    } finally {
      process.env.TZ = avant;
    }
  });
});

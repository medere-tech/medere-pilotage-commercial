import { describe, expect, it } from 'vitest';

import { decalerJour, heureParis, jourParis } from '@/lib/temps/paris';

describe('heureParis', () => {
  it.each([
    ['hiver (UTC+1)', '2026-12-08T14:05:00Z', '15:05'],
    ['été (UTC+2)', '2026-07-14T08:00:00Z', '10:00'],
    ['après minuit à Paris, veille en UTC (hiver)', '2026-12-07T23:30:00Z', '00:30'],
    ['après minuit à Paris, veille en UTC (été)', '2026-07-14T22:15:00Z', '00:15'],
    ['dernière minute avant le passage à l’heure d’été', '2026-03-29T00:59:00Z', '01:59'],
    ['première minute après le passage à l’heure d’été', '2026-03-29T01:00:00Z', '03:00'],
    ['dernière minute avant le retour à l’heure d’hiver', '2026-10-25T00:59:00Z', '02:59'],
    ['première minute après le retour à l’heure d’hiver', '2026-10-25T01:00:00Z', '02:00'],
    ['dernier jour du mois, fin de soirée', '2026-11-30T22:59:00Z', '23:59'],
    ['premier jour du mois, début de journée', '2026-11-30T23:00:00Z', '00:00'],
    ['changement d’année', '2026-12-31T23:00:00Z', '00:00'],
  ])('%s', (_cas, utc, attendu) => {
    expect(heureParis(new Date(utc))).toBe(attendu);
  });

  it('ne dépend pas du fuseau de la machine qui l’exécute', () => {
    const avant = process.env.TZ;
    try {
      process.env.TZ = 'America/New_York';
      expect(heureParis(new Date('2026-12-08T14:05:00Z'))).toBe('15:05');
    } finally {
      process.env.TZ = avant;
    }
  });
});

describe('jourParis', () => {
  it.each([
    ['après minuit à Paris, veille en UTC (hiver)', '2026-12-07T23:30:00Z', '2026-12-08'],
    ['avant minuit à Paris', '2026-12-07T22:59:59Z', '2026-12-07'],
    ['après minuit à Paris (été)', '2026-07-14T22:15:00Z', '2026-07-15'],
    ['nuit du passage à l’heure d’été', '2026-03-28T23:30:00Z', '2026-03-29'],
    ['nuit du retour à l’heure d’hiver', '2026-10-24T22:30:00Z', '2026-10-25'],
    ['premier jour du mois', '2026-11-30T23:00:00Z', '2026-12-01'],
  ])('%s', (_cas, utc, attendu) => {
    expect(jourParis(new Date(utc))).toBe(attendu);
  });
});

describe('decalerJour', () => {
  it.each([
    ['2026-12-08', -7, '2026-12-01'],
    ['2026-03-31', -1, '2026-03-30'],
    ['2026-03-29', 1, '2026-03-30'],
    ['2026-10-25', -1, '2026-10-24'],
    ['2026-12-31', 1, '2027-01-01'],
  ])('%s %+d → %s, sans effet du changement d’heure', (jour, n, attendu) => {
    expect(decalerJour(jour, n)).toBe(attendu);
  });

  it('refuse une date mal formée', () => {
    expect(() => decalerJour('08/12/2026', 1)).toThrow(/date « 08\/12\/2026 » invalide/);
  });
});

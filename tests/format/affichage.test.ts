import { describe, expect, it } from 'vitest';

import { formaterEuros, formaterJourLong, formaterJourCourt } from '@/lib/format/affichage';

// Intl fr-FR sépare les milliers par une espace fine insécable (U+202F) et place
// une espace insécable (U+00A0) avant le symbole ; on les normalise pour lire le test.
const lisible = (s: string) => s.replace(/[  ]/g, ' ');

describe('formaterEuros', () => {
  it.each([
    ['12345.60', '12 345,60 €'],
    ['0.00', '0,00 €'],
    ['-246.40', '-246,40 €'],
    ['13000.00', '13 000,00 €'],
    ['74816.80', '74 816,80 €'],
  ])('%s → %s', (entree, attendu) => {
    expect(lisible(formaterEuros(entree))).toBe(attendu);
  });

  it('refuse un texte qui n’est pas un montant', () => {
    expect(() => formaterEuros('douze')).toThrow(/montant « douze » illisible/);
  });
});

describe('formaterJourLong et formaterJourCourt', () => {
  it.each([
    ['2026-11-23', 'lundi 23 novembre 2026', 'lun. 23/11'],
    ['2026-03-29', 'dimanche 29 mars 2026', 'dim. 29/03'],
    ['2026-10-25', 'dimanche 25 octobre 2026', 'dim. 25/10'],
    ['2027-01-01', 'vendredi 1 janvier 2027', 'ven. 01/01'],
  ])('%s', (jour, long, court) => {
    expect(formaterJourLong(jour)).toBe(long);
    expect(formaterJourCourt(jour)).toBe(court);
  });

  it('ne dépend pas du fuseau de la machine', () => {
    const avant = process.env.TZ;
    try {
      process.env.TZ = 'Pacific/Honolulu';
      expect(formaterJourLong('2026-11-23')).toBe('lundi 23 novembre 2026');
    } finally {
      process.env.TZ = avant;
    }
  });
});

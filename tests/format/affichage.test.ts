import { describe, expect, it } from 'vitest';

import { formaterDecimale, formaterDuree, formaterEcartEuros, formaterEcartPct, formaterEuros, formaterJourCourt, formaterReglage } from '@/lib/format/affichage';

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

describe('formaterJourCourt (axes des courbes)', () => {
  it.each([
    ['2026-11-23', 'lun. 23/11'],
    ['2026-03-29', 'dim. 29/03'],
    ['2026-10-25', 'dim. 25/10'],
    ['2027-01-01', 'ven. 01/01'],
  ])('%s', (jour, court) => {
    expect(formaterJourCourt(jour)).toBe(court);
  });

  it('ne dépend pas du fuseau de la machine', () => {
    const avant = process.env.TZ;
    try {
      process.env.TZ = 'Pacific/Honolulu';
      expect(formaterJourCourt('2026-11-23')).toBe('lun. 23/11');
    } finally {
      process.env.TZ = avant;
    }
  });
});

describe('formaterDuree : secondes → texte lisible, sans calcul d’indicateur', () => {
  it.each([
    [0, '0 s'],
    [45, '45 s'],
    [60, '1 min 00 s'],
    [555, '9 min 15 s'],
    [3600, '1 h 00 min'],
    [3725, '1 h 02 min'],
    [36_000, '10 h 00 min'],
  ])('%i → %s', (secondes, attendu) => {
    expect(formaterDuree(secondes)).toBe(attendu);
  });

  it('refuse une durée négative ou non entière', () => {
    expect(() => formaterDuree(-1)).toThrow(/formaterDuree : durée « -1 » illisible/);
    expect(() => formaterDuree(1.5)).toThrow(/illisible/);
  });
});

describe('écarts et décimales (lot 4) : mise en forme seule, signe explicite', () => {
  it.each([
    ['200.00', '+200,00 €'],
    ['-59.00', '-59,00 €'],
    ['0.00', '0,00 €'],
  ])('formaterEcartEuros(%s) → %s', (entree, attendu) => {
    expect(lisible(formaterEcartEuros(entree))).toBe(attendu);
  });

  it.each([
    ['45.4', '+45,4 %'],
    ['-84.3', '-84,3 %'],
    ['0.0', '0,0 %'],
  ])('formaterEcartPct(%s) → %s', (entree, attendu) => {
    expect(lisible(formaterEcartPct(entree))).toBe(attendu);
  });

  it('formaterDecimale : « 0.8 » → « 0,8 »', () => {
    expect(formaterDecimale('0.8')).toBe('0,8');
  });

  it.each(['45,4', '12', 'abc'])('refuse une valeur illisible : %s', (entree) => {
    expect(() => formaterEcartPct(entree)).toThrow(/illisible/);
  });
});

describe('formaterReglage (lot 6) : valeur de réglage numeric(12,2) sans zéros inutiles', () => {
  it.each([
    ['120.00', '120'],
    ['5.50', '5,5'],
    ['5.55', '5,55'],
    ['0.00', '0'],
    ['1300.00', '1300'],
  ])('%s → %s', (entree, attendu) => {
    expect(formaterReglage(entree)).toBe(attendu);
  });

  it.each(['5,5', '12', '1.234', 'abc'])('refuse une valeur illisible : %s', (entree) => {
    expect(() => formaterReglage(entree)).toThrow(/illisible/);
  });
});

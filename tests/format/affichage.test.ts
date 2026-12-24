import { describe, expect, it } from 'vitest';

import { formaterDecimale, formaterDuree, formaterDureeHeures, formaterEcartEuros, formaterEcartPct, formaterEuros, formaterEurosRonds, formaterNombre, formaterPct, formaterPctRond, formaterReglage } from '@/lib/format/affichage';

// La police de la maquette n'a pas d'espace fine : milliers et symboles prennent une espace insécable
// (U+00A0), et le signe moins est le vrai signe (U+2212). Les tests lisent chaque caractère.
const lisible = (s: string) => s.replaceAll('\u00a0', ' ').replaceAll('\u2212', '-');

describe('formaterEuros', () => {
  it.each([
    ['12345.60', '12 345,60 €'],
    ['0.00', '0,00 €'],
    ['-123.40', '-123,40 €'],
    ['13000.00', '13 000,00 €'],
    ['98765.40', '98 765,40 €'],
  ])('%s → %s', (entree, attendu) => {
    expect(lisible(formaterEuros(entree))).toBe(attendu);
  });

  it('refuse un texte qui n’est pas un montant', () => {
    expect(() => formaterEuros('douze')).toThrow(/montant « douze » illisible/);
  });
});

describe('formaterDuree : secondes → texte lisible, sans calcul d’indicateur', () => {
  it.each([
    [0, '0\u00a0s'],
    [45, '45\u00a0s'],
    [60, '1\u00a0min\u00a000\u00a0s'],
    [555, '9\u00a0min\u00a015\u00a0s'],
    [3600, '1\u00a0h\u00a000\u00a0min'],
    [3725, '1\u00a0h\u00a002\u00a0min'],
    [36_000, '10\u00a0h\u00a000\u00a0min'],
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

describe('formats de la maquette', () => {
  it('espace insécable et vrai signe moins, jamais l’espace fine absente de la police', () => {
    expect(formaterEuros('-12345.60')).toBe('\u221212\u00a0345,60\u00a0€');
    expect(formaterEurosRonds('57200.00')).toBe('57\u00a0200\u00a0€');
    expect(formaterEcartPct('-7.7')).toBe('\u22127,7\u00a0%');
    expect(formaterNombre(1234)).toBe('1\u00a0234');
  });

  it.each([
    [10_080, '2 h 48'],
    [3120, '0 h 52'],
    [59, '0 h 00'],
    [36_000, '10 h 00'],
  ])('formaterDureeHeures(%i) → %s', (secondes, attendu) => {
    expect(formaterDureeHeures(secondes)).toBe(attendu.replaceAll(' ', '\u00a0'));
  });

  it('refuse une durée illisible', () => {
    expect(() => formaterDureeHeures(-1)).toThrow(/illisible/);
  });

  it('pourcentages : une décimale, ou arrondi à l’entier', () => {
    expect(formaterPct('38.3')).toBe('38,3\u00a0%');
    expect(formaterPctRond('38.5')).toBe('39\u00a0%');
    expect(formaterPctRond('-0.4')).toBe('0\u00a0%');
    expect(() => formaterPctRond('38')).toThrow(/illisible/);
  });
});

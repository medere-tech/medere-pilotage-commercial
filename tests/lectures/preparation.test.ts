import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { preparationPermise, suivrePreparation } from '@/app/_composants/preparation';

/*
 * Lot 9.7b : la collecte de 9 h efface les résultats gardés et le brief part à 9 h 10. De 9 h 00 à 9 h 20,
 * heure de Paris, du lundi au vendredi, le menu ne prépare aucune autre vue.
 */
describe('fenêtre du brief', () => {
  it.each<[string, string, boolean]>([
    ['mardi 8 h 59 min 59 s', '2026-12-29T07:59:59Z', true],
    ['mardi 9 h 00', '2026-12-29T08:00:00Z', false],
    ['mardi 9 h 05', '2026-12-29T08:05:00Z', false],
    ['mardi 9 h 19 min 59 s', '2026-12-29T08:19:59Z', false],
    ['mardi 9 h 20', '2026-12-29T08:20:00Z', true],
    ['mardi 9 h 25', '2026-12-29T08:25:00Z', true],
    ['mardi 21 h 05', '2026-12-29T20:05:00Z', true],
    ['lundi 9 h 05', '2026-12-28T08:05:00Z', false],
    ['vendredi 9 h 05', '2026-12-18T08:05:00Z', false],
    ['samedi 9 h 05', '2026-12-26T08:05:00Z', true],
    ['dimanche 9 h 05', '2026-12-27T08:05:00Z', true],
    ['mercredi d’été 9 h 05', '2026-07-01T07:05:00Z', false],
    ['mercredi d’été 10 h 05', '2026-07-01T08:05:00Z', true],
  ])('%s : préparation permise = %s', (_nom, instant, permise) => {
    expect(preparationPermise(new Date(instant))).toBe(permise);
  });
});

describe('préparation d’une vue du menu', () => {
  let etats: boolean[];
  let arreter: () => void;
  beforeEach(() => {
    etats = [];
  });
  afterEach(() => {
    arreter();
    vi.useRealTimers();
  });
  const ouvrir = (instant: string, rang = 0, remplie = () => true) => {
    vi.useFakeTimers({ now: new Date(instant) });
    arreter = suivrePreparation(rang, remplie, (p) => etats.push(p));
  };

  it.each([
    ['mardi 9 h 25', '2026-12-29T08:25:00Z'],
    ['samedi 9 h 05', '2026-12-26T08:05:00Z'],
  ])('%s : la vue se prépare', (_nom, instant) => {
    ouvrir(instant);
    vi.advanceTimersByTime(5000);
    expect(etats).toContain(true);
  });

  it('mardi 9 h 05 : rien ne se prépare avant 9 h 20, puis les vues reprennent une à une', () => {
    ouvrir('2026-12-29T08:05:00Z', 3);
    vi.advanceTimersByTime(15 * 60_000 - 1);
    expect(etats).not.toContain(true);
    vi.advanceTimersByTime(5000);
    expect(etats).not.toContain(true);
    vi.advanceTimersByTime(3000);
    expect(etats.at(-1)).toBe(true);
  });

  it('page ouverte juste avant 9 h : une vue dont le tour tombe après 9 h attend', () => {
    ouvrir('2026-12-29T07:59:55Z', 4);
    vi.advanceTimersByTime(60_000);
    expect(etats).not.toContain(true);
  });

  it('page restée ouverte : la préparation s’arrête à 9 h', () => {
    ouvrir('2026-12-29T07:50:00Z');
    vi.advanceTimersByTime(5000);
    expect(etats.at(-1)).toBe(true);
    vi.advanceTimersByTime(10 * 60_000);
    expect(etats.at(-1)).toBe(false);
  });

  it('la page affichée passe toujours en premier', () => {
    let remplie = false;
    ouvrir('2026-12-29T10:00:00Z', 0, () => remplie);
    vi.advanceTimersByTime(5000);
    expect(etats).not.toContain(true);
    remplie = true;
    vi.advanceTimersByTime(1000);
    expect(etats).toContain(true);
  });
});

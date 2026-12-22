import { afterAll, beforeAll, vi } from 'vitest';

/**
 * Fige « maintenant » (Date seulement) pour les tests de textes : une date de l'année en cours
 * s'affiche sans année, donc ces attentes ne doivent pas dépendre du jour où la suite tourne.
 */
export function figerDate(instant = '2026-12-22T10:00:00Z'): void {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(instant) });
  });
  afterAll(() => {
    vi.useRealTimers();
  });
}

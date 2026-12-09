import { describe, expect, it } from 'vitest';

import { AUTRE_CRON_SECRET_FACTICE, CRON_SECRET_FACTICE } from '../aide/factices';

import { estAppelCronAutorise } from '@/lib/collecte/autorisation';

const SECRET = CRON_SECRET_FACTICE;

describe('estAppelCronAutorise', () => {
  it('accepte exactement « Bearer <CRON_SECRET> »', () => {
    expect(estAppelCronAutorise(`Bearer ${SECRET}`, SECRET)).toBe(true);
  });

  it.each([
    ['en-tête absent', null],
    ['en-tête vide', ''],
    ['secret seul, sans « Bearer »', SECRET],
    ['mauvais secret', `Bearer ${AUTRE_CRON_SECRET_FACTICE}`],
    ['secret tronqué', `Bearer ${SECRET.slice(0, -1)}`],
    ['secret prolongé', `Bearer ${SECRET}x`],
    ['autre schéma', `Basic ${SECRET}`],
    ['casse du schéma différente', `bearer ${SECRET}`],
  ])('refuse : %s', (_cas, entete) => {
    expect(estAppelCronAutorise(entete, SECRET)).toBe(false);
  });

  it('refuse tout appel si le secret attendu est vide', () => {
    expect(estAppelCronAutorise('Bearer ', '')).toBe(false);
  });
});

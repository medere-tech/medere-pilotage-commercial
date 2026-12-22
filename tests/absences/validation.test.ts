import { describe, expect, it } from 'vitest';

import { validerAbsence } from '@/lib/absences/validation';

import { figerDate } from '../aide/horloge';

figerDate();

/*
 * Lot 8 bis (C27) : validation serveur d'une absence, identique aux contraintes de la base
 * (absences_dates_check, absences_chevauchement, commercial éligible). Données inventées.
 */
const ELIGIBLES = ['recCOMMERCIALA01', 'recCOMMERCIALB01'];
const EXISTANTES = [{ id: 1, commercialRecordId: 'recCOMMERCIALA01', du: '2026-12-21', au: '2026-12-24' }];

describe('validerAbsence', () => {
  it('saisie valide : dates incluses, un seul jour accepté', () => {
    expect(validerAbsence({ commercial: 'recCOMMERCIALB01', du: '2026-12-21', au: '2026-12-21' }, ELIGIBLES, EXISTANTES)).toEqual({
      ok: true,
      valeurs: { commercial: 'recCOMMERCIALB01', du: '2026-12-21', au: '2026-12-21' },
    });
  });

  it('au avant du : refusée', () => {
    expect(validerAbsence({ commercial: 'recCOMMERCIALB01', du: '2026-12-22', au: '2026-12-21' }, ELIGIBLES, EXISTANTES)).toEqual({
      ok: false,
      erreurs: { au: 'La date de fin doit être le même jour ou après la date de début.' },
    });
  });

  it('chevauchement pour le même commercial, bornes incluses : refusée', () => {
    expect(validerAbsence({ commercial: 'recCOMMERCIALA01', du: '2026-12-24', au: '2026-12-28' }, ELIGIBLES, EXISTANTES)).toEqual({
      ok: false,
      erreurs: { du: 'Chevauche l’absence du lundi 21/12 au jeudi 24/12 de ce commercial.' },
    });
  });

  it('mêmes dates pour un autre commercial : acceptée', () => {
    expect(validerAbsence({ commercial: 'recCOMMERCIALB01', du: '2026-12-21', au: '2026-12-24' }, ELIGIBLES, EXISTANTES).ok).toBe(true);
  });

  it('modification : l’absence modifiée ne se chevauche pas elle-même', () => {
    expect(validerAbsence({ id: 1, commercial: 'recCOMMERCIALA01', du: '2026-12-22', au: '2026-12-26' }, ELIGIBLES, EXISTANTES).ok).toBe(true);
  });

  it('commercial hors liste (inactif, « Hors dashboard » ou inconnu) : refusée', () => {
    expect(validerAbsence({ commercial: 'recCOMMERCIALH01', du: '2026-12-21', au: '2026-12-21' }, ELIGIBLES, EXISTANTES)).toEqual({
      ok: false,
      erreurs: { commercial: 'Choisissez un commercial de la liste.' },
    });
  });

  it.each([
    ['vide', ''],
    ['format', '21/12/2026'],
    ['date impossible', '2026-02-30'],
  ])('date %s : refusée', (_cas, du) => {
    expect(validerAbsence({ commercial: 'recCOMMERCIALB01', du, au: '2026-12-21' }, ELIGIBLES, EXISTANTES)).toEqual({
      ok: false,
      erreurs: { du: 'Date attendue (jour, mois, année).' },
    });
  });
});

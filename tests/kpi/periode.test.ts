import { describe, expect, it } from 'vitest';

import { lirePeriode, type Historique } from '@/lib/kpi/periode';

/* Lot 8 ter, partie C : la période de la vue détaillée vient de l'adresse. Jours de Paris. */

const AUJOURDHUI = '2026-12-22'; // mardi
const HISTORIQUE: Historique = { debutVentes: '2026-02-01', debutAppels: '2026-06-20', dureeMaxJours: 366 };
const lire = (p: Record<string, string | string[] | undefined>, h: Historique | null = HISTORIQUE) => lirePeriode(p, AUJOURDHUI, h);

describe('périodes toutes prêtes', () => {
  it.each([
    [{}, 'mois', { periode: 'mois', jour: '2026-12-22', du: null }, '2026-12-22'],
    [{ periode: 'inconnue' }, 'mois', { periode: 'mois', jour: '2026-12-22', du: null }, '2026-12-22'],
    [{ periode: 'semaine' }, 'semaine', { periode: 'semaine', jour: '2026-12-22', du: null }, null],
    [{ periode: 'semaine_precedente' }, 'semaine_precedente', { periode: 'semaine', jour: '2026-12-15', du: null }, null],
    [{ periode: 'mois_precedent' }, 'mois_precedent', { periode: 'mois', jour: '2026-11-30', du: null }, '2026-11-30'],
    [{ periode: '90_jours' }, '90_jours', { periode: '90_jours', jour: '2026-12-22', du: null }, null],
  ])('%o', (parametres, cle, demande, mois) => {
    expect(lire(parametres)).toMatchObject({ ok: true, periode: { cle, demande, mois } });
  });

  it('mois précédent en janvier : décembre de l’année d’avant', () => {
    expect(lirePeriode({ periode: 'mois_precedent' }, '2027-01-05', HISTORIQUE)).toMatchObject({ ok: true, periode: { demande: { jour: '2026-12-31' } } });
  });
});

describe('période personnalisée', () => {
  const libre = (du?: string | string[], au?: string | string[], h: Historique | null = HISTORIQUE) => lire({ periode: 'personnalisee', du, au }, h);

  it('novembre 2026 : du et au transmis à la base ; mois entier, donc variable calculable', () => {
    expect(libre('2026-11-01', '2026-11-30')).toMatchObject({
      ok: true,
      periode: { cle: 'personnalisee', demande: { periode: 'personnalisee', jour: '2026-11-30', du: '2026-11-01' }, mois: '2026-11-30' },
    });
  });

  it.each([
    ['2026-12-01', '2026-12-22', '2026-12-22'], // mois en cours à date
    ['2026-12-01', '2026-12-21', null], // mois tronqué
    ['2026-11-02', '2026-11-30', null],
    ['2026-10-01', '2026-11-30', null],
  ])('%s au %s : mois %s', (du, au, mois) => {
    expect(libre(du, au)).toMatchObject({ ok: true, periode: { mois } });
  });

  it.each([
    ['2026-02-01', '2026-02-01'], // borne de début incluse, un seul jour
    ['2026-02-01', '2026-12-22'], // jusqu'à aujourd'hui inclus
  ])('bornes acceptées : %s au %s', (du, au) => {
    expect(libre(du, au)).toMatchObject({ ok: true });
  });

  it.each([
    [undefined, '2026-11-30', /deux dates/],
    ['2026-11-31', '2026-11-30', /deux dates/],
    [['2026-11-01', '2026-11-02'], '2026-11-30', /deux dates/],
    ['2026-11-30', '2026-11-29', /avant la date de fin/],
    ['2026-12-01', '2026-12-23', /plus tard qu’aujourd’hui/],
    ['2026-01-31', '2026-03-01', /dimanche 01\/02/],
  ])('refusée : %s au %s', (du, au, message) => {
    const r = libre(du, au);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toMatch(message);
  });

  it('durée maximale : 366 jours acceptés, 367 refusés', () => {
    const long: Historique = { ...HISTORIQUE, debutVentes: '2025-01-01' };
    expect(libre('2025-12-22', '2026-12-22', long)).toMatchObject({ ok: true });
    const r = libre('2025-12-21', '2026-12-22', long);
    expect(!r.ok && r.message).toMatch(/366 jours/);
  });

  it('historique illisible : période personnalisée refusée, jamais acceptée sans borne', () => {
    expect(libre('2026-11-01', '2026-11-30', null).ok).toBe(false);
    expect(libre('2026-11-01', '2026-11-30', { ...HISTORIQUE, debutVentes: null }).ok).toBe(false);
  });
});

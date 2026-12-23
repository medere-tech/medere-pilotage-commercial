import { describe, expect, it } from 'vitest';

import { accorder } from '@/lib/format/accords';
import { formaterHeure, formaterInstant, formaterJour } from '@/lib/format/affichage';
import { motifLisible } from '@/lib/format/motifs';

/* Lot 8 ter, partie B : accords réels, heures « 11 h 41 », dates « lundi 21/12 ». */

describe('accorder', () => {
  it.each([
    [0, '0 appel passé'],
    [1, '1 appel passé'],
    [2, '2 appels passés'],
    [25, '25 appels passés'],
  ])('%i → %s (singulier jusqu’à 1, comme en français)', (n, attendu) => {
    expect(accorder(n, 'appel passé', 'appels passés')).toBe(attendu);
  });
});

describe('formaterHeure', () => {
  it.each([
    ['11:41', '11\u00a0h\u00a041'],
    ['11:41:05', '11\u00a0h\u00a041'],
    ['09:10', '9\u00a0h\u00a010'],
    ['00:05:59', '0\u00a0h\u00a005'],
  ])('%s → %s (jamais de secondes)', (entree, attendu) => {
    expect(formaterHeure(entree)).toBe(attendu);
  });

  it.each(['11h41', '25:00', '11:60', ''])('refuse « %s »', (entree) => {
    expect(() => formaterHeure(entree)).toThrow(/illisible/);
  });
});

describe('formaterJour', () => {
  it('« lundi 21/12 » dans l’année courante, année écrite sinon', () => {
    expect(formaterJour('2026-12-21', '2026')).toBe('lundi 21/12');
    expect(formaterJour('2025-12-22', '2026')).toBe('lundi 22/12/2025');
  });
});

describe('formaterInstant : heure de Paris', () => {
  it.each([
    ['2026-12-22T08:10:00Z', 'mardi 22/12 à 9\u00a0h\u00a010'],
    ['2026-07-15T10:05:59Z', 'mercredi 15/07 à 12\u00a0h\u00a005'],
    ['2026-12-21T23:30:00Z', 'mardi 22/12 à 0\u00a0h\u00a030'],
    ['2025-12-31T23:30:00Z', 'jeudi 01/01 à 0\u00a0h\u00a030'],
    ['2025-12-31T22:30:00Z', 'mercredi 31/12/2025 à 23\u00a0h\u00a030'],
  ])('%s → %s', (utc, attendu) => {
    expect(formaterInstant(new Date(utc), '2026')).toBe(attendu);
  });

  it('ne dépend pas du fuseau de la machine', () => {
    const avant = process.env.TZ;
    try {
      process.env.TZ = 'Pacific/Honolulu';
      expect(formaterInstant(new Date('2026-12-08T14:05:00Z'), '2026')).toBe('mardi 08/12 à 15\u00a0h\u00a005');
    } finally {
      process.env.TZ = avant;
    }
  });
});

/*
 * Motifs inscrits en base par les lots précédents (journal des alertes et exécutions) :
 * jamais réécrits en base, remis en français courant à l'affichage seulement.
 */
describe('motifLisible', () => {
  it.each([
    ['non évaluée : 3 jour(s) retenu(s) sur 28 jours, minimum 5', 'non évaluée : 3 jours retenus sur 28 jours, minimum 5'],
    ['non évaluée : 1 jour(s) retenu(s) sur 28 jours, minimum 5', 'non évaluée : 1 jour retenu sur 28 jours, minimum 5'],
    ['absent ce jour-là (absence du 14/12/2026 au 18/12/2026)', 'absent ce jour-là (absence du lundi 14/12 au vendredi 18/12)'],
    [
      'bloquée : collecte Airtable en retard (dernière réussite : 17/12/2026 20:01 ; seuil : 2.00 h) : aucune alerte ni brief évalué',
      'bloquée : collecte Airtable en retard (dernière réussite : jeudi 17/12 à 20\u00a0h\u00a001 ; seuil : 2 h) : aucune alerte ni brief évalué',
    ],
    ['collecte Flunter en retard (dernière réussite : aucune ; seuil : 2.50 h)', 'collecte Flunter en retard (dernière réussite : aucune ; seuil : 2,5 h)'],
    [
      'baisse N-1 : N-1 non disponible (reference_non_couverte), aucune alerte',
      'baisse N-1 : N-1 non disponible (les données de la période de référence sont incomplètes), aucune alerte',
    ],
    ['aucun_jour_ecoule', 'aucun jour ouvré terminé dans la semaine'],
    ['semaine_absente_n1', 'cette semaine n’existe pas l’année précédente'],
    [
      'brief non produit : fenêtre dépassée (de 900 à 1200 exclu, heure de Paris)',
      'brief non produit : fenêtre dépassée (de 9\u00a0h\u00a000 à 12\u00a0h\u00a000 exclu, heure de Paris)',
    ],
    ['2 envoi(s) en échec, retenté(s) à l’exécution suivante', '2 envois en échec, retentés à l’exécution suivante'],
  ])('%s', (brut, attendu) => {
    expect(motifLisible(brut, '2026')).toBe(attendu);
  });
});

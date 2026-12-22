import { describe, expect, it } from 'vitest';

import { AIRTABLE } from '@/lib/airtable/ids';
import { creerConvertisseurs, montantEnTexte } from '@/lib/collecte/airtable/conversion';

import { schemaDepuisConfig } from '../aide/schema-airtable';

/*
 * Fixtures à la forme de l'API réelle (relevée le 08/12/2026) : champs indexés par
 * ID, un champ vide est ABSENT de l'objet, un select arrive sous le NOM de
 * l'option, une formule monétaire sous forme de nombre, un lien sous forme de
 * tableau d'identifiants d'enregistrement. Valeurs inventées.
 */
const C = AIRTABLE.tables.commerciaux.champs;
const T = AIRTABLE.tables.transactions.champs;
const D = AIRTABLE.tables.devis.champs;

const convertir = creerConvertisseurs(schemaDepuisConfig());

/** Heure de création native d'un enregistrement (`createdTime` de l'API : ISO, UTC, millisecondes). */
const CREE_LE = '2026-12-01T09:00:00.000Z';

describe('montantEnTexte : montant Airtable → texte au centime, sans flottant', () => {
  it.each([
    [123.45, '123.45'],
    [-123.4, '-123.40'],
    [0, '0.00'],
    [0.1 + 0.2, '0.30'],
    [2345.6, '2345.60'],
    [-0.05, '-0.05'],
  ])('%d → %s', (valeur, attendu) => {
    expect(montantEnTexte(valeur, 'recX')).toBe(attendu);
  });

  it('rend null pour une cellule vide', () => {
    expect(montantEnTexte(undefined, 'recX')).toBeNull();
  });

  it('refuse un montant hors centime, avec l’identifiant de l’enregistrement', () => {
    expect(() => montantEnTexte(10.005, 'recFACTICE000009')).toThrow(/enregistrement recFACTICE000009 : montant 10.005 hors centime/);
  });

  it('refuse une valeur non numérique (erreur de formule)', () => {
    expect(() => montantEnTexte({ error: '#ERROR!' }, 'recFACTICE000009')).toThrow(/enregistrement recFACTICE000009 : montant illisible/);
  });
});

describe('conversion d’un commercial', () => {
  it('convertit statut et périmètre en codes, d’après l’ID d’option', () => {
    const { ligne, anomalie } = convertir.commercial({
      id: 'recCOMMERCIALA01',
      creeLe: CREE_LE,
      champs: {
        [C.hubspotId.id]: '1000001',
        [C.hubspotName.id]: 'Commercial A',
        [C.email.id]: 'commercial.a.adresse-factice',
        [C.statut.id]: 'Actif',
        [C.perimetre.id]: 'Équipe - CA seulement',
      },
    });
    expect(ligne).toEqual({
      record_id: 'recCOMMERCIALA01',
      hubspot_id: '1000001',
      hubspot_name: 'Commercial A',
      email: 'commercial.a.adresse-factice',
      statut: 'actif',
      perimetre: 'equipe_ca_seulement',
    });
    expect(anomalie).toBeNull();
  });

  it('garde l’email tel qu’Airtable le rend (rapprochement des appels Flunter, lu à l’exécution) ; vide → null', () => {
    const { ligne } = convertir.commercial({ id: 'recX', creeLe: CREE_LE, champs: { [C.statut.id]: 'Actif' } });
    expect(ligne.email).toBeNull();
  });

  it.each([
    ['Équipe', 'equipe'],
    ['Freelance', 'freelance'],
    ['Hors dashboard', 'hors_dashboard'],
  ])('périmètre « %s » → %s', (nom, code) => {
    const { ligne } = convertir.commercial({ id: 'recX', creeLe: CREE_LE, champs: { [C.statut.id]: 'Actif', [C.perimetre.id]: nom } });
    expect(ligne.perimetre).toBe(code);
  });

  it('périmètre vide : null et anomalie « vide » (fail-closed, signalé)', () => {
    const { ligne, anomalie } = convertir.commercial({ id: 'recX', creeLe: CREE_LE, champs: { [C.statut.id]: 'Actif' } });
    expect(ligne.perimetre).toBeNull();
    expect(anomalie).toBe('perimetre_vide');
  });

  it('périmètre d’une option inconnue du schéma : null et anomalie « inconnu »', () => {
    const { ligne, anomalie } = convertir.commercial({ id: 'recX', creeLe: CREE_LE, champs: { [C.statut.id]: 'Actif', [C.perimetre.id]: 'Stagiaire' } });
    expect(ligne.perimetre).toBeNull();
    expect(anomalie).toBe('perimetre_inconnu');
  });

  it('suit un renommage d’option dans Airtable : même code, aucun nom écrit dans le code', () => {
    const renomme = creerConvertisseurs(
      schemaDepuisConfig({ [C.perimetre.options.freelance.id]: 'Indépendant', [C.statut.options.actif.id]: 'En poste' }),
    );
    const { ligne } = renomme.commercial({ id: 'recX', creeLe: CREE_LE, champs: { [C.statut.id]: 'En poste', [C.perimetre.id]: 'Indépendant' } });
    expect(ligne).toMatchObject({ statut: 'actif', perimetre: 'freelance' });
  });

  it('statut « Plus actif » → plus_actif, sans anomalie de périmètre (les inactifs sont vides)', () => {
    const { ligne, anomalie } = convertir.commercial({ id: 'recX', creeLe: CREE_LE, champs: { [C.statut.id]: 'Plus actif' } });
    expect(ligne.statut).toBe('plus_actif');
    expect(anomalie).toBeNull();
  });
});

describe('conversion d’une transaction', () => {
  it('garde date CA, montant au centime, type en code, deal_closer tel quel et dernière modification', () => {
    const { ligne, anomalies } = convertir.transaction({
      id: 'recTX0000000001',
      creeLe: CREE_LE,
      champs: {
        [T.dateCa.id]: '2026-11-23',
        [T.montantFinal.id]: -123.4,
        [T.type.id]: 'Désinscription',
        [T.dealCloser.id]: '  COMMERCIAL a ',
        [T.derniereModification.id]: '2026-12-07T07:27:00.000Z',
      },
    });
    expect(ligne).toEqual({
      record_id: 'recTX0000000001',
      date_ca: '2026-11-23',
      montant_final: '-123.40',
      type: 'desinscription',
      deal_closer: '  COMMERCIAL a ',
      modifie_le: '2026-12-07T07:27:00.000Z',
      cree_le: CREE_LE,
      // Lot 6 : format, spécialité, liens d'origine (non lus ici : liens non vérifiés).
      format: null,
      specialite: null,
      inscription_record_id: null,
      desinscription_record_id: null,
    });
    expect(anomalies).toEqual([]);
  });

  it('cree_le vient de l’heure de création native (createdTime, UTC), jamais de la formule « Created_at » au format JJ/MM/AAAA', () => {
    // Défaut du lot 2 : cree_le vide sur toutes les lignes. La formule « 10/12/2026 14:05:15 »
    // (heure de Paris) serait lue le 12 octobre par Date.parse. Valeurs inventées.
    const { ligne } = convertir.transaction({
      id: 'recTX0000000005',
      creeLe: '2026-12-10T13:05:15.000Z',
      champs: { [T.createdAt.id]: '10/12/2026 14:05:15', [T.dateCa.id]: '2026-12-10', [T.montantFinal.id]: 10 },
    });
    expect(ligne.cree_le).toBe('2026-12-10T13:05:15.000Z');
    const instant = new Date(ligne.cree_le!);
    expect([instant.getUTCFullYear(), instant.getUTCMonth() + 1, instant.getUTCDate()]).toEqual([2026, 12, 10]);
  });

  it.each([
    ['2026-01-02T08:00:00.000Z', '02/01/2026 09:00:00', [2026, 1, 2]],
    ['2026-02-01T08:00:00.000Z', '01/02/2026 09:00:00', [2026, 2, 1]],
    ['2026-11-12T08:00:00.000Z', '12/11/2026 09:00:00', [2026, 11, 12]],
  ])('aucune inversion jour/mois : createdTime %s (formule %s) → %j', (creeLe, formule, attendu) => {
    const { ligne } = convertir.transaction({ id: 'recTX0000000006', creeLe, champs: { [T.createdAt.id]: formule } });
    const instant = new Date(ligne.cree_le!);
    expect([instant.getUTCFullYear(), instant.getUTCMonth() + 1, instant.getUTCDate()]).toEqual(attendu);
  });

  it('refuse une heure de création native absente ou mal formée, avec l’identifiant', () => {
    expect(() => convertir.transaction({ id: 'recTX0000000007', creeLe: '10/12/2026 14:05:15', champs: {} })).toThrow(
      /enregistrement recTX0000000007 : heure de création « 10\/12\/2026 14:05:15 » invalide/,
    );
  });

  it('une ligne vide (A5 : sans type, date ni montant) est gardée et signalée', () => {
    const { ligne, anomalies } = convertir.transaction({ id: 'recTX0000000002', creeLe: CREE_LE, champs: {} });
    expect(ligne).toEqual({
      record_id: 'recTX0000000002', date_ca: null, montant_final: null, type: null, deal_closer: null, modifie_le: null, cree_le: CREE_LE,
      format: null, specialite: null, inscription_record_id: null, desinscription_record_id: null,
    });
    expect(anomalies).toEqual(['date_ca_absente', 'montant_absent']);
  });

  it('un deal_closer en erreur de formule devient « illisible » : ni en attente ni rattaché', () => {
    const { ligne, anomalies } = convertir.transaction({
      id: 'recTX0000000003',
      creeLe: CREE_LE,
      champs: { [T.dateCa.id]: '2026-11-23', [T.montantFinal.id]: 10, [T.dealCloser.id]: { error: '#ERROR!' } },
    });
    expect(ligne.deal_closer).toBe('#ILLISIBLE');
    expect(anomalies).toEqual(['deal_closer_illisible']);
  });

  it('refuse une date CA mal formée, avec l’identifiant', () => {
    expect(() => convertir.transaction({ id: 'recTX0000000004', creeLe: CREE_LE, champs: { [T.dateCa.id]: '23/11/2026' } })).toThrow(
      /enregistrement recTX0000000004 : date « 23\/11\/2026 » invalide/,
    );
  });
});

describe('conversion d’un devis', () => {
  it('garde statut en code, création, signature, montant et premier commercial lié', () => {
    const ligne = convertir.devis({
      id: 'recDEVIS00000001',
      creeLe: CREE_LE,
      champs: {
        [D.statut.id]: 'Signé',
        [D.createdAt.id]: '2026-11-20T09:15:00.000Z',
        [D.dateSignature.id]: '2026-11-24',
        [D.montantFinal.id]: 456.5,
        [D.commercial.id]: ['recCOMMERCIALA01'],
      },
    });
    expect(ligne).toEqual({
      record_id: 'recDEVIS00000001',
      statut: 'signe',
      cree_le: '2026-11-20T09:15:00.000Z',
      date_signature: '2026-11-24',
      montant_final: '456.50',
      commercial_record_id: 'recCOMMERCIALA01',
    });
  });

  it('un devis sans statut ni commercial garde des valeurs nulles', () => {
    expect(convertir.devis({ id: 'recDEVIS00000002', creeLe: CREE_LE, champs: { [D.createdAt.id]: '2026-11-20T09:15:00.000Z' } })).toEqual({
      record_id: 'recDEVIS00000002',
      statut: null,
      cree_le: '2026-11-20T09:15:00.000Z',
      date_signature: null,
      montant_final: null,
      commercial_record_id: null,
    });
  });
});

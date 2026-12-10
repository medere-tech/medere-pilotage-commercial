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

describe('montantEnTexte : montant Airtable → texte au centime, sans flottant', () => {
  it.each([
    [123.45, '123.45'],
    [-246.4, '-246.40'],
    [0, '0.00'],
    [0.1 + 0.2, '0.30'],
    [6729.4, '6729.40'],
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
      champs: { [C.hubspotId.id]: '1000001', [C.hubspotName.id]: 'Commercial A', [C.statut.id]: 'Actif', [C.perimetre.id]: 'Équipe - CA seulement' },
    });
    expect(ligne).toEqual({ record_id: 'recCOMMERCIALA01', hubspot_id: '1000001', hubspot_name: 'Commercial A', statut: 'actif', perimetre: 'equipe_ca_seulement' });
    expect(anomalie).toBeNull();
  });

  it.each([
    ['Équipe', 'equipe'],
    ['Freelance', 'freelance'],
    ['Hors dashboard', 'hors_dashboard'],
  ])('périmètre « %s » → %s', (nom, code) => {
    const { ligne } = convertir.commercial({ id: 'recX', champs: { [C.statut.id]: 'Actif', [C.perimetre.id]: nom } });
    expect(ligne.perimetre).toBe(code);
  });

  it('périmètre vide : null et anomalie « vide » (fail-closed, signalé)', () => {
    const { ligne, anomalie } = convertir.commercial({ id: 'recX', champs: { [C.statut.id]: 'Actif' } });
    expect(ligne.perimetre).toBeNull();
    expect(anomalie).toBe('perimetre_vide');
  });

  it('périmètre d’une option inconnue du schéma : null et anomalie « inconnu »', () => {
    const { ligne, anomalie } = convertir.commercial({ id: 'recX', champs: { [C.statut.id]: 'Actif', [C.perimetre.id]: 'Stagiaire' } });
    expect(ligne.perimetre).toBeNull();
    expect(anomalie).toBe('perimetre_inconnu');
  });

  it('suit un renommage d’option dans Airtable : même code, aucun nom écrit dans le code', () => {
    const renomme = creerConvertisseurs(
      schemaDepuisConfig({ [C.perimetre.options.freelance.id]: 'Indépendant', [C.statut.options.actif.id]: 'En poste' }),
    );
    const { ligne } = renomme.commercial({ id: 'recX', champs: { [C.statut.id]: 'En poste', [C.perimetre.id]: 'Indépendant' } });
    expect(ligne).toMatchObject({ statut: 'actif', perimetre: 'freelance' });
  });

  it('statut « Plus actif » → plus_actif, sans anomalie de périmètre (les inactifs sont vides)', () => {
    const { ligne, anomalie } = convertir.commercial({ id: 'recX', champs: { [C.statut.id]: 'Plus actif' } });
    expect(ligne.statut).toBe('plus_actif');
    expect(anomalie).toBeNull();
  });
});

describe('conversion d’une transaction', () => {
  it('garde date CA, montant au centime, type en code, deal_closer tel quel et dernière modification', () => {
    const { ligne, anomalies } = convertir.transaction({
      id: 'recTX0000000001',
      champs: {
        [T.dateCa.id]: '2026-11-23',
        [T.montantFinal.id]: -246.4,
        [T.type.id]: 'Désinscription',
        [T.dealCloser.id]: '  COMMERCIAL a ',
        [T.derniereModification.id]: '2026-12-07T07:27:00.000Z',
      },
    });
    expect(ligne).toEqual({
      record_id: 'recTX0000000001',
      date_ca: '2026-11-23',
      montant_final: '-246.40',
      type: 'desinscription',
      deal_closer: '  COMMERCIAL a ',
      modifie_le: '2026-12-07T07:27:00.000Z',
    });
    expect(anomalies).toEqual([]);
  });

  it('une ligne vide (A5 : sans type, date ni montant) est gardée et signalée', () => {
    const { ligne, anomalies } = convertir.transaction({ id: 'recTX0000000002', champs: {} });
    expect(ligne).toEqual({ record_id: 'recTX0000000002', date_ca: null, montant_final: null, type: null, deal_closer: null, modifie_le: null });
    expect(anomalies).toEqual(['date_ca_absente', 'montant_absent']);
  });

  it('un deal_closer en erreur de formule devient « illisible » : ni en attente ni rattaché', () => {
    const { ligne, anomalies } = convertir.transaction({
      id: 'recTX0000000003',
      champs: { [T.dateCa.id]: '2026-11-23', [T.montantFinal.id]: 10, [T.dealCloser.id]: { error: '#ERROR!' } },
    });
    expect(ligne.deal_closer).toBe('#ILLISIBLE');
    expect(anomalies).toEqual(['deal_closer_illisible']);
  });

  it('refuse une date CA mal formée, avec l’identifiant', () => {
    expect(() => convertir.transaction({ id: 'recTX0000000004', champs: { [T.dateCa.id]: '23/11/2026' } })).toThrow(
      /enregistrement recTX0000000004 : date « 23\/11\/2026 » invalide/,
    );
  });
});

describe('conversion d’un devis', () => {
  it('garde statut en code, création, signature, montant et premier commercial lié', () => {
    const ligne = convertir.devis({
      id: 'recDEVIS00000001',
      champs: {
        [D.statut.id]: 'Signé',
        [D.createdAt.id]: '2026-11-20T09:15:00.000Z',
        [D.dateSignature.id]: '2026-11-24',
        [D.montantFinal.id]: 765.5,
        [D.commercial.id]: ['recCOMMERCIALA01'],
      },
    });
    expect(ligne).toEqual({
      record_id: 'recDEVIS00000001',
      statut: 'signe',
      cree_le: '2026-11-20T09:15:00.000Z',
      date_signature: '2026-11-24',
      montant_final: '765.50',
      commercial_record_id: 'recCOMMERCIALA01',
    });
  });

  it('un devis sans statut ni commercial garde des valeurs nulles', () => {
    expect(convertir.devis({ id: 'recDEVIS00000002', champs: { [D.createdAt.id]: '2026-11-20T09:15:00.000Z' } })).toEqual({
      record_id: 'recDEVIS00000002',
      statut: null,
      cree_le: '2026-11-20T09:15:00.000Z',
      date_signature: null,
      montant_final: null,
      commercial_record_id: null,
    });
  });
});

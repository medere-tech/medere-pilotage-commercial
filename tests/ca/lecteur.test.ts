import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerLecteurTableauDeBord, jourDemande } from '@/lib/ca/lecteur';

import { creerBaseMigree } from '../aide/base-test';
import { insererCommerciaux, insererTransactions, tx, viderDonneesCa } from '../aide/donnees-ca';
import { rpcPglite } from '../aide/rpc-pglite';

/*
 * Le lecteur des écrans appelle les fonctions SQL et met leurs lignes en forme,
 * sans rien calculer. Transport : PGlite sérialisé comme PostgREST.
 */
let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

beforeEach(async () => {
  await viderDonneesCa(base);
  await base.exec('delete from collect_runs');
  await insererCommerciaux(base);
});

function lecteur() {
  return creerLecteurTableauDeBord((fonction, args) => rpcPglite(base, fonction, args));
}

describe('jourDemande : paramètre « jour » de l’adresse', () => {
  it.each([
    ['2026-11-23', '2026-11-23'],
    [undefined, null],
    ['', null],
    ['23/11/2026', null],
    ['2026-02-30', null],
    [['2026-11-23', '2026-11-24'], null],
  ])('%j → %j', (entree, attendu) => {
    expect(jourDemande(entree)).toBe(attendu);
  });
});

describe('lecteur du tableau de bord', () => {
  it('écran quotidien : lignes de la fonction ca_jour, montants en texte au centime', async () => {
    await insererTransactions(base, [tx('2026-11-23', '100.50', 'Commercial A'), tx('2026-11-23', '9.50', 'Direct DPC')]);
    const ecran = await lecteur().caJour('2026-11-23');
    expect(ecran.jour).toBe('2026-11-23');
    expect(ecran.lignes.find((l) => l.commercialRecordId === 'recCOMMERCIALA01')).toEqual({
      bloc: 'equipe',
      ligne: 'commercial',
      commercialRecordId: 'recCOMMERCIALA01',
      nom: 'Commercial A',
      perimetre: 'equipe',
      ca: '100.50',
      caWeekEnd: '0.00',
      nbTransactions: 1,
    });
    expect(ecran.lignes.find((l) => l.bloc === 'non_attribue')?.ca).toBe('9.50');
    expect(ecran.lignes.find((l) => l.bloc === 'total')?.ca).toBe('110.00');
  });

  it('écran quotidien sans jour : le jour de Paris rendu par la base', async () => {
    const ecran = await lecteur().caJour(null);
    expect(ecran.jour).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('vue semaine : lignes, bornes et synthèse (objectif, reste à faire, projection)', async () => {
    await insererTransactions(base, [tx('2026-11-23', '2000.00', 'Commercial A'), tx('2026-11-28', '600.00', 'Commercial B')]);
    const vue = await lecteur().caSemaine('2026-11-25');
    expect(vue.lundi).toBe('2026-11-23');
    expect(vue.dimanche).toBe('2026-11-29');
    expect(vue.lignes.find((l) => l.commercialRecordId === 'recCOMMERCIALB01')?.caWeekEnd).toBe('600.00');
    // Le 25/11 est « aujourd'hui » pour la base de test seulement si on le lui dit : ici, la vraie date du jour (semaine passée).
    expect(vue.synthese).toEqual({
      aujourdhui: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      caEquipe: '2600.00',
      objectif: '13000.00',
      resteAFaire: '10400.00',
      joursOuvresSemaine: 5,
      joursOuvresTermines: 5,
      joursOuvresRestants: 0,
      caJoursTermines: '2600.00',
      rythme: '400.00',
      projection: '2600.00',
    });
  });

  it('état des collectes : une ligne par source, heure de Paris et retard', async () => {
    await base.exec(`insert into collect_runs (source, status, started_at, finished_at, row_count) values ('airtable', 'succes', '2026-12-07T23:30:00Z', '2026-12-07T23:31:00Z', 1)`);
    const etat = await lecteur().etatCollectes();
    expect(etat.map((e) => [e.source, e.libelle, e.derniereReussite, e.enRetard])).toEqual([
      ['airtable', 'Airtable', '08/12/2026 00:31', true],
      ['aircall', 'Aircall', null, true],
      ['hubspot', 'HubSpot (appels Flunter)', null, true],
    ]);
  });

  it('anomalies : actif au périmètre vide, avec un libellé lisible', async () => {
    expect(await lecteur().anomalies()).toEqual([{ nom: 'Sans Perimetre V', motif: 'Périmètre dashboard vide ou inconnu' }]);
  });

  it('propage une erreur de la base avec le nom de la fonction', async () => {
    const enPanne = creerLecteurTableauDeBord(async () => {
      throw new Error('connexion refusée');
    });
    await expect(enPanne.caJour('2026-11-23')).rejects.toThrow('ca_jour : connexion refusée');
  });
});

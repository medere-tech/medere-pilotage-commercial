import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerLecteurTableauDeBord, jourDemande } from '@/lib/ca/lecteur';

import { creerBaseMigree } from '../aide/base-test';
import { appelFlunter, devisFactice, insererCommerciauxAppels, utilisateurFlunter, viderAppels } from '../aide/donnees-appels';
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

  it('état des collectes : une ligne par source, heure de Paris, retard, « non configurée » et avertissement', async () => {
    await base.exec(`
      insert into collect_runs (source, status, started_at, finished_at, row_count, avertissement)
        values ('airtable', 'succes', '2026-12-07T23:30:00Z', '2026-12-07T23:31:00Z', 1, null),
               ('flunter', 'succes', '2026-12-07T23:30:00Z', '2026-12-07T23:31:00Z', 5, 'flunter : 1 utilisateur sans correspondance');
      insert into collect_runs (source, status, started_at, finished_at, error_message)
        values ('aircall', 'non_configuree', '2026-12-07T23:30:00Z', '2026-12-07T23:30:01Z', 'collecte aircall : non configurée (Q12)');`);
    const etat = await lecteur().etatCollectes();
    expect(etat.map((e) => [e.source, e.libelle, e.derniereReussite, e.enRetard, e.nonConfiguree, e.avertissement])).toEqual([
      ['airtable', 'Airtable', '08/12/2026 00:31', true, false, null],
      ['aircall', 'Aircall', null, true, true, null],
      ['flunter', 'Flunter', '08/12/2026 00:31', true, false, 'flunter : 1 utilisateur sans correspondance'],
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

describe('lecteur de l’activité téléphonique (lot 3)', () => {
  beforeEach(async () => {
    await viderAppels(base);
    await insererCommerciauxAppels(base);
  });

  it('activité du jour : lignes d’activite_jour, seuil affiché, taux en texte à une décimale, aucun calcul', async () => {
    await utilisateurFlunter(base, 'flu-user-a', 'commercial.a.adresse-factice');
    await appelFlunter(base, { utilisateur: 'flu-user-a', debut: '2026-12-10T08:00:00Z', duree: 45, numero: '+33600000001' });
    await appelFlunter(base, { utilisateur: 'flu-user-a', debut: '2026-12-10T08:10:00Z', duree: 10, numero: '+33600000002' });
    const activite = await lecteur().activiteJour('2026-12-10');
    expect(activite.jour).toBe('2026-12-10');
    expect(activite.seuilDecrocheSecondes).toBe('30');
    expect(activite.lignes.find((l) => l.commercialRecordId === 'recCOMMERCIALA01')).toEqual({
      bloc: 'equipe',
      ligne: 'commercial',
      commercialRecordId: 'recCOMMERCIALA01',
      nom: 'Commercial A',
      heurePremierAppel: '09:00',
      heureDernierAppel: '09:10',
      nbAppels: 2,
      dureeTotaleSecondes: 55,
      nbDecroches: 1,
      tauxDecrochePct: '50.0',
      contactsUniques: 1,
      plusLongTrouSecondes: 555,
    });
    expect(activite.lignes.find((l) => l.bloc === 'equipe' && l.ligne === 'total')).toMatchObject({ nbAppels: 2, plusLongTrouSecondes: null });
    expect(activite.lignes.find((l) => l.commercialRecordId === 'recCOMMERCIALB01')).toMatchObject({ nbAppels: 0, tauxDecrochePct: null, heurePremierAppel: null });
  });

  it('devis du jour : lignes de devis_jour, montants en texte au centime', async () => {
    await devisFactice(base, { commercial: 'recCOMMERCIALA01', creeLe: '2026-12-10T09:00:00Z', montant: '765.50', statut: 'envoye' });
    const devis = await lecteur().devisJour('2026-12-10');
    expect(devis.lignes.find((l) => l.commercialRecordId === 'recCOMMERCIALA01')).toEqual({
      bloc: 'equipe',
      ligne: 'commercial',
      commercialRecordId: 'recCOMMERCIALA01',
      nom: 'Commercial A',
      devisEnvoyes: 1,
      montantEnvoyes: '765.50',
      devisSignes: 0,
      montantSignes: '0.00',
    });
  });

  it('anomalies d’appels : source, clé technique de rattachement et nombre d’appels, jamais un nom ni un email', async () => {
    await utilisateurFlunter(base, 'flu-user-x', 'inconnu.adresse-factice');
    await appelFlunter(base, { utilisateur: 'flu-user-x', debut: '2026-12-10T08:00:00Z', duree: 5 });
    await appelFlunter(base, { utilisateur: 'flu-user-x', debut: '2026-10-01T08:00:00Z', duree: 5 }); // hors des 30 jours
    const anomalies = await lecteur().anomaliesAppels(new Date('2026-12-10T12:00:00Z'));
    expect(anomalies).toEqual([{ source: 'flunter', cleRattachement: 'flu-user-x', nbAppels: 1 }]);
    expect(JSON.stringify(anomalies)).not.toMatch(/adresse-factice/i);
  });
});

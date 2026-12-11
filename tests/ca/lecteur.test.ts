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
      projectionDisponibleLe: '2026-11-24',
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

describe('lecteur des comparaisons, de la vue mois, de l’historique et des moyennes (lot 4)', () => {
  beforeEach(async () => {
    await base.query(`update airtable_transactions set cree_le = '2025-12-10T17:23:46Z' where cree_le is null`);
  });

  async function transactionsCouvertes(liste: Parameters<typeof insererTransactions>[1]) {
    await insererTransactions(base, liste);
    await base.query(`update airtable_transactions set cree_le = '2025-12-10T17:23:46Z' where cree_le is null`);
  }

  it('comparaison : en-tête et lignes de comparaison_ca, montants et pourcentage en texte, aucun calcul', async () => {
    await transactionsCouvertes([tx('2026-11-16', '80.00', 'Commercial A'), tx('2026-11-23', '100.00', 'Commercial A')]);
    const c = await lecteur().comparaison('semaine_precedente', '2026-11-24', '2026-12-11');
    expect(c).toMatchObject({
      reference: 'semaine_precedente',
      debut: '2026-11-23',
      fin: '2026-11-29',
      refDebut: '2026-11-16',
      refFin: '2026-11-22',
      k: 5,
      kReference: 5,
      dernierJour: '2026-11-27',
      refDernierJour: '2026-11-20',
      disponible: true,
      motif: null,
      // Données depuis le 10/12/2025, réglage Q21 au 01/02/2026 : la plus tardive.
      couverture: '2026-02-01',
    });
    expect(c.lignes.find((l) => l.commercialRecordId === 'recCOMMERCIALA01')).toEqual({
      bloc: 'equipe',
      ligne: 'commercial',
      commercialRecordId: 'recCOMMERCIALA01',
      nom: 'Commercial A',
      ca: '100.00',
      caReference: '80.00',
      ecart: '20.00',
      ecartPct: '25.0',
    });
  });

  it('comparaison indisponible : motif rendu, référence et écarts null ; « aujourd’hui » transmis à la base (horloge simulée)', async () => {
    const c = await lecteur().comparaison('semaine_n1', '2026-12-31', '2026-12-31');
    expect(c).toMatchObject({ disponible: false, motif: 'semaine_absente_n1', refDebut: null });
    expect(c.lignes.find((l) => l.bloc === 'equipe' && l.ligne === 'total')).toMatchObject({ caReference: null, ecart: null, ecartPct: null });
  });

  it('vue mois : lignes avec ventes, panier et objectif (null), synthèse C12, CA par jour', async () => {
    await transactionsCouvertes([tx('2026-05-04', '100.00', 'Commercial A'), tx('2026-05-04', '50.00', 'Commercial A', 'devis')]);
    const vue = await lecteur().caMois('2026-05-12', '2026-05-12');
    expect(vue.debut).toBe('2026-05-01');
    expect(vue.fin).toBe('2026-05-31');
    expect(vue.lignes.find((l) => l.commercialRecordId === 'recCOMMERCIALA01')).toMatchObject({
      ca: '150.00',
      nbVentes: 2,
      panierMoyen: '75.00',
      objectif: null,
    });
    expect(vue.lignes.find((l) => l.commercialRecordId === 'recCOMMERCIALB01')).toMatchObject({ nbVentes: 0, panierMoyen: null });
    expect(vue.synthese).toMatchObject({ caEquipe: '150.00', joursOuvresPeriode: 17, projectionDisponibleLe: '2026-05-05' });
    expect(vue.jours).toHaveLength(31);
    expect(vue.jours[0]).toEqual({ jour: '2026-05-01', ouvre: false, ferie: 'Fête du travail', weekEnd: false, termine: true, caEquipe: '0.00' });
  });

  it('historique : 52 semaines, valeur absente (null) quand la semaine N-1 n’est pas couverte', async () => {
    await transactionsCouvertes([tx('2026-11-23', '10.00', 'Commercial A')]);
    const h = await lecteur().historique('2026-12-11');
    const equipe = h.filter((s) => s.bloc === 'equipe' && s.ligne === 'total');
    expect(equipe).toHaveLength(52);
    expect(equipe.filter((s) => s.enCours)).toHaveLength(1);
    expect(equipe[0]).toMatchObject({ caN1: null, n1Disponible: false, couverture: '2026-02-01' });
  });

  it('moyennes d’activité : lignes de moyennes_activite_semaine, appels par jour en texte à une décimale', async () => {
    await viderAppels(base);
    await insererCommerciauxAppels(base);
    await utilisateurFlunter(base, 'flu-user-a', 'commercial.a.adresse-factice');
    await appelFlunter(base, { utilisateur: 'flu-user-a', debut: '2026-11-23T08:30:00Z', duree: 45, numero: '+33600000001' });
    const m = await lecteur().moyennesActivite('2026-11-23', '2026-11-28');
    expect(m).toMatchObject({ lundi: '2026-11-23', dimanche: '2026-11-29', joursOuvresTermines: 5 });
    expect(m.lignes.find((l) => l.commercialRecordId === 'recCOMMERCIALA01')).toEqual({
      bloc: 'equipe',
      commercialRecordId: 'recCOMMERCIALA01',
      nom: 'Commercial A',
      appelsParJour: '0.2',
      dureeParJourSecondes: 9,
      heureMoyennePremierAppel: '09:30',
      joursAvecAppel: 1,
      appelsHorsJoursOuvres: 0,
      dureeHorsJoursOuvresSecondes: 0,
    });
  });
});

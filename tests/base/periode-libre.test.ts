import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';
import { appelAircall, appelFlunter, insererCommerciauxAppels, utilisateurAircall, utilisateurFlunter } from '../aide/donnees-appels';
import { reglerRegleReinscription } from '../aide/donnees-devis-clients';
import { client, inscription, regleLiensClients, transaction, viderKpi } from '../aide/donnees-kpi';

/*
 * Lot 8 ter, partie C : période libre (du, au) des KPI détaillés. Novembre 2026 choisi par
 * dates donne exactement le mois de novembre ; C22 compte toutes les ventes, C26 les jours mûrs seulement ;
 * une période que l'indicateur ne sait pas traiter rend un motif, jamais un chiffre.
 * Horloge simulée, données inventées.
 */

let base: PGlite;
const A = 'recCOMMERCIALA01';
type Ligne = Record<string, unknown>;

beforeAll(async () => {
  base = await creerBaseMigree();
});
afterAll(async () => {
  await base.close();
});
beforeEach(async () => {
  await viderKpi(base);
  await base.exec(`update reglages set valeur = 120 where cle = 'delai_maturite_desinscriptions_jours'; update reglages set valeur = 20260201 where cle = 'debut_couverture_n1';`);
  await insererCommerciauxAppels(base);
  await utilisateurFlunter(base, 'fl-a', 'commercial.a.adresse-factice');
  await utilisateurAircall(base, '501', 'commercial.a.adresse-factice');
  await reglerRegleReinscription(base, 'ok');
  await regleLiensClients(base, 'ok');
});

const lignes = async (sql: string, args: unknown[]) => (await base.query<Ligne>(sql, args)).rows;
const sansPeriode = (l: Ligne[]) => l.map((x) => ({ ...x, periode: null }));
const deA = (l: Ligne[]) => l.find((x) => x.commercial_record_id === A);

describe('bornes_periode', () => {
  it('personnalisee : du et au tels quels ; du absent ou après au : refusé', async () => {
    expect(await lignes(`select debut::text, fin::text from bornes_periode('personnalisee', '2026-11-30', '2026-11-01')`, [])).toEqual([{ debut: '2026-11-01', fin: '2026-11-30' }]);
    await expect(lignes(`select * from bornes_periode('personnalisee', '2026-11-30')`, [])).rejects.toThrow(/date de début/);
    await expect(lignes(`select * from bornes_periode('personnalisee', '2026-11-30', '2026-12-01')`, [])).rejects.toThrow(/date de début/);
  });
});

describe('novembre par dates = novembre par mois', () => {
  it('désinscription, format, spécialité, type de client et conversion : mêmes lignes', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-10-01T09:00:00Z', conversation: 60, numero: 'h-0' });
    await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-10-01T09:00:00Z', duree: 60, numero: 'h-0' });
    for (const [jour, n] of [['2026-11-02', 'h-1'], ['2026-11-30', 'h-2'], ['2026-10-31', 'h-3'], ['2026-12-01', 'h-4']] as const) {
      await appelFlunter(base, { utilisateur: 'fl-a', debut: `${jour}T10:00:00Z`, duree: 60, numero: n });
    }
    await client(base, { id: 'recCLIENTPL0001', telephone: 'h-2', type: 'Nouveau' });
    await inscription(base, 'recINSPL000001', 'recCLIENTPL0001', '2026-12-01');
    await transaction(base, { date_ca: '2026-12-01', montant: '500.00', deal_closer: 'Commercial A', inscription: 'recINSPL000001' });
    await transaction(base, { date_ca: '2026-11-12', montant: '200.00', deal_closer: 'Commercial A', format: 'e_learning', specialite: 'Spécialité X' });
    await transaction(base, { date_ca: '2026-10-31', montant: '900.00', deal_closer: 'Commercial A', format: 'e_learning' });

    const T = '2026-12-22T10:00:00Z';
    const J = '2027-04-15';
    const paires: [string, unknown[], unknown[]][] = [
      ['select * from taux_desinscription($1, $2, $3, $4)', ['mois', '2026-11-15', J, null], ['personnalisee', '2026-11-30', J, '2026-11-01']],
      [`select * from ca_par_dimension('format', $1, $2, $3, $4)`, ['mois', '2026-11-15', '2026-12-22', null], ['personnalisee', '2026-11-30', '2026-12-22', '2026-11-01']],
      [`select * from ca_par_dimension('specialite', $1, $2, $3, $4)`, ['mois', '2026-11-15', '2026-12-22', null], ['personnalisee', '2026-11-30', '2026-12-22', '2026-11-01']],
      ['select * from clients_par_type($1, $2, $3, $4)', ['mois', '2026-11-15', '2026-12-22', null], ['personnalisee', '2026-11-30', '2026-12-22', '2026-11-01']],
      ['select * from conversion_appels($1, $2, $3, $4)', ['mois', '2026-11-15', T, null], ['personnalisee', '2026-11-30', T, '2026-11-01']],
    ];
    for (const [sql, mois, libre] of paires) {
      const attendu = await lignes(sql, mois);
      expect(attendu.length).toBeGreaterThan(0);
      expect(sansPeriode(await lignes(sql, libre))).toEqual(sansPeriode(attendu));
    }
    expect(deA(await lignes(paires[4]![0], paires[4]![2]))).toMatchObject({ disponible: true, nb_contacts: 2, nb_convertis: 1, jours_murs: 30 });
  });
});

describe('C22 : taux toujours calculé, la maturité ne sert qu’à la mention « Provisoire »', () => {
  const taux = (periode: string, jour: string, auj: string, du: string | null = null) =>
    lignes(
      `select debut::text, fin::text, mure, mure_le::text, jours_periode, jours_recents, delai_jours, ligne, commercial_record_id,
              montant_inscrit::text, montant_desinscrit::text, taux_montant_pct::text, nb_inscriptions from taux_desinscription($1, $2::date, $3::date, $4::date)`,
      [periode, jour, auj, du],
    );

  it('période récente : toutes les ventes comptées, et le nombre de jours de moins de 120 jours', async () => {
    await transaction(base, { date_ca: '2026-08-24', montant: '1000.00', deal_closer: 'Commercial A' });
    await transaction(base, { date_ca: '2026-08-24', montant: '-250.00', deal_closer: 'Commercial A', type: 'desinscription' });
    await transaction(base, { date_ca: '2026-08-25', montant: '4000.00', deal_closer: 'Commercial A' });
    // 22/12/2026 - 120 jours = 24/08/2026 : le 24 a 120 jours, le 25 en a 119. Août : 7 jours récents (25 au 31).
    const l = await taux('personnalisee', '2026-08-31', '2026-12-22', '2026-08-01');
    expect(l[0]).toMatchObject({ mure: false, jours_periode: 31, jours_recents: 7, delai_jours: 120 });
    expect(deA(l)).toMatchObject({ montant_inscrit: '5000.00', montant_desinscrit: '250.00', taux_montant_pct: '5.0', nb_inscriptions: 2 });
  });

  it('mois en cours : taux visible, tous les jours écoulés sont récents ; le réglage ne change que le nombre de jours, jamais le taux', async () => {
    await transaction(base, { date_ca: '2026-12-02', montant: '1000.00', deal_closer: 'Commercial A' });
    await transaction(base, { date_ca: '2026-12-02', montant: '-100.00', deal_closer: 'Commercial A', type: 'desinscription' });
    const attendu = { montant_inscrit: '1000.00', montant_desinscrit: '100.00', taux_montant_pct: '10.0', nb_inscriptions: 1 };
    const l = await taux('mois', '2026-12-22', '2026-12-22');
    expect(l[0]).toMatchObject({ mure: false, jours_periode: 22, jours_recents: 22 });
    expect(deA(l)).toMatchObject(attendu);
    await base.exec(`update reglages set valeur = 5 where cle = 'delai_maturite_desinscriptions_jours'`);
    const court = await taux('mois', '2026-12-22', '2026-12-22');
    expect(court[0]).toMatchObject({ jours_recents: 5, delai_jours: 5 });
    expect(deA(court)).toMatchObject(attendu);
  });

  it('dernier jour à 119 jours : un jour récent ; à 120 jours : aucun', async () => {
    expect((await taux('personnalisee', '2026-08-24', '2026-12-21', '2026-08-01'))[0]).toMatchObject({ jours_recents: 1, mure: false });
    expect((await taux('personnalisee', '2026-08-24', '2026-12-22', '2026-08-01'))[0]).toMatchObject({ jours_recents: 0, mure: true });
  });
});

describe('C26 sur une période libre', () => {
  const conversion = (periode: string, jour: string, maintenant: string, du: string | null = null) =>
    lignes(
      `select disponible, motif, debut::text, fin::text, jours_murs, dernier_jour_mur::text, ligne, commercial_record_id, nb_contacts, nb_convertis from conversion_appels($1, $2::date, $3::timestamptz, $4::date)`,
      [periode, jour, maintenant, du],
    );
  beforeEach(async () => {
    // Aircall connu depuis le 19/06 à 11 h 44, Flunter depuis le 11/06 : premier jour complet, le 20/06.
    await appelAircall(base, { utilisateur: '501', debut: '2026-06-19T09:44:00Z', conversation: 60, numero: 'h-0' });
    await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-06-11T09:00:00Z', duree: 60, numero: 'h-0' });
    await client(base, { id: 'recCLIENTPL0001', telephone: 'h-1' });
  });

  it('période qui commence avant le premier jour complet des appels : motif, aucun chiffre ; à partir de ce jour : disponible', async () => {
    const avant = await conversion('personnalisee', '2026-07-31', '2026-12-22T10:00:00Z', '2026-06-19');
    expect(avant).toHaveLength(1);
    expect(avant[0]).toMatchObject({ disponible: false, motif: expect.stringMatching(/depuis le 20\/06\/2026/), nb_contacts: 0 });
    expect((await conversion('personnalisee', '2026-07-31', '2026-12-22T10:00:00Z', '2026-06-20'))[0]).toMatchObject({ disponible: true });
    expect((await conversion('mois', '2026-03-15', '2026-12-22T10:00:00Z'))[0]).toMatchObject({ disponible: false });
  });

  it('une source sans aucun appel : motif', async () => {
    await base.exec('delete from aircall_calls');
    expect((await conversion('mois', '2026-11-15', '2026-12-22T10:00:00Z'))[0]).toMatchObject({ disponible: false, motif: expect.stringMatching(/aucun appel/) });
  });

  it('un seul jour : pas de taux au jour (C26) ; deux jours : disponible', async () => {
    expect((await conversion('personnalisee', '2026-11-10', '2026-12-22T10:00:00Z', '2026-11-10'))[0]).toMatchObject({ disponible: false, motif: expect.stringMatching(/un seul jour/) });
    expect((await conversion('personnalisee', '2026-11-11', '2026-12-22T10:00:00Z', '2026-11-10'))[0]).toMatchObject({ disponible: true });
  });

  it('90 derniers jours : calculés sur les jours mûrs seulement', async () => {
    expect((await conversion('90_jours', '2026-12-22', '2026-12-22T10:00:00Z'))[0]).toMatchObject({ disponible: true, debut: '2026-09-24', jours_murs: 88, dernier_jour_mur: '2026-12-20' });
  });
});

describe('type de client : connu pour 2026 seulement', () => {
  it('période hors de 2026 : motif ; dernière semaine de 2026 vue en 2026 : disponible, vue en 2027 : motif', async () => {
    const type = (jour: string, auj: string) => lignes(`select disponible, motif from clients_par_type('semaine', $1::date, $2::date)`, [jour, auj]);
    await transaction(base, { date_ca: '2026-12-29', montant: '10.00', deal_closer: 'Commercial A' });
    expect((await type('2026-12-29', '2026-12-30'))[0]).toMatchObject({ disponible: true });
    expect((await type('2026-12-29', '2027-01-05'))[0]).toMatchObject({ disponible: false, motif: expect.stringMatching(/2026/) });
    expect((await type('2027-02-02', '2027-02-05'))[0]).toMatchObject({ disponible: false });
  });
});

describe('historique_kpi', () => {
  it('ventes depuis la couverture du CA, appels depuis le premier jour complet des deux sources, 366 jours au plus', async () => {
    const h = () => lignes('select debut_ventes::text, debut_appels::text, duree_max_jours from historique_kpi()', []);
    expect(await h()).toEqual([{ debut_ventes: null, debut_appels: null, duree_max_jours: 366 }]);
    await transaction(base, { date_ca: '2026-03-01', montant: '10.00', deal_closer: 'Commercial A', cree_le: '2025-12-10T10:00:00Z' });
    await appelAircall(base, { utilisateur: '501', debut: '2026-06-19T09:44:00Z', numero: 'h-0' });
    await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-06-11T09:00:00Z', duree: 60, numero: 'h-0' });
    expect(await h()).toEqual([{ debut_ventes: '2026-02-01', debut_appels: '2026-06-20', duree_max_jours: 366 }]);
  });
});

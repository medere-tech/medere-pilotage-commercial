import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerLecteurKpi } from '@/lib/kpi/lecteur-kpi';

import { creerBaseMigree } from '../aide/base-test';
import { appelAircall, appelFlunter } from '../aide/donnees-appels';
import { insererCommerciaux } from '../aide/donnees-ca';
import { reglerRegleReinscription } from '../aide/donnees-devis-clients';
import { client, regleLiensClients, transaction, viderKpi } from '../aide/donnees-kpi';
import { rpcPglite } from '../aide/rpc-pglite';

/*
 * Le lecteur de la vue détaillée (lot 6) ne fait que mettre en forme ce que rendent les
 * fonctions SQL, sérialisées comme par PostgREST (json_agg). Aucun calcul. Données inventées.
 */

let base: PGlite;
const A = 'recCOMMERCIALA01';

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

beforeEach(async () => {
  await viderKpi(base);
  await insererCommerciaux(base);
});

const lecteur = () => creerLecteurKpi((f, a) => rpcPglite(base, f, a));

describe('lecteur de la vue détaillée (lot 6)', () => {
  it('taux de désinscription : deux taux à une décimale, montants à deux, maturité et date de maturité', async () => {
    await transaction(base, { date_ca: '2026-10-05', montant: '1000.00', deal_closer: 'Commercial A' });
    await transaction(base, { date_ca: '2026-10-05', montant: '-250.00', deal_closer: 'Commercial A', type: 'desinscription' });
    const t = await lecteur().tauxDesinscription({ periode: 'mois', jour: '2026-10-15', du: null }, '2027-02-12');
    expect(t.periode).toMatchObject({ debut: '2026-10-01', fin: '2026-10-31', mure: false, jours: 31, joursRecents: 16, delaiJours: 120 });
    expect(t.lignes.find((l) => l.commercialRecordId === A)).toMatchObject({
      montantInscrit: '1000.00', montantDesinscrit: '250.00', tauxMontantPct: '25.0', nbInscriptions: 1, nbDesinscriptions: 1, tauxNombrePct: '100.0',
    });
  });

  it('CA par dimension : valeur nulle gardée (« non renseigné » à l’écran)', async () => {
    await transaction(base, { date_ca: '2026-11-05', montant: '80.00', deal_closer: 'Commercial A' });
    const lignes = await lecteur().caParDimension('format', { periode: 'mois', jour: '2026-11-15', du: null }, '2026-12-15');
    expect(lignes.find((l) => l.commercialRecordId === A)).toMatchObject({ valeur: null, ca: '80.00', nbTransactions: 1 });
  });

  it('nouveaux et existants : en attente avec le motif tant que les liens ne sont pas vérifiés', async () => {
    await reglerRegleReinscription(base, 'ok');
    expect(await lecteur().clientsParType({ periode: 'mois', jour: '2026-11-15', du: null }, '2026-12-15')).toEqual({ disponible: false, motif: 'le lien entre les ventes et les clients n\'a pas pu être vérifié dans Airtable' });
    await regleLiensClients(base, 'ok');
    expect(await lecteur().clientsParType({ periode: 'mois', jour: '2026-11-15', du: null }, '2026-12-15')).toMatchObject({ disponible: true, lignes: [] });
  });

  it('jours sans vente et variable estimé', async () => {
    await transaction(base, { date_ca: '2026-12-11', montant: '100.00', deal_closer: 'Commercial A' });
    expect((await lecteur().joursSansVente('2026-12-15')).find((l) => l.commercialRecordId === A)).toMatchObject({ derniereVente: '2026-12-11', nbJours: 1, aucuneVenteFenetre: false });
    const v = await lecteur().variableEstime('2026-12-15', '2026-12-15');
    expect(v.periode).toEqual({ debut: '2026-12-01', fin: '2026-12-15', tauxPct: '5.50' });
    expect(v.lignes.find((l) => l.commercialRecordId === A)).toMatchObject({ caNet: '100.00', variable: '5.50' });
  });

  it('clients non appelés : couverture par source en jours, et comptes', async () => {
    await reglerRegleReinscription(base, 'ok');
    // C25 : seuls les appels d'utilisateurs rattachés à un commercial actif comptent, y compris pour la couverture.
    await base.exec(`
      update airtable_commerciaux set email = 'commercial.a.adresse-factice' where record_id = '${A}';
      insert into aircall_utilisateurs (aircall_user_id, email) values ('ac-a', 'commercial.a.adresse-factice');
      insert into flunter_utilisateurs (uuid, email) values ('fl-u', 'commercial.a.adresse-factice');`);
    await appelAircall(base, { utilisateur: 'ac-a', debut: '2026-11-25T10:00:00Z', numero: 'h-x' });
    await appelFlunter(base, { utilisateur: 'fl-u', debut: '2026-06-11T10:00:00Z', duree: 10, numero: 'h-y' });
    await client(base, { id: 'recCLIENTKPI0001', montantN1: '100.00', proprietaire: 'Commercial A', telephone: 'h-1' });
    const r = await lecteur().clientsNonAppeles(new Date('2026-12-15T10:00:00Z'));
    expect(r).toMatchObject({
      disponible: true, anneeReference: 2025, seuilJours: 60, depuis: '2026-10-16', aircallDepuis: '2026-11-25', flunterDepuis: '2026-06-11', couvertureComplete: false,
      couvertureDepuis: '2026-11-25', sourceLimitante: 'aircall',
    });
    expect(r.disponible && r.lignes.find((l) => l.commercialRecordId === A)).toMatchObject({ nbClients: 1, nbJamaisAppeles: 1 });
    // Lot 8 : l'année de référence suit la date du jour à Paris (libellé « Clients <N-1> »).
    expect(await lecteur().clientsNonAppeles(new Date('2026-12-31T23:00:00Z'))).toMatchObject({ disponible: true, anneeReference: 2026 });
  });

  it('lot 8, conversion (C26) : taux et part à une décimale, jours mûrs ; indisponible avec le motif ; aucun calcul', async () => {
    await reglerRegleReinscription(base, 'ok');
    await regleLiensClients(base, 'ok');
    await base.exec(`
      update airtable_commerciaux set email = 'commercial.a.adresse-factice' where record_id = '${A}';
      insert into aircall_utilisateurs (aircall_user_id, email) values ('ac-a', 'commercial.a.adresse-factice');
      insert into flunter_utilisateurs (uuid, email) values ('fl-u', 'commercial.a.adresse-factice');`);
    await appelAircall(base, { utilisateur: 'ac-a', debut: '2026-11-01T10:00:00Z', numero: 'h-debut' });
    await appelFlunter(base, { utilisateur: 'fl-u', debut: '2026-11-01T10:00:00Z', duree: 10, numero: 'h-debut' });
    await appelFlunter(base, { utilisateur: 'fl-u', debut: '2026-12-07T09:00:00Z', duree: 90, numero: 'h-1' });
    await appelFlunter(base, { utilisateur: 'fl-u', debut: '2026-12-07T09:10:00Z', duree: 90, numero: 'h-2' });
    await appelFlunter(base, { utilisateur: 'fl-u', debut: '2026-12-07T09:20:00Z', duree: 90, numero: 'h-3' });
    await client(base, { id: 'recCLIENTKPI0001', proprietaire: 'Commercial A', telephone: 'h-1' });
    await client(base, { id: 'recCLIENTKPI0002', proprietaire: 'Commercial A', telephone: 'h-2' });
    await base.exec(`insert into airtable_inscriptions (record_id, date_inscription, frais, client_record_id, desinscrite) values ('recINSKPI0000001', '2026-12-08', 100, 'recCLIENTKPI0001', false)`);
    await transaction(base, { date_ca: '2026-12-08', montant: '100.00', deal_closer: 'Commercial A', inscription: 'recINSKPI0000001' });

    const r = await lecteur().conversion({ periode: 'semaine', jour: '2026-12-07', du: null }, new Date('2026-12-21T10:00:00Z'));
    expect(r).toMatchObject({ disponible: true, periode: { debut: '2026-12-07', fin: '2026-12-13', joursMurs: 7, dernierJourMur: '2026-12-13' } });
    expect(r.disponible && r.lignes.find((l) => l.commercialRecordId === A)).toMatchObject({
      nbContacts: 3, nbConvertis: 1, nbSansClient: 1, nbNumeroPartage: 0, tauxPct: '33.3', partSansClientPct: '33.3',
    });
    await regleLiensClients(base, 'en_attente', 'motif factice');
    expect(await lecteur().conversion({ periode: 'mois', jour: '2026-12-07', du: null }, new Date('2026-12-21T10:00:00Z'))).toMatchObject({
      disponible: false, motif: expect.stringContaining('lien entre les ventes et les clients'), periode: { debut: '2026-12-01', fin: '2026-12-31' },
    });
  });

  it('réglages du lot 6 : valeurs à deux décimales, unité, libellé', async () => {
    expect((await lecteur().reglages()).map((r) => [r.cle, r.valeur, r.unite])).toEqual([
      ['delai_maturite_desinscriptions_jours', '120.00', 'jours'],
      ['seuil_clients_non_appeles_jours', '60.00', 'jours'],
      ['taux_variable_pct', '5.50', '%'],
    ]);
  });

  it('pages de la fiche : seules les bornes demandées partent, heure de Paris, page vide sans total', async () => {
    const appels: Record<string, unknown>[] = [];
    const faux = creerLecteurKpi(async (_f, a) => {
      appels.push(a);
      return a.p_decalage === 40 ? [] : [{ rang: 21, nb_total: 23, montant_total: 4600, devis_record_id: 'recDEVISFACTICE1', montant: 200, cree_le: '2026-11-30T23:30:00Z', anciennete_jours: 21, tres_ancien: false }];
    });
    expect(await faux.devisARelancerPage(A, 20)).toEqual({
      total: 23, montantTotal: '4600.00', lignes: [{ rang: 21, devisRecordId: 'recDEVISFACTICE1', montant: '200.00', creeLe: '2026-12-01', ancienneteJours: 21, tresAncien: false }],
    });
    expect(await faux.devisARelancerPage(A, 40)).toEqual({ total: 0, montantTotal: '0.00', lignes: [] });
    expect(await faux.clientsAReinscrirePage(A, 40)).toEqual({ total: 0, lignes: [] });
    expect(appels[0]).toEqual({ p_commercial: A, p_limite: 20, p_decalage: 20 });
  });

  it('fiche d’une personne inconnue : null', async () => {
    expect(await lecteur().fiche('recINCONNU000001', { periode: '90_jours', jour: '2026-12-22', du: null })).toBeNull();
  });
});

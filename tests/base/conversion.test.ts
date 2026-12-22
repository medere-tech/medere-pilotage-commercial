import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';
import { appelAircall, appelFlunter, insererCommerciauxAppels, utilisateurAircall, utilisateurFlunter } from '../aide/donnees-appels';
import { reglerRegleReinscription } from '../aide/donnees-devis-clients';
import { client, inscription, regleLiensClients, transaction, viderKpi } from '../aide/donnees-kpi';

/*
 * Lot 8, règle C26 (décision de Déthié du 18/12/2026) : conversion appel décroché → vente.
 *   base      = contacts uniques joints du commercial le jour J (sortants, après C3,
 *               décrochés au sens de C4, numéros hachés distincts), Aircall et Flunter ;
 *   converti  = un client du numéro (numéro haché de la table Clients) a une vente (C13)
 *               du même commercial (deal_closer) datée J ou le jour ouvré suivant (C6) ;
 *   maturité  = J n'entre qu'une fois son jour ouvré suivant terminé ;
 *   affichage = semaine et mois, par commercial et équipe ; « CA seulement » exclu,
 *               freelances à part.
 * Horloge simulée (p_maintenant) ; données inventées : commerciaux « Commercial A »…,
 * hachés « h-… », identifiants « rec… » factices.
 */

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';
const C = 'recCOMMERCIALC01';
const F = 'recCOMMERCIALF01';
const H = 'recCOMMERCIALH01';

beforeEach(async () => {
  await viderKpi(base);
  await base.query(`update reglages set valeur = 30 where cle = 'seuil_decroche_secondes'`);
  await insererCommerciauxAppels(base);
  await utilisateurFlunter(base, 'fl-a', 'commercial.a.adresse-factice');
  await utilisateurFlunter(base, 'fl-b', 'commercial.b.adresse-factice');
  await utilisateurFlunter(base, 'fl-c', 'commercial.c.adresse-factice');
  await utilisateurFlunter(base, 'fl-f', 'freelance.f.adresse-factice');
  await utilisateurFlunter(base, 'fl-h', 'hors.h.adresse-factice');
  await utilisateurAircall(base, '501', 'commercial.a.adresse-factice');
  await reglerRegleReinscription(base, 'ok');
  await regleLiensClients(base, 'ok');
  // Lot 8 ter : la conversion exige les deux sources d'appels complètes dès le début de la période.
  await appelAircall(base, { utilisateur: '501', debut: '2026-06-01T09:00:00Z', conversation: 60, numero: 'h-debut' });
  await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-06-01T09:00:00Z', duree: 60, numero: 'h-debut' });
});

type Ligne = Record<string, unknown>;

async function conversion(periode: string, jour: string, maintenant: string): Promise<Ligne[]> {
  const { rows } = await base.query<Ligne>(
    `select periode, debut::text, fin::text, jours_murs, dernier_jour_mur::text, disponible, motif, bloc, ligne, commercial_record_id,
            nb_contacts, nb_convertis, nb_sans_client, nb_numero_partage, taux_pct::text, part_sans_client_pct::text
       from conversion_appels($1, $2::date, $3::timestamptz)`,
    [periode, jour, maintenant],
  );
  return rows;
}

const de = (lignes: Ligne[], cle: string) =>
  lignes.find((l) => (l.ligne === 'commercial' ? `commercial:${l.commercial_record_id}` : String(l.bloc)) === cle);

/** Contact décroché (Flunter, 40 s > seuil de 30 s), à l'instant UTC donné. */
const joint = (utilisateur: string, debut: string, numero: string) => appelFlunter(base, { utilisateur, debut, duree: 40, numero });

/** Client factice au numéro haché donné, avec une inscription (pour le lien transaction → client). */
async function clientAvecVente(id: string, numero: string | null, vente: { date: string; commercial: string; montant?: string } | null): Promise<void> {
  await client(base, { id, telephone: numero });
  if (vente) {
    const ins = `recINS${id.slice(3)}`;
    await inscription(base, ins, id, vente.date);
    await transaction(base, { date_ca: vente.date, montant: vente.montant ?? '500.00', deal_closer: vente.commercial, inscription: ins });
  }
}

const APRES = '2026-12-21T10:00:00Z'; // toute la semaine du 07/12 est mûre

describe('C26 : base et conversion', () => {
  it('vente le jour J ou le jour ouvré suivant, même commercial ; J+2, autre commercial, vente à 0 € : non converti ; sans client : base seulement', async () => {
    // Lundi 07/12/2026 (10 h à Paris = 9 h UTC).
    await joint('fl-a', '2026-12-07T09:00:00Z', 'h-1');
    await joint('fl-a', '2026-12-07T09:20:00Z', 'h-1'); // même numéro, même jour : un seul contact
    await joint('fl-a', '2026-12-07T09:05:00Z', 'h-2');
    await joint('fl-a', '2026-12-07T09:10:00Z', 'h-3');
    await joint('fl-a', '2026-12-07T09:15:00Z', 'h-4');
    await joint('fl-a', '2026-12-07T09:25:00Z', 'h-5'); // aucun client
    await joint('fl-a', '2026-12-07T09:30:00Z', 'h-10');
    await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-12-07T09:35:00Z', duree: 30, numero: 'h-6' }); // 30 s : pas décroché (C4 strict)
    await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-12-07T09:40:00Z', duree: 90, numero: 'h-7', entrant: true }); // entrant : exclu
    await joint('fl-a', '2026-12-08T09:00:00Z', 'h-1'); // mardi : un second contact (autre jour)

    await clientAvecVente('recCLIENTCV0001', 'h-1', { date: '2026-12-07', commercial: 'Commercial A' }); // J
    await clientAvecVente('recCLIENTCV0002', 'h-2', { date: '2026-12-08', commercial: 'Commercial A' }); // J + 1 ouvré
    await clientAvecVente('recCLIENTCV0003', 'h-3', { date: '2026-12-09', commercial: 'Commercial A' }); // J + 2 : non
    await clientAvecVente('recCLIENTCV0004', 'h-4', { date: '2026-12-07', commercial: 'Commercial B' }); // autre commercial : non
    await clientAvecVente('recCLIENTCV0006', 'h-6', { date: '2026-12-07', commercial: 'Commercial A' }); // pas décroché
    await clientAvecVente('recCLIENTCV0010', 'h-10', { date: '2026-12-07', commercial: 'Commercial A', montant: '0.00' }); // 0 € : pas une vente

    const lignes = await conversion('semaine', '2026-12-09', APRES);
    expect(lignes[0]).toMatchObject({ periode: 'semaine', debut: '2026-12-07', fin: '2026-12-13', jours_murs: 7, dernier_jour_mur: '2026-12-13', disponible: true });
    // Lundi : h-1, h-2, h-3, h-4, h-5, h-10 ; mardi : h-1. Convertis : h-1 (lundi), h-2.
    expect(de(lignes, `commercial:${A}`)).toMatchObject({
      nb_contacts: 7, nb_convertis: 2, nb_sans_client: 1, nb_numero_partage: 0, taux_pct: '28.6', part_sans_client_pct: '14.3',
    });
    expect(de(lignes, `commercial:${B}`)).toMatchObject({ nb_contacts: 0, nb_convertis: 0, taux_pct: null, part_sans_client_pct: null });
  });

  it('jour ouvré suivant (C6) : vendredi → lundi ; samedi → lundi ; veille de Noël → lundi 28/12 (vendredi 25 férié) ; une vente le samedi n’est pas le jour ouvré suivant', async () => {
    await joint('fl-a', '2026-12-11T09:00:00Z', 'h-1'); // vendredi 11/12
    await joint('fl-a', '2026-12-11T09:05:00Z', 'h-2'); // vendredi 11/12
    await joint('fl-a', '2026-12-12T09:00:00Z', 'h-3'); // samedi 12/12
    await joint('fl-a', '2026-12-24T09:00:00Z', 'h-4'); // jeudi 24/12
    await clientAvecVente('recCLIENTCV0001', 'h-1', { date: '2026-12-14', commercial: 'Commercial A' }); // lundi : converti
    await clientAvecVente('recCLIENTCV0002', 'h-2', { date: '2026-12-12', commercial: 'Commercial A' }); // samedi : ni J ni jour ouvré suivant
    await clientAvecVente('recCLIENTCV0003', 'h-3', { date: '2026-12-14', commercial: 'Commercial A' }); // lundi : converti
    await clientAvecVente('recCLIENTCV0004', 'h-4', { date: '2026-12-28', commercial: 'Commercial A' }); // lundi 28/12 : converti

    expect(de(await conversion('semaine', '2026-12-11', APRES), `commercial:${A}`)).toMatchObject({ nb_contacts: 3, nb_convertis: 2 });
    expect(de(await conversion('mois', '2026-12-24', '2026-12-29T10:00:00Z'), `commercial:${A}`)).toMatchObject({ nb_contacts: 4, nb_convertis: 3 });
  });

  it('numéro partagé par plusieurs clients : converti si l’un d’eux a une vente ; cas comptés', async () => {
    await joint('fl-a', '2026-12-07T09:00:00Z', 'h-partage');
    await joint('fl-a', '2026-12-07T09:05:00Z', 'h-partage-2');
    await clientAvecVente('recCLIENTCV0011', 'h-partage', null);
    await clientAvecVente('recCLIENTCV0012', 'h-partage', { date: '2026-12-07', commercial: 'Commercial A' });
    await clientAvecVente('recCLIENTCV0013', 'h-partage-2', null);
    await clientAvecVente('recCLIENTCV0014', 'h-partage-2', null);
    expect(de(await conversion('semaine', '2026-12-07', APRES), `commercial:${A}`)).toMatchObject({
      nb_contacts: 2, nb_convertis: 1, nb_sans_client: 0, nb_numero_partage: 2, taux_pct: '50.0',
    });
  });

  it('Aircall et Flunter confondus, après C3 (même numéro, même minute : un contact) ; numéro illisible (haché nul) : hors base', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-07T09:00:10Z', conversation: 60, numero: 'h-1' });
    await joint('fl-a', '2026-12-07T09:00:40Z', 'h-1');
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-07T10:00:00Z', conversation: 60, numero: 'h-2' });
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-07T11:00:00Z', conversation: 60, numero: null });
    await clientAvecVente('recCLIENTCV0002', 'h-2', { date: '2026-12-08', commercial: 'Commercial A' });
    expect(de(await conversion('semaine', '2026-12-07', APRES), `commercial:${A}`)).toMatchObject({ nb_contacts: 2, nb_convertis: 1 });
  });
});

describe('C26 : blocs (C7, C8)', () => {
  it('« Équipe - CA seulement » et « Hors dashboard » absents ; freelances à part ; total d’équipe = somme des contacts des commerciaux', async () => {
    await joint('fl-a', '2026-12-07T09:00:00Z', 'h-1');
    await joint('fl-b', '2026-12-07T09:00:00Z', 'h-1'); // même numéro joint par B : un contact de B
    await joint('fl-c', '2026-12-07T09:00:00Z', 'h-1');
    await joint('fl-h', '2026-12-07T09:00:00Z', 'h-1');
    await joint('fl-f', '2026-12-07T09:00:00Z', 'h-9');
    await clientAvecVente('recCLIENTCV0001', 'h-1', { date: '2026-12-07', commercial: 'Commercial A' });
    await clientAvecVente('recCLIENTCV0009', 'h-9', { date: '2026-12-08', commercial: 'Freelance F' });

    const lignes = await conversion('semaine', '2026-12-07', APRES);
    expect(lignes.some((l) => l.commercial_record_id === C || l.commercial_record_id === H)).toBe(false);
    expect(de(lignes, `commercial:${A}`)).toMatchObject({ nb_contacts: 1, nb_convertis: 1 });
    expect(de(lignes, `commercial:${B}`)).toMatchObject({ nb_contacts: 1, nb_convertis: 0 });
    expect(de(lignes, 'equipe')).toMatchObject({ nb_contacts: 2, nb_convertis: 1, taux_pct: '50.0' });
    expect(de(lignes, `commercial:${F}`)).toMatchObject({ bloc: 'freelances', nb_contacts: 1, nb_convertis: 1 });
    expect(de(lignes, 'freelances')).toMatchObject({ nb_contacts: 1, nb_convertis: 1, taux_pct: '100.0' });
    expect(lignes.some((l) => l.bloc === 'total')).toBe(false);
  });
});

describe('C26 : maturité et dates (heure de Paris)', () => {
  it('J n’entre qu’une fois son jour ouvré suivant terminé ; aucun jour mûr : pas de taux', async () => {
    await joint('fl-a', '2026-12-07T09:00:00Z', 'h-1'); // lundi
    await joint('fl-a', '2026-12-08T09:00:00Z', 'h-2'); // mardi
    await clientAvecVente('recCLIENTCV0001', 'h-1', { date: '2026-12-07', commercial: 'Commercial A' });
    await clientAvecVente('recCLIENTCV0002', 'h-2', { date: '2026-12-08', commercial: 'Commercial A' });

    // Mercredi 09/12 : lundi mûr (mardi terminé), mardi pas encore (mercredi en cours).
    const mercredi = await conversion('semaine', '2026-12-09', '2026-12-09T22:59:59Z');
    expect(mercredi[0]).toMatchObject({ jours_murs: 1, dernier_jour_mur: '2026-12-07' });
    expect(de(mercredi, `commercial:${A}`)).toMatchObject({ nb_contacts: 1, nb_convertis: 1 });
    // Jeudi 10/12 à 0 h à Paris : mardi devient mûr.
    const jeudi = await conversion('semaine', '2026-12-09', '2026-12-09T23:00:00Z');
    expect(jeudi[0]).toMatchObject({ jours_murs: 2, dernier_jour_mur: '2026-12-08' });
    expect(de(jeudi, `commercial:${A}`)).toMatchObject({ nb_contacts: 2, nb_convertis: 2 });
    // Mardi 08/12 : aucun jour mûr.
    const mardi = await conversion('semaine', '2026-12-08', '2026-12-08T10:00:00Z');
    expect(mardi[0]).toMatchObject({ jours_murs: 0, dernier_jour_mur: null });
    expect(de(mardi, `commercial:${A}`)).toMatchObject({ nb_contacts: 0, taux_pct: null });
  });

  it('veille de Noël : mûre seulement le mardi 29/12 (lundi 28/12 terminé)', async () => {
    await joint('fl-a', '2026-12-24T09:00:00Z', 'h-1');
    await clientAvecVente('recCLIENTCV0001', 'h-1', { date: '2026-12-28', commercial: 'Commercial A' });
    expect(de(await conversion('semaine', '2026-12-24', '2026-12-28T20:00:00Z'), `commercial:${A}`)).toMatchObject({ nb_contacts: 0 });
    expect(de(await conversion('semaine', '2026-12-24', '2026-12-29T08:00:00Z'), `commercial:${A}`)).toMatchObject({ nb_contacts: 1, nb_convertis: 1 });
  });

  it('appel après minuit à Paris, premier et dernier jour du mois, changement d’heure (fin octobre)', async () => {
    // 31/10/2026 23:30 UTC = dimanche 01/11 00:30 à Paris (UTC + 1 depuis le 25/10) : novembre.
    await joint('fl-a', '2026-10-31T23:30:00Z', 'h-1');
    // 24/10/2026 22:30 UTC = dimanche 25/10 00:30 à Paris (UTC + 2 la veille du changement) : octobre.
    await joint('fl-a', '2026-10-24T22:30:00Z', 'h-2');
    // 30/11/2026 22:30 UTC = 23:30 le lundi 30/11 à Paris : novembre, vente le mardi 01/12 (jour ouvré suivant).
    await joint('fl-a', '2026-11-30T22:30:00Z', 'h-3');
    await clientAvecVente('recCLIENTCV0001', 'h-1', { date: '2026-11-02', commercial: 'Commercial A' }); // dimanche 01/11 → lundi 02/11
    await clientAvecVente('recCLIENTCV0002', 'h-2', { date: '2026-10-26', commercial: 'Commercial A' }); // dimanche 25/10 → lundi 26/10
    await clientAvecVente('recCLIENTCV0003', 'h-3', { date: '2026-12-01', commercial: 'Commercial A' });

    const novembre = await conversion('mois', '2026-11-15', APRES);
    expect(novembre[0]).toMatchObject({ debut: '2026-11-01', fin: '2026-11-30', jours_murs: 30 });
    expect(de(novembre, `commercial:${A}`)).toMatchObject({ nb_contacts: 2, nb_convertis: 2 });
    expect(de(await conversion('mois', '2026-10-15', APRES), `commercial:${A}`)).toMatchObject({ nb_contacts: 1, nb_convertis: 1 });
  });
});

describe('C26 : changement d’heure de fin mars et lundi de Pâques', () => {
  it('dimanche 28/03/2027 (passage à l’heure d’été, jour de Pâques) : J+1 ouvré = mardi 30/03 (lundi de Pâques férié)', async () => {
    // 27/03/2027 23:30 UTC = dimanche 28/03 00:30 à Paris (UTC + 1) ; 28/03 01:30 UTC = 03:30 à Paris (UTC + 2).
    await joint('fl-a', '2027-03-27T23:30:00Z', 'h-1');
    await joint('fl-a', '2027-03-28T01:30:00Z', 'h-2');
    // 26/03/2027 23:30 UTC = samedi 27/03 00:30 à Paris (UTC + 1).
    await joint('fl-a', '2027-03-26T23:30:00Z', 'h-3');
    await clientAvecVente('recCLIENTCV0001', 'h-1', { date: '2027-03-30', commercial: 'Commercial A' }); // mardi : converti
    await clientAvecVente('recCLIENTCV0002', 'h-2', { date: '2027-03-29', commercial: 'Commercial A' }); // lundi de Pâques : ni J ni J+1 ouvré
    await clientAvecVente('recCLIENTCV0003', 'h-3', { date: '2027-03-30', commercial: 'Commercial A' }); // samedi 27 → mardi 30 : converti

    const lignes = await conversion('semaine', '2027-03-24', '2027-04-05T10:00:00Z');
    expect(lignes[0]).toMatchObject({ debut: '2027-03-22', fin: '2027-03-28', jours_murs: 7 });
    expect(de(lignes, `commercial:${A}`)).toMatchObject({ nb_contacts: 3, nb_convertis: 2 });
    // Le mardi 30/03 en cours (Paris) : le jeudi 25 est mûr (vendredi 26 terminé) ; vendredi, samedi et dimanche
    // attendent la fin du mardi 30 (lundi 29 férié).
    expect((await conversion('semaine', '2027-03-24', '2027-03-30T10:00:00Z'))[0]).toMatchObject({ jours_murs: 4, dernier_jour_mur: '2027-03-25' });
  });
});

describe('C26 : fail-closed et périodes', () => {
  it('liens transaction → client non vérifiés : non disponible, motif rendu', async () => {
    await regleLiensClients(base, 'en_attente', 'lien « Transactions › Inscriptions » absent du schéma');
    expect(await conversion('semaine', '2026-12-07', APRES)).toEqual([
      expect.objectContaining({ disponible: false, motif: expect.stringContaining('lien entre les ventes et les clients') }),
    ]);
  });

  it('règle C17 en attente (clients et inscriptions non collectés) : non disponible', async () => {
    await reglerRegleReinscription(base, 'en_attente', 'filtre du rollup illisible');
    expect(await conversion('semaine', '2026-12-07', APRES)).toEqual([expect.objectContaining({ disponible: false, motif: expect.stringContaining('liste des clients') })]);
  });

  it('aucun numéro de client haché en base (PHONE_HASH_SECRET absent de la collecte) : non disponible, jamais « 0 % »', async () => {
    await joint('fl-a', '2026-12-07T09:00:00Z', 'h-1');
    await client(base, { id: 'recCLIENTCV0001', telephone: null });
    expect(await conversion('semaine', '2026-12-07', APRES)).toEqual([expect.objectContaining({ disponible: false, motif: expect.stringContaining('aucun numéro de client utilisable') })]);
  });

  it('90 jours acceptés depuis le lot 8 ter ; toujours pas de période « jour »', async () => {
    await client(base, { id: 'recCLIENTCV0001', telephone: 'h-1' });
    expect((await conversion('90_jours', '2026-12-07', APRES))[0]).toMatchObject({ disponible: true, debut: '2026-09-09', fin: '2026-12-07' });
    await expect(conversion('jour', '2026-12-07', APRES)).rejects.toThrow(/période/);
  });
});

describe('C26 : même définition des contacts joints que l’écran quotidien', () => {
  it('contacts_joints d’un jour = contacts_uniques d’activite_jour, par commercial', async () => {
    await joint('fl-a', '2026-12-07T09:00:00Z', 'h-1');
    await joint('fl-a', '2026-12-07T09:10:00Z', 'h-1');
    await joint('fl-a', '2026-12-07T09:20:00Z', 'h-2');
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-07T09:30:10Z', conversation: 60, numero: 'h-3' });
    await joint('fl-a', '2026-12-07T09:30:50Z', 'h-3');
    await appelFlunter(base, { utilisateur: 'fl-a', debut: '2026-12-07T09:40:00Z', duree: 10, numero: 'h-4' });
    await joint('fl-f', '2026-12-07T09:00:00Z', 'h-1');
    const { rows: joints } = await base.query<{ commercial_record_id: string; n: number }>(
      `select commercial_record_id, count(*)::int as n from contacts_joints('2026-12-07', '2026-12-07') group by 1`,
    );
    const { rows: activite } = await base.query<{ commercial_record_id: string; contacts_uniques: number }>(
      `select commercial_record_id, contacts_uniques from activite_jour('2026-12-07') where ligne = 'commercial' and contacts_uniques > 0`,
    );
    expect(Object.fromEntries(joints.map((r) => [r.commercial_record_id, r.n]))).toEqual(
      Object.fromEntries(activite.map((r) => [r.commercial_record_id, r.contacts_uniques])),
    );
    expect(joints.find((r) => r.commercial_record_id === A)?.n).toBe(3);
  });
});

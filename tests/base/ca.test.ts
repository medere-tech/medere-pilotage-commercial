import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';
import { COMMERCIAUX, insererCommerciaux, insererTransactions, tx, viderDonneesCa } from '../aide/donnees-ca';

/*
 * Indicateurs du CA (lot 2), définis UNE fois côté base (CLAUDE.md). Règles :
 * C1 (CA net daté par la date CA), C2 + D3 (deal_closer, sans casse ni espaces en
 * trop), cadrage §2 (blocs), D4 (en attente le jour même), fail-closed (périmètre
 * vide ou inconnu → non attribué).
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
  await insererCommerciaux(base);
});

type Ligne = {
  bloc: string;
  ligne: string;
  commercial_record_id: string | null;
  nom: string | null;
  ca: string;
  ca_week_end: string;
  nb_transactions: number;
};

async function caJour(jour: string, aujourdhui = '2026-12-31'): Promise<Ligne[]> {
  const { rows } = await base.query<Ligne>(
    `select bloc, ligne, commercial_record_id, nom, ca::text as ca, ca_week_end::text as ca_week_end, nb_transactions
       from ca_jour($1::date, $2::date)`,
    [jour, aujourdhui],
  );
  return rows;
}

async function caSemaine(jour: string, aujourdhui = '2026-12-31'): Promise<Ligne[]> {
  const { rows } = await base.query<Ligne>(
    `select bloc, ligne, commercial_record_id, nom, ca::text as ca, ca_week_end::text as ca_week_end, nb_transactions
       from ca_semaine($1::date, $2::date)`,
    [jour, aujourdhui],
  );
  return rows;
}

function ca(lignes: Ligne[], bloc: string, recordId: string | null = null): string | undefined {
  return lignes.find((l) => l.bloc === bloc && (recordId === null ? l.ligne === 'total' : l.commercial_record_id === recordId))?.ca;
}

const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';
const C = 'recCOMMERCIALC01';
const F = 'recCOMMERCIALF01';

describe('normaliser_nom (D3)', () => {
  it.each([
    ['Commercial A', 'commercial a'],
    ['COMMERCIAL a', 'commercial a'],
    ['  Commercial   A  ', 'commercial a'],
    ['Émile ÉTÉ-ÇA', 'émile été-ça'],
    ['', null],
    ['   ', null],
    [null, null],
  ])('%j → %j', async (entree, attendu) => {
    const { rows } = await base.query<{ n: string | null }>('select normaliser_nom($1) as n', [entree]);
    expect(rows[0]?.n).toBe(attendu);
  });
});

describe('attribution du CA du jour (C1, C2, D3)', () => {
  it('rattache deal_closer au commercial actif sans tenir compte de la casse ni des espaces en trop', async () => {
    await insererTransactions(base, [
      tx('2026-11-23', '100.00', 'Commercial A'),
      tx('2026-11-23', '20.50', 'COMMERCIAL A'),
      tx('2026-11-23', '3.25', '  commercial   a '),
    ]);
    const lignes = await caJour('2026-11-23');
    expect(ca(lignes, 'equipe', A)).toBe('123.75');
    expect(ca(lignes, 'non_attribue')).toBe('0.00');
  });

  it('compte le CA net : une désinscription vient en négatif, au centime', async () => {
    await insererTransactions(base, [
      tx('2026-11-23', '450.10', 'Commercial B'),
      tx('2026-11-23', '-0.10', 'Commercial B', 'desinscription'),
      tx('2026-11-23', '0.01', 'Commercial B', 'devis'),
    ]);
    const lignes = await caJour('2026-11-23');
    expect(ca(lignes, 'equipe', B)).toBe('450.01');
    expect(lignes.find((l) => l.commercial_record_id === B)?.nb_transactions).toBe(3);
  });

  it('date le CA par la date de comptabilisation : la veille et le lendemain ne comptent pas', async () => {
    await insererTransactions(base, [tx('2026-11-22', '10.00', 'Commercial A'), tx('2026-11-24', '10.00', 'Commercial A')]);
    expect(ca(await caJour('2026-11-23'), 'equipe', A)).toBe('0.00');
  });

  it('donne une ligne à chaque commercial de l’équipe, même sans vente, et aucune aux hors dashboard ni aux périmètres vides', async () => {
    const lignes = await caJour('2026-11-23');
    const personnes = lignes.filter((l) => l.ligne === 'commercial').map((l) => [l.bloc, l.nom, l.ca]);
    expect(personnes).toEqual([
      ['equipe', 'Commercial A', '0.00'],
      ['equipe', 'Commercial B', '0.00'],
      ['equipe', 'Commercial C', '0.00'],
      ['freelances', 'Freelance F', '0.00'],
    ]);
  });

  it('compte « Équipe - CA seulement » dans le CA de l’équipe', async () => {
    await insererTransactions(base, [tx('2026-11-23', '80.00', 'Commercial C'), tx('2026-11-23', '20.00', 'Commercial A')]);
    const lignes = await caJour('2026-11-23');
    expect(ca(lignes, 'equipe', C)).toBe('80.00');
    expect(ca(lignes, 'equipe')).toBe('100.00');
  });

  it('exclut les freelances du CA de l’équipe et les affiche dans leur bloc', async () => {
    await insererTransactions(base, [tx('2026-11-23', '500.00', 'Freelance F'), tx('2026-11-23', '20.00', 'Commercial A')]);
    const lignes = await caJour('2026-11-23');
    expect(ca(lignes, 'equipe')).toBe('20.00');
    expect(ca(lignes, 'freelances', F)).toBe('500.00');
    expect(ca(lignes, 'freelances')).toBe('500.00');
  });

  it('envoie en non attribué : Direct DPC, nom inconnu, ancien commercial, hors dashboard, périmètre vide', async () => {
    await base.exec(`insert into airtable_commerciaux (record_id, hubspot_name, statut, perimetre) values ('recANCIEN0000001', 'Ancien Z', 'plus_actif', 'equipe')`);
    await insererTransactions(base, [
      tx('2026-11-23', '1.00', 'Direct DPC'),
      tx('2026-11-23', '2.00', 'Nom Inconnu'),
      tx('2026-11-23', '4.00', 'Ancien Z'),
      tx('2026-11-23', '8.00', 'Hors H'),
      tx('2026-11-23', '16.00', 'Sans Perimetre V'),
    ]);
    const lignes = await caJour('2026-11-23');
    expect(ca(lignes, 'non_attribue')).toBe('31.00');
    expect(ca(lignes, 'equipe')).toBe('0.00');
    expect(ca(lignes, 'freelances')).toBe('0.00');
  });

  it('envoie en non attribué deux actifs au même nom normalisé, sans en choisir un (fail-closed)', async () => {
    await insererCommerciaux(base, [{ record_id: 'recDOUBLON000001', hubspot_name: 'commercial A ', perimetre: 'equipe' }]);
    await insererTransactions(base, [tx('2026-11-23', '10.00', 'Commercial A')]);
    const lignes = await caJour('2026-11-23');
    expect(ca(lignes, 'non_attribue')).toBe('10.00');
    expect(ca(lignes, 'equipe', A)).toBe('0.00');
  });

  it('total général = équipe + freelances + non attribué + en attente, toutes transactions du jour', async () => {
    await insererTransactions(base, [
      tx('2026-11-23', '100.00', 'Commercial A'),
      tx('2026-11-23', '50.00', 'Freelance F'),
      tx('2026-11-23', '7.77', 'Direct DPC'),
      tx('2026-11-23', '-30.00', 'commercial b', 'desinscription'),
    ]);
    const lignes = await caJour('2026-11-23');
    expect(ca(lignes, 'total')).toBe('127.77');
    expect(lignes.find((l) => l.bloc === 'total')?.nb_transactions).toBe(4);
  });

  it('ignore une transaction sans date et compte une transaction sans montant pour zéro', async () => {
    await insererTransactions(base, [tx(null, '999.00', 'Commercial A'), tx('2026-11-23', null, 'Commercial A')]);
    const lignes = await caJour('2026-11-23');
    expect(ca(lignes, 'equipe', A)).toBe('0.00');
    expect(lignes.find((l) => l.commercial_record_id === A)?.nb_transactions).toBe(1);
  });
});

describe('en attente d’attribution (D4)', () => {
  it('le jour même, un CA sans deal_closer est « en attente », hors équipe', async () => {
    await insererTransactions(base, [tx('2026-12-09', '60.00', null), tx('2026-12-09', '40.00', '   ')]);
    const lignes = await caJour('2026-12-09', '2026-12-09');
    expect(ca(lignes, 'en_attente')).toBe('100.00');
    expect(ca(lignes, 'non_attribue')).toBe('0.00');
    expect(ca(lignes, 'equipe')).toBe('0.00');
  });

  it('un jour passé, le même CA sans deal_closer est non attribué', async () => {
    await insererTransactions(base, [tx('2026-12-08', '60.00', null)]);
    const lignes = await caJour('2026-12-08', '2026-12-09');
    expect(ca(lignes, 'en_attente')).toBe('0.00');
    expect(ca(lignes, 'non_attribue')).toBe('60.00');
  });

  it('« Direct DPC » le jour même est non attribué, pas en attente', async () => {
    await insererTransactions(base, [tx('2026-12-09', '60.00', 'Direct DPC')]);
    const lignes = await caJour('2026-12-09', '2026-12-09');
    expect(ca(lignes, 'non_attribue')).toBe('60.00');
    expect(ca(lignes, 'en_attente')).toBe('0.00');
  });

  it('sans jour ni date du jour fournis, prend aujourd’hui à l’heure de Paris', async () => {
    const { rows } = await base.query<{ jour: string; attendu: string }>(
      `select (select distinct jour::text from ca_jour()) as jour, ((now() at time zone 'Europe/Paris')::date)::text as attendu`,
    );
    expect(rows[0]?.jour).toBe(rows[0]?.attendu);
  });
});

describe('heure de Paris (C5)', () => {
  it.each([
    ['après minuit à Paris, veille en UTC (hiver)', '2026-12-07T23:30:00Z', '2026-12-08'],
    ['avant minuit à Paris (hiver)', '2026-12-07T22:59:59Z', '2026-12-07'],
    ['après minuit à Paris, veille en UTC (été)', '2026-07-14T22:15:00Z', '2026-07-15'],
    ['nuit du passage à l’heure d’été', '2026-03-28T23:30:00Z', '2026-03-29'],
    ['nuit du retour à l’heure d’hiver', '2026-10-24T22:30:00Z', '2026-10-25'],
    ['dernier jour du mois, 23 h 59 à Paris', '2026-11-30T22:59:00Z', '2026-11-30'],
    ['premier jour du mois, minuit à Paris', '2026-11-30T23:00:00Z', '2026-12-01'],
  ])('jour_paris : %s', async (_cas, instant, attendu) => {
    const { rows } = await base.query<{ j: string }>('select jour_paris($1::timestamptz)::text as j', [instant]);
    expect(rows[0]?.j).toBe(attendu);
  });
});

describe('vue semaine : CA par commercial (lundi à dimanche)', () => {
  it('somme du lundi au dimanche, rattache le week-end à son jour réel et l’isole dans « dont week-end »', async () => {
    await insererTransactions(base, [
      tx('2026-11-22', '1000.00', 'Commercial A'), // dimanche précédent : hors semaine
      tx('2026-11-23', '100.00', 'Commercial A'), // lundi
      tx('2026-11-28', '30.00', 'Commercial A'), // samedi
      tx('2026-11-29', '5.50', 'Commercial A'), // dimanche
      tx('2026-11-30', '1000.00', 'Commercial A'), // lundi suivant : hors semaine
    ]);
    const lignes = await caSemaine('2026-11-25');
    const a = lignes.find((l) => l.commercial_record_id === A);
    expect(a?.ca).toBe('135.50');
    expect(a?.ca_week_end).toBe('35.50');
    expect(ca(lignes, 'equipe')).toBe('135.50');
  });

  it('couvre une semaine à cheval sur deux mois (30/11 au 06/12)', async () => {
    await insererTransactions(base, [tx('2026-11-30', '1.00', 'Commercial B'), tx('2026-12-06', '2.00', 'Commercial B'), tx('2026-12-07', '4.00', 'Commercial B')]);
    expect(ca(await caSemaine('2026-12-03'), 'equipe', B)).toBe('3.00');
  });

  it('prend la même semaine quel que soit le jour choisi, du lundi au dimanche', async () => {
    await insererTransactions(base, [tx('2026-11-26', '9.00', 'Commercial A')]);
    for (const jour of ['2026-11-23', '2026-11-26', '2026-11-29']) expect(ca(await caSemaine(jour), 'equipe', A)).toBe('9.00');
  });
});

type Synthese = {
  lundi: string;
  dimanche: string;
  ca_equipe: string;
  objectif: string | null;
  reste_a_faire: string | null;
  jours_ouvres_semaine: number;
  jours_ouvres_termines: number;
  jours_ouvres_restants: number;
  ca_jours_termines: string;
  ca_jours_ouvres_termines: string;
  rythme: string | null;
  projection: string | null;
};

async function synthese(jour: string, aujourdhui: string): Promise<Synthese> {
  const { rows } = await base.query<Synthese>(
    `select lundi::text, dimanche::text, ca_equipe::text, objectif::text, reste_a_faire::text,
            jours_ouvres_semaine, jours_ouvres_termines, jours_ouvres_restants,
            ca_jours_termines::text, ca_jours_ouvres_termines::text, rythme::text, projection::text
       from synthese_semaine($1::date, $2::date)`,
    [jour, aujourdhui],
  );
  return rows[0]!;
}

/*
 * Projection de fin de semaine (cadrage, décision de Déthié du 09/12/2026) :
 *   n          = jours ouvrés de la semaine strictement avant aujourd'hui ;
 *   rythme     = CA des jours ouvrés terminés / n ;
 *   projection = CA de tous les jours terminés + rythme × jours ouvrés non terminés.
 * n = 0 : pas de projection. Le jour en cours n'entre jamais dans la projection.
 */
describe('vue semaine : objectif, reste à faire, projection', () => {
  it('lit l’objectif d’équipe dans les réglages : 13 000 € par semaine (brief)', async () => {
    const { rows } = await base.query<{ valeur: string }>(`select valeur::text from reglages where cle = 'objectif_equipe_hebdo'`);
    expect(rows[0]?.valeur).toBe('13000.00');
  });

  it('cas 1, mercredi en cours : projection 55 000,00, CA à date 25 000,00, reste à faire 0,00 (freelances et non attribué exclus)', async () => {
    await insererTransactions(base, [
      tx('2026-11-23', '10000.00', 'Commercial A'),
      tx('2026-11-24', '7000.00', 'Commercial B'),
      tx('2026-11-24', '5000.00', 'Commercial C'),
      tx('2026-11-25', '3000.00', 'Commercial A'),
      tx('2026-11-24', '9999.00', 'Freelance F'),
      tx('2026-11-24', '8888.00', 'Direct DPC'),
    ]);
    expect(await synthese('2026-11-25', '2026-11-25')).toEqual({
      lundi: '2026-11-23',
      dimanche: '2026-11-29',
      ca_equipe: '25000.00',
      objectif: '13000.00',
      reste_a_faire: '0.00',
      jours_ouvres_semaine: 5,
      jours_ouvres_termines: 2,
      jours_ouvres_restants: 3,
      ca_jours_termines: '22000.00',
      ca_jours_ouvres_termines: '22000.00',
      rythme: '11000.00',
      projection: '55000.00',
    });
  });

  it('cas 2, vendredi en cours, jeudi férié (Ascension 2026) : projection 36 500,00', async () => {
    await insererTransactions(base, [
      tx('2026-05-11', '9000.00', 'Commercial A'),
      tx('2026-05-12', '9000.00', 'Commercial A'),
      tx('2026-05-13', '9000.00', 'Commercial A'),
      tx('2026-05-14', '500.00', 'Commercial A'),
    ]);
    const s = await synthese('2026-05-15', '2026-05-15');
    expect(s).toMatchObject({ jours_ouvres_termines: 3, jours_ouvres_restants: 1, ca_jours_termines: '27500.00', rythme: '9000.00' });
    expect(s.projection).toBe('36500.00');
  });

  it('cas 3, lundi en cours : aucune projection, même avec des ventes du jour', async () => {
    await insererTransactions(base, [tx('2026-11-23', '4000.00', 'Commercial A')]);
    const s = await synthese('2026-11-23', '2026-11-23');
    expect(s).toMatchObject({ ca_equipe: '4000.00', reste_a_faire: '9000.00', jours_ouvres_termines: 0, rythme: null });
    expect(s.projection).toBeNull();
  });

  it('cas 4, lundi férié (Pâques 2026), mardi en cours : aucune projection', async () => {
    await insererTransactions(base, [tx('2026-04-06', '300.00', 'Commercial A'), tx('2026-04-07', '2000.00', 'Commercial A')]);
    const s = await synthese('2026-04-07', '2026-04-07');
    expect(s.jours_ouvres_termines).toBe(0);
    expect(s.projection).toBeNull();
  });

  it('cas 5, samedi en cours : projection égale au CA du lundi au vendredi, la vente du samedi n’y entre pas', async () => {
    await insererTransactions(base, [
      tx('2026-11-23', '1000.00', 'Commercial A'),
      tx('2026-11-24', '1000.00', 'Commercial A'),
      tx('2026-11-25', '1000.00', 'Commercial A'),
      tx('2026-11-26', '1000.00', 'Commercial A'),
      tx('2026-11-27', '1000.00', 'Commercial A'),
      tx('2026-11-28', '700.00', 'Commercial A'),
    ]);
    const s = await synthese('2026-11-28', '2026-11-28');
    expect(s).toMatchObject({ ca_equipe: '5700.00', jours_ouvres_termines: 5, jours_ouvres_restants: 0 });
    expect(s.projection).toBe('5000.00');
  });

  it('un seul arrondi, à la fin : rythme non arrondi avant la multiplication', async () => {
    // jeudi en cours, n = 3, 0,10 € terminé, 2 jours restants : 10 × 2 / 3 = 6,67 centimes → 7 (et non 3 × 2 = 6).
    await insererTransactions(base, [tx('2026-11-23', '0.10', 'Commercial A')]);
    expect((await synthese('2026-11-26', '2026-11-26')).projection).toBe('0.17');
  });

  it('arrondi au centime, demi vers le haut, y compris pour un CA net négatif', async () => {
    // mercredi en cours, n = 2, 3 jours restants : ±1 centime × 3 / 2 = ±1,5 centime → +2 et −1.
    await insererTransactions(base, [tx('2026-11-23', '0.01', 'Commercial A')]);
    expect((await synthese('2026-11-25', '2026-11-25')).projection).toBe('0.03');
    await viderDonneesCa(base);
    await insererCommerciaux(base);
    await insererTransactions(base, [tx('2026-11-23', '-0.01', 'Commercial A', 'desinscription')]);
    expect((await synthese('2026-11-25', '2026-11-25')).projection).toBe('-0.02');
  });

  it('retire un jour férié des jours ouvrés (11 novembre 2026, un mercredi en cours)', async () => {
    await insererTransactions(base, [tx('2026-11-09', '1200.00', 'Commercial A'), tx('2026-11-10', '1200.00', 'Commercial A')]);
    const s = await synthese('2026-11-11', '2026-11-11');
    expect(s).toMatchObject({ jours_ouvres_semaine: 4, jours_ouvres_termines: 2, jours_ouvres_restants: 2 });
    expect(s.projection).toBe('4800.00');
  });

  it('semaine à venir : pas de projection ; au-delà de l’objectif, reste à faire à zéro', async () => {
    expect((await synthese('2026-12-14', '2026-12-13')).projection).toBeNull();
    await insererTransactions(base, [tx('2026-11-23', '14000.00', 'Commercial A')]);
    expect((await synthese('2026-11-23', '2026-12-31')).reste_a_faire).toBe('0.00');
  });

  it('semaine passée : la projection est le CA réalisé, week-end compris', async () => {
    await insererTransactions(base, [tx('2026-11-24', '777.77', 'Commercial B'), tx('2026-11-29', '22.23', 'Commercial B')]);
    expect((await synthese('2026-11-24', '2026-12-31')).projection).toBe('800.00');
  });
});

describe('jours fériés (reconnaissance §7) et jours ouvrés (C6)', () => {
  // Dates de l'API officielle calendrier.api.gouv.fr (zone métropole), relevées au lot 0.
  const MOBILES: [number, string, string, string][] = [
    [2024, '2024-04-01', '2024-05-09', '2024-05-20'],
    [2025, '2025-04-21', '2025-05-29', '2025-06-09'],
    [2026, '2026-04-06', '2026-05-14', '2026-05-25'],
    [2027, '2027-03-29', '2027-05-06', '2027-05-17'],
  ];
  it.each(MOBILES)('%i : 8 fêtes fixes, lundi de Pâques, Ascension et lundi de Pentecôte', async (annee, paques, ascension, pentecote) => {
    const { rows } = await base.query<{ jour: string }>('select jour::text from jours_feries($1) order by jour', [annee]);
    const fixes = ['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'].map((md) => `${annee}-${md}`);
    expect(rows.map((r) => r.jour)).toEqual([...fixes, paques, ascension, pentecote].sort());
  });

  it.each([
    ['2026-11-11', false, 'férié'],
    ['2026-11-14', false, 'samedi'],
    ['2026-11-15', false, 'dimanche'],
    ['2026-11-12', true, 'jeudi ordinaire'],
    ['2026-12-01', true, 'premier jour du mois'],
    ['2026-11-30', true, 'dernier jour du mois'],
    ['2026-12-25', false, 'Noël'],
  ])('est_jour_ouvre(%s) = %s (%s)', async (jour, attendu) => {
    const { rows } = await base.query<{ o: boolean }>('select est_jour_ouvre($1::date) as o', [jour]);
    expect(rows[0]?.o).toBe(attendu);
  });
});

describe('anomalies du référentiel commerciaux (fail-closed signalé)', () => {
  it('signale un actif au périmètre vide ou inconnu et un nom en double, jamais un inactif', async () => {
    await insererCommerciaux(base, [{ record_id: 'recDOUBLON000001', hubspot_name: 'COMMERCIAL B', perimetre: 'freelance' }]);
    await base.exec(`insert into airtable_commerciaux (record_id, hubspot_name, statut, perimetre) values ('recANCIEN0000001', 'Ancien Z', 'plus_actif', null)`);
    const { rows } = await base.query<{ commercial_record_id: string; motif: string }>(
      'select commercial_record_id, motif from anomalies_commerciaux() order by motif, commercial_record_id',
    );
    expect(rows).toEqual([
      { commercial_record_id: B, motif: 'nom_en_double' },
      { commercial_record_id: 'recDOUBLON000001', motif: 'nom_en_double' },
      { commercial_record_id: 'recCOMMERCIALV01', motif: 'perimetre_vide_ou_inconnu' },
    ]);
  });

  it('les commerciaux factices couvrent les quatre périmètres et le vide', () => {
    expect(new Set(COMMERCIAUX.map((c) => c.perimetre))).toEqual(new Set(['equipe', 'equipe_ca_seulement', 'freelance', 'hors_dashboard', null]));
  });
});

import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';
import { appelAircall, appelFlunter, insererCommerciauxAppels, insererUtilisateursAircall, utilisateurFlunter, viderAppels } from '../aide/donnees-appels';
import { insererCommerciaux, insererTransactions, tx, viderDonneesCa, type TransactionFactice } from '../aide/donnees-ca';

/*
 * Lot 4 : comparaisons à périmètre égal, projection du mois (C12), ventes et panier
 * moyen (C13), même semaine ISO N-1 (C14), couverture N-1 (D1), historique et
 * moyennes d'activité. Horloge simulée : « aujourd'hui » est toujours passé en
 * argument. Toutes les données sont inventées.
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

/** Heure de création native de la table Transactions (D1), comme la vraie collecte la pose sur chaque ligne. */
const CREATION_TABLE = '2025-12-10T17:23:46Z';

/**
 * Réglage « début de couverture N-1 » (Q21, décision de Déthié du 11/12/2026) : stocké en
 * base au format AAAAMMJJ. Remis à sa valeur initiale avant chaque test (base partagée).
 */
const CLE_COUVERTURE = 'debut_couverture_n1';
async function reglerDebutCouverture(jour: string): Promise<void> {
  await base.query('update reglages set valeur = $1 where cle = $2', [Number(jour.replaceAll('-', '')), CLE_COUVERTURE]);
}
beforeEach(async () => {
  await base.query(
    `insert into reglages (cle, valeur, unite, libelle) values ($1, 20260201, 'date (AAAAMMJJ)', 'réinitialisé par le test')
       on conflict (cle) do update set valeur = 20260201`,
    [CLE_COUVERTURE],
  );
});

async function transactions(liste: TransactionFactice[], creeLe = CREATION_TABLE): Promise<void> {
  await insererTransactions(base, liste);
  await base.query('update airtable_transactions set cree_le = $1 where cree_le is null', [creeLe]);
}

type LigneComparaison = {
  ca: string | null;
  ca_reference: string | null;
  ecart: string | null;
  ecart_pct: string | null;
};
type Comparaison = {
  debut: string;
  fin: string;
  ref_debut: string | null;
  ref_fin: string | null;
  k: number;
  k_reference: number;
  dernier_jour: string | null;
  ref_dernier_jour: string | null;
  disponible: boolean;
  motif: string | null;
  couverture: string | null;
  lignes: Map<string, LigneComparaison>;
};

async function comparer(reference: string, jour: string, aujourdhui: string): Promise<Comparaison> {
  const { rows } = await base.query<
    Omit<Comparaison, 'lignes'> & LigneComparaison & { bloc: string; ligne: string; commercial_record_id: string | null }
  >(
    `select debut::text, fin::text, ref_debut::text, ref_fin::text, k, k_reference, dernier_jour::text, ref_dernier_jour::text,
            disponible, motif, couverture::text, bloc, ligne, commercial_record_id,
            ca::text, ca_reference::text, ecart::text, ecart_pct::text
       from comparaison_ca($1, $2::date, $3::date)`,
    [reference, jour, aujourdhui],
  );
  const r = rows[0]!;
  return {
    debut: r.debut,
    fin: r.fin,
    ref_debut: r.ref_debut,
    ref_fin: r.ref_fin,
    k: r.k,
    k_reference: r.k_reference,
    dernier_jour: r.dernier_jour,
    ref_dernier_jour: r.ref_dernier_jour,
    disponible: r.disponible,
    motif: r.motif,
    couverture: r.couverture,
    lignes: new Map(
      rows.map((l) => [
        l.ligne === 'commercial' ? l.commercial_record_id! : l.bloc,
        { ca: l.ca, ca_reference: l.ca_reference, ecart: l.ecart, ecart_pct: l.ecart_pct },
      ]),
    ),
  };
}

describe('couverture N-1 (D1) : lue dans les données, jamais écrite en dur', () => {
  // Réglage reculé au 01/01/2025 : seule la règle des données (plus ancienne création) joue ici.
  beforeEach(async () => {
    await viderDonneesCa(base);
    await insererCommerciaux(base);
    await reglerDebutCouverture('2025-01-01');
  });

  it('commence le jour de Paris de la plus ancienne création de transaction', async () => {
    await transactions([tx('2026-01-05', '10.00', 'Commercial A')], '2025-12-10T17:23:46Z');
    const { rows } = await base.query<{ c: string }>('select couverture_ca()::text as c');
    expect(rows[0]?.c).toBe('2025-12-10');
  });

  it('prend le jour de Paris, pas le jour UTC (23:30 UTC le 09/12 = 00:30 le 10/12 à Paris)', async () => {
    await transactions([tx('2026-01-05', '10.00', 'Commercial A')], '2025-12-09T23:30:00Z');
    const { rows } = await base.query<{ c: string }>('select couverture_ca()::text as c');
    expect(rows[0]?.c).toBe('2025-12-10');
  });

  it('suit les données : une création plus ancienne avance la couverture', async () => {
    await transactions([tx('2026-01-05', '10.00', 'Commercial A')], '2025-12-10T17:23:46Z');
    await transactions([tx('2026-01-06', '10.00', 'Commercial A')], '2025-12-01T09:00:00Z');
    await base.query(`update airtable_transactions set cree_le = '2025-12-01T09:00:00Z' where date_ca = '2026-01-06'`);
    const { rows } = await base.query<{ c: string }>('select couverture_ca()::text as c');
    expect(rows[0]?.c).toBe('2025-12-01');
  });

  it('sans aucune transaction datée de création, rien n’est couvert', async () => {
    const { rows } = await base.query<{ c: string | null; couverte: boolean }>(
      `select couverture_ca()::text as c, periode_couverte('2026-06-01') as couverte`,
    );
    expect(rows[0]).toEqual({ c: null, couverte: false });
  });

  it.each([
    ['2025-12-09', false],
    ['2025-12-10', true],
    ['2025-12-11', true],
  ])('frontière : une période qui commence le %s est couverte : %s', async (debut, attendu) => {
    await transactions([tx('2026-01-05', '10.00', 'Commercial A')]);
    const { rows } = await base.query<{ couverte: boolean }>('select periode_couverte($1::date) as couverte', [debut]);
    expect(rows[0]?.couverte).toBe(attendu);
  });

  it('semaine ISO 50 de 2025 (08 au 14/12, en partie avant la couverture) : N-1 non disponible pour la semaine 50 de 2026', async () => {
    await transactions([tx('2025-12-11', '500.00', 'Commercial A'), tx('2026-12-07', '100.00', 'Commercial A')]);
    const c = await comparer('semaine_n1', '2026-12-11', '2026-12-11');
    expect(c).toMatchObject({ ref_debut: '2025-12-08', disponible: false, motif: 'reference_non_couverte', couverture: '2025-12-10' });
    expect(c.lignes.get('equipe')).toEqual({ ca: '100.00', ca_reference: null, ecart: null, ecart_pct: null });
  });

  it('semaine ISO 51 de 2025 (15/12, entièrement couverte) : N-1 disponible pour la semaine 51 de 2026', async () => {
    await transactions([tx('2025-12-15', '500.00', 'Commercial A'), tx('2026-12-14', '400.00', 'Commercial A')]);
    const c = await comparer('semaine_n1', '2026-12-15', '2026-12-15');
    expect(c).toMatchObject({ ref_debut: '2025-12-15', k: 1, k_reference: 1, disponible: true, motif: null });
    expect(c.lignes.get('equipe')).toEqual({ ca: '400.00', ca_reference: '500.00', ecart: '-100.00', ecart_pct: '-20.0' });
  });

  it('le même mois N-1 non couvert (décembre 2025) n’est jamais comparé sur une référence tronquée', async () => {
    await transactions([tx('2025-12-15', '500.00', 'Commercial A'), tx('2026-12-01', '400.00', 'Commercial A')]);
    const c = await comparer('mois_n1', '2026-12-11', '2026-12-11');
    expect(c).toMatchObject({ ref_debut: '2025-12-01', disponible: false, motif: 'reference_non_couverte' });
    expect(c.lignes.get('equipe')?.ca_reference).toBeNull();
  });
});

describe('couverture N-1 effective : la plus tardive du réglage (01/02/2026, Q21) et des données', () => {
  beforeEach(async () => {
    await viderDonneesCa(base);
    await insererCommerciaux(base);
  });

  it('le réglage existe en base, au 01/02/2026, avec unité et libellé explicites', async () => {
    const { rows } = await base.query<{ valeur: string; unite: string; libelle: string }>(
      `select valeur::text, unite, libelle from reglages where cle = 'debut_couverture_n1'`,
    );
    // La base est partagée : on relit la valeur posée par la migration dans une base neuve.
    const neuve = await creerBaseMigree();
    const { rows: initiales } = await neuve.query<{ valeur: string; unite: string; libelle: string }>(
      `select valeur::text, unite, libelle from reglages where cle = 'debut_couverture_n1'`,
    );
    await neuve.close();
    expect(rows).toHaveLength(1);
    expect(initiales[0]).toMatchObject({ valeur: '20260201.00', unite: 'date (AAAAMMJJ)' });
    expect(initiales[0]?.libelle).toMatch(/ventes sont complètes à partir de cette date/);
  });

  it('données depuis le 10/12/2025, réglage au 01/02/2026 : couverture au 01/02/2026', async () => {
    await transactions([tx('2026-01-05', '10.00', 'Commercial A')]);
    const { rows } = await base.query<{ c: string }>('select couverture_ca()::text as c');
    expect(rows[0]?.c).toBe('2026-02-01');
  });

  it('données plus tardives que le réglage : les données l’emportent', async () => {
    await transactions([tx('2026-03-02', '10.00', 'Commercial A')], '2026-03-01T09:00:00Z');
    const { rows } = await base.query<{ c: string }>('select couverture_ca()::text as c');
    expect(rows[0]?.c).toBe('2026-03-01');
  });

  it.each([
    ['2026-01-31', false],
    ['2026-02-01', true],
  ])('frontière du réglage : une période qui commence le %s est couverte : %s', async (debut, attendu) => {
    await transactions([tx('2026-01-05', '10.00', 'Commercial A')]);
    const { rows } = await base.query<{ couverte: boolean }>('select periode_couverte($1::date) as couverte', [debut]);
    expect(rows[0]?.couverte).toBe(attendu);
  });

  it('semaine ISO 5 de 2026 (26/01 au 01/02, à cheval sur la frontière) : N-1 non disponible pour la semaine 5 de 2027', async () => {
    await transactions([tx('2026-01-26', '500.00', 'Commercial A'), tx('2027-02-01', '100.00', 'Commercial A')]);
    const c = await comparer('semaine_n1', '2027-02-03', '2027-02-03');
    expect(c).toMatchObject({ ref_debut: '2026-01-26', disponible: false, motif: 'reference_non_couverte', couverture: '2026-02-01' });
    expect(c.lignes.get('equipe')).toEqual({ ca: '100.00', ca_reference: null, ecart: null, ecart_pct: null });
  });

  it('semaine ISO 6 de 2026 (02/02, entièrement couverte) : N-1 disponible pour la semaine 6 de 2027', async () => {
    await transactions([tx('2026-02-02', '500.00', 'Commercial A'), tx('2027-02-08', '400.00', 'Commercial A')]);
    const c = await comparer('semaine_n1', '2027-02-09', '2027-02-09');
    expect(c).toMatchObject({ ref_debut: '2026-02-02', k: 1, k_reference: 1, disponible: true, motif: null });
    expect(c.lignes.get('equipe')).toEqual({ ca: '400.00', ca_reference: '500.00', ecart: '-100.00', ecart_pct: '-20.0' });
  });

  it('même mois N-1 de janvier 2027 (janvier 2026, incomplet) : N-1 non disponible, aucun chiffre de référence', async () => {
    await transactions([tx('2026-01-05', '100.00', 'Commercial A'), tx('2027-01-04', '300.00', 'Commercial A')]);
    const c = await comparer('mois_n1', '2027-01-06', '2027-01-06');
    expect(c).toMatchObject({ ref_debut: '2026-01-01', disponible: false, motif: 'reference_non_couverte', couverture: '2026-02-01' });
    expect(c.lignes.get('equipe')).toEqual({ ca: '300.00', ca_reference: null, ecart: null, ecart_pct: null });
  });

  it('même mois N-1 de février 2027 (février 2026, couvert) : comparé à date équivalente', async () => {
    await transactions([
      tx('2026-02-02', '100.00', 'Commercial A'),
      tx('2026-02-03', '100.00', 'Commercial A'),
      tx('2026-02-04', '999.00', 'Commercial A'),
      tx('2027-02-01', '300.00', 'Commercial A'),
      tx('2027-02-02', '300.00', 'Commercial A'),
    ]);
    const c = await comparer('mois_n1', '2027-02-03', '2027-02-03');
    expect(c).toMatchObject({ ref_debut: '2026-02-01', k: 2, k_reference: 2, ref_dernier_jour: '2026-02-03', disponible: true, motif: null });
    expect(c.lignes.get('equipe')).toMatchObject({ ca: '600.00', ca_reference: '200.00', ecart: '400.00', ecart_pct: '200.0' });
  });

  it('un réglage modifié en base est pris en compte sans changer le code', async () => {
    await transactions([tx('2025-12-15', '500.00', 'Commercial A'), tx('2026-12-14', '400.00', 'Commercial A')]);
    const avant = await comparer('semaine_n1', '2026-12-15', '2026-12-15');
    await reglerDebutCouverture('2025-12-15');
    const apres = await comparer('semaine_n1', '2026-12-15', '2026-12-15');
    expect(avant).toMatchObject({ disponible: false, motif: 'reference_non_couverte', couverture: '2026-02-01' });
    expect(apres).toMatchObject({ disponible: true, motif: null, couverture: '2025-12-15' });
    expect(apres.lignes.get('equipe')).toMatchObject({ ca: '400.00', ca_reference: '500.00' });
  });

  it('réglage absent : rien n’est couvert (fail-closed), jamais un chiffre sur une référence douteuse', async () => {
    await transactions([tx('2026-03-02', '10.00', 'Commercial A')]);
    await base.query(`delete from reglages where cle = 'debut_couverture_n1'`);
    const { rows } = await base.query<{ c: string | null; couverte: boolean }>(
      `select couverture_ca()::text as c, periode_couverte('2026-06-01') as couverte`,
    );
    expect(rows[0]).toEqual({ c: null, couverte: false });
  });

  it('refuse un réglage qui n’est pas une date AAAAMMJJ valide', async () => {
    await expect(base.query(`update reglages set valeur = 20260231 where cle = 'debut_couverture_n1'`)).rejects.toThrow();
    await expect(base.query(`update reglages set valeur = 2026020.5 where cle = 'debut_couverture_n1'`)).rejects.toThrow();
  });
});

describe('lundi de la même semaine ISO N-1 (C14)', () => {
  it.each([
    ['2026-12-07', '2025-12-08'], // semaine 50
    ['2027-01-04', '2025-12-29'], // semaine 1 de 2027 → semaine 1 de 2026, qui commence en 2025
    ['2025-12-29', '2024-12-30'], // semaine 1 de 2026 → semaine 1 de 2025
    ['2026-12-28', null], // semaine 53 de 2026 : 2025 n'en a que 52
    ['2026-12-31', null], // un jeudi de la semaine 53 : même réponse
  ])('%s → %s', async (jour, attendu) => {
    const { rows } = await base.query<{ l: string | null }>('select lundi_semaine_n1($1::date)::text as l', [jour]);
    expect(rows[0]?.l).toBe(attendu);
  });
});

describe('comparaisons à périmètre égal (brief) : k premiers jours ouvrés terminés', () => {
  beforeEach(async () => {
    await viderDonneesCa(base);
    await insererCommerciaux(base);
  });

  // Semaine en cours du 23 au 29/11/2026, semaine précédente du 16 au 22/11/2026.
  const SEMAINES = (): TransactionFactice[] => [
    tx('2026-11-16', '100.00', 'Commercial A'),
    tx('2026-11-17', '100.00', 'Commercial A'),
    tx('2026-11-18', '100.00', 'Commercial A'),
    tx('2026-11-19', '100.00', 'Commercial A'),
    tx('2026-11-20', '700.00', 'Commercial A'), // vendredi de référence
    tx('2026-11-21', '5000.00', 'Commercial A'), // samedi de référence
    tx('2026-11-22', '5000.00', 'Commercial B'), // dimanche de référence
    tx('2026-11-23', '150.00', 'Commercial A'),
    tx('2026-11-24', '150.00', 'Commercial A'),
    tx('2026-11-25', '150.00', 'Commercial A'),
    tx('2026-11-26', '150.00', 'Commercial A'),
    tx('2026-11-27', '999.00', 'Commercial A'), // vendredi en cours
    tx('2026-11-28', '3333.00', 'Commercial B'), // samedi
  ];

  it('un lundi : aucun jour ouvré écoulé (k = 0), pas de comparaison', async () => {
    await transactions(SEMAINES());
    const c = await comparer('semaine_precedente', '2026-11-23', '2026-11-23');
    expect(c).toMatchObject({ k: 0, disponible: false, motif: 'aucun_jour_ecoule' });
    expect(c.lignes.get('equipe')).toEqual({ ca: '0.00', ca_reference: null, ecart: null, ecart_pct: null });
  });

  it('un mardi : lundi contre lundi (k = 1)', async () => {
    await transactions(SEMAINES());
    const c = await comparer('semaine_precedente', '2026-11-24', '2026-11-24');
    expect(c).toMatchObject({ k: 1, k_reference: 1, dernier_jour: '2026-11-23', ref_dernier_jour: '2026-11-16', disponible: true });
    expect(c.lignes.get(A)).toEqual({ ca: '150.00', ca_reference: '100.00', ecart: '50.00', ecart_pct: '50.0' });
  });

  it('un vendredi : lundi à jeudi des deux côtés (k = 4), aujourd’hui exclu, vendredi de référence exclu', async () => {
    await transactions(SEMAINES());
    const c = await comparer('semaine_precedente', '2026-11-27', '2026-11-27');
    expect(c).toMatchObject({ k: 4, k_reference: 4, ref_dernier_jour: '2026-11-19' });
    expect(c.lignes.get('equipe')).toEqual({ ca: '600.00', ca_reference: '400.00', ecart: '200.00', ecart_pct: '50.0' });
  });

  it('un samedi : les cinq jours ouvrés (k = 5), le week-end n’entre d’aucun côté', async () => {
    await transactions(SEMAINES());
    const c = await comparer('semaine_precedente', '2026-11-28', '2026-11-28');
    expect(c).toMatchObject({ k: 5, k_reference: 5 });
    expect(c.lignes.get('equipe')).toEqual({ ca: '1599.00', ca_reference: '1100.00', ecart: '499.00', ecart_pct: '45.4' });
    expect(c.lignes.get(B)).toEqual({ ca: '0.00', ca_reference: '0.00', ecart: '0.00', ecart_pct: null });
  });

  it('le dimanche suivant, le CA du samedi reste hors comparaison', async () => {
    await transactions(SEMAINES());
    const c = await comparer('semaine_precedente', '2026-11-29', '2026-11-29');
    expect(c.lignes.get('equipe')).toMatchObject({ ca: '1599.00', ca_reference: '1100.00' });
  });

  it('compte les jours ouvrés par rang, pas par jour de la semaine : mercredi 11/11 férié', async () => {
    await transactions([
      tx('2026-11-02', '10.00', 'Commercial A'),
      tx('2026-11-03', '20.00', 'Commercial A'),
      tx('2026-11-04', '40.00', 'Commercial A'),
      tx('2026-11-05', '80.00', 'Commercial A'), // 4e jour ouvré de la référence : exclu
      tx('2026-11-09', '1.00', 'Commercial A'),
      tx('2026-11-10', '2.00', 'Commercial A'),
      tx('2026-11-11', '4.00', 'Commercial A'), // férié
      tx('2026-11-12', '8.00', 'Commercial A'),
    ]);
    const c = await comparer('semaine_precedente', '2026-11-13', '2026-11-13');
    expect(c).toMatchObject({ k: 3, k_reference: 3, ref_dernier_jour: '2026-11-04' });
    expect(c.lignes.get(A)).toMatchObject({ ca: '11.00', ca_reference: '70.00', ecart: '-59.00', ecart_pct: '-84.3' });
  });

  it('référence à 0 € : écart en euros seulement, pas de pourcentage', async () => {
    await transactions([tx('2026-11-23', '150.00', 'Commercial A')]);
    const c = await comparer('semaine_precedente', '2026-11-24', '2026-11-24');
    expect(c.lignes.get(A)).toEqual({ ca: '150.00', ca_reference: '0.00', ecart: '150.00', ecart_pct: null });
  });

  it('référence négative (désinscriptions seules) : écart en euros, pas de pourcentage', async () => {
    await transactions([tx('2026-11-16', '-50.00', 'Commercial A', 'desinscription'), tx('2026-11-23', '150.00', 'Commercial A')]);
    const c = await comparer('semaine_precedente', '2026-11-24', '2026-11-24');
    expect(c.lignes.get(A)).toEqual({ ca: '150.00', ca_reference: '-50.00', ecart: '200.00', ecart_pct: null });
  });

  it('équipe du lot 2 : « CA seulement » dedans, freelances à part, non attribué hors équipe', async () => {
    await transactions([
      tx('2026-11-16', '100.00', 'Commercial C'),
      tx('2026-11-16', '1000.00', 'Freelance F'),
      tx('2026-11-16', '777.00', 'Direct DPC'),
      tx('2026-11-23', '300.00', 'Commercial C'),
      tx('2026-11-23', '2000.00', 'Freelance F'),
      tx('2026-11-23', '888.00', 'Direct DPC'),
    ]);
    const c = await comparer('semaine_precedente', '2026-11-24', '2026-11-24');
    expect(c.lignes.get('equipe')).toMatchObject({ ca: '300.00', ca_reference: '100.00' });
    expect(c.lignes.get(C)).toMatchObject({ ca: '300.00', ca_reference: '100.00' });
    expect(c.lignes.get('freelances')).toMatchObject({ ca: '2000.00', ca_reference: '1000.00' });
    expect(c.lignes.get(F)).toMatchObject({ ca: '2000.00', ca_reference: '1000.00' });
    expect(c.lignes.get('non_attribue')).toMatchObject({ ca: '888.00', ca_reference: '777.00' });
  });

  it('une semaine à venir : k = 0', async () => {
    const c = await comparer('semaine_precedente', '2026-12-14', '2026-12-11');
    expect(c).toMatchObject({ k: 0, motif: 'aucun_jour_ecoule' });
  });

  it('une semaine passée : tous ses jours ouvrés', async () => {
    await transactions(SEMAINES());
    const c = await comparer('semaine_precedente', '2026-11-24', '2026-12-11');
    expect(c).toMatchObject({ k: 5, k_reference: 5 });
    expect(c.lignes.get(A)).toMatchObject({ ca: '1599.00', ca_reference: '1100.00' });
  });

  describe('passage d’année (semaines ISO 1 et 53)', () => {
    it('semaine 53 de 2026 : même semaine N-1 inexistante', async () => {
      await transactions([tx('2026-12-28', '10.00', 'Commercial A')]);
      const c = await comparer('semaine_n1', '2026-12-31', '2026-12-31');
      expect(c).toMatchObject({ ref_debut: null, disponible: false, motif: 'semaine_absente_n1' });
    });

    it('semaine 1 de 2027 : comparée à la semaine 1 de 2026, qui commence le lundi 29/12/2025 (réglage reculé)', async () => {
      await reglerDebutCouverture('2025-01-01');
      await transactions([
        tx('2025-12-29', '200.00', 'Commercial A'),
        tx('2025-12-30', '200.00', 'Commercial A'),
        tx('2025-12-31', '999.00', 'Commercial A'),
        tx('2027-01-04', '50.00', 'Commercial A'),
        tx('2027-01-05', '50.00', 'Commercial A'),
      ]);
      const c = await comparer('semaine_n1', '2027-01-06', '2027-01-06');
      expect(c).toMatchObject({ ref_debut: '2025-12-29', ref_fin: '2026-01-04', k: 2, k_reference: 2, disponible: true });
      expect(c.lignes.get('equipe')).toMatchObject({ ca: '100.00', ca_reference: '400.00', ecart: '-300.00', ecart_pct: '-75.0' });
    });

    it('semaine précédente de la semaine 1 de 2027 : semaine 53 de 2026, 1er janvier férié', async () => {
      await transactions([
        tx('2026-12-28', '1.00', 'Commercial A'),
        tx('2026-12-29', '2.00', 'Commercial A'),
        tx('2026-12-30', '4.00', 'Commercial A'),
        tx('2027-01-04', '5.00', 'Commercial A'),
        tx('2027-01-05', '5.00', 'Commercial A'),
      ]);
      const c = await comparer('semaine_precedente', '2027-01-06', '2027-01-06');
      expect(c).toMatchObject({ ref_debut: '2026-12-28', k: 2, k_reference: 2, ref_dernier_jour: '2026-12-29' });
      expect(c.lignes.get(A)).toMatchObject({ ca: '10.00', ca_reference: '3.00' });
    });
  });

  describe('mois', () => {
    it('premier jour du mois (mardi 01/12/2026) : k = 0, pas de comparaison', async () => {
      await transactions([tx('2026-12-01', '10.00', 'Commercial A'), tx('2026-11-02', '10.00', 'Commercial A')]);
      const c = await comparer('mois_precedent', '2026-12-01', '2026-12-01');
      expect(c).toMatchObject({ debut: '2026-12-01', fin: '2026-12-31', k: 0, motif: 'aucun_jour_ecoule' });
    });

    it('premier jour du mois un samedi (01/08/2026) : k = 0, et toujours 0 le lundi 03/08', async () => {
      expect((await comparer('mois_precedent', '2026-08-01', '2026-08-01')).k).toBe(0);
      expect((await comparer('mois_precedent', '2026-08-03', '2026-08-03')).k).toBe(0);
    });

    it('mardi 04/08/2026 : lundi 03/08 face au premier jour ouvré de juillet (mercredi 01/07)', async () => {
      await transactions([tx('2026-07-01', '300.00', 'Commercial B'), tx('2026-07-02', '999.00', 'Commercial B'), tx('2026-08-03', '330.00', 'Commercial B')]);
      const c = await comparer('mois_precedent', '2026-08-04', '2026-08-04');
      expect(c).toMatchObject({ ref_debut: '2026-07-01', k: 1, k_reference: 1, ref_dernier_jour: '2026-07-01' });
      expect(c.lignes.get(B)).toMatchObject({ ca: '330.00', ca_reference: '300.00', ecart: '30.00', ecart_pct: '10.0' });
    });

    it('mois avec fériés (mai 2026) face à avril (lundi de Pâques) : fériés exclus des deux côtés', async () => {
      await transactions([
        tx('2026-04-01', '10.00', 'Commercial A'),
        tx('2026-04-02', '10.00', 'Commercial A'),
        tx('2026-04-03', '10.00', 'Commercial A'),
        tx('2026-04-06', '5000.00', 'Commercial A'), // lundi de Pâques
        tx('2026-04-07', '10.00', 'Commercial A'),
        tx('2026-04-08', '10.00', 'Commercial A'),
        tx('2026-04-09', '5000.00', 'Commercial A'), // 6e jour ouvré d'avril
        tx('2026-05-01', '7000.00', 'Commercial A'), // fête du travail
        tx('2026-05-04', '20.00', 'Commercial A'),
        tx('2026-05-05', '20.00', 'Commercial A'),
        tx('2026-05-06', '20.00', 'Commercial A'),
        tx('2026-05-07', '20.00', 'Commercial A'),
        tx('2026-05-08', '7000.00', 'Commercial A'), // victoire 1945
        tx('2026-05-11', '20.00', 'Commercial A'),
        tx('2026-05-12', '7000.00', 'Commercial A'), // aujourd'hui
      ]);
      const c = await comparer('mois_precedent', '2026-05-12', '2026-05-12');
      expect(c).toMatchObject({ k: 5, k_reference: 5, dernier_jour: '2026-05-11', ref_dernier_jour: '2026-04-08' });
      expect(c.lignes.get(A)).toMatchObject({ ca: '100.00', ca_reference: '50.00', ecart: '50.00', ecart_pct: '100.0' });
    });

    it('référence plus courte que k : comparée à tous ses jours ouvrés (mars 2026, k = 21, février en a 20)', async () => {
      await transactions([tx('2026-02-27', '10.00', 'Commercial A'), tx('2026-03-30', '20.00', 'Commercial A')]);
      const c = await comparer('mois_precedent', '2026-03-31', '2026-03-31');
      expect(c).toMatchObject({ k: 21, k_reference: 20, ref_dernier_jour: '2026-02-27', disponible: true });
      expect(c.lignes.get(A)).toMatchObject({ ca: '20.00', ca_reference: '10.00' });
    });

    it('même mois N-1 couvert (réglage reculé) : janvier 2027 face à janvier 2026, 1er janvier férié des deux côtés', async () => {
      await reglerDebutCouverture('2025-01-01');
      await transactions([
        tx('2026-01-02', '100.00', 'Commercial A'),
        tx('2026-01-05', '100.00', 'Commercial A'),
        tx('2026-01-06', '999.00', 'Commercial A'),
        tx('2027-01-04', '300.00', 'Commercial A'),
        tx('2027-01-05', '300.00', 'Commercial A'),
      ]);
      const c = await comparer('mois_n1', '2027-01-06', '2027-01-06');
      expect(c).toMatchObject({ ref_debut: '2026-01-01', k: 2, k_reference: 2, ref_dernier_jour: '2026-01-05', disponible: true });
      expect(c.lignes.get('equipe')).toMatchObject({ ca: '600.00', ca_reference: '200.00', ecart: '400.00', ecart_pct: '200.0' });
    });

    it('même mois N-1 avant la couverture (mai 2025) : N-1 non disponible', async () => {
      await transactions([tx('2026-05-04', '20.00', 'Commercial A')]);
      const c = await comparer('mois_n1', '2026-05-12', '2026-05-12');
      expect(c).toMatchObject({ ref_debut: '2025-05-01', disponible: false, motif: 'reference_non_couverte' });
    });
  });

  it('refuse une référence inconnue', async () => {
    await expect(comparer('trimestre', '2026-11-24', '2026-11-24')).rejects.toThrow(/référence inconnue/);
  });

  it('pourcentage arrondi à une décimale, demi vers le haut', async () => {
    // 1,25 % exactement : 81,00 face à 80,00 → +1,3 (et non 1,2).
    await transactions([tx('2026-11-16', '80.00', 'Commercial A'), tx('2026-11-23', '81.00', 'Commercial A')]);
    expect((await comparer('semaine_precedente', '2026-11-24', '2026-11-24')).lignes.get(A)?.ecart_pct).toBe('1.3');
  });
});

describe('ventes et panier moyen (C13)', () => {
  beforeEach(async () => {
    await viderDonneesCa(base);
    await insererCommerciaux(base);
  });

  type Vente = { bloc: string; ligne: string; commercial_record_id: string | null; ca: string; nb_ventes: number; panier_moyen: string | null };
  async function ventes(debut: string, fin: string, aujourdhui = '2026-12-31'): Promise<Map<string, Vente>> {
    const { rows } = await base.query<Vente>(
      `select bloc, ligne, commercial_record_id, ca::text, nb_ventes, panier_moyen::text from ventes_par_ligne($1::date, $2::date, $3::date)`,
      [debut, fin, aujourdhui],
    );
    return new Map(rows.map((l) => [l.ligne === 'commercial' ? l.commercial_record_id! : l.bloc, l]));
  }

  it('une vente = inscription ou devis au montant strictement positif ; panier = CA net ÷ ventes', async () => {
    await transactions([
      tx('2026-11-02', '100.00', 'Commercial A', 'inscription'),
      tx('2026-11-03', '50.00', 'Commercial A', 'devis'),
      tx('2026-11-04', '-30.00', 'Commercial A', 'desinscription'),
      tx('2026-11-05', '0.00', 'Commercial A', 'inscription'),
      tx('2026-11-06', '-10.00', 'Commercial A', 'inscription'),
    ]);
    expect((await ventes('2026-11-01', '2026-11-30')).get(A)).toMatchObject({ ca: '110.00', nb_ventes: 2, panier_moyen: '55.00' });
  });

  it('période sans vente : aucun panier (ni division par zéro, ni 0 €)', async () => {
    await transactions([tx('2026-11-04', '-30.00', 'Commercial B', 'desinscription')]);
    const v = await ventes('2026-11-01', '2026-11-30');
    expect(v.get(B)).toMatchObject({ ca: '-30.00', nb_ventes: 0, panier_moyen: null });
    expect(v.get(A)).toMatchObject({ ca: '0.00', nb_ventes: 0, panier_moyen: null });
  });

  it('arrondi au centime, demi vers le haut : 200,00 € pour 3 ventes → 66,67 ; 0,05 € pour 2 → 0,03', async () => {
    await transactions([
      tx('2026-11-02', '100.00', 'Commercial A'),
      tx('2026-11-02', '50.00', 'Commercial A'),
      tx('2026-11-02', '50.00', 'Commercial A'),
      tx('2026-11-02', '0.02', 'Commercial B'),
      tx('2026-11-02', '0.03', 'Commercial B'),
    ]);
    const v = await ventes('2026-11-01', '2026-11-30');
    expect(v.get(A)?.panier_moyen).toBe('66.67');
    expect(v.get(B)?.panier_moyen).toBe('0.03');
  });

  it('totaux par bloc : équipe (CA seulement compris), freelances, total général', async () => {
    await transactions([
      tx('2026-11-02', '100.00', 'Commercial A'),
      tx('2026-11-02', '300.00', 'Commercial C'),
      tx('2026-11-02', '1000.00', 'Freelance F'),
      tx('2026-11-02', '50.00', 'Direct DPC'),
    ]);
    const v = await ventes('2026-11-01', '2026-11-30');
    expect(v.get('equipe')).toMatchObject({ ca: '400.00', nb_ventes: 2, panier_moyen: '200.00' });
    expect(v.get('freelances')).toMatchObject({ ca: '1000.00', nb_ventes: 1, panier_moyen: '1000.00' });
    expect(v.get('total')).toMatchObject({ ca: '1450.00', nb_ventes: 4, panier_moyen: '362.50' });
  });
});

describe('vue mois : projection de fin de mois (C12)', () => {
  beforeEach(async () => {
    await viderDonneesCa(base);
    await insererCommerciaux(base);
  });

  type SyntheseMois = {
    debut: string;
    fin: string;
    ca_equipe: string;
    jours_ouvres_periode: number;
    jours_ouvres_termines: number;
    jours_ouvres_restants: number;
    ca_jours_termines: string;
    rythme: string | null;
    projection: string | null;
    projection_disponible_le: string | null;
  };
  async function syntheseMois(jour: string, aujourdhui: string): Promise<SyntheseMois> {
    const { rows } = await base.query<SyntheseMois>(
      `select debut::text, fin::text, ca_equipe::text, jours_ouvres_periode, jours_ouvres_termines, jours_ouvres_restants,
              ca_jours_termines::text, rythme::text, projection::text, projection_disponible_le::text
         from synthese_mois($1::date, $2::date)`,
      [jour, aujourdhui],
    );
    return rows[0]!;
  }

  const MAI = () => [
    tx('2026-05-01', '1000.00', 'Commercial A'), // férié terminé : dans la projection, pas dans le rythme
    tx('2026-05-04', '2000.00', 'Commercial A'),
    tx('2026-05-05', '2000.00', 'Commercial A'),
    tx('2026-05-06', '2000.00', 'Commercial B'),
    tx('2026-05-07', '2000.00', 'Commercial C'),
    tx('2026-05-09', '500.00', 'Commercial A'), // samedi
    tx('2026-05-11', '2000.00', 'Commercial A'),
    tx('2026-05-12', '3000.00', 'Commercial A'), // aujourd'hui : hors projection
    tx('2026-05-06', '9999.00', 'Freelance F'),
  ];

  it('mardi 12/05/2026 : n = 5, 12 jours ouvrés non terminés, projection 35 500,00', async () => {
    await transactions(MAI());
    expect(await syntheseMois('2026-05-12', '2026-05-12')).toEqual({
      debut: '2026-05-01',
      fin: '2026-05-31',
      ca_equipe: '14500.00',
      jours_ouvres_periode: 17,
      jours_ouvres_termines: 5,
      jours_ouvres_restants: 12,
      ca_jours_termines: '11500.00',
      rythme: '2000.00',
      projection: '35500.00',
      projection_disponible_le: '2026-05-05',
    });
  });

  it('premier jour du mois férié (vendredi 01/05/2026) : pas de projection, disponible le mardi 05/05', async () => {
    await transactions(MAI());
    expect(await syntheseMois('2026-05-01', '2026-05-01')).toMatchObject({ jours_ouvres_termines: 0, projection: null, projection_disponible_le: '2026-05-05' });
  });

  it('un seul arrondi, à la fin, demi vers le haut', async () => {
    // décembre 2026 : 22 jours ouvrés (25/12 férié). Le 04/12 : n = 3, 19 restants.
    // 100,00 / 3 × 19 = 633,333… → 633,33 ; total 733,33.
    await transactions([tx('2026-12-01', '50.00', 'Commercial A'), tx('2026-12-02', '50.00', 'Commercial A')]);
    expect(await syntheseMois('2026-12-04', '2026-12-04')).toMatchObject({ jours_ouvres_periode: 22, jours_ouvres_termines: 3, projection: '733.33' });
  });

  it('mois passé : la projection est le CA réalisé', async () => {
    await transactions(MAI());
    expect((await syntheseMois('2026-05-12', '2026-06-15')).projection).toBe('14500.00');
  });
});

describe('vue semaine : date à laquelle la projection devient disponible', () => {
  beforeEach(async () => {
    await viderDonneesCa(base);
    await insererCommerciaux(base);
  });

  async function disponibleLe(jour: string, aujourdhui: string): Promise<{ projection: string | null; d: string | null }> {
    const { rows } = await base.query<{ projection: string | null; d: string | null }>(
      'select projection::text, projection_disponible_le::text as d from synthese_semaine($1::date, $2::date)',
      [jour, aujourdhui],
    );
    return rows[0]!;
  }

  it('semaine à venir : pas « demain », mais le lendemain de son premier jour ouvré', async () => {
    expect(await disponibleLe('2026-12-14', '2026-12-11')).toEqual({ projection: null, d: '2026-12-15' });
  });

  it('lundi de Pâques férié : disponible le mercredi', async () => {
    expect(await disponibleLe('2026-04-07', '2026-04-07')).toEqual({ projection: null, d: '2026-04-08' });
  });

  it('la projection de la semaine (C11) est inchangée : cas 1 du lot 2', async () => {
    await transactions([tx('2026-11-23', '10000.00', 'Commercial A'), tx('2026-11-24', '12000.00', 'Commercial B'), tx('2026-11-25', '3000.00', 'Commercial A')]);
    expect(await disponibleLe('2026-11-25', '2026-11-25')).toEqual({ projection: '55000.00', d: '2026-11-24' });
  });
});

describe('vue mois : lignes, objectif et CA par jour', () => {
  beforeEach(async () => {
    await viderDonneesCa(base);
    await insererCommerciaux(base);
    await base.exec('delete from objectifs_mensuels');
  });

  it('objectif mensuel non renseigné : null, jamais inventé', async () => {
    await transactions([tx('2026-05-04', '20.00', 'Commercial A')]);
    const { rows } = await base.query<{ commercial_record_id: string; ca: string; nb_ventes: number; objectif: string | null }>(
      `select commercial_record_id, ca::text, nb_ventes, objectif::text from ca_mois('2026-05-12', '2026-05-12') where ligne = 'commercial'`,
    );
    expect(rows.find((r) => r.commercial_record_id === A)).toEqual({ commercial_record_id: A, ca: '20.00', nb_ventes: 1, objectif: null });
    expect(rows.every((r) => r.objectif === null)).toBe(true);
  });

  it('lit l’objectif du mois dans la table des objectifs mensuels', async () => {
    await base.exec(`insert into objectifs_mensuels (commercial_record_id, mois, montant) values ('${A}', '2026-05-01', 40000)`);
    const { rows } = await base.query<{ objectif: string | null }>(
      `select objectif::text from ca_mois('2026-05-12', '2026-05-12') where commercial_record_id = '${A}'`,
    );
    expect(rows[0]?.objectif).toBe('40000.00');
  });

  it('la table des objectifs mensuels refuse un mois qui n’est pas un premier jour', async () => {
    await expect(base.exec(`insert into objectifs_mensuels (commercial_record_id, mois, montant) values ('${A}', '2026-05-12', 1)`)).rejects.toThrow();
  });

  it('CA de l’équipe par jour du mois : fériés et week-end marqués, jours à venir vides (jamais 0)', async () => {
    await transactions([
      tx('2026-05-01', '1000.00', 'Commercial A'),
      tx('2026-05-04', '2000.00', 'Commercial A'),
      tx('2026-05-09', '500.00', 'Commercial B'),
      tx('2026-05-12', '300.00', 'Commercial A'),
      tx('2026-05-04', '9999.00', 'Freelance F'),
    ]);
    const { rows } = await base.query<{ jour: string; ouvre: boolean; ferie: string | null; week_end: boolean; termine: boolean; ca_equipe: string | null }>(
      `select jour::text, ouvre, ferie, week_end, termine, ca_equipe::text from ca_mois_par_jour('2026-05-12', '2026-05-12')`,
    );
    expect(rows).toHaveLength(31);
    const j = (jour: string) => rows.find((r) => r.jour === jour);
    expect(j('2026-05-01')).toEqual({ jour: '2026-05-01', ouvre: false, ferie: 'Fête du travail', week_end: false, termine: true, ca_equipe: '1000.00' });
    expect(j('2026-05-04')).toMatchObject({ ouvre: true, ca_equipe: '2000.00' });
    expect(j('2026-05-05')).toMatchObject({ ouvre: true, ca_equipe: '0.00' });
    expect(j('2026-05-09')).toMatchObject({ ouvre: false, week_end: true, ca_equipe: '500.00' });
    expect(j('2026-05-12')).toMatchObject({ termine: false, ca_equipe: '300.00' });
    expect(j('2026-05-13')).toMatchObject({ termine: false, ca_equipe: null });
  });
});

describe('historique hebdomadaire sur 12 mois glissants, superposé à N-1', () => {
  beforeEach(async () => {
    await viderDonneesCa(base);
    await insererCommerciaux(base);
  });

  type Semaine = {
    lundi: string;
    semaine_iso: number;
    en_cours: boolean;
    disponible: boolean;
    lundi_n1: string | null;
    n1_disponible: boolean;
    motif_n1: string | null;
    ca: string | null;
    ca_n1: string | null;
  };
  async function historique(aujourdhui: string, cle: string): Promise<Semaine[]> {
    const { rows } = await base.query<Semaine & { bloc: string; ligne: string; commercial_record_id: string | null }>(
      `select lundi::text, semaine_iso, en_cours, disponible, lundi_n1::text, n1_disponible, motif_n1, ca::text, ca_n1::text,
              bloc, ligne, commercial_record_id
         from historique_hebdo($1::date) order by lundi`,
      [aujourdhui],
    );
    return rows
      .filter((r) => (r.ligne === 'commercial' ? r.commercial_record_id === cle : r.bloc === cle))
      .map((r) => ({
        lundi: r.lundi,
        semaine_iso: r.semaine_iso,
        en_cours: r.en_cours,
        disponible: r.disponible,
        lundi_n1: r.lundi_n1,
        n1_disponible: r.n1_disponible,
        motif_n1: r.motif_n1,
        ca: r.ca,
        ca_n1: r.ca_n1,
      }));
  }

  it('52 semaines, de la semaine en cours aux 51 précédentes, la semaine en cours marquée', async () => {
    const s = await historique('2026-12-11', 'equipe');
    expect(s).toHaveLength(52);
    expect(s[0]?.lundi).toBe('2025-12-15');
    expect(s[51]).toMatchObject({ lundi: '2026-12-07', semaine_iso: 50, en_cours: true });
    expect(s.filter((x) => x.en_cours)).toHaveLength(1);
  });

  it('N-1 non couvert : absent (null) et signalé, jamais tracé à 0', async () => {
    await transactions([tx('2026-12-08', '100.00', 'Commercial A')]);
    const s = await historique('2026-12-11', A);
    expect(s[51]).toMatchObject({ lundi_n1: '2025-12-08', n1_disponible: false, motif_n1: 'reference_non_couverte', ca: '100.00', ca_n1: null });
  });

  it('même semaine ISO N-1 : la semaine 1 de 2027 face à celle de 2026 (29/12/2025, réglage reculé), la semaine 53 sans N-1', async () => {
    await reglerDebutCouverture('2025-01-01');
    await transactions([tx('2025-12-30', '70.00', 'Commercial A'), tx('2027-01-05', '90.00', 'Commercial A'), tx('2026-12-29', '5.00', 'Commercial A')]);
    const s = await historique('2027-01-13', A);
    const s1 = s.find((x) => x.lundi === '2027-01-04');
    const s53 = s.find((x) => x.lundi === '2026-12-28');
    expect(s1).toMatchObject({ semaine_iso: 1, lundi_n1: '2025-12-29', n1_disponible: true, motif_n1: null, ca: '90.00', ca_n1: '70.00' });
    expect(s53).toMatchObject({ semaine_iso: 53, lundi_n1: null, n1_disponible: false, motif_n1: 'semaine_absente_n1', ca: '5.00', ca_n1: null });
  });

  it('une semaine de l’année en cours non couverte est elle aussi absente, pas à 0', async () => {
    const s = await historique('2026-12-01', 'equipe');
    // 52 semaines jusqu'au 30/11/2026 : la première commence le 08/12/2025, avant la couverture.
    await transactions([tx('2026-01-05', '1.00', 'Commercial A')]);
    const t = await historique('2026-12-01', 'equipe');
    expect(s[0]?.lundi).toBe('2025-12-08');
    expect(t[0]).toMatchObject({ lundi: '2025-12-08', disponible: false, ca: null });
    // Réglage au 01/02/2026 : la semaine du 26/01 (à cheval) est absente, celle du 02/02 la première tracée.
    expect(t.find((x) => x.lundi === '2026-01-26')).toMatchObject({ disponible: false, ca: null });
    expect(t.find((x) => x.lundi === '2026-02-02')).toMatchObject({ disponible: true, ca: '0.00' });
    expect(t.filter((x) => !x.disponible)).toHaveLength(8);
  });

  it('chaque semaine porte la couverture effective, pour dire pourquoi un point manque', async () => {
    await transactions([tx('2026-01-05', '1.00', 'Commercial A')]);
    const { rows } = await base.query<{ couverture: string | null }>(`select distinct couverture::text from historique_hebdo('2026-12-01')`);
    expect(rows).toEqual([{ couverture: '2026-02-01' }]);
  });

  it('CA de la semaine : le même que la vue semaine (ca_semaine), week-end compris', async () => {
    await transactions([tx('2026-11-23', '10.00', 'Commercial A'), tx('2026-11-29', '5.55', 'Commercial A'), tx('2026-11-24', '7.00', 'Freelance F')]);
    const s = (await historique('2026-12-11', A)).find((x) => x.lundi === '2026-11-23');
    const { rows } = await base.query<{ ca: string }>(`select ca::text from ca_semaine('2026-11-23', '2026-12-11') where commercial_record_id = '${A}'`);
    expect(s?.ca).toBe(rows[0]?.ca);
    expect(s?.ca).toBe('15.55');
    expect((await historique('2026-12-11', 'freelances')).find((x) => x.lundi === '2026-11-23')?.ca).toBe('7.00');
  });
});

describe('moyennes d’activité de la semaine (brief)', () => {
  beforeEach(async () => {
    await viderDonneesCa(base);
    await viderAppels(base);
    await insererCommerciauxAppels(base);
    await insererUtilisateursAircall(base);
    await utilisateurFlunter(base, 'u-a', 'commercial.a.adresse-factice');
    await utilisateurFlunter(base, 'u-c', 'commercial.c.adresse-factice');
    await utilisateurFlunter(base, 'u-f', 'freelance.f.adresse-factice');
  });

  type Moyenne = {
    commercial_record_id: string;
    bloc: string;
    jours_ouvres_termines: number;
    appels_par_jour: string | null;
    duree_par_jour_secondes: number | null;
    heure_moyenne_premier_appel: string | null;
    jours_avec_appel: number;
    appels_hors_jours_ouvres: number;
    duree_hors_jours_ouvres_secondes: number;
  };
  async function moyennes(jour: string, aujourdhui: string): Promise<Map<string, Moyenne>> {
    const { rows } = await base.query<Moyenne>(
      `select commercial_record_id, bloc, jours_ouvres_termines, appels_par_jour::text, duree_par_jour_secondes,
              heure_moyenne_premier_appel, jours_avec_appel, appels_hors_jours_ouvres, duree_hors_jours_ouvres_secondes
         from moyennes_activite_semaine($1::date, $2::date)`,
      [jour, aujourdhui],
    );
    return new Map(rows.map((r) => [r.commercial_record_id, r]));
  }

  it('samedi : total des 5 jours ouvrés ÷ 5 ; premier appel moyen sur les seuls jours avec appel ; samedi à part', async () => {
    // Heure d'hiver (UTC+1) : 08:30Z = 09:30 à Paris.
    await appelFlunter(base, { utilisateur: 'u-a', debut: '2026-11-23T08:30:00Z', duree: 60, numero: 'h-1' });
    await appelFlunter(base, { utilisateur: 'u-a', debut: '2026-11-23T09:00:00Z', duree: 0, numero: 'h-2' });
    await appelFlunter(base, { utilisateur: 'u-a', debut: '2026-11-23T10:00:00Z', duree: 120, numero: 'h-3' });
    await appelFlunter(base, { utilisateur: 'u-a', debut: '2026-11-24T09:30:00Z', duree: 40, numero: 'h-4' });
    await appelFlunter(base, { utilisateur: 'u-a', debut: '2026-11-28T09:00:00Z', duree: 30, numero: 'h-5' });
    const m = (await moyennes('2026-11-28', '2026-11-28')).get(A);
    expect(m).toEqual({
      commercial_record_id: A,
      bloc: 'equipe',
      jours_ouvres_termines: 5,
      appels_par_jour: '0.8',
      duree_par_jour_secondes: 44,
      heure_moyenne_premier_appel: '10:00',
      jours_avec_appel: 2,
      appels_hors_jours_ouvres: 1,
      duree_hors_jours_ouvres_secondes: 30,
    });
  });

  it('aujourd’hui n’entre pas dans les moyennes (journée non terminée)', async () => {
    await appelFlunter(base, { utilisateur: 'u-a', debut: '2026-11-23T08:30:00Z', duree: 60, numero: 'h-1' });
    await appelFlunter(base, { utilisateur: 'u-a', debut: '2026-11-25T06:00:00Z', duree: 600, numero: 'h-2' });
    const m = (await moyennes('2026-11-25', '2026-11-25')).get(A);
    expect(m).toMatchObject({ jours_ouvres_termines: 2, appels_par_jour: '0.5', duree_par_jour_secondes: 30, heure_moyenne_premier_appel: '09:30', jours_avec_appel: 1 });
  });

  it('lundi : aucun jour ouvré terminé, aucune moyenne', async () => {
    const m = (await moyennes('2026-11-23', '2026-11-23')).get(A);
    expect(m).toMatchObject({ jours_ouvres_termines: 0, appels_par_jour: null, duree_par_jour_secondes: null, heure_moyenne_premier_appel: null, jours_avec_appel: 0 });
  });

  it('un férié (11/11/2026) sort des moyennes et va dans la colonne hors jours ouvrés', async () => {
    await appelFlunter(base, { utilisateur: 'u-a', debut: '2026-11-11T08:00:00Z', duree: 100, numero: 'h-1' });
    await appelFlunter(base, { utilisateur: 'u-a', debut: '2026-11-12T08:00:00Z', duree: 50, numero: 'h-2' });
    const m = (await moyennes('2026-11-14', '2026-11-14')).get(A);
    expect(m).toMatchObject({ jours_ouvres_termines: 4, appels_par_jour: '0.3', heure_moyenne_premier_appel: '09:00', appels_hors_jours_ouvres: 1, duree_hors_jours_ouvres_secondes: 100 });
  });

  it('heure d’été (UTC+2) : 07:30Z est 09:30 à Paris', async () => {
    await appelFlunter(base, { utilisateur: 'u-a', debut: '2026-10-19T07:30:00Z', duree: 10, numero: 'h-1' });
    expect((await moyennes('2026-10-20', '2026-10-20')).get(A)?.heure_moyenne_premier_appel).toBe('09:30');
  });

  it('doublons C3 retirés : Aircall et Flunter au même numéro et à la même minute comptent une fois', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-11-23T08:30:10Z', conversation: 50, numero: 'h-9' });
    await appelFlunter(base, { utilisateur: 'u-a', debut: '2026-11-23T08:30:40Z', duree: 55, numero: 'h-9' });
    expect((await moyennes('2026-11-24', '2026-11-24')).get(A)).toMatchObject({ appels_par_jour: '1.0', duree_par_jour_secondes: 50 });
  });

  it('« Équipe - CA seulement » exclu (C7) ; freelance dans son bloc ; un commercial sans appel a 0 appel par jour', async () => {
    await appelFlunter(base, { utilisateur: 'u-c', debut: '2026-11-23T08:30:00Z', duree: 60, numero: 'h-1' });
    await appelFlunter(base, { utilisateur: 'u-f', debut: '2026-11-23T08:30:00Z', duree: 60, numero: 'h-1' });
    const m = await moyennes('2026-11-24', '2026-11-24');
    expect(m.has(C)).toBe(false);
    expect(m.get(F)).toMatchObject({ bloc: 'freelances', appels_par_jour: '1.0' });
    expect(m.get(B)).toMatchObject({ appels_par_jour: '0.0', duree_par_jour_secondes: 0, heure_moyenne_premier_appel: null, jours_avec_appel: 0 });
  });
});

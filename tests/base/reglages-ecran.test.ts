import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { appliquerMigration, creerBaseMigree, sousRole } from '../aide/base-test';
import { insererCommerciauxAppels } from '../aide/donnees-appels';

/*
 * Lot 9.4a : un seul bouton « Enregistrer » pour tout l'écran Réglages. La migration n'ajoute qu'une
 * fonction, qui appelle les fonctions d'écriture existantes dans une seule transaction : tout ou rien.
 * Le moteur des alertes et le brief ne changent pas : la base est comparée avant et après. Données inventées.
 */
const MIGRATION = '20261229100000_reglages_ecran.sql';
const NOUVELLE = 'enregistrer_reglages_ecran(p_auteur text, p_modifications jsonb)';
const AUTEUR = 'auteur-factice';
const A = 'recCOMMERCIALA01';

let base: PGlite;
type Photo = Record<string, string>;
let avant: { fonctions: Photo; reste: unknown };

async function fonctions(): Promise<Photo> {
  const { rows } = await base.query<{ nom: string; def: string }>(
    `select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as nom, pg_get_functiondef(p.oid) || coalesce(array_to_string(p.proacl, ','), '') as def
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'`,
  );
  return Object.fromEntries(rows.map((r) => [r.nom, r.def]));
}
async function reste(): Promise<unknown> {
  const lire = async (sql: string) => (await base.query<{ l: string }>(sql)).rows.map((r) => r.l);
  return {
    colonnes: await lire(`select table_name || '.' || column_name || ' ' || data_type l from information_schema.columns where table_schema = 'public' order by 1`),
    contraintes: await lire(`select conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) l from pg_constraint where connamespace = 'public'::regnamespace order by 1`),
    declencheurs: await lire(`select pg_get_triggerdef(oid) l from pg_trigger where not tgisinternal order by 1`),
    taches: await lire(`select jobname || ' ' || schedule || ' ' || command l from cron.job order by 1`),
    reglages: await lire(`select cle || ' ' || valeur || ' ' || unite || ' ' || libelle l from reglages order by 1`),
  };
}

beforeAll(async () => {
  base = await creerBaseMigree({ avant: MIGRATION });
  avant = { fonctions: await fonctions(), reste: await reste() };
  await appliquerMigration(base, MIGRATION);
  await insererCommerciauxAppels(base);
});
afterAll(async () => {
  await base.close();
});

describe('le moteur des alertes et le brief ne changent pas', () => {
  it('toutes les fonctions existantes sont identiques, corps et droits ; une seule fonction en plus', async () => {
    const apres = await fonctions();
    // L'instrument lit bien le moteur : évaluation, brief et réglages des alertes sont dans la photo.
    for (const nom of ['evaluer_alertes', 'reglages_alertes', 'alertes_activite', 'controler_brief']) expect(Object.keys(avant.fonctions).some((f) => f.startsWith(`${nom}(`)), nom).toBe(true);
    const { [NOUVELLE]: ajoutee, ...existantes } = apres;
    expect(ajoutee).toBeDefined();
    expect(existantes).toEqual(avant.fonctions);
  });

  it('tables, contraintes, déclencheurs, tâches planifiées et réglages : identiques', async () => {
    expect(await reste()).toEqual(avant.reste);
  });
});

const enregistrer = (modifications: unknown, auteur = AUTEUR) =>
  sousRole(base, 'service_role', () => base.query('select enregistrer_reglages_ecran($1, $2::jsonb)', [auteur, JSON.stringify(modifications)]));
const journal = async () =>
  (await base.query<{ objet: string; action: string | null; auteur: string }>('select objet, action, auteur from reglages_journal order by id')).rows;
const valeur = async (cle: string) => (await base.query<{ v: string }>('select valeur::text v from reglages where cle = $1', [cle])).rows[0]!.v;

describe('enregistrer_reglages_ecran', () => {
  it('réglages, objectifs, absences et journées spéciales ensemble : une ligne au journal par modification', async () => {
    await enregistrer({
      reglages: { seuil_devis_jours: 9 },
      objectifs: [{ commercial: A, mois: '2027-01-01', montant: 8000 }],
      absences: [{ id: null, commercial: A, du: '2027-01-04', au: '2027-01-08', supprimer: false }],
      journees: [{ id: null, jour: '2027-01-14', libelle: 'Séminaire', supprimer: false }],
    });
    expect(await journal()).toEqual([
      { objet: 'reglage', action: null, auteur: AUTEUR },
      { objet: 'objectif', action: 'ajout', auteur: AUTEUR },
      { objet: 'absence', action: 'ajout', auteur: AUTEUR },
      { objet: 'journee', action: 'ajout', auteur: AUTEUR },
    ]);
    expect(await valeur('seuil_devis_jours')).toBe('9.00');
  });

  it('modifier, supprimer, puis ajouter à la place : les suppressions passent d’abord', async () => {
    const { rows: [a] } = await base.query<{ id: number }>('select id from absences');
    const { rows: [j] } = await base.query<{ id: number }>('select id from journees_speciales');
    await enregistrer({
      objectifs: [{ commercial: A, mois: '2027-01-01', montant: null }],
      absences: [
        { id: null, commercial: A, du: '2027-01-05', au: '2027-01-06', supprimer: false },
        { id: a!.id, supprimer: true },
      ],
      journees: [{ id: j!.id, jour: '2027-01-15', libelle: 'Salon', supprimer: false }],
    });
    expect((await journal()).slice(4).map((l) => `${l.objet} ${l.action}`)).toEqual(['objectif suppression', 'absence suppression', 'absence ajout', 'journee modification']);
  });

  it('un seul refus de la base : rien n’est écrit, ni dans les tables ni au journal', async () => {
    const lignes = (await journal()).length;
    const absence = { id: null, commercial: A, du: '2027-01-06', au: '2027-01-07', supprimer: false }; // chevauche
    await expect(enregistrer({ reglages: { seuil_devis_jours: 11 }, objectifs: [{ commercial: A, mois: '2027-02-01', montant: 5 }], absences: [absence] })).rejects.toThrow();
    expect(await valeur('seuil_devis_jours')).toBe('9.00');
    expect((await base.query('select 1 from objectifs_mensuels')).rows).toHaveLength(0);
    expect(await journal()).toHaveLength(lignes);
  });

  it.each([
    ['auteur vide', { reglages: { seuil_devis_jours: 10 } }, ' ', /auteur absent/],
    ['partie inconnue', { autre: [] }, AUTEUR, /partie inconnue/],
    ['pas un objet', [], AUTEUR, /objet attendu/],
    ['objectif sans montant', { objectifs: [{ commercial: A, mois: '2027-01-01' }] }, AUTEUR, /montant attendu/],
  ])('%s : refusé', async (_cas, modifications, auteur, motif) => {
    await expect(enregistrer(modifications, auteur)).rejects.toThrow(motif);
  });

  it('fermée à l’API publique', async () => {
    for (const role of ['anon', 'authenticated']) {
      await expect(sousRole(base, role, () => base.query(`select enregistrer_reglages_ecran('x', '{}'::jsonb)`))).rejects.toThrow(/permission denied/);
    }
  });
});

import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { semerActiviteDense } from '../aide/activite-dense';
import { appliquerMigration, creerBaseMigree } from '../aide/base-test';
import { appelAircall } from '../aide/donnees-appels';

/*
 * Lot 9.3.2c : la fiche d'un commercial plus rapide, sans changer un chiffre. Données inventées.
 * 1. La fiche et tout ce qui lit la conversion rendent les mêmes lignes avant et après la migration.
 * 2. Les appels sont lus une fois : compté par la base elle-même, jamais chronométré.
 */
const MIGRATION = '20261228100000_fiche_rapide.sql';
const MAINTENANT = '2026-12-22T15:00:00Z';
const PERSONNES = ['recCOMMERCIALA01', 'recCOMMERCIALB01', 'recCOMMERCIALC01', 'recCOMMERCIALF01'];
const PERIODES = [
  ['90_jours', '2026-12-22', null],
  ['mois', '2026-12-22', null],
  ['mois', '2026-11-15', null],
  ['semaine', '2026-12-22', null],
  ['semaine', '2026-12-16', null],
  ['personnalisee', '2026-12-22', '2026-12-22'], // un seul jour : pas de conversion
  ['personnalisee', '2026-12-22', '2026-12-21'], // aucun jour mûr
  ['personnalisee', '2026-10-31', '2026-01-05'], // appels incomplets
  ['personnalisee', '2026-07-31', '2026-07-02'], // presque aucun appel
] as const;

const LECTURES: Record<string, string> = Object.fromEntries(
  PERIODES.flatMap(([p, jour, du]) => {
    const args = `'${p}', '${jour}', '${MAINTENANT}', ${du === null ? 'null' : `'${du}'`}`;
    const nom = `${p} ${du ?? ''} ${jour}`;
    return [
      ...PERSONNES.flatMap((q) => [
        [`étapes ${q.slice(-3)} ${nom}`, `select to_jsonb(x) l from fiche_etapes('${q}', ${args}) x order by x.ordre`],
        [`fiche ${q.slice(-3)} ${nom}`, `select to_jsonb(x) l from fiche_commercial('${q}', ${args}) x`],
      ]),
      [`conversion ${nom}`, `select to_jsonb(x) l from conversion_appels(${args}) x order by x.ordre, x.nom`],
      [`où ça décroche ${nom}`, `select to_jsonb(x) l from ou_ca_decroche(${args}) x order by x.rang, x.ordre`],
      [`constat ${nom}`, `select to_jsonb(x) l from constat_vue_detaillee(${args}) x`],
    ];
  }),
);

let base: PGlite;
const avant: Record<string, Record<string, unknown>[]> = {};
const lire = async (sql: string) => (await base.query<{ l: Record<string, unknown> }>(sql)).rows.map((r) => r.l);

beforeAll(async () => {
  base = await creerBaseMigree({ avant: MIGRATION });
  await semerActiviteDense(base);
  // Une absence et une journée spéciale, retirées des jours comptés.
  await base.exec(`insert into absences (commercial_record_id, du, au) values ('recCOMMERCIALB01', '2026-11-16', '2026-11-20');
                   insert into journees_speciales (jour, libelle) values ('2026-12-10', 'Séminaire')`);
  // Même personne, même numéro, même jour, deux appels décrochés : un seul contact.
  for (const jour of ['2026-11-12', '2026-12-15'])
    for (const h of ['09', '14']) await appelAircall(base, { utilisateur: '501', debut: `${jour}T${h}:05:00Z`, conversation: 75, numero: 'h-deux-fois' });
  for (const [nom, sql] of Object.entries(LECTURES)) avant[nom] = await lire(sql);
  await appliquerMigration(base, MIGRATION);
}, 180_000);
afterAll(async () => {
  await base.close();
});

describe('mêmes résultats avant et après', () => {
  it('les données couvrent les cas qui comptent', () => {
    const etapes = avant['étapes A01 90_jours  2026-12-22']!;
    expect(etapes).toHaveLength(6);
    expect(Number(etapes.find((e) => e.etape === 'conversion')!.nb)).toBeGreaterThan(0);
    const motifs = new Set(Object.entries(avant).filter(([n]) => n.startsWith('étapes')).flatMap(([, l]) => l.map((e) => e.motif)));
    expect(motifs).toEqual(new Set([null, 'non_suivi', 'indisponible', 'sans_donnee']));
    const taux = etapes.find((e) => e.etape === 'taux_decroche')!;
    expect(Number(taux.nb)).toBeLessThan(Number(taux.base));
    expect(Number(taux.avant)).toBeGreaterThan(0);
  });

  it.each(Object.keys(LECTURES))('%s', async (nom) => {
    expect(avant[nom]!.length).toBeGreaterThan(0);
    expect(await lire(LECTURES[nom]!)).toEqual(avant[nom]);
  });
});

describe('conversion avec des contacts déjà lus', () => {
  const args = `'90_jours', '2026-12-22', '${MAINTENANT}', null`;
  const avec = (condition: string) => `select to_jsonb(x) l from (
      select coalesce(array_agg(c.jour), '{}') j, coalesce(array_agg(c.commercial_record_id), '{}') p, coalesce(array_agg(c.numero_hache), '{}') n
        from contacts_joints('2026-06-01', '2026-12-22') c where ${condition}) k
      cross join lateral conversion_appels(${args}, k.j, k.p, k.n) x order by x.ordre, x.nom`;

  it('mêmes lignes, même si la liste déborde de la période', async () => {
    expect(await lire(avec('true'))).toEqual(await lire(`select to_jsonb(x) l from conversion_appels(${args}) x order by x.ordre, x.nom`));
  });

  it('une liste vide veut dire aucun contact : les appels ne sont pas relus', async () => {
    const lignes = await lire(avec('false'));
    expect(lignes.length).toBeGreaterThan(0);
    expect(lignes.map((l) => l.nb_contacts)).toEqual(lignes.map(() => 0));
  });
});

describe('le travail ne se répète plus', () => {
  /** Nombre d'appels de chaque fonction pendant la lecture des étapes d'une fiche. */
  async function compter(args: string): Promise<(f: string) => number> {
    await base.exec(`begin; set local track_functions = 'all'`);
    try {
      const compteurs = async () => new Map((await base.query<{ f: string; n: number }>(`select funcname f, calls::int n from pg_stat_xact_user_functions where schemaname = 'public'`)).rows.map((r) => [r.f, r.n]));
      const depart = await compteurs();
      await base.exec(`select * from fiche_etapes('recCOMMERCIALA01', ${args})`);
      const fin = await compteurs();
      return (f) => (fin.get(f) ?? 0) - (depart.get(f) ?? 0);
    } finally {
      await base.exec('rollback');
    }
  }

  it('une fiche lit les appels une fois, et ne calcule pas le jour de Paris appel par appel', async () => {
    const { rows } = await base.query<{ appels: number; devis: number }>(
      `select (select count(*)::int from appels_sortants('2026-06-26', '2026-12-23')) appels, (select count(*)::int from airtable_devis) devis`,
    );
    const n = await compter(`'90_jours', '2026-12-22', '${MAINTENANT}'`);
    expect(n('conversion_appels')).toBe(2);
    expect(n('appels_sortants')).toBe(1);
    expect(n('contacts_joints')).toBe(0);
    expect(rows[0]!.appels).toBeGreaterThan(10 * rows[0]!.devis);
    expect(n('jour_paris')).toBeLessThan(rows[0]!.appels / 2);
  });

  it('même sans aucun contact, la conversion ne relit pas les appels', async () => {
    const n = await compter(`'personnalisee', '2026-07-31', '${MAINTENANT}', '2026-07-20'`);
    expect(n('conversion_appels')).toBe(2);
    expect(n('contacts_joints')).toBe(0);
  });
});

it('conversion_appels : une seule version, réservée au serveur', async () => {
  const { rows } = await base.query(
    `select has_function_privilege('service_role', oid, 'execute') serveur, has_function_privilege('anon', oid, 'execute') anon, has_function_privilege('authenticated', oid, 'execute') connecte
       from pg_proc where proname = 'conversion_appels'`,
  );
  expect(rows).toEqual([{ serveur: true, anon: false, connecte: false }]);
});

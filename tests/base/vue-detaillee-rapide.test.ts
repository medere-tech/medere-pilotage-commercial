import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { appliquerMigration, creerBaseMigree, fichiersMigrations } from '../aide/base-test';
import { semerActiviteDense } from '../aide/activite-dense';

/*
 * Lot 9.3.2a : la Vue détaillée plus rapide, sans changer un chiffre. Données inventées.
 * 1. Chaque lecture touchée, et le brief du matin, rendent les mêmes lignes avant et après la
 *    migration : doublons entre outils, numéros illisibles, historique repris, minuit, appel en
 *    cours, achat le jour même ou le jour ouvré suivant, numéro partagé, personne partie.
 * 2. Le travail ne se répète plus : compté par la base elle-même, jamais chronométré.
 */

const MIGRATION = '20261224180000_vue_detaillee_rapide.sql';
const B = 'recCOMMERCIALB01';
const MAINTENANT = '2026-12-22T15:00:00Z';

let base: PGlite;
let avant: Record<string, unknown[]>;

const PERIODES = [
  ['90_jours', '2026-12-22', null],
  ['mois', '2026-11-15', null],
  ['mois', '2026-12-22', null],
  ['semaine', '2026-12-16', null],
  ['semaine', '2026-12-22', null],
  ['personnalisee', '2026-10-31', '2026-10-01'],
  ['personnalisee', '2026-12-22', '2026-12-22'], // un seul jour : pas de taux
  ['personnalisee', '2026-12-22', '2026-12-21'], // aucun jour mûr
  ['personnalisee', '2026-10-31', '2026-01-05'], // appels incomplets
] as const;

const LECTURES: Record<string, string> = {
  appels_sortants: `select to_jsonb(x) l from appels_sortants('-infinity', '${MAINTENANT}') x order by x.source, x.id_source`,
  appels_un_jour: `select to_jsonb(x) l from appels_sortants('2026-11-03T23:00:00Z', '2026-11-04T23:00:00Z') x order by x.source, x.id_source`,
  derniers_appels: `select jsonb_build_object('n', x.numero_hache, 'd', x.dernier) l from derniers_appels('${MAINTENANT}') x where x.numero_hache is not null order by x.numero_hache`,
  contacts_joints: `select to_jsonb(x) l from contacts_joints('2026-09-01', '2026-12-22') x order by x.jour, x.commercial_record_id, x.numero_hache`,
  appels_periode: `select to_jsonb(x) l from appels_periode('2026-09-24', '2026-12-22') x order by x.bloc`,
  clients_non_appeles: `select to_jsonb(x) || jsonb_build_object('quand', m) l from unnest(array['${MAINTENANT}', '2026-06-01T10:00:05Z', '2026-05-01T10:00:00Z', '2026-09-15T10:00:00Z']::timestamptz[]) with ordinality m(m, o) cross join lateral clients_non_appeles(m.m) x order by m.o, x.ordre, x.nom`,
  page: `select to_jsonb(x) l from generate_series(0, 60, 20) d cross join lateral clients_a_reinscrire_page('${MAINTENANT}', null, 20, d) x order by d, x.rang`,
  page_personne: `select to_jsonb(x) l from clients_a_reinscrire_page('${MAINTENANT}', '${B}', 20, 0) x order by x.rang`,
  ...Object.fromEntries(
    PERIODES.flatMap(([p, jour, du]) => {
      const args = `'${p}', '${jour}', '${MAINTENANT}', ${du === null ? 'null' : `'${du}'`}`;
      return [
        [`conversion ${p} ${jour} ${du}`, `select to_jsonb(x) l from conversion_appels(${args}) x order by x.ordre, x.nom`],
        [`decroche ${p} ${jour} ${du}`, `select to_jsonb(x) l from ou_ca_decroche(${args}) x order by x.rang, x.ordre`],
        [`constat ${p} ${jour} ${du}`, `select to_jsonb(x) l from constat_vue_detaillee(${args}) x`],
      ];
    }),
  ),
  alertes_activite: `select to_jsonb(x) l from generate_series('2026-12-01'::date, '2026-12-22', '1 day') d cross join lateral alertes_activite(d::date) x order by d, x.ordre`,
  activite_jour: `select to_jsonb(x) l from generate_series('2026-10-23'::date, '2026-12-22', '1 day') d cross join lateral activite_jour(d::date) x order by d, x.ordre, x.nom`,
  jours_sans_vente: `select to_jsonb(x) l from jours_sans_vente('2026-12-22', true) x order by x.ordre`,
};

/** Tout ce que le brief du matin écrit (alertes et brief), à 9 h 10, puis annulé. */
async function brief(): Promise<unknown[]> {
  await base.exec('begin');
  try {
    const { rows: o } = await base.query<{ id: number }>(`select ouvrir_alertes('2026-12-22T08:10:00Z'::timestamptz, true) as id`);
    const { rows: e } = await base.query<{ l: unknown }>(`select to_jsonb(x) l from evaluer_alertes($1, '2026-12-22T08:10:00Z') x`, [o[0]!.id]);
    const { rows: a } = await base.query<{ l: Record<string, unknown> }>(`select to_jsonb(x) - 'id' - 'execution_id' - 'brief_id' l from alertes x order by x.id`);
    // Seuls les numéros de ligne changent d'un essai à l'autre (la séquence ne revient pas en arrière).
    return JSON.parse(JSON.stringify([...e.map((r) => r.l), ...a.map((r) => r.l)]).replace(/"id":\d+/g, '"id":0')) as unknown[];
  } finally {
    await base.exec('rollback');
  }
}

async function releve(): Promise<Record<string, unknown[]>> {
  const r: Record<string, unknown[]> = {};
  for (const [nom, sql] of Object.entries(LECTURES)) r[nom] = (await base.query<{ l: unknown }>(sql)).rows.map((x) => x.l);
  r.brief = await brief();
  return r;
}

beforeAll(async () => {
  expect(fichiersMigrations()).toContain(MIGRATION);
  base = await creerBaseMigree({ avant: MIGRATION });
  await semerActiviteDense(base);
  avant = await releve();
  await appliquerMigration(base, MIGRATION);
}, 180_000);

afterAll(async () => {
  await base.close();
});

describe('mêmes résultats avant et après', () => {
  it('les données couvrent les cas qui comptent', () => {
    const l = (nom: string) => avant[nom] as Record<string, unknown>[];
    expect(new Set(l('appels_sortants').map((x) => x.source))).toEqual(new Set(['aircall', 'aircall_hubspot', 'flunter']));
    expect(l('appels_sortants').filter((x) => x.doublon_de !== null).length).toBeGreaterThan(20);
    expect(l('appels_sortants').some((x) => x.numero_hache === null)).toBe(true);
    const total = l('conversion 90_jours 2026-12-22 null').find((x) => x.bloc === 'equipe' && x.ligne === 'total')!;
    expect(Number(total.nb_convertis)).toBeGreaterThan(5);
    expect(Number(total.nb_contacts)).toBeGreaterThan(Number(total.nb_convertis));
    expect(Number(total.nb_numero_partage)).toBeGreaterThan(0);
    expect(l('conversion personnalisee 2026-12-22 2026-12-21')[0]).toMatchObject({ disponible: true, jours_murs: 0 });
    expect(l('conversion personnalisee 2026-12-22 2026-12-22')[0]!.disponible).toBe(false);
    expect(l('conversion personnalisee 2026-10-31 2026-01-05')[0]!.disponible).toBe(false);
    const equipe = l('clients_non_appeles').filter((x) => String(x.quand).startsWith('2026-12-22') && x.bloc === 'total')[0]!;
    for (const c of ['nb_appeles', 'nb_non_appeles', 'nb_jamais_appeles', 'nb_numero_inexploitable']) expect(Number(equipe[c]), c).toBeGreaterThan(0);
    expect(equipe).toMatchObject({ aircall_depuis: '2026-05-04', flunter_depuis: '2026-06-02' });
    expect(new Set(l('page').map((x) => x.etat_appel))).toEqual(new Set(['appele', 'jamais', 'sans_numero']));
    expect(new Set(l('decroche 90_jours 2026-12-22 null').map((x) => x.repere)).size).toBeGreaterThan(1);
    expect(avant.brief!.length).toBeGreaterThan(3);
  });

  it.each([...Object.keys(LECTURES), 'brief'])('%s', async (nom) => {
    const apres = nom === 'brief' ? await brief() : (await base.query<{ l: unknown }>(LECTURES[nom]!)).rows.map((x) => x.l);
    expect(avant[nom]!.length).toBeGreaterThan(0);
    expect(apres).toEqual(avant[nom]);
  });
});

describe('appels de certains numéros seulement', () => {
  it('mêmes lignes que la lecture complète, doublons compris', async () => {
    const numeros = `array['h-c1', 'h-c2', 'h-c5', 'h-c13']`;
    const { rows } = await base.query<{ n: number; doublons: number; ecarts: number }>(
      `with t as (select * from appels_sortants('-infinity', '${MAINTENANT}') where numero_hache = any(${numeros})),
            p as (select * from appels_sortants('-infinity', '${MAINTENANT}', ${numeros}))
       select (select count(*)::int from p) as n, (select count(*)::int from p where doublon_de is not null) as doublons,
              (select count(*)::int from ((table t except table p) union all (table p except table t)) e) as ecarts`,
    );
    expect(rows[0]!.n).toBeGreaterThan(20);
    expect(rows[0]!.doublons).toBeGreaterThan(0);
    expect(rows[0]!.ecarts).toBe(0);
  });

  it('une liste vide ne lit aucun appel, au lieu de tous', async () => {
    const { rows } = await base.query<{ n: number }>(`select count(*)::int as n from appels_sortants('-infinity', '${MAINTENANT}', '{}')`);
    expect(rows[0]!.n).toBe(0);
  });
});

describe('le travail ne se répète plus', () => {
  const compteurs = async () =>
    Object.fromEntries(
      (await base.query<{ funcname: string; calls: number }>(`select funcname, calls::int from pg_stat_xact_user_functions where schemaname = 'public'`)).rows.map((r) => [r.funcname, r.calls]),
    );
  /** Appels de chaque fonction pendant `requete` seulement (la base garde les comptes d'avant un moment). */
  async function compter(requete: string): Promise<Record<string, number>> {
    await base.exec(`begin; set local track_functions = 'all'`);
    try {
      const depart = await compteurs();
      await base.exec(requete);
      return Object.fromEntries(Object.entries(await compteurs()).map(([f, n]) => [f, n - (depart[f] ?? 0)]));
    } finally {
      await base.exec('rollback');
    }
  }

  it('conversion : le calendrier est lu une fois, pas une fois par jour', async () => {
    const n = await compter(`select * from conversion_appels('90_jours', '2026-12-22', '${MAINTENANT}')`);
    expect(n.jours_ouvres).toBe(1);
    expect(n.jours_ouvres_suivants).toBe(1);
    expect(n.jour_ouvre_suivant ?? 0).toBe(0);
  });

  it('conversion : la liste des ventes n’est pas relue pour chaque contact', async () => {
    const { rows } = await base.query<{ src: string }>(`select prosrc as src from pg_proc where oid = 'public.conversion_appels(text, date, timestamptz, date)'::regprocedure`);
    expect(rows[0]!.src).not.toMatch(/exists \(\s*select 1\s+from ventes_numero/);
  });

  it('clients non appelés et page de clients : seuls les appels de ces clients sont triés', async () => {
    const { rows } = await base.query<{ nom: string; src: string }>(`select proname as nom, prosrc as src from pg_proc where proname in ('clients_non_appeles', 'clients_a_reinscrire_page') order by 1`);
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r.src, r.nom).toMatch(/derniers_appels\(p_maintenant,\s*coalesce\(/);
  });

  it('le périmètre est lu par personne, pas par appel', async () => {
    const { rows } = await base.query<{ n: number }>('select count(*)::int as n from airtable_commerciaux');
    for (const f of [`appels_periode('2026-09-24', '2026-12-22')`, `contacts_joints('2026-09-24', '2026-12-22')`, `conversion_appels('90_jours', '2026-12-22', '${MAINTENANT}')`]) {
      const n = await compter(`select * from ${f}`);
      expect(n.bloc_activite, f).toBeLessThanOrEqual(4 * rows[0]!.n);
    }
  });
});

describe('droits', () => {
  it('chaque fonction est réservée au serveur, sans ancienne version restée à côté', async () => {
    const noms = ['appels_sortants', 'derniers_appels', 'premiers_appels', 'jours_ouvres_suivants', 'contacts_joints', 'appels_periode', 'conversion_appels', 'clients_non_appeles', 'clients_a_reinscrire_page'];
    const { rows } = await base.query<{ nom: string; serveur: boolean; anon: boolean; connecte: boolean }>(
      `select p.proname as nom, has_function_privilege('service_role', p.oid, 'execute') as serveur, has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as connecte
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = any($1)`,
      [noms],
    );
    expect(rows.map((r) => r.nom).sort()).toEqual([...noms].sort());
    expect(rows.filter((r) => !r.serveur || r.anon || r.connecte)).toEqual([]);
  });
});

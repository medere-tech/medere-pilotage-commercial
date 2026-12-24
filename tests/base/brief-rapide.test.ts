import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { appliquerMigration, creerBaseMigree, fichiersMigrations } from '../aide/base-test';
import { appelAircall, appelFlunter, insererCommerciauxAppels, insererUtilisateursAircall, utilisateurFlunter } from '../aide/donnees-appels';

/*
 * Correctif du 24/12/2026 : le brief du matin dépassait les 8 secondes accordées par l'API.
 * 1. Mêmes résultats, au champ près, avant et après la migration (données inventées : jours
 *    chargés, doublons, minuit, soir, absence, journée spéciale, férié, changement d'heure).
 * 2. Le travail ne se répète plus : une seule lecture des appels pour les 28 jours, un seul
 *    calcul des trous par jour. Compté par la base elle-même, jamais chronométré.
 */

const MIGRATION = '20261224120000_brief_rapide.sql';
const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';

let base: PGlite;
let avant: Awaited<ReturnType<typeof releve>>;

const jours = (du: string, au: string) => {
  const r: string[] = [];
  for (let t = Date.parse(`${du}T00:00:00Z`); t <= Date.parse(`${au}T00:00:00Z`); t += 86_400_000) r.push(new Date(t).toISOString().slice(0, 10));
  return r;
};
const PERIODES = [...jours('2026-12-07', '2026-12-24'), ...jours('2026-03-27', '2026-04-08'), ...jours('2026-10-23', '2026-10-28')];

async function releve() {
  const { rows: alertes } = await base.query<Record<string, unknown>>(
    `select d.jour::text as demande, to_jsonb(a) as ligne from unnest($1::date[]) d(jour) cross join lateral alertes_activite(d.jour) a order by d.jour, a.ordre`,
    [PERIODES],
  );
  const { rows: activite } = await base.query<Record<string, unknown>>(
    `select d.jour::text as demande, to_jsonb(a) as ligne from unnest($1::date[]) d(jour) cross join lateral activite_jour(d.jour) a order by d.jour, a.ordre, a.nom`,
    [PERIODES],
  );
  return { alertes, activite };
}

beforeAll(async () => {
  expect(fichiersMigrations()).toContain(MIGRATION);
  base = await creerBaseMigree({ avant: MIGRATION });
  await insererCommerciauxAppels(base);
  await insererUtilisateursAircall(base);
  await utilisateurFlunter(base, 'flunter-b', 'commercial.b.adresse-factice');
  let n = 0;
  const utilisateurs = ['501', '502', '503', '504'];
  for (const [i, jour] of [...jours('2026-11-09', '2026-12-24'), ...jours('2026-02-25', '2026-04-08'), ...jours('2026-09-25', '2026-10-28')].entries()) {
    for (const [u, utilisateur] of utilisateurs.entries()) {
      const nb = (i * 7 + u * 3) % 9; // certains jours sans aucun appel
      for (let k = 0; k < nb; k++) {
        const debut = new Date(Date.parse(`${jour}T05:30:00Z`) + (k * (47 + u) + i) * 60_000 * (1 + (k % 3))).toISOString();
        await appelAircall(base, { utilisateur, debut, conversation: (k * 13) % 70, numero: `h-rapide-${++n}` });
      }
    }
    // Minuit à Paris (hiver) : 22:59:30, 23:00:30 UTC ; et un doublon dans la même minute.
    if (i % 5 === 0) {
      await appelAircall(base, { utilisateur: '501', debut: `${jour}T22:59:30Z`, conversation: 20, numero: `h-minuit-${i}` });
      await appelAircall(base, { utilisateur: '501', debut: `${jour}T23:00:30Z`, conversation: 20, numero: `h-minuit-${i}` });
      await appelAircall(base, { utilisateur: '502', debut: `${jour}T10:15:05Z`, conversation: 20, numero: `h-double-${i}` });
      await appelFlunter(base, { utilisateur: 'flunter-b', debut: `${jour}T10:15:40Z`, duree: 25, numero: `h-double-${i}` });
      await appelFlunter(base, { utilisateur: 'flunter-b', debut: `${jour}T18:20:00Z`, duree: 50, numero: `h-soir-${i}` });
    }
  }
  await base.query(`select ajouter_absence('auteur-factice', $1, '2026-12-01', '2026-12-04')`, [A]);
  await base.query(`select ajouter_absence('auteur-factice', $1, '2026-12-16', '2026-12-18')`, [B]);
  for (const [j, l] of [['2026-12-17', 'Journée d’équipe'], ['2026-12-02', 'Salon']]) await base.query(`select ajouter_journee_speciale('auteur-factice', $1::date, $2)`, [j, l]);
  avant = await releve();
  await appliquerMigration(base, MIGRATION);
}, 120_000);

afterAll(async () => {
  await base.close();
});

describe('mêmes résultats avant et après', () => {
  it('le relevé couvre les cas qui comptent', () => {
    const lignes = avant.alertes.map((l) => l.ligne as Record<string, unknown>);
    expect(new Set(lignes.map((l) => l.etat))).toEqual(new Set(['present', 'absent', 'sans_appel']));
    for (const v of [true, false, null]) {
      expect(lignes.some((l) => l.activite_en_baisse === v)).toBe(true);
      expect(lignes.some((l) => l.premier_appel_tardif === v)).toBe(true);
    }
    expect(new Set(lignes.map((l) => l.jours_retenus)).size).toBeGreaterThan(4);
    expect(avant.activite.some((l) => Number((l.ligne as Record<string, unknown>).plus_long_trou_secondes) > 0)).toBe(true);
  });

  it('alertes_activite : chaque champ de chaque personne, chaque jour', async () => {
    expect((await releve()).alertes).toEqual(avant.alertes);
  });

  it('activite_jour : chaque champ de chaque ligne, chaque jour', async () => {
    expect((await releve()).activite).toEqual(avant.activite);
  });

  it('nombre d’appels et premier appel : les mêmes que ceux de l’écran (activite_jour), une seule définition', async () => {
    const { rows } = await base.query<{ n: number; differents: number }>(
      `select count(*)::int as n, (count(*) filter (where (a.nb_appels, a.premier_appel_le, a.nom) is distinct from (x.nb_appels, x.premier_appel_le, x.nom)))::int as differents
         from unnest($1::date[]) d(jour) cross join lateral alertes_activite(d.jour) a
         join lateral activite_jour(d.jour) x on x.commercial_record_id = a.commercial_record_id`,
      [PERIODES],
    );
    expect(rows[0]!.n).toBeGreaterThan(50);
    expect(rows[0]!.differents).toBe(0);
  });
});

describe('le travail ne se répète plus', () => {
  /** Nombre d'appels de chaque fonction pendant `requete`, compté par Postgres. */
  async function compter(requete: string): Promise<Record<string, number>> {
    await base.exec(`begin; set local track_functions = 'all'; ${requete}`);
    try {
      const { rows } = await base.query<{ funcname: string; calls: number }>(`select funcname, calls::int from pg_stat_xact_user_functions where schemaname = 'public'`);
      return Object.fromEntries(rows.map((r) => [r.funcname, r.calls]));
    } finally {
      await base.exec('rollback');
    }
  }

  it('alertes_activite lit les appels une seule fois pour les 28 jours, sans rappeler activite_jour', async () => {
    const n = await compter(`select * from alertes_activite('2026-12-23')`);
    expect(n.alertes_activite).toBe(1);
    expect(n.appels_sortants).toBe(1);
    expect(n.activite_jour ?? 0).toBe(0);
  });

  it('activite_jour ne calcule les trous qu’une fois, quel que soit le nombre d’appels', async () => {
    const { rows } = await base.query<{ prosrc: string }>(`select prosrc from pg_proc where oid = 'public.activite_jour(date)'::regprocedure`);
    const corps = rows[0]!.prosrc.replaceAll('p_jour', `'2026-12-22'::date`);
    const { rows: plan } = await base.query<{ 'QUERY PLAN': { Plan: Noeud }[] }>(`explain (analyze, format json) ${corps}`);
    const fenetres = noeuds(plan[0]!['QUERY PLAN'][0]!.Plan).filter((x) => x['Node Type'] === 'WindowAgg');
    expect(fenetres).toHaveLength(1);
    expect(fenetres[0]!['Actual Loops']).toBe(1);
  });
});

type Noeud = { 'Node Type': string; 'Actual Loops': number; Plans?: Noeud[] };
const noeuds = (n: Noeud): Noeud[] => [n, ...(n.Plans ?? []).flatMap(noeuds)];

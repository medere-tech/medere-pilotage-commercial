import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { semerActiviteDense } from '../aide/activite-dense';
import { appliquerMigration, creerBaseMigree } from '../aide/base-test';
import { transaction } from '../aide/donnees-kpi';

/*
 * Lot 9.8 : CA total (toutes les ventes) à côté du CA de l'équipe. Données inventées.
 * 1. Aucune fonction existante ne change : la base est comparée avant et après la migration.
 * 2. Le total est la somme de toutes les ventes, et ses pourcentages suivent la formule de l'équipe.
 */
const MIGRATION = '20261231100000_ca_total.sql';
const AJOUTEES = ['ca_jour_precedent_avec_total', 'comparaison_ca_avec_total', 'historique_total'];
const REFERENCES = ['semaine_precedente', 'semaine_n1', 'mois_precedent', 'mois_n1'];
const JOURS = ['2026-12-22', '2026-12-16', '2026-11-15', '2026-12-28', '2025-06-10'];
const AUJ = '2026-12-22';
type Ligne = Record<string, unknown>;

let base: PGlite;
let photo: { fonctions: Record<string, string>; reste: Ligne[] };
const lire = async (sql: string) => (await base.query<{ l: Ligne }>(sql)).rows.map((r) => r.l);
const un = async <T = string>(sql: string) => (await base.query<{ v: T }>(`select (${sql})::text as v`)).rows[0]!.v;

async function fonctions(): Promise<Record<string, string>> {
  const { rows } = await base.query<{ nom: string; def: string }>(
    `select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as nom, pg_get_functiondef(p.oid) || coalesce(array_to_string(p.proacl, ','), '') as def
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'`,
  );
  return Object.fromEntries(rows.map((r) => [r.nom, r.def]));
}
/** Tout le reste : tables, index, contraintes, déclencheurs, tâches planifiées, réglages. */
const reste = () =>
  lire(`select to_jsonb(x) l from (
    select table_name || '.' || column_name || ' ' || data_type t from information_schema.columns where table_schema = 'public'
    union all select indexdef from pg_indexes where schemaname = 'public'
    union all select conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace
    union all select pg_get_triggerdef(oid) from pg_trigger where not tgisinternal
    union all select jobname || ' ' || schedule || ' ' || command from cron.job
    union all select cle || ' ' || valeur from reglages) x order by 1`);

beforeAll(async () => {
  base = await creerBaseMigree({ avant: MIGRATION });
  await semerActiviteDense(base);
  await base.exec(`update reglages set valeur = 20250101 where cle = 'debut_couverture_n1'`);
  // Hors équipe et hors freelances : Direct DPC, nom inconnu, vide hier, en attente aujourd'hui, désinscription.
  for (const [date_ca, montant, deal_closer] of [
    ['2026-12-21', '110.10', 'Direct DPC'], ['2026-12-14', '70.05', 'Direct DPC'], ['2026-12-15', '33.33', 'Personne Inconnue'], ['2026-12-22', '55.00', ''],
    ['2026-12-19', '20.00', 'Direct DPC'], ['2026-12-21', '-10.01', 'Commercial A'], ['2026-12-01', '500.00', 'Direct DPC'], ['2026-11-03', '320.00', null],
    ['2025-12-15', '210.00', 'Direct DPC'], ['2025-12-01', '90.00', 'Commercial A'], ['2025-12-22', '45.00', 'Freelance F'], ['2025-01-02', '1.00', 'Commercial A'],
  ] as const) await transaction(base, { date_ca, montant, deal_closer, type: montant.startsWith('-') ? 'desinscription' : 'inscription' });
  await base.exec(`update airtable_transactions set cree_le = '2025-01-01T09:00:00Z'`);
  photo = { fonctions: await fonctions(), reste: await reste() };
  await appliquerMigration(base, MIGRATION);
}, 240_000);
afterAll(async () => {
  await base.close();
});

describe('rien d’existant ne change', () => {
  it('toutes les fonctions d’avant, celles du brief et des alertes comprises : identiques, corps et droits', async () => {
    const apres = await fonctions();
    const nouvelles = Object.keys(apres).filter((n) => !(n in photo.fonctions));
    expect(nouvelles.map((n) => n.slice(0, n.indexOf('('))).sort()).toEqual(AJOUTEES);
    expect(Object.keys(photo.fonctions).length).toBeGreaterThan(100);
    expect(Object.keys(photo.fonctions).filter((n) => /^(evaluer_alertes|alertes_activite|controler_brief|ca_jour|synthese_semaine|comparaison_ca)\(/.test(n))).toHaveLength(6);
    expect(Object.fromEntries(Object.entries(apres).filter(([n]) => !nouvelles.includes(n)))).toEqual(photo.fonctions);
  });

  it('tables, index, contraintes, déclencheurs, tâches planifiées et réglages : identiques', async () => {
    expect(photo.reste.length).toBeGreaterThan(100);
    expect(await reste()).toEqual(photo.reste);
  });

  it('les nouvelles fonctions sont fermées à l’API publique et ouvertes au serveur', async () => {
    const { rows } = await base.query(
      `select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as connecte, has_function_privilege('service_role', p.oid, 'execute') as serveur
         from pg_proc p where p.proname = any($1) order by 1`, [AJOUTEES]);
    expect(rows).toEqual(AJOUTEES.map((proname) => ({ proname, anon: false, connecte: false, serveur: true })));
  });
});

describe('comparaison_ca_avec_total', () => {
  const cas = REFERENCES.flatMap((r) => JOURS.map((j) => [r, j] as const));

  it.each(cas)('%s, %s : lignes de comparaison_ca inchangées, plus une ligne de total', async (r, j) => {
    const args = `('${r}', '${j}', '${AUJ}')`;
    const avant = await lire(`select to_jsonb(x) l from comparaison_ca${args} x order by x.ordre, x.nom`);
    const apres = await lire(`select to_jsonb(x) l from comparaison_ca_avec_total${args} x`);
    expect(apres.slice(0, -1)).toEqual(avant);
    const t = apres.at(-1)!;
    expect(t).toMatchObject({ bloc: 'total', ligne: 'total', commercial_record_id: null, k: avant[0]!.k, motif: avant[0]!.motif });
    // Toutes les ventes des mêmes jours ouvrés, lues directement dans la table.
    const somme = (du: string, nb: string) =>
      un(`select coalesce(sum(montant_final), 0)::numeric(12, 2) from airtable_transactions where date_ca in (select o.jour from jours_ouvres('${du}', (date '${du}' + interval '${r.startsWith('semaine') ? '6 days' : '1 month - 1 day'}')::date) o where o.rang <= ${nb})`);
    expect(Number(t.ca)).toBe(Number(await somme(String(t.debut), String(t.k))));
    if (t.motif !== null) return expect([t.ca_reference, t.ecart, t.ecart_pct]).toEqual([null, null, null]);
    expect(Number(t.ca_reference)).toBe(Number(await somme(String(t.ref_debut), String(t.k_reference))));
  });

  it('le pourcentage suit la formule de l’équipe : appliquée à la ligne de l’équipe, elle redonne la sienne', async () => {
    const formule = (l: Ligne) => (Number(l.ca_reference) > 0 ? Math.floor(((Math.round(Number(l.ca) * 100) - Math.round(Number(l.ca_reference) * 100)) * 1000) / Math.round(Number(l.ca_reference) * 100) + 0.5) / 10 : null);
    let compares = 0;
    for (const [r, j] of cas) {
      const lignes = (await lire(`select to_jsonb(x) l from comparaison_ca_avec_total('${r}', '${j}', '${AUJ}') x`)).filter((l) => l.ligne === 'total' && l.motif === null);
      for (const l of lignes) expect(l.ecart_pct, `${r} ${j} ${String(l.bloc)}`).toBe(formule(l));
      const [e, t] = ['equipe', 'total'].map((b) => lignes.find((l) => l.bloc === b));
      if (e?.ecart_pct != null && t?.ecart_pct != null && e.ecart_pct !== t.ecart_pct) compares++;
    }
    expect(compares).toBeGreaterThan(5); // le total n'est pas une copie de l'équipe
  });

  it('référence nulle : pas de pourcentage', async () => {
    await base.exec('begin');
    try {
      await base.exec(`delete from airtable_transactions where date_ca between '2026-12-14' and '2026-12-20'`);
      const [t] = await lire(`select to_jsonb(x) l from comparaison_ca_avec_total('semaine_precedente', '${AUJ}', '${AUJ}') x where x.bloc = 'total'`);
      expect(t).toMatchObject({ ca_reference: 0, ecart_pct: null });
    } finally {
      await base.exec('rollback');
    }
  });
});

describe('ca_jour_precedent_avec_total', () => {
  it.each(['2026-12-22', '2026-12-21', '2026-12-16', '2026-12-28'])('%s : jour et CA de l’équipe inchangés, total de toutes les ventes', async (j) => {
    const [avant] = await lire(`select to_jsonb(x) l from ca_jour_ouvre_precedent('${j}', '${AUJ}') x`);
    const [apres] = await lire(`select to_jsonb(x) l from ca_jour_precedent_avec_total('${j}', '${AUJ}') x`);
    const { ca_total, ...reste } = apres!;
    expect(reste).toEqual(avant);
    expect(Number(ca_total)).toBe(Number(await un(`select coalesce(sum(montant_final), 0) from airtable_transactions where date_ca = '${String(avant!.jour)}'`)));
  });
});

describe('historique_total', () => {
  it('dernière et meilleure semaine : toutes les ventes, mêmes semaines et même formule que l’équipe', async () => {
    const [t, ...autres] = await lire(`select to_jsonb(x) l from historique_total('${AUJ}') x`);
    expect(autres).toEqual([]);
    const [e] = await lire(`select to_jsonb(x) l from historique_statistiques('${AUJ}') x where x.bloc = 'equipe' and x.ligne = 'total'`);
    expect(t!.derniere_lundi).toBe(e!.derniere_lundi);
    const semaine = (lundi: string) => un(`select coalesce(sum(montant_final), 0) from airtable_transactions where date_ca between '${lundi}' and date '${lundi}' + 6`).then(Number);
    expect(Number(t!.derniere_ca)).toBe(await semaine('2026-12-14'));
    expect(Number(t!.derniere_ca_n1)).toBe(await semaine('2025-12-15')); // même semaine 51
    const attendu = Math.floor(((Number(t!.derniere_ca) - Number(t!.derniere_ca_n1)) * 1000) / Number(t!.derniere_ca_n1) + 0.5) / 10;
    expect(t!.derniere_ecart_pct).toBeCloseTo(attendu, 5);
    expect(t!.derniere_ecart_pct).not.toBe(e!.derniere_ecart_pct);
    // Meilleure : la plus forte des semaines terminées, à égalité la plus récente.
    const { rows } = await base.query<{ lundi: string; ca: string }>(
      `select h.lundi::text, (select coalesce(sum(a.montant_final), 0) from airtable_transactions a where a.date_ca between h.lundi and h.lundi + 6)::text as ca
         from historique_hebdo('${AUJ}') h where h.bloc = 'equipe' and h.ligne = 'total' and h.disponible and not h.en_cours order by 2::numeric desc, 1 desc limit 1`);
    expect([t!.meilleure_lundi, Number(t!.meilleure_ca)]).toEqual([rows[0]!.lundi, Number(rows[0]!.ca)]);
  });

  it('meilleure semaine : une vente hors équipe suffit à la déplacer, même loin de la dernière', async () => {
    await base.exec('begin');
    try {
      await base.exec(`update airtable_transactions set montant_final = 900000 where date_ca = '2026-11-03' and montant_final = 320`);
      const [t] = await lire(`select to_jsonb(x) l from historique_total('${AUJ}') x`);
      expect(t).toMatchObject({ derniere_lundi: '2026-12-14', meilleure_lundi: '2026-11-02' });
      expect(Number(t!.meilleure_ca)).toBeGreaterThanOrEqual(900000);
    } finally {
      await base.exec('rollback');
    }
  });

  it('semaine N-1 incomplète : ni montant ni pourcentage', async () => {
    await base.exec('begin');
    try {
      await base.exec(`update reglages set valeur = 20260201 where cle = 'debut_couverture_n1'`);
      const [t] = await lire(`select to_jsonb(x) l from historique_total('${AUJ}') x`);
      expect(t).toMatchObject({ derniere_lundi: '2026-12-14', derniere_ca_n1: null, derniere_ecart_pct: null });
    } finally {
      await base.exec('rollback');
    }
  });
});

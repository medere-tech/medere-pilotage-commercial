import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { creerBaseMigree, fichiersMigrations, sousRole } from '../aide/base-test';

const TABLES_BRUTES = [
  'airtable_commerciaux',
  'airtable_transactions',
  'airtable_inscriptions',
  'airtable_desinscriptions',
  'airtable_devis',
  'airtable_clients',
  'aircall_calls',
  'aircall_utilisateurs',
  'flunter_calls',
  'flunter_utilisateurs',
  'hubspot_aircall_calls',
];

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

async function tablesPubliques(): Promise<{ nom: string; rls: boolean }[]> {
  const { rows } = await base.query<{ nom: string; rls: boolean }>(`
    select c.relname as nom, c.relrowsecurity as rls
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
    order by 1`);
  return rows;
}

describe('migrations', () => {
  it('sont nommées <horodatage 14 chiffres>_<nom>.sql, format attendu par la CLI Supabase', () => {
    const fichiers = fichiersMigrations();
    expect(fichiers.length).toBeGreaterThan(0);
    for (const fichier of fichiers) expect(fichier).toMatch(/^\d{14}_[a-z0-9_]+\.sql$/);
  });

  it('créent collect_runs, reglages, objectifs_mensuels, le journal des alertes, la règle C17, les liens clients vérifiés (lot 6), le journal des réglages (lot 7), le journal des déclenchements (lot 7 bis), les absences (lot 8 bis), les journées spéciales (lot 9), les contrôles du brief (lot 9.5) et chaque table brute par source', async () => {
    const noms = (await tablesPubliques()).map((t) => t.nom);
    expect(noms).toEqual([...TABLES_BRUTES, 'absences', 'alertes', 'alertes_executions', 'collect_runs', 'controles_brief', 'declenchements', 'journees_speciales', 'objectifs_mensuels', 'objectifs_totaux', 'reglages', 'reglages_journal', 'regle_liens_clients', 'regle_reinscription'].sort());
  });

  it('activent la RLS sur chaque table du schéma public', async () => {
    for (const table of await tablesPubliques()) expect({ table: table.nom, rls: table.rls }).toEqual({ table: table.nom, rls: true });
  });

  it('ne posent aucune politique d’accès', async () => {
    const { rows } = await base.query<{ n: number }>(`select count(*)::int as n from pg_policies`);
    expect(rows[0]?.n).toBe(0);
  });

  it('donnent une clé primaire à chaque table brute (upsert par identifiant de la source)', async () => {
    const { rows } = await base.query<{ table: string }>(`
      select tc.table_name as table from information_schema.table_constraints tc
      where tc.table_schema = 'public' and tc.constraint_type = 'PRIMARY KEY'`);
    const avecCle = rows.map((r) => r.table);
    for (const table of TABLES_BRUTES) expect(avecCle).toContain(table);
  });

  it('rendent un upsert idempotent : deux collectes du même enregistrement donnent une seule ligne', async () => {
    const upsert = `
      insert into airtable_transactions (record_id, date_ca, montant_final, type)
      values ('recFACTICE000001', '2026-12-08', 120.50, 'inscription')
      on conflict (record_id) do update set montant_final = excluded.montant_final, collected_at = now()`;
    await base.exec(upsert);
    await base.exec(upsert);
    const { rows } = await base.query<{ n: number }>(`select count(*)::int as n from airtable_transactions where record_id = 'recFACTICE000001'`);
    expect(rows[0]?.n).toBe(1);
    await base.exec(`delete from airtable_transactions`);
  });

  it('ne stockent aucun numéro de téléphone en clair : les colonnes de numéro sont des hachages', async () => {
    const { rows } = await base.query<{ table: string; colonne: string }>(`
      select table_name as table, column_name as colonne from information_schema.columns
      where table_schema = 'public' and (column_name ilike '%phone%' or column_name ilike '%numero%' or column_name ilike '%telephone%')`);
    expect(rows.length).toBeGreaterThan(0);
    for (const { colonne } of rows) expect(colonne).toMatch(/_hache$/);
  });
});

describe('sécurité des rôles de l’API publique', () => {
  it.each(['anon', 'authenticated'])('%s ne peut lire aucune table ni la vue', async (role) => {
    const { rows } = await base.query<{ objet: string }>(
      `select c.relname as objet from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r', 'v', 'p')
         and (has_table_privilege($1, c.oid, 'select') or has_table_privilege($1, c.oid, 'insert')
              or has_table_privilege($1, c.oid, 'update') or has_table_privilege($1, c.oid, 'delete'))`,
      [role],
    );
    expect(rows).toEqual([]);
  });

  it.each(['anon', 'authenticated'])('%s ne peut exécuter aucune fonction du schéma public', async (role) => {
    const { rows } = await base.query<{ fonction: string }>(
      `select p.proname as fonction from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and has_function_privilege($1, p.oid, 'execute')`,
      [role],
    );
    expect(rows).toEqual([]);
  });

  it.each(['anon', 'authenticated'])('%s ne pourra exécuter aucune fonction créée par une migration future', async (role) => {
    // Postgres accorde EXECUTE à PUBLIC sur toute nouvelle fonction, par un
    // privilège par défaut GLOBAL qu'un « alter default privileges in schema »
    // ne retire pas. La migration doit donc le retirer globalement.
    await base.exec(`create function public.fonction_future() returns int language sql as $$ select 1 $$`);
    try {
      const { rows } = await base.query<{ autorise: boolean }>(
        `select has_function_privilege($1, 'public.fonction_future()', 'execute') as autorise`,
        [role],
      );
      expect(rows[0]?.autorise).toBe(false);
    } finally {
      await base.exec(`drop function public.fonction_future()`);
    }
  });

  it.each(['anon', 'authenticated'])('%s ne pourra lire aucune table créée par une migration future', async (role) => {
    await base.exec(`create table public.table_future (id int)`);
    try {
      const { rows } = await base.query<{ autorise: boolean }>(
        `select has_table_privilege($1, 'public.table_future', 'select') as autorise`,
        [role],
      );
      expect(rows[0]?.autorise).toBe(false);
    } finally {
      await base.exec(`drop table public.table_future`);
    }
  });

  it('anon reçoit un refus explicite en lisant collect_runs', async () => {
    await expect(sousRole(base, 'anon', () => base.query('select * from collect_runs'))).rejects.toThrow(/permission denied/);
  });

  it('même avec un droit de lecture accordé par erreur, la RLS sans politique ne rend aucune ligne à authenticated', async () => {
    await base.query(`select ouvrir_collecte('airtable')`);
    await base.exec(`grant select on collect_runs to authenticated`);
    try {
      const { rows } = await sousRole(base, 'authenticated', () => base.query('select * from collect_runs'));
      expect(rows).toEqual([]);
    } finally {
      await base.exec(`revoke select on collect_runs from authenticated; delete from collect_runs;`);
    }
  });

  it('service_role (clé secrète du serveur) ouvre, termine et relit une collecte', async () => {
    const lignes = await sousRole(base, 'service_role', async () => {
      const ouverte = await base.query<{ id: number }>(`select ouvrir_collecte('aircall') as id`);
      await base.query(`select terminer_collecte($1, 'succes', 0, null)`, [ouverte.rows[0]?.id]);
      return (await base.query<{ source: string }>(`select source from derniere_collecte_reussie`)).rows;
    });
    expect(lignes).toEqual([{ source: 'aircall' }]);
    await base.exec(`delete from collect_runs`);
  });
});

import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { appliquerMigration, creerBaseMigree, fichiersMigrations, sousRole } from '../aide/base-test';

/*
 * Journal des collectes au lot 3 : état « non configurée » (une source pas encore
 * branchée n'est jamais une collecte réussie), verrou par source, horloge passée en
 * paramètre (aucun test ne dépend de l'heure réelle), état des sources à l'écran.
 */

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

beforeEach(async () => {
  await base.exec('delete from collect_runs');
});

async function ouvrir(source: string, maintenant: string, mode: string | null = 'incrementale'): Promise<number> {
  const { rows } = await base.query<{ id: number }>('select ouvrir_collecte($1, $2, $3::timestamptz) as id', [source, mode, maintenant]);
  return rows[0]!.id;
}

async function terminer(id: number, statut: string, maintenant: string, lignes: number | null = null, message: string | null = null) {
  await base.query('select terminer_collecte($1, $2, $3, $4, null, $5::timestamptz)', [id, statut, lignes, message, maintenant]);
}

async function execution(id: number) {
  const { rows } = await base.query<{ status: string; started_at: Date; finished_at: Date | null; error_message: string | null }>(
    'select status, started_at, finished_at, error_message from collect_runs where id = $1',
    [id],
  );
  return rows[0]!;
}

describe('horloge passée en paramètre', () => {
  it('ouvrir_collecte et terminer_collecte datent l’exécution à l’instant fourni', async () => {
    const id = await ouvrir('flunter', '2026-12-08T10:00:00Z');
    await terminer(id, 'succes', '2026-12-08T10:00:42Z', 3);
    const e = await execution(id);
    expect([e.started_at.toISOString(), e.finished_at?.toISOString()]).toEqual(['2026-12-08T10:00:00.000Z', '2026-12-08T10:00:42.000Z']);
  });
});

describe('statut « non configurée »', () => {
  it('termine une exécution « non_configuree » avec son motif, sans nombre de lignes', async () => {
    const id = await ouvrir('aircall', '2026-12-08T10:00:00Z', null);
    await terminer(id, 'non_configuree', '2026-12-08T10:00:01Z', null, 'variables d’environnement AIRCALL_API_ID et AIRCALL_API_TOKEN absentes');
    expect(await execution(id)).toMatchObject({ status: 'non_configuree', error_message: 'variables d’environnement AIRCALL_API_ID et AIRCALL_API_TOKEN absentes' });
  });

  it('refuse « non_configuree » sans motif', async () => {
    const id = await ouvrir('aircall', '2026-12-08T10:00:00Z', null);
    await expect(terminer(id, 'non_configuree', '2026-12-08T10:00:01Z')).rejects.toThrow(/check constraint/);
  });

  it('n’est jamais une collecte réussie (vue derniere_collecte_reussie)', async () => {
    const id = await ouvrir('aircall', '2026-12-08T10:00:00Z', null);
    await terminer(id, 'non_configuree', '2026-12-08T10:00:01Z', null, 'clé absente');
    const { rows } = await base.query(`select * from derniere_collecte_reussie where source = 'aircall'`);
    expect(rows).toEqual([]);
  });

  it('accepte la source « flunter »', async () => {
    await expect(ouvrir('flunter', '2026-12-08T10:00:00Z')).resolves.toBeGreaterThan(0);
  });
});

describe('verrou : deux collectes de la même source ne tournent jamais en même temps', () => {
  it('refuse d’ouvrir une deuxième exécution de la même source tant que la première est en cours', async () => {
    const premiere = await ouvrir('flunter', '2026-12-08T10:00:00Z');
    await expect(ouvrir('flunter', '2026-12-08T10:01:00Z')).rejects.toThrow(
      `collecte flunter déjà en cours (exécution ${premiere}) : nouvelle exécution refusée`,
    );
    const { rows } = await base.query<{ n: number }>(`select count(*)::int n from collect_runs where source = 'flunter'`);
    expect(rows[0]?.n).toBe(1);
  });

  it('laisse tourner en même temps deux sources différentes', async () => {
    await ouvrir('flunter', '2026-12-08T10:00:00Z');
    await expect(ouvrir('aircall', '2026-12-08T10:00:00Z')).resolves.toBeGreaterThan(0);
  });

  it('rouvre la source une fois l’exécution terminée', async () => {
    const id = await ouvrir('flunter', '2026-12-08T10:00:00Z');
    await terminer(id, 'succes', '2026-12-08T10:00:30Z', 0);
    await expect(ouvrir('flunter', '2026-12-08T11:00:00Z')).resolves.toBeGreaterThan(id);
  });

  it('une exécution sans signe de vie depuis plus de 15 minutes (route coupée) est close en échec, puis la nouvelle démarre', async () => {
    const bloquee = await ouvrir('flunter', '2026-12-08T10:00:00Z');
    await expect(ouvrir('flunter', '2026-12-08T10:15:00Z')).rejects.toThrow(/déjà en cours/);
    const nouvelle = await ouvrir('flunter', '2026-12-08T10:15:01Z');
    expect(nouvelle).toBeGreaterThan(bloquee);
    expect(await execution(bloquee)).toMatchObject({
      status: 'echec',
      error_message: 'exécution abandonnée : aucun signe de vie (début ou battement) depuis plus de 15 minutes, interrompue avant sa clôture',
    });
  });

  it('le verrou tient aussi en base : un index interdit deux exécutions « en_cours » d’une même source', async () => {
    await ouvrir('airtable', '2026-12-08T10:00:00Z');
    await expect(base.exec(`insert into collect_runs (source, started_at) values ('airtable', '2026-12-08T10:00:01Z')`)).rejects.toThrow(
      /collect_runs_une_en_cours_par_source/,
    );
  });
});

describe('debut_derniere_reussite : point de départ de la collecte incrémentale', () => {
  it('rend le début de la dernière exécution réussie de la source, ou null', async () => {
    const { rows: vide } = await base.query<{ d: Date | null }>(`select debut_derniere_reussite('flunter') as d`);
    expect(vide[0]?.d).toBeNull();
    const a = await ouvrir('flunter', '2026-12-08T09:00:00Z');
    await terminer(a, 'succes', '2026-12-08T09:00:20Z', 1);
    const b = await ouvrir('flunter', '2026-12-08T10:00:00Z');
    await terminer(b, 'echec', '2026-12-08T10:00:20Z', null, 'x');
    const { rows } = await base.query<{ d: Date }>(`select debut_derniere_reussite('flunter') as d`);
    expect(rows[0]?.d.toISOString()).toBe('2026-12-08T09:00:00.000Z');
  });
});

describe('etat_collectes au lot 3', () => {
  it('liste Airtable, Aircall et Flunter ; signale « non configurée » et l’avertissement de la dernière réussite', async () => {
    const a = await ouvrir('airtable', '2026-12-09T10:00:00Z');
    await base.query(`select terminer_collecte($1, 'succes', 5, null, '2 appels sans commercial', '2026-12-09T10:01:00Z')`, [a]);
    const c = await ouvrir('aircall', '2026-12-09T10:00:00Z', null);
    await terminer(c, 'non_configuree', '2026-12-09T10:00:01Z', null, 'clé absente');
    const f = await ouvrir('flunter', '2026-12-09T10:00:00Z');
    await terminer(f, 'succes', '2026-12-09T10:00:40Z', 12);
    const { rows } = await base.query<{ source: string; en_retard: boolean; non_configuree: boolean; avertissement: string | null }>(
      `select source, en_retard, non_configuree, avertissement from etat_collectes('2026-12-09T11:30:00Z')`,
    );
    expect(rows).toEqual([
      { source: 'airtable', en_retard: false, non_configuree: false, avertissement: '2 appels sans commercial' },
      { source: 'aircall', en_retard: true, non_configuree: true, avertissement: null },
      { source: 'flunter', en_retard: false, non_configuree: false, avertissement: null },
    ]);
  });
});

describe('droits', () => {
  it.each([
    'public.ouvrir_collecte(text, text, timestamptz)',
    'public.terminer_collecte(bigint, text, integer, text, text, timestamptz)',
    'public.activite_jour(date)',
    'public.appels_sortants(timestamptz, timestamptz, text[])',
  ])('%s : exécutable par service_role seulement', async (fonction) => {
    const { rows } = await base.query<{ role: string; autorise: boolean }>(
      `select r as role, has_function_privilege(r, $1, 'execute') as autorise from unnest(array['anon', 'authenticated', 'service_role']) r`,
      [fonction],
    );
    expect(rows).toEqual([
      { role: 'anon', autorise: false },
      { role: 'authenticated', autorise: false },
      { role: 'service_role', autorise: true },
    ]);
  });

  it.each(['flunter_calls', 'flunter_utilisateurs', 'aircall_calls', 'hubspot_aircall_calls'])(
    '%s : RLS active, aucune politique, aucun privilège pour anon',
    async (table) => {
      const { rows } = await base.query<{ rls: boolean; politiques: number }>(
        `select c.relrowsecurity as rls, (select count(*)::int from pg_policies p where p.tablename = c.relname) as politiques
           from pg_class c where c.relname = $1`,
        [table],
      );
      expect(rows[0]).toEqual({ rls: true, politiques: 0 });
      await expect(sousRole(base, 'anon', () => base.query(`select * from ${table}`))).rejects.toThrow(/permission denied/);
    },
  );

  it('la table Commerciaux n’a pas de colonne aircall_user_id (Aircall est rattaché par l’email, Q16 close)', async () => {
    const { rows } = await base.query<{ n: number }>(
      "select count(*)::int n from information_schema.columns where table_schema = 'public' and table_name = 'airtable_commerciaux' and column_name = 'aircall_user_id'",
    );
    expect(rows[0]!.n).toBe(0);
  });

  it('l’ancienne table hubspot_flunter_calls n’existe plus (Flunter est lu à sa source)', async () => {
    const { rows } = await base.query(`select 1 from pg_class where relname = 'hubspot_flunter_calls'`);
    expect(rows).toEqual([]);
  });
});

describe('migration du lot 3 sur des données déjà en production', () => {
  const MIGRATION = fichiersMigrations().find((f) => f.endsWith('_appels.sql'));

  it('requalifie les « succès 0 ligne » des sources jamais branchées en « non configurée », sans toucher au reste', async () => {
    if (!MIGRATION) throw new Error('migration du lot 3 absente');
    const ancienne = await creerBaseMigree({ avant: MIGRATION });
    try {
      await ancienne.exec(`
        insert into collect_runs (source, status, started_at, finished_at, row_count) values
          ('aircall',  'succes', '2026-12-09T10:00:00Z', '2026-12-09T10:00:01Z', 0),
          ('hubspot',  'succes', '2026-12-09T10:00:00Z', '2026-12-09T10:00:01Z', 0),
          ('airtable', 'succes', '2026-12-09T10:00:00Z', '2026-12-09T10:00:01Z', 0);
        insert into collect_runs (source, mode, status, started_at, finished_at, row_count) values
          ('airtable', 'complete', 'succes', '2026-12-09T11:00:00Z', '2026-12-09T11:00:40Z', 8000);`);
      await appliquerMigration(ancienne, MIGRATION);
      const { rows } = await ancienne.query<{ source: string; status: string; row_count: number | null; error_message: string | null }>(
        'select source, status, row_count, error_message from collect_runs order by id',
      );
      expect(rows).toEqual([
        { source: 'aircall', status: 'non_configuree', row_count: null, error_message: 'requalifiée au lot 3 : collecte vide du socle, source pas encore branchée' },
        { source: 'hubspot', status: 'non_configuree', row_count: null, error_message: 'requalifiée au lot 3 : collecte vide du socle, source pas encore branchée' },
        { source: 'airtable', status: 'succes', row_count: 0, error_message: null },
        { source: 'airtable', status: 'succes', row_count: 8000, error_message: null },
      ]);
    } finally {
      await ancienne.close();
    }
  });
});

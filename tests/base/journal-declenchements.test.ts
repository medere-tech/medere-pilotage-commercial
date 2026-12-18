import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree, DOSSIER_MIGRATIONS, fichiersMigrations, sousRole } from '../aide/base-test';
import { CRON_SECRET_FACTICE } from '../aide/factices';

/*
 * Lot 7 bis (ADR-003 amendée le 18/12/2026) : journal persistant des déclenchements
 * pg_cron → pg_net, relevé des réponses, rattrapage à la demi-heure.
 * pg_net est simulé (tests/aide/base-test.ts) : `net.http_post` enregistre la requête
 * dans `net.requetes_envoyees` ; le test pose lui-même dans `net._http_response` la
 * réponse que le worker de pg_net aurait écrite.
 */

const URL_FACTICE = 'https://pilotage-factice.example.test';
const SOURCES = ['airtable', 'aircall', 'flunter'] as const;

type Declenchement = {
  cible: string;
  type: string;
  requete_id: string;
  statut: string;
  code_http: number | null;
  delai_depasse: boolean | null;
  message_erreur: string | null;
  extrait_reponse: string | null;
};

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

beforeEach(async () => {
  await base.exec(`
    delete from public.declenchements; delete from public.collect_runs;
    delete from net.requetes_envoyees; delete from net._http_response; delete from vault.decrypted_secrets;`);
  await base.query(`insert into vault.decrypted_secrets values ('collecte_url_base', $1), ('cron_secret', $2)`, [URL_FACTICE, CRON_SECRET_FACTICE]);
});

async function journal(): Promise<Declenchement[]> {
  const { rows } = await base.query<Declenchement>(
    `select cible, type, requete_id::text, statut, code_http, delai_depasse, message_erreur, extrait_reponse
       from public.declenchements order by id`,
  );
  return rows;
}

async function requetes(): Promise<string[]> {
  const { rows } = await base.query<{ url: string }>(`select url from net.requetes_envoyees order by id`);
  return rows.map((r) => r.url.replace(URL_FACTICE, ''));
}

async function ligneCollecte(source: string, statut: 'succes' | 'en_cours' | 'reportee' | 'echec', debut: string, mode: string | null = 'incrementale') {
  const fin = statut === 'en_cours' ? null : debut;
  await base.query(
    `insert into public.collect_runs (source, mode, status, started_at, finished_at, row_count, error_message)
     values ($1, $2, $3, $4::timestamptz, $5::timestamptz, $6, $7)`,
    [source, mode, statut, debut, fin, statut === 'succes' ? 0 : null, statut === 'reportee' || statut === 'echec' ? 'motif factice' : null],
  );
}

describe('journal des déclenchements', () => {
  it('journalise chaque appel de declencher_collecte : cible, type horaire, identifiant pg_net, en attente, et rend le même identifiant qu’avant', async () => {
    const { rows } = await base.query<{ id: string }>(`select public.declencher_collecte('aircall')::text as id`);
    const { rows: envoyees } = await base.query<{ id: string }>(`select id::text from net.requetes_envoyees`);
    expect(rows[0]!.id).toBe(envoyees[0]!.id);
    expect(await journal()).toEqual([
      { cible: 'aircall', type: 'horaire', requete_id: rows[0]!.id, statut: 'en_attente', code_http: null, delai_depasse: null, message_erreur: null, extrait_reponse: null },
    ]);
  });

  it('journalise chaque appel de declencher_alertes (cible « alertes »), retour inchangé', async () => {
    const { rows } = await base.query<{ id: string }>(`select public.declencher_alertes()::text as id`);
    expect(await journal()).toEqual([expect.objectContaining({ cible: 'alertes', type: 'horaire', requete_id: rows[0]!.id, statut: 'en_attente' })]);
    expect(await requetes()).toEqual(['/api/alertes']);
  });

  it('garde la signature des deux fonctions de déclenchement', async () => {
    const { rows } = await base.query<{ signature: string }>(
      `select p.oid::regprocedure::text || ' -> ' || pg_get_function_result(p.oid) as signature
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname in ('declencher_collecte', 'declencher_alertes') order by 1`,
    );
    expect(rows.map((r) => r.signature)).toEqual(['declencher_alertes() -> bigint', 'declencher_collecte(text) -> bigint']);
  });

  it('n’écrit ni requête ni ligne quand un secret Vault manque', async () => {
    await base.exec(`delete from vault.decrypted_secrets`);
    await expect(base.query(`select public.declencher_collecte('airtable')`)).rejects.toThrow(/secret Vault/);
    expect(await journal()).toEqual([]);
    expect(await requetes()).toEqual([]);
  });

  it('ne contient jamais de secret ni d’adresse : colonnes fixées, sans en-têtes ni URL', async () => {
    await base.query(`select public.declencher_collecte('flunter')`);
    const { rows: colonnes } = await base.query<{ column_name: string }>(
      `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'declenchements' order by ordinal_position`,
    );
    expect(colonnes.map((c) => c.column_name)).toEqual([
      'id', 'cible', 'type', 'requete_id', 'declenche_le', 'heure', 'delai_ms', 'statut',
      'code_http', 'delai_depasse', 'message_erreur', 'extrait_reponse', 'releve_le',
    ]);
    const { rows } = await base.query<{ ligne: string }>(`select d::text as ligne from public.declenchements d`);
    for (const { ligne } of rows) {
      expect(ligne).not.toContain(CRON_SECRET_FACTICE);
      expect(ligne).not.toContain(URL_FACTICE);
    }
  });
});

describe('relevé des réponses (relever_declenchements)', () => {
  async function declencher(): Promise<{ id: string; le: string }> {
    const { rows } = await base.query<{ id: string }>(`select public.declencher_collecte('airtable')::text as id`);
    const { rows: d } = await base.query<{ le: string }>(`select declenche_le::text as le from public.declenchements where requete_id = $1`, [rows[0]!.id]);
    return { id: rows[0]!.id, le: d[0]!.le };
  }

  it('copie le code HTTP, le délai dépassé, l’erreur et un extrait de 500 caractères au plus ; statut « recu »', async () => {
    const { id, le } = await declencher();
    const contenu = `{"erreur":"${'x'.repeat(800)}"}`;
    await base.query(
      `insert into net._http_response (id, status_code, content_type, content, timed_out, error_msg) values ($1, 500, 'application/json', $2, false, null)`,
      [id, contenu],
    );
    await base.query(`select public.relever_declenchements($1::timestamptz + interval '1 minute')`, [le]);
    const [ligne] = await journal();
    expect(ligne).toMatchObject({ statut: 'recu', code_http: 500, delai_depasse: false, message_erreur: null });
    expect(ligne!.extrait_reponse).toBe(contenu.slice(0, 500));
  });

  it('relève aussi un délai dépassé ou une erreur réseau de pg_net (sans code HTTP)', async () => {
    const { id, le } = await declencher();
    await base.query(`insert into net._http_response (id, status_code, timed_out, error_msg) values ($1, null, true, 'Timeout of 300000 ms reached')`, [id]);
    await base.query(`select public.relever_declenchements($1::timestamptz + interval '6 minutes')`, [le]);
    expect((await journal())[0]).toMatchObject({ statut: 'recu', code_http: null, delai_depasse: true, message_erreur: 'Timeout of 300000 ms reached' });
  });

  it('laisse « en_attente » une requête sans réponse jusqu’à 10 minutes après son délai (300 s), puis la passe « sans_reponse »', async () => {
    const { le } = await declencher();
    await base.query(`select public.relever_declenchements($1::timestamptz + interval '14 minutes 59 seconds')`, [le]);
    expect((await journal())[0]!.statut).toBe('en_attente');
    await base.query(`select public.relever_declenchements($1::timestamptz + interval '15 minutes')`, [le]);
    expect((await journal())[0]).toMatchObject({ statut: 'sans_reponse', code_http: null, extrait_reponse: null });
  });

  it('ne réécrit pas une ligne déjà relevée', async () => {
    const { id, le } = await declencher();
    await base.query(`insert into net._http_response (id, status_code, content, timed_out) values ($1, 200, 'premier', false)`, [id]);
    await base.query(`select public.relever_declenchements($1::timestamptz + interval '1 minute')`, [le]);
    await base.query(`update net._http_response set status_code = 502, content = 'second' where id = $1`, [id]);
    await base.query(`select public.relever_declenchements($1::timestamptz + interval '20 minutes')`, [le]);
    expect((await journal())[0]).toMatchObject({ statut: 'recu', code_http: 200, extrait_reponse: 'premier' });
  });
});

describe('rattrapage à la demi-heure (rattraper_collectes)', () => {
  const HEURE = '2026-12-17 21:00:00+01';
  const DEMI_HEURE = '2026-12-17 21:30:00+01';

  it('relance une fois, notée « rattrapage », chaque source sans ligne collect_runs depuis le début de l’heure', async () => {
    await ligneCollecte('airtable', 'succes', '2026-12-17 21:00:03+01');
    await ligneCollecte('flunter', 'succes', '2026-12-17 21:00:02+01');
    await ligneCollecte('aircall', 'succes', '2026-12-17 20:59:59+01'); // heure précédente : ne compte pas
    await base.query(`select public.rattraper_collectes($1::timestamptz)`, [DEMI_HEURE]);
    expect(await requetes()).toEqual(['/api/collecte/aircall']);
    expect(await journal()).toEqual([expect.objectContaining({ cible: 'aircall', type: 'rattrapage', statut: 'en_attente' })]);
  });

  it('relance les trois sources quand aucune n’a laissé de ligne (cas du 17/12/2026 à 21 h)', async () => {
    await base.query(`select public.rattraper_collectes($1::timestamptz)`, [DEMI_HEURE]);
    expect((await requetes()).sort()).toEqual(SOURCES.map((s) => `/api/collecte/${s}`).sort());
  });

  it.each(['succes', 'en_cours', 'reportee', 'echec'] as const)('ne relance pas une source qui a une ligne « %s » depuis le début de l’heure', async (statut) => {
    for (const s of SOURCES) await ligneCollecte(s, s === 'airtable' ? statut : 'succes', '2026-12-17 21:00:04+01');
    await base.query(`select public.rattraper_collectes($1::timestamptz)`, [DEMI_HEURE]);
    expect(await requetes()).toEqual([]);
    expect(await journal()).toEqual([]);
  });

  it('ne relance jamais deux fois la même source dans la même heure', async () => {
    await base.query(`select public.rattraper_collectes($1::timestamptz)`, [DEMI_HEURE]);
    await base.query(`select public.rattraper_collectes($1::timestamptz + interval '20 minutes')`, [DEMI_HEURE]);
    expect((await requetes()).length).toBe(3);
    expect((await journal()).filter((d) => d.type === 'rattrapage').length).toBe(3);
  });

  it('une contrainte d’unicité de la base refuse un second rattrapage de la même source dans la même heure', async () => {
    await base.query(`select public.rattraper_collectes($1::timestamptz)`, [DEMI_HEURE]);
    await expect(
      base.query(
        `insert into public.declenchements (cible, type, requete_id, declenche_le, heure, delai_ms)
         values ('airtable', 'rattrapage', 999999, $1::timestamptz + interval '10 minutes', $2::timestamptz, 300000)`,
        [DEMI_HEURE, HEURE],
      ),
    ).rejects.toThrow(/duplicate key|unique/);
  });

  it('ne rattrape pas les alertes : seules les trois collectes sont relancées', async () => {
    await base.query(`select public.rattraper_collectes($1::timestamptz)`, [DEMI_HEURE]);
    expect(await requetes()).not.toContain('/api/alertes');
  });

  it.each([
    ['hiver', '2026-12-19 02:30:00+01', '2026-12-19 03:30:00+01', '2026-12-18 03:00:05+01'],
    // 28/03/2027 : de 2:00 à 3:00 n'existe pas à Paris ; l'heure qui précède 3:00 est 1:00 (+01).
    ['jour du passage à l’heure d’été', '2027-03-28 01:30:00+01', '2027-03-28 03:30:00+02', '2027-03-27 03:00:05+01'],
    // 25/10/2026 : 2:30 existe deux fois ; on prend la seconde (+01), juste avant 3:00.
    ['jour du passage à l’heure d’hiver', '2026-10-25 02:30:00+01', '2026-10-25 03:30:00+01', '2026-10-24 03:00:05+02'],
  ])('garde le mode de l’exécution manquée (%s) : rattrapage de l’heure précédant 3 h incrémental, rattrapage de 3 h 30 complet', async (_cas, avant, demiHeure, completeVeille) => {
    await ligneCollecte('airtable', 'succes', completeVeille, 'complete');
    // La route choisit son mode par reprise_complete_due au moment où elle s'exécute.
    const due = async (t: string) =>
      (await base.query<{ due: boolean }>(`select public.reprise_complete_due('airtable', $1::timestamptz) as due`, [t])).rows[0]!.due;
    await base.query(`select public.rattraper_collectes($1::timestamptz)`, [avant]);
    expect(await requetes()).toContain('/api/collecte/airtable');
    expect(await due(avant)).toBe(false);
    await base.exec(`delete from net.requetes_envoyees`);
    await base.query(`select public.rattraper_collectes($1::timestamptz)`, [demiHeure]);
    expect(await requetes()).toContain('/api/collecte/airtable');
    expect(await due(demiHeure)).toBe(true);
  });

  it('l’heure comptée est celle de Paris (début inclus) : une ligne à 3:00:00 pile compte', async () => {
    await ligneCollecte('airtable', 'succes', '2026-12-19 03:00:00+01');
    await base.query(`select public.rattraper_collectes($1::timestamptz)`, ['2026-12-19 03:30:00+01']);
    expect(await requetes()).not.toContain('/api/collecte/airtable');
  });
});

describe('planification et droits', () => {
  it('relève toutes les 10 minutes et rattrape à la minute 30, sans adresse ni secret dans les commandes', async () => {
    const { rows } = await base.query<{ jobname: string; schedule: string; command: string }>(
      `select jobname, schedule, command from cron.job where jobname in ('releve-declenchements', 'rattrapage-collectes') order by jobname`,
    );
    expect(rows.map((r) => ({ ...r, command: r.command.trim() }))).toEqual([
      { jobname: 'rattrapage-collectes', schedule: '30 * * * *', command: 'select public.rattraper_collectes()' },
      { jobname: 'releve-declenchements', schedule: '*/10 * * * *', command: 'select public.relever_declenchements()' },
    ]);
    const fichier = fichiersMigrations().find((f) => f.endsWith('_journal_declenchements.sql'))!;
    expect(readFileSync(join(DOSSIER_MIGRATIONS, fichier), 'utf8')).not.toMatch(/https?:\/\//);
  });

  it('active la RLS sur le journal, sans aucune politique', async () => {
    const { rows } = await base.query<{ rls: boolean; politiques: number }>(
      `select c.relrowsecurity as rls, (select count(*)::int from pg_policies p where p.tablename = 'declenchements') as politiques
         from pg_class c where c.oid = 'public.declenchements'::regclass`,
    );
    expect(rows[0]).toEqual({ rls: true, politiques: 0 });
  });

  it.each(['anon', 'authenticated', 'service_role'])('n’accorde à %s ni lecture du journal ni exécution des nouvelles fonctions', async (role) => {
    const { rows } = await base.query<{ lecture: boolean; releve: boolean; rattrapage: boolean }>(
      `select has_table_privilege($1, 'public.declenchements', 'select') as lecture,
              has_function_privilege($1, 'public.relever_declenchements(timestamptz)', 'execute') as releve,
              has_function_privilege($1, 'public.rattraper_collectes(timestamptz)', 'execute') as rattrapage`,
      [role],
    );
    expect(rows[0]).toEqual({ lecture: false, releve: false, rattrapage: false });
    if (role === 'anon') await expect(sousRole(base, role, () => base.query('select * from public.declenchements'))).rejects.toThrow(/permission denied/);
  });
});

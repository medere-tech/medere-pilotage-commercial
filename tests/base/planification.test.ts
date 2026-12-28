import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree, DOSSIER_MIGRATIONS, fichiersMigrations, sousRole } from '../aide/base-test';
import { CRON_SECRET_FACTICE } from '../aide/factices';

/*
 * pg_cron, pg_net et Vault sont remplacés par des doublures (tests/aide/base-test.ts).
 * Ces tests prouvent ce que fait NOTRE SQL : tâches créées, idempotence, lecture
 * des secrets au moment de l'exécution, refus si un secret manque. Ils ne prouvent
 * pas le déclenchement horaire réel : voir ADR-003 et docs/mise-en-service.md, §3.
 */
// Lot 3 : Flunter est lu à sa source ; HubSpot n'est plus collecté chaque heure (ADR-003 amendée).
const SOURCES = ['airtable', 'aircall', 'flunter'];
const URL_FACTICE = 'https://pilotage-factice.example.test';

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

beforeEach(async () => {
  await base.exec('delete from vault.decrypted_secrets; delete from net.requetes_envoyees;');
});

async function poserSecrets(url = URL_FACTICE) {
  await base.query(`insert into vault.decrypted_secrets values ('collecte_url_base', $1), ('cron_secret', $2)`, [url, CRON_SECRET_FACTICE]);
}

async function executerCommandeDuJob(source: string) {
  const { rows } = await base.query<{ command: string }>(`select command from cron.job where jobname = $1`, [`collecte-${source}`]);
  await base.exec(rows[0]!.command);
}

function migration(suffixe: string): string {
  const fichier = fichiersMigrations().find((f) => f.endsWith(suffixe));
  if (!fichier) throw new Error(`migration *${suffixe} absente`);
  return readFileSync(join(DOSSIER_MIGRATIONS, fichier), 'utf8');
}

const migrationPlanification = () => migration('_planification_collecte.sql');
const migrationPlanificationFlunter = () => migration('_planification_flunter.sql');

describe('migration de planification', () => {
  it('crée une tâche horaire par source, à la minute 0', async () => {
    const { rows } = await base.query<{ jobname: string; schedule: string; active: boolean }>(
      `select jobname, schedule, active from cron.job where jobname like 'collecte-%' order by jobname`,
    );
    expect(rows).toEqual(SOURCES.map((s) => ({ jobname: `collecte-${s}`, schedule: '0 * * * *', active: true })).sort((a, b) => a.jobname.localeCompare(b.jobname)));
  });

  it('ne contient ni adresse ni secret : la commande ne fait qu’appeler declencher_collecte', async () => {
    // La tâche « alertes » (lot 5) a son propre test : tests/base/planification-alertes.test.ts.
    const { rows } = await base.query<{ command: string }>(`select command from cron.job where jobname like 'collecte-%'`);
    for (const { command } of rows) expect(command.trim()).toMatch(/^select public\.declencher_collecte\('(airtable|aircall|flunter)'\)$/);
    expect(migrationPlanification()).not.toMatch(/https?:\/\//);
    expect(migrationPlanificationFlunter()).not.toMatch(/https?:\/\//);
  });

  it('est idempotente : rejouer la planification du lot 3 ne crée ni doublon ni erreur, et ne rend pas la tâche HubSpot', async () => {
    // Rejouée deux fois dans une base à part : la tâche HubSpot n'existe plus, et
    // cron.unschedule échouerait sur une tâche absente (doublure fidèle à pg_cron).
    const autre = await creerBaseMigree();
    try {
      await autre.exec(migrationPlanificationFlunter());
      await autre.exec(migrationPlanificationFlunter());
      const { rows } = await autre.query<{ jobname: string }>(`select jobname from cron.job order by jobname`);
      // Lot 7 bis : relevé des réponses et rattrapage (tests/base/journal-declenchements.test.ts). Lot 9.5 : contrôle du brief.
      expect(rows.map((r) => r.jobname)).toEqual(['alertes', 'collecte-aircall', 'collecte-airtable', 'collecte-flunter', 'controle-brief', 'rattrapage-collectes', 'releve-declenchements']);
    } finally {
      await autre.close();
    }
  });

  it('retire la tâche HubSpot du lot 1 : HubSpot n’est plus collecté chaque heure', async () => {
    const { rows } = await base.query(`select 1 from cron.job where jobname = 'collecte-hubspot'`);
    expect(rows).toEqual([]);
  });
});

describe('declencher_collecte (exécuté par chaque tâche)', () => {
  it('lit l’adresse et CRON_SECRET dans Vault au moment de l’exécution et appelle la route de la source', async () => {
    await poserSecrets();
    await executerCommandeDuJob('aircall');
    const { rows } = await base.query<{ url: string; headers: Record<string, string>; timeout_milliseconds: number }>(
      `select url, headers, timeout_milliseconds from net.requetes_envoyees`,
    );
    expect(rows).toEqual([
      {
        url: `${URL_FACTICE}/api/collecte/aircall`,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${CRON_SECRET_FACTICE}` },
        // Lot 2 : la route peut durer jusqu’à 300 s (Vercel Hobby) ; pg_net attend autant.
        timeout_milliseconds: 300000,
      },
    ]);
  });

  it('prend en compte un secret changé après la migration, sans rien redéployer', async () => {
    await poserSecrets('https://ancienne-adresse.example.test');
    await base.exec(`update vault.decrypted_secrets set decrypted_secret = '${URL_FACTICE}/' where name = 'collecte_url_base'`);
    await executerCommandeDuJob('airtable');
    const { rows } = await base.query<{ url: string }>(`select url from net.requetes_envoyees`);
    expect(rows).toEqual([{ url: `${URL_FACTICE}/api/collecte/airtable` }]);
  });

  it('échoue de façon visible, sans rien envoyer, si un secret Vault manque', async () => {
    await expect(executerCommandeDuJob('flunter')).rejects.toThrow(
      'declencher_collecte(flunter) : secret Vault collecte_url_base ou cron_secret absent',
    );
    const { rows } = await base.query(`select * from net.requetes_envoyees`);
    expect(rows).toEqual([]);
  });

  it('refuse une source inconnue', async () => {
    await poserSecrets();
    await expect(base.query(`select public.declencher_collecte('notion')`)).rejects.toThrow(/source inconnue/);
    await expect(base.query(`select public.declencher_collecte('hubspot')`)).rejects.toThrow(/source inconnue/);
  });

  it.each(['anon', 'authenticated', 'service_role'])('n’accorde aucun droit d’exécution à %s', async (role) => {
    // On interroge le droit lui-même : un refus venu d'ailleurs (schéma Vault,
    // secret absent) ferait passer un test qui n'appellerait que la fonction.
    const { rows } = await base.query<{ autorise: boolean }>(
      `select has_function_privilege($1, 'public.declencher_collecte(text)', 'execute') as autorise`,
      [role],
    );
    expect(rows[0]?.autorise).toBe(false);
  });

  it('refuse explicitement l’appel à anon', async () => {
    await expect(sousRole(base, 'anon', () => base.query(`select public.declencher_collecte('airtable')`))).rejects.toThrow(
      /permission denied for function declencher_collecte/,
    );
  });
});

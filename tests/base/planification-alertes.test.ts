import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree, sousRole } from '../aide/base-test';
import { CRON_SECRET_FACTICE } from '../aide/factices';

/*
 * Lot 5 : tâche pg_cron « alertes », à la minute 10 de chaque heure (après la collecte
 * Airtable de la minute 0), qui appelle POST /api/alertes. Doublures pg_cron, pg_net et
 * Vault : tests/aide/base-test.ts (le déclenchement réel se vérifie dans la vraie base,
 * docs/mise-en-service.md).
 */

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

describe('tâche « alertes »', () => {
  it('existe une fois, chaque heure à la minute 10, et n’appelle que declencher_alertes', async () => {
    const { rows } = await base.query<{ schedule: string; command: string; active: boolean }>(
      `select schedule, command, active from cron.job where jobname = 'alertes'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ schedule: '10 * * * *', active: true });
    expect(rows[0]!.command.trim()).toBe('select public.declencher_alertes()');
  });

  it('lit l’adresse et CRON_SECRET dans Vault à l’exécution et appelle /api/alertes', async () => {
    await base.query(`insert into vault.decrypted_secrets values ('collecte_url_base', $1), ('cron_secret', $2)`, [`${URL_FACTICE}/`, CRON_SECRET_FACTICE]);
    const { rows: job } = await base.query<{ command: string }>(`select command from cron.job where jobname = 'alertes'`);
    await base.exec(job[0]!.command);
    const { rows } = await base.query<{ url: string; headers: Record<string, string> }>('select url, headers from net.requetes_envoyees');
    expect(rows).toEqual([{ url: `${URL_FACTICE}/api/alertes`, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${CRON_SECRET_FACTICE}` } }]);
  });

  it('échoue de façon visible, sans rien envoyer, si un secret Vault manque', async () => {
    await expect(base.query('select public.declencher_alertes()')).rejects.toThrow(/secret Vault collecte_url_base ou cron_secret absent/);
    const { rows } = await base.query('select * from net.requetes_envoyees');
    expect(rows).toEqual([]);
  });

  it.each(['anon', 'authenticated', 'service_role'])('n’accorde aucun droit d’exécution de declencher_alertes à %s', async (role) => {
    const { rows } = await base.query<{ autorise: boolean }>(`select has_function_privilege($1, 'public.declencher_alertes()', 'execute') as autorise`, [role]);
    expect(rows[0]?.autorise).toBe(false);
    if (role === 'anon') await expect(sousRole(base, role, () => base.query('select public.declencher_alertes()'))).rejects.toThrow(/permission denied/);
  });
});

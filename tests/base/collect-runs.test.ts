import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';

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

async function ouvrir(source: string): Promise<number> {
  const { rows } = await base.query<{ id: number }>('select ouvrir_collecte($1) as id', [source]);
  return rows[0]!.id;
}

async function execution(id: number) {
  const { rows } = await base.query<{
    source: string;
    status: string;
    started_at: Date | null;
    finished_at: Date | null;
    row_count: number | null;
    error_message: string | null;
  }>('select source, status, started_at, finished_at, row_count, error_message from collect_runs where id = $1', [id]);
  return rows[0]!;
}

describe('ouvrir_collecte', () => {
  it('crée une exécution « en_cours », datée, sans fin ni compte', async () => {
    const id = await ouvrir('airtable');
    const ligne = await execution(id);
    expect(ligne).toMatchObject({ source: 'airtable', status: 'en_cours', finished_at: null, row_count: null, error_message: null });
    expect(ligne.started_at).toBeInstanceOf(Date);
  });

  it('refuse une source inconnue', async () => {
    await expect(ouvrir('notion')).rejects.toThrow(/collect_runs_source_check|violates check constraint/);
  });
});

describe('terminer_collecte', () => {
  it('termine en succès avec le nombre de lignes et l’heure de fin', async () => {
    const id = await ouvrir('aircall');
    await base.query(`select terminer_collecte($1, 'succes', 0, null)`, [id]);
    const ligne = await execution(id);
    expect(ligne).toMatchObject({ status: 'succes', row_count: 0, error_message: null });
    expect(ligne.finished_at!.getTime()).toBeGreaterThanOrEqual(ligne.started_at!.getTime());
  });

  it('termine en échec avec le message', async () => {
    const id = await ouvrir('hubspot');
    await base.query(`select terminer_collecte($1, 'echec', null, 'HubSpot a répondu 503')`, [id]);
    expect(await execution(id)).toMatchObject({ status: 'echec', error_message: 'HubSpot a répondu 503' });
  });

  it('refuse de terminer deux fois la même exécution, avec son identifiant dans le message', async () => {
    const id = await ouvrir('airtable');
    await base.query(`select terminer_collecte($1, 'succes', 0, null)`, [id]);
    await expect(base.query(`select terminer_collecte($1, 'echec', null, 'tard')`, [id])).rejects.toThrow(`collecte ${id} introuvable ou déjà terminée`);
    expect((await execution(id)).status).toBe('succes');
  });

  it('refuse un succès sans nombre de lignes', async () => {
    const id = await ouvrir('airtable');
    await expect(base.query(`select terminer_collecte($1, 'succes', null, null)`, [id])).rejects.toThrow(/check constraint/);
  });

  it('refuse un nombre de lignes négatif', async () => {
    const id = await ouvrir('airtable');
    await expect(base.query(`select terminer_collecte($1, 'succes', -1, null)`, [id])).rejects.toThrow(/check constraint/);
  });

  it('refuse un échec sans message', async () => {
    const id = await ouvrir('airtable');
    await expect(base.query(`select terminer_collecte($1, 'echec', null, null)`, [id])).rejects.toThrow(/check constraint/);
  });

  it('refuse de revenir à « en_cours »', async () => {
    const id = await ouvrir('airtable');
    await expect(base.query(`select terminer_collecte($1, 'en_cours', null, null)`, [id])).rejects.toThrow(/statut de fin invalide/);
  });
});

describe('contraintes de collect_runs (écriture directe)', () => {
  it('refuse une exécution terminée sans heure de fin', async () => {
    await expect(base.exec(`insert into collect_runs (source, status, row_count) values ('airtable', 'succes', 0)`)).rejects.toThrow(/check constraint/);
  });

  it('refuse une exécution en cours avec une heure de fin', async () => {
    await expect(base.exec(`insert into collect_runs (source, status, finished_at) values ('airtable', 'en_cours', now())`)).rejects.toThrow(/check constraint/);
  });
});

describe('vue derniere_collecte_reussie', () => {
  async function inserer(source: string, status: string, fin: string | null) {
    await base.query(
      `insert into collect_runs (source, status, started_at, finished_at, row_count, error_message)
       values ($1, $2, coalesce($3::timestamptz, now()) - interval '1 minute', $3::timestamptz,
               case when $2 = 'succes' then 0 end, case when $2 = 'echec' then 'erreur factice' end)`,
      [source, status, fin],
    );
  }

  it('donne, pour chaque source, la fin de la dernière collecte réussie et ignore échecs et collectes en cours', async () => {
    await inserer('airtable', 'succes', '2026-12-08T09:00:00Z');
    await inserer('airtable', 'succes', '2026-12-08T10:00:00Z');
    await inserer('airtable', 'echec', '2026-12-08T11:00:00Z');
    await inserer('airtable', 'en_cours', null);
    await inserer('aircall', 'succes', '2026-12-07T22:00:00Z');
    await inserer('hubspot', 'echec', '2026-12-08T10:30:00Z');

    const { rows } = await base.query<{ source: string; finished_at: Date }>(
      'select source, finished_at from derniere_collecte_reussie order by source',
    );
    expect(rows.map((r) => ({ source: r.source, fin: r.finished_at.toISOString() }))).toEqual([
      { source: 'aircall', fin: '2026-12-07T22:00:00.000Z' },
      { source: 'airtable', fin: '2026-12-08T10:00:00.000Z' },
    ]);
  });
});

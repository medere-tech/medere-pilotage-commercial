import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree, sousRole } from '../aide/base-test';

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

beforeEach(async () => {
  await base.exec('delete from collect_runs; delete from airtable_transactions; delete from airtable_devis; delete from airtable_commerciaux;');
});

async function remplirTransactions(n: number): Promise<string[]> {
  const ids = Array.from({ length: n }, (_, i) => `recRAP${String(i).padStart(10, '0')}`);
  await base.query(`insert into airtable_transactions (record_id) select unnest($1::text[])`, [ids]);
  return ids;
}

async function compte(table: string): Promise<number> {
  const { rows } = await base.query<{ n: number }>(`select count(*)::int as n from ${table}`);
  return rows[0]!.n;
}

describe('rapprocher_ids : suppression des enregistrements disparus (ADR-003, fail-closed)', () => {
  it('supprime les enregistrements absents de la lecture complète et rend leur nombre', async () => {
    const ids = await remplirTransactions(600);
    const { rows } = await base.query<{ n: number }>(`select rapprocher_ids('airtable_transactions', $1::text[]) as n`, [ids.slice(3)]);
    expect(rows[0]?.n).toBe(3);
    expect(await compte('airtable_transactions')).toBe(597);
  });

  it('refuse une lecture vide et ne supprime rien', async () => {
    await remplirTransactions(10);
    await expect(base.query(`select rapprocher_ids('airtable_transactions', '{}'::text[])`)).rejects.toThrow(
      /airtable_transactions : lecture vide, aucune suppression/,
    );
    expect(await compte('airtable_transactions')).toBe(10);
  });

  it('refuse une suppression massive (au-delà de 5 lignes et de 1 % de la table) et ne supprime rien', async () => {
    const ids = await remplirTransactions(600);
    await expect(base.query(`select rapprocher_ids('airtable_transactions', $1::text[])`, [ids.slice(7)])).rejects.toThrow(
      /airtable_transactions : 7 suppressions sur 600 lignes refusées \(maximum 6\)/,
    );
    expect(await compte('airtable_transactions')).toBe(600);
  });

  it('accepte jusqu’à 5 suppressions sur une petite table (départ de commerciaux)', async () => {
    for (let i = 0; i < 10; i++) await base.query(`insert into airtable_commerciaux (record_id, statut) values ($1, 'actif')`, [`recCOM${i}`]);
    const { rows } = await base.query<{ n: number }>(`select rapprocher_ids('airtable_commerciaux', $1::text[]) as n`, [['recCOM0', 'recCOM1', 'recCOM2', 'recCOM3', 'recCOM4']]);
    expect(rows[0]?.n).toBe(5);
  });

  it('refuse une table qui n’est pas une table brute Airtable', async () => {
    await expect(base.query(`select rapprocher_ids('collect_runs', array['x'])`)).rejects.toThrow(/table « collect_runs » non autorisée/);
  });
});

describe('reprise_complete_due : une reprise complète par nuit, à 3 h heure de Paris', () => {
  async function due(maintenant: string): Promise<boolean> {
    const { rows } = await base.query<{ d: boolean }>(`select reprise_complete_due('airtable', $1::timestamptz) as d`, [maintenant]);
    return rows[0]!.d;
  }
  async function reprise(debut: string, statut: 'succes' | 'echec', mode = 'complete') {
    await base.query(
      `insert into collect_runs (source, mode, status, started_at, finished_at, row_count, error_message)
       values ('airtable', $1, $2, $3::timestamptz, $3::timestamptz + interval '40 seconds', case when $2 = 'succes' then 1 end, case when $2 = 'echec' then 'x' end)`,
      [mode, statut, debut],
    );
  }

  it('est due quand aucune reprise complète n’a jamais réussi', async () => {
    expect(await due('2026-12-09T14:00:00Z')).toBe(true);
  });

  it('n’est plus due après une reprise complète réussie depuis 3 h (Paris) ce jour', async () => {
    await reprise('2026-12-09T02:00:05Z', 'succes'); // 03:00:05 à Paris
    expect(await due('2026-12-09T14:00:00Z')).toBe(false);
    expect(await due('2026-12-10T01:59:00Z')).toBe(false); // 02:59 à Paris le lendemain
    expect(await due('2026-12-10T02:00:00Z')).toBe(true); // 03:00 à Paris le lendemain
  });

  it('reste due après une reprise en échec ou une collecte incrémentale', async () => {
    await reprise('2026-12-09T02:00:05Z', 'echec');
    await reprise('2026-12-09T03:00:05Z', 'succes', 'incrementale');
    expect(await due('2026-12-09T14:00:00Z')).toBe(true);
  });

  it('suit l’heure d’été : 3 h à Paris = 1 h UTC en juillet', async () => {
    await reprise('2026-07-14T01:00:05Z', 'succes');
    expect(await due('2026-07-14T12:00:00Z')).toBe(false);
    expect(await due('2026-07-15T01:00:00Z')).toBe(true);
  });
});

describe('collect_runs : mode et avertissement', () => {
  it('ouvre une collecte avec son mode et la termine avec un avertissement', async () => {
    const { rows } = await sousRole(base, 'service_role', async () => {
      const ouverte = await base.query<{ id: number }>(`select ouvrir_collecte('airtable', 'complete') as id`);
      await base.query(`select terminer_collecte($1, 'succes', 12, null, '1 commercial actif sans périmètre')`, [ouverte.rows[0]?.id]);
      return base.query<{ mode: string; avertissement: string }>(`select mode, avertissement from collect_runs`);
    });
    expect(rows).toEqual([{ mode: 'complete', avertissement: '1 commercial actif sans périmètre' }]);
  });

  it('refuse un mode inconnu', async () => {
    await expect(base.query(`select ouvrir_collecte('airtable', 'partielle')`)).rejects.toThrow(/check constraint/);
  });
});

describe('etat_collectes : dernière réussite et retard par source', () => {
  it('signale en retard une source sans réussite depuis plus de 2 h (réglage), ou jamais réussie', async () => {
    await base.exec(`
      insert into collect_runs (source, status, started_at, finished_at, row_count) values
        ('airtable', 'succes', '2026-12-09T10:00:00Z', '2026-12-09T10:01:00Z', 5),
        ('aircall',  'succes', '2026-12-09T08:00:00Z', '2026-12-09T08:00:30Z', 0);
      insert into collect_runs (source, status, started_at, finished_at, error_message) values
        ('airtable', 'echec', '2026-12-09T11:00:00Z', '2026-12-09T11:01:00Z', 'x');`);
    const { rows } = await base.query<{ source: string; derniere_reussite: Date | null; en_retard: boolean }>(
      `select source, derniere_reussite, en_retard from etat_collectes('2026-12-09T11:30:00Z')`,
    );
    expect(rows.map((r) => [r.source, r.derniere_reussite?.toISOString() ?? null, r.en_retard])).toEqual([
      ['airtable', '2026-12-09T10:01:00.000Z', false],
      ['aircall', '2026-12-09T08:00:30.000Z', true],
      ['hubspot', null, true],
    ]);
  });
});

describe('filigrane de la collecte incrémentale', () => {
  it('rend la plus récente « Dernière modification » collectée, ou null', async () => {
    const vide = await base.query<{ f: Date | null }>('select filigrane_transactions() as f');
    expect(vide.rows[0]?.f).toBeNull();
    await base.exec(`insert into airtable_transactions (record_id, modifie_le) values ('recA', '2026-12-08T10:00:00Z'), ('recB', '2026-12-09T09:00:00Z'), ('recC', null)`);
    const { rows } = await base.query<{ f: Date }>('select filigrane_transactions() as f');
    expect(rows[0]?.f.toISOString()).toBe('2026-12-09T09:00:00.000Z');
  });
});

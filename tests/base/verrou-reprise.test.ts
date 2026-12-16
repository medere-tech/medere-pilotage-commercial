import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';

/*
 * Correctif 6 bis (défaut du 16/12/2026) : la reprise manuelle Aircall (exécution 469,
 * 33 301 appels écrits) a été close en échec par la collecte horaire, 15 minutes après
 * son DÉBUT. Le délai de 15 minutes vaut pour une route coupée par Vercel (300 s), pas
 * pour une reprise manuelle. Règle :
 *  - une exécution déclare son type : « horaire » (route) ou « reprise » (script manuel) ;
 *  - une reprise prolonge son verrou par un battement de cœur tant qu'elle travaille ;
 *  - seule une exécution SANS SIGNE DE VIE (début ou dernier battement) depuis plus de
 *    15 minutes est bloquée, et close en échec ;
 *  - pendant une reprise vivante, la collecte horaire de la même source attend son
 *    tour : une ligne « reportée » avec son motif au journal, aucun conflit, la reprise
 *    n'est pas touchée.
 * Horloge passée en paramètre partout. Décembre 2026 : Paris = UTC+1.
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

type Ouverture = { execution_id: number; reportee: boolean; motif: string | null };

async function ouvrir(source: string, type: 'horaire' | 'reprise', maintenant: string, mode = type === 'reprise' ? 'complete' : 'incrementale'): Promise<Ouverture> {
  const { rows } = await base.query<Ouverture>('select execution_id, reportee, motif from ouvrir_ou_reporter_collecte($1, $2, $3, $4::timestamptz)', [
    source,
    mode,
    type,
    maintenant,
  ]);
  return rows[0]!;
}

async function battre(id: number, maintenant: string): Promise<void> {
  await base.query('select battre_collecte($1, $2::timestamptz)', [id, maintenant]);
}

async function terminer(id: number, statut: string, maintenant: string, lignes: number | null = null, message: string | null = null) {
  await base.query('select terminer_collecte($1, $2, $3, $4, null, $5::timestamptz)', [id, statut, lignes, message, maintenant]);
}

async function execution(id: number) {
  const { rows } = await base.query<{ status: string; type_execution: string; dernier_battement: Date | null; error_message: string | null; finished_at: Date | null }>(
    'select status, type_execution, dernier_battement, error_message, finished_at from collect_runs where id = $1',
    [id],
  );
  return rows[0]!;
}

const minute = (m: number, s = 0) => new Date(Date.parse('2026-12-16T09:44:00Z') + m * 60_000 + s * 1000).toISOString();
const MOTIF_REPORTEE = /^collecte horaire reportée : reprise manuelle en cours \(exécution \d+, dernier signe de vie à 1\d:\d\d, heure de Paris\)$/;

describe('reprise manuelle : battement de cœur', () => {
  it('reprise de 40 minutes avec battements : jamais close ; chaque collecte horaire de la même source est reportée avec son motif', async () => {
    const reprise = await ouvrir('aircall', 'reprise', minute(0));
    expect(reprise.reportee).toBe(false);
    for (const m of [10, 20, 30, 40]) {
      await battre(reprise.execution_id, minute(m - 1));
      const horaire = await ouvrir('aircall', 'horaire', minute(m));
      expect(horaire.reportee).toBe(true);
      expect(horaire.motif).toMatch(MOTIF_REPORTEE);
      expect(await execution(horaire.execution_id)).toMatchObject({ status: 'reportee', type_execution: 'horaire', error_message: horaire.motif });
      expect((await execution(reprise.execution_id)).status).toBe('en_cours');
    }
    await terminer(reprise.execution_id, 'succes', minute(41), 33301);
    expect(await execution(reprise.execution_id)).toMatchObject({ status: 'succes', type_execution: 'reprise' });
    expect((await ouvrir('aircall', 'horaire', minute(60))).reportee).toBe(false);
  });

  it('le motif donne l’heure de Paris du dernier signe de vie', async () => {
    const reprise = await ouvrir('aircall', 'reprise', minute(0)); // 10:44 à Paris
    await battre(reprise.execution_id, minute(12)); // 10:56 à Paris
    const horaire = await ouvrir('aircall', 'horaire', minute(16)); // 11:00 à Paris
    expect(horaire.motif).toBe(`collecte horaire reportée : reprise manuelle en cours (exécution ${reprise.execution_id}, dernier signe de vie à 10:56, heure de Paris)`);
  });

  it('reprise sans battement depuis plus de 15 minutes : bloquée, close en échec ; la collecte horaire démarre', async () => {
    const reprise = await ouvrir('aircall', 'reprise', minute(0));
    await battre(reprise.execution_id, minute(20));
    expect((await ouvrir('aircall', 'horaire', minute(35))).reportee).toBe(true); // 15 min pile : encore vivante
    const horaire = await ouvrir('aircall', 'horaire', minute(35, 1));
    expect(horaire.reportee).toBe(false);
    expect(await execution(reprise.execution_id)).toMatchObject({
      status: 'echec',
      error_message: 'exécution abandonnée : aucun signe de vie (début ou battement) depuis plus de 15 minutes, interrompue avant sa clôture',
    });
    expect((await execution(horaire.execution_id)).status).toBe('en_cours');
  });

  it('reprise sans aucun battement : bloquée 15 minutes après son début', async () => {
    const reprise = await ouvrir('flunter', 'reprise', minute(0));
    expect((await ouvrir('flunter', 'horaire', minute(15, 1))).reportee).toBe(false);
    expect((await execution(reprise.execution_id)).status).toBe('echec');
  });

  it('une reprise close entre-temps ne peut plus battre : erreur explicite (elle s’arrête au lieu de travailler à vide)', async () => {
    const reprise = await ouvrir('aircall', 'reprise', minute(0));
    await ouvrir('aircall', 'horaire', minute(16)); // close la reprise muette
    await expect(battre(reprise.execution_id, minute(17))).rejects.toThrow(`collecte ${reprise.execution_id} introuvable ou déjà terminée : battement refusé`);
  });

  it('une exécution horaire qui bat est aussi prolongée (même règle pour tous)', async () => {
    const horaire = await ouvrir('airtable', 'horaire', minute(0));
    await battre(horaire.execution_id, minute(10));
    await expect(ouvrir('airtable', 'horaire', minute(20))).rejects.toThrow(/déjà en cours/);
    expect((await execution(horaire.execution_id)).dernier_battement?.toISOString()).toBe(minute(10));
  });
});

describe('verrou inchangé pour le reste', () => {
  it('collecte horaire pendant une collecte horaire de la même source : refusée (aucune ligne « reportée »)', async () => {
    const premiere = await ouvrir('flunter', 'horaire', minute(0));
    await expect(ouvrir('flunter', 'horaire', minute(1))).rejects.toThrow(`collecte flunter déjà en cours (exécution ${premiere.execution_id}) : nouvelle exécution refusée`);
    const { rows } = await base.query<{ n: number }>(`select count(*)::int n from collect_runs`);
    expect(rows[0]!.n).toBe(1);
  });

  it('reprise lancée pendant une collecte en cours : refusée', async () => {
    await ouvrir('aircall', 'horaire', minute(0));
    await expect(ouvrir('aircall', 'reprise', minute(1))).rejects.toThrow(/déjà en cours/);
  });

  it('une reprise sur une source n’empêche pas les autres sources', async () => {
    await ouvrir('aircall', 'reprise', minute(0));
    expect((await ouvrir('flunter', 'horaire', minute(1))).reportee).toBe(false);
  });

  it('ouvrir_collecte (route Airtable, scripts) : même verrou, et refuse pendant une reprise au lieu de la clore', async () => {
    const reprise = await ouvrir('aircall', 'reprise', minute(0));
    await expect(base.query(`select ouvrir_collecte('aircall', 'incrementale', $1::timestamptz)`, [minute(5)])).rejects.toThrow(
      /^collecte horaire reportée : reprise manuelle en cours/,
    );
    expect((await execution(reprise.execution_id)).status).toBe('en_cours');
  });

  it('une ligne « reportée » n’est jamais une réussite et ne fait pas croire la source non configurée', async () => {
    const reprise = await ouvrir('aircall', 'reprise', minute(0));
    await ouvrir('aircall', 'horaire', minute(5));
    const { rows: reussites } = await base.query(`select 1 from derniere_collecte_reussie where source = 'aircall'`);
    expect(reussites).toEqual([]);
    await terminer(reprise.execution_id, 'succes', minute(30), 10);
    await ouvrir('aircall', 'horaire', minute(31)).then((o) => terminer(o.execution_id, 'succes', minute(32), 1));
    await ouvrir('aircall', 'reprise', minute(33));
    await ouvrir('aircall', 'horaire', minute(34));
    const { rows } = await base.query<{ non_configuree: boolean; derniere_reussite: Date }>(
      `select non_configuree, derniere_reussite from etat_collectes($1::timestamptz) where source = 'aircall'`,
      [minute(35)],
    );
    expect(rows).toEqual([{ non_configuree: false, derniere_reussite: new Date(minute(32)) }]);
  });

  it('une ligne « reportée » exige son motif', async () => {
    await expect(
      base.exec(`insert into collect_runs (source, status, started_at, finished_at) values ('aircall', 'reportee', now(), now())`),
    ).rejects.toThrow(/check constraint/);
  });
});

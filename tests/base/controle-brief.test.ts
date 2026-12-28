import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { appliquerMigration, creerBaseMigree, sousRole } from '../aide/base-test';
import { insererCommerciaux } from '../aide/donnees-ca';
import { CRON_SECRET_FACTICE } from '../aide/factices';

/*
 * Lot 9.5 (C56) : contrôle du brief à 10 h 30, en base. Horloge simulée. Décembre 2026 :
 * Paris = UTC + 1. Le 09/12/2026 est un mercredi, le 25/12/2026 un vendredi férié, le
 * 12/12/2026 un samedi. Le brief, quand il existe, vient du vrai moteur (evaluer_alertes).
 */
const MIGRATION = '20261228150000_controle_brief.sql';
const DIX_HEURES_30 = '2026-12-09T09:30:00Z';

let base: PGlite;
beforeAll(async () => {
  base = await creerBaseMigree();
  await insererCommerciaux(base);
});
afterAll(async () => {
  await base.close();
});
beforeEach(async () => {
  await base.exec(`delete from controles_brief; delete from alertes; delete from alertes_executions; delete from collect_runs; delete from journees_speciales;
    delete from declenchements; delete from net.requetes_envoyees; delete from vault.decrypted_secrets;`);
  await base.query(`update reglages set valeur = case cle when 'heure_brief_matin' then 900 when 'heure_fin_brief_matin' then 1200 else valeur end`);
});

/** Passage du moteur d'alertes ; `collecte` : Airtable vient d'être lu. Rend l'identifiant du brief du jour, s'il existe. */
async function passage(maintenant: string, { collecte = true, slack = true } = {}): Promise<number | null> {
  if (collecte) {
    await base.query(
      `insert into collect_runs (source, started_at, finished_at, status, row_count, mode)
       values ('airtable', $1::timestamptz - interval '6 minutes', $1::timestamptz - interval '5 minutes', 'succes', 1, 'incrementale')`,
      [maintenant],
    );
  }
  const { rows } = await base.query<{ id: number }>('select ouvrir_alertes($1::timestamptz, $2) as id', [maintenant, slack]);
  await base.query('select * from evaluer_alertes($1, $2::timestamptz)', [rows[0]!.id, maintenant]);
  await base.query(`select terminer_alertes($1, 'succes', null, 0, $2::timestamptz)`, [rows[0]!.id, maintenant]);
  const { rows: briefs } = await base.query<{ id: number }>(`select id from alertes where regle = 'brief_matin'`);
  return briefs[0]?.id ?? null;
}

/** Envoi Slack du brief, pris en charge puis marqué par les fonctions du moteur. */
async function envoi(maintenant: string, statut: 'envoye' | 'echec', erreur: string | null = null): Promise<void> {
  const { rows } = await base.query<{ id: number }>('select id from alertes_a_envoyer($1::timestamptz)', [maintenant]);
  expect(rows.length).toBeGreaterThan(0);
  for (const { id } of rows) await base.query('select marquer_envoi($1, $2, $3, $4::timestamptz)', [id, statut, erreur, maintenant]);
}

type Controle = {
  jour: string; motif_non_controle: string | null; brief_parti: boolean | null; cause: string | null; detail: string | null;
  prochain_essai: string | null; configure: boolean; statut_envoi: string;
};
async function controler(maintenant = DIX_HEURES_30, configure = true): Promise<Controle & { a_envoyer: boolean }> {
  const { rows } = await base.query<{ a_envoyer: boolean }>('select a_envoyer from controler_brief($1, $2::timestamptz)', [configure, maintenant]);
  const { rows: journal } = await base.query<Controle>(
    `select jour::text, motif_non_controle, brief_parti, cause, detail,
            to_char(prochain_essai at time zone 'Europe/Paris', 'HH24:MI') as prochain_essai, configure, statut_envoi from controles_brief order by id desc limit 1`,
  );
  return { ...journal[0]!, a_envoyer: rows[0]!.a_envoyer };
}

describe('brief parti', () => {
  it('rien à envoyer, et le journal garde la trace du contrôle', async () => {
    await passage('2026-12-09T08:10:00Z');
    await envoi('2026-12-09T08:10:00Z', 'envoye');
    expect(await controler()).toEqual({
      jour: '2026-12-09', motif_non_controle: null, brief_parti: true, cause: null, detail: null,
      prochain_essai: null, configure: true, statut_envoi: 'sans_objet', a_envoyer: false,
    });
  });

  it('le brief de la veille ne compte pas pour aujourd’hui', async () => {
    await passage('2026-12-08T08:10:00Z');
    await envoi('2026-12-08T08:10:00Z', 'envoye');
    expect(await controler()).toMatchObject({ brief_parti: false, a_envoyer: true });
  });
});

describe('brief non parti : la cause et la suite', () => {
  const RATE = { motif_non_controle: null, brief_parti: false, statut_envoi: 'envoi_en_cours', a_envoyer: true };

  it('Slack a échoué : dernière erreur gardée, essai de 11 h 10 possible', async () => {
    await passage('2026-12-09T08:10:00Z');
    await envoi('2026-12-09T08:10:00Z', 'echec', 'Slack, chat.postMessage : réponse HTTP 503');
    expect(await controler()).toMatchObject({ ...RATE, cause: 'slack', detail: 'Slack, chat.postMessage : réponse HTTP 503', prochain_essai: '11:10' });
  });

  it('trois envois en échec : le moteur ne réessaie plus, aucun essai annoncé', async () => {
    await passage('2026-12-09T08:10:00Z');
    for (const h of ['08:10', '08:20', '09:10']) await envoi(`2026-12-09T${h}:00Z`, 'echec', 'panne factice');
    expect(await controler()).toMatchObject({ ...RATE, cause: 'slack', prochain_essai: null });
  });

  it('données Airtable en retard : aucun brief produit, essai de 11 h 10 possible', async () => {
    await passage('2026-12-09T09:10:00Z', { collecte: false });
    const c = await controler();
    expect(c).toMatchObject({ ...RATE, cause: 'donnees_en_retard', prochain_essai: '11:10' });
    expect(c.detail).toContain('collecte Airtable en retard');
  });

  it('calcul en échec : le message du dernier passage est gardé', async () => {
    const { rows } = await base.query<{ id: number }>(`select ouvrir_alertes('2026-12-09T09:10:00Z', true) as id`);
    await base.query(`select terminer_alertes($1, 'echec', 'panne factice du calcul', 0, '2026-12-09T09:11:00Z')`, [rows[0]!.id]);
    expect(await controler()).toMatchObject({ ...RATE, cause: 'calcul_en_echec', detail: 'panne factice du calcul', prochain_essai: '11:10' });
  });

  it('aucun passage ce matin : dit, avec la réponse relevée du déclenchement ; le passage de 8 h 10 ne compte pas', async () => {
    await passage('2026-12-09T07:10:00Z');
    await base.query(
      `insert into declenchements (cible, type, requete_id, declenche_le, heure, delai_ms, statut, code_http, releve_le)
       values ('alertes', 'horaire', 77, '2026-12-09T09:10:00Z', '2026-12-09T09:00:00Z', 300000, 'recu', 503, '2026-12-09T09:20:00Z')`,
    );
    expect(await controler()).toMatchObject({ ...RATE, cause: 'aucun_passage', detail: 'dernier déclenchement : recu, code 503', prochain_essai: '11:10' });
  });

  it('brief calculé mais jamais pris en charge : essai de 11 h 10 possible', async () => {
    await passage('2026-12-09T08:10:00Z');
    expect(await controler()).toMatchObject({ ...RATE, cause: 'envoi_non_tente', prochain_essai: '11:10' });
  });

  it('envoi coupé en route : jamais renvoyé par le moteur, aucun essai annoncé', async () => {
    await passage('2026-12-09T08:10:00Z');
    await base.query(`select * from alertes_a_envoyer('2026-12-09T08:10:00Z')`);
    expect(await controler()).toMatchObject({ ...RATE, cause: 'envoi_interrompu', prochain_essai: null });
  });

  it('brief évalué sans Slack : ne partira jamais, aucun essai annoncé', async () => {
    await passage('2026-12-09T08:10:00Z', { slack: false });
    expect(await controler()).toMatchObject({ ...RATE, cause: 'slack_non_configure', prochain_essai: null });
  });

  it('fenêtre du brief close avant 11 h 10 : aucun essai annoncé', async () => {
    await base.query(`update reglages set valeur = 1110 where cle = 'heure_fin_brief_matin'`);
    await passage('2026-12-09T09:10:00Z', { collecte: false });
    expect(await controler()).toMatchObject({ ...RATE, prochain_essai: null });
  });
});

describe('même calendrier que le brief', () => {
  const speciale = () => base.query(`select ajouter_journee_speciale('auteur factice', '2026-12-09', 'Journée factice')`);

  it('journée spéciale, brief raté : contrôlée comme un autre jour', async () => {
    await speciale();
    expect(await controler()).toMatchObject({ motif_non_controle: null, brief_parti: false, statut_envoi: 'envoi_en_cours', a_envoyer: true });
  });

  it('journée spéciale, brief parti : aucun message', async () => {
    await speciale();
    await passage('2026-12-09T08:10:00Z');
    await envoi('2026-12-09T08:10:00Z', 'envoye');
    expect(await controler()).toMatchObject({ motif_non_controle: null, brief_parti: true, a_envoyer: false });
  });

  // Du mercredi 23/12/2026 au mardi 05/01/2027 : deux week-ends, Noël, le jour de l'an, une journée spéciale.
  it('sur deux semaines, un jour est contrôlé si et seulement si le moteur y produit un brief', async () => {
    await base.query(`select ajouter_journee_speciale('auteur factice', '2026-12-29', 'Journée factice')`);
    const jours = Array.from({ length: 14 }, (_, i) => new Date(Date.UTC(2026, 11, 23 + i)).toISOString().slice(0, 10));
    for (const jour of jours) {
      await passage(`${jour}T08:10:00Z`);
      await controler(`${jour}T09:30:00Z`);
    }
    const liste = async (sql: string) => (await base.query<{ j: string }>(sql)).rows.map((r) => r.j);
    const briefs = await liste(`select cle as j from alertes where regle = 'brief_matin' order by cle`);
    expect(briefs).toHaveLength(8);
    expect(briefs).toContain('2026-12-29');
    expect(await liste('select jour::text as j from controles_brief where motif_non_controle is null order by jour')).toEqual(briefs);
    expect(await liste('select jour::text as j from controles_brief order by jour')).toEqual(jours);
  });
});

describe('jours sans contrôle : une ligne au journal, aucun message', () => {
  const SANS = { brief_parti: null, cause: null, prochain_essai: null, statut_envoi: 'sans_objet', a_envoyer: false };
  it.each([
    ['samedi', '2026-12-12T09:30:00Z', 'week_end'],
    ['dimanche', '2026-12-13T09:30:00Z', 'week_end'],
    ['Noël, un vendredi', '2026-12-25T09:30:00Z', 'jour_ferie'],
    ['lundi de Pâques, heure d’été', '2027-03-29T08:30:00Z', 'jour_ferie'],
  ])('%s', async (_nom, instant, motif) => {
    expect(await controler(instant)).toMatchObject({ ...SANS, motif_non_controle: motif });
  });

  it('heure du brief réglée après 10 h 10 : le brief n’est pas encore attendu, pas de fausse alerte', async () => {
    await base.query(`update reglages set valeur = 1100 where cle = 'heure_brief_matin'`);
    expect(await controler()).toMatchObject({ ...SANS, motif_non_controle: 'brief_plus_tard' });
  });
});

describe('garanties', () => {
  it('destinataire non configuré : état « non_configure », rien à envoyer, même brief raté', async () => {
    expect(await controler(DIX_HEURES_30, false)).toMatchObject({ brief_parti: false, configure: false, statut_envoi: 'non_configure', a_envoyer: false });
  });

  it('un seul contrôle et un seul message par jour', async () => {
    expect((await controler()).a_envoyer).toBe(true);
    expect((await controler('2026-12-09T09:40:00Z')).a_envoyer).toBe(false);
    expect((await base.query('select 1 from controles_brief')).rows).toHaveLength(1);
  });

  it('refuse un contrôle avant 10 h 30, sans prendre la place du vrai', async () => {
    await expect(base.query(`select * from controler_brief(true, '2026-12-09T09:29:59Z')`)).rejects.toThrow(/avant 10:30/);
    expect((await base.query('select 1 from controles_brief')).rows).toHaveLength(0);
  });

  it('n’envoie, ne relance et ne modifie rien du brief : journal des alertes et exécutions identiques', async () => {
    await passage('2026-12-09T08:10:00Z');
    await envoi('2026-12-09T08:10:00Z', 'echec', 'panne factice');
    const photo = async () => (await base.query(`select (select json_agg(a order by a.id) from alertes a) as a, (select json_agg(e order by e.id) from alertes_executions e) as e`)).rows;
    const avant = await photo();
    await controler();
    expect(await photo()).toEqual(avant);
    expect((await base.query('select 1 from net.requetes_envoyees')).rows).toHaveLength(0);
  });

  it('aucune fonction ni table existante ne change : la migration ne fait qu’ajouter', async () => {
    const autre = await creerBaseMigree({ avant: MIGRATION });
    try {
      const fonctions = async () =>
        (await autre.query<{ s: string; d: string }>(
          `select p.oid::regprocedure::text as s, md5(pg_get_functiondef(p.oid)) || coalesce(p.proacl::text, '') as d
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' order by 1`,
        )).rows;
      const colonnes = async () =>
        (await autre.query<{ c: string }>(
          `select table_name || '.' || column_name || ':' || data_type || ':' || is_nullable as c from information_schema.columns where table_schema = 'public' order by 1`,
        )).rows;
      const reglages = async () => (await autre.query('select cle, valeur from reglages order by cle')).rows;
      const [f, c, r] = [await fonctions(), await colonnes(), await reglages()];
      expect(f.map((x) => x.s)).toContain('evaluer_alertes(bigint,timestamp with time zone)');
      await appliquerMigration(autre, MIGRATION);
      const noms = new Set(f.map((x) => x.s));
      const apres = await fonctions();
      expect(apres.filter((x) => noms.has(x.s))).toEqual(f);
      expect(apres.filter((x) => !noms.has(x.s)).map((x) => x.s.replace(/\(.*/, '')).sort()).toEqual([
        'controler_brief', 'controles_brief_recents', 'declencher_controle_brief', 'marquer_controle_brief',
      ]);
      expect((await colonnes()).filter((x) => !x.c.startsWith('controles_brief.'))).toEqual(c);
      expect(await reglages()).toEqual(r);
    } finally {
      await autre.close();
    }
  });
});

describe('déclenchement à 10 h 30, heure de Paris', () => {
  const declencher = async (instant: string) => {
    await base.query(`select declencher_controle_brief($1::timestamptz)`, [instant]);
    return (await base.query<{ url: string }>('select url from net.requetes_envoyees order by id')).rows.map((r) => new URL(r.url).pathname);
  };
  beforeEach(async () => {
    await base.query(`insert into vault.decrypted_secrets values ('collecte_url_base', 'https://pilotage-factice.example.test'), ('cron_secret', $1)`, [CRON_SECRET_FACTICE]);
  });

  it('la tâche existe une fois, à la minute 30', async () => {
    const { rows } = await base.query(`select schedule, command, active from cron.job where jobname = 'controle-brief'`);
    expect(rows).toEqual([{ schedule: '30 * * * *', command: 'select public.declencher_controle_brief()', active: true }]);
  });

  it.each([['hiver', '2026-12-09T09:30:00Z'], ['été', '2027-07-07T08:30:00Z']])('%s : appelle la route et laisse une trace', async (_nom, instant) => {
    expect(await declencher(instant)).toEqual(['/api/controle-brief']);
    expect((await base.query('select cible, type, statut from declenchements')).rows).toEqual([{ cible: 'controle_brief', type: 'horaire', statut: 'en_attente' }]);
  });

  it.each([['9 h 30 l’hiver', '2026-12-09T08:30:00Z'], ['11 h 30 l’hiver', '2026-12-09T10:30:00Z'], ['9 h 30 l’été', '2027-07-07T07:30:00Z']])(
    '%s : rien', async (_nom, instant) => {
      expect(await declencher(instant)).toEqual([]);
    });

  it.each(['anon', 'authenticated', 'service_role'])('%s ne peut pas déclencher', async (role) => {
    const { rows } = await base.query(`select has_function_privilege($1, 'public.declencher_controle_brief(timestamptz)', 'execute') as d`, [role]);
    expect(rows).toEqual([{ d: false }]);
  });

  it('le serveur ne peut ni effacer ni créer un contrôle à la main hors des fonctions prévues', async () => {
    await expect(sousRole(base, 'service_role', () => base.query('delete from controles_brief'))).rejects.toThrow(/permission denied/);
  });
});

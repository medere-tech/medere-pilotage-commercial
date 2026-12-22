import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { executerAlertes } from '@/lib/alertes/executer-alertes';

import { creerBaseMigree } from '../aide/base-test';
import { creerDepotAlertesPglite } from '../aide/depot-alertes-pglite';
import { insererCommerciaux, insererTransactions, tx, viderDonneesCa } from '../aide/donnees-ca';
import { viderDevisClients } from '../aide/donnees-devis-clients';

import { figerDate } from '../aide/horloge';

figerDate();

/*
 * Moteur d'alertes côté serveur (route POST /api/alertes) : ouvre l'exécution (verrou
 * en base), fait évaluer les règles par la base, envoie ce qui est à envoyer, clôt.
 * Base PGlite migrée, Slack remplacé par une fonction d'envoi factice. Données inventées.
 * Le 09/12/2026 est un mercredi ; 20:00 à Paris = 19:00 UTC.
 */

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

const MERCREDI_SOIR = new Date('2026-12-09T19:05:00Z');

beforeEach(async () => {
  await base.exec('delete from alertes; delete from alertes_executions; delete from collect_runs;');
  await viderDevisClients(base);
  await viderDonneesCa(base);
  await insererCommerciaux(base);
  // Les exécutions de ce fichier ont lieu le soir, hors de la fenêtre du brief (C20) : seule
  // l'alerte du mercredi compte ici ; le brief a ses propres tests.
  await insererTransactions(base, [tx('2026-12-07', '5000.00', 'Commercial A')]);
  await base.query(`update airtable_transactions set cree_le = '2026-12-07T10:00:00Z' where cree_le is null`);
  await base.query(
    `insert into collect_runs (source, started_at, finished_at, status, row_count, mode) values ('airtable', $1, $2, 'succes', 1, 'incrementale')`,
    ['2026-12-09T18:59:00Z', '2026-12-09T19:00:00Z'],
  );
});

async function journal() {
  const { rows } = await base.query<{ regle: string; statut_envoi: string; envoi_essais: number; erreur_envoi: string | null }>(
    'select regle, statut_envoi, envoi_essais, erreur_envoi from alertes order by id',
  );
  return rows;
}

async function executions() {
  const { rows } = await base.query<{ statut: string; nb_envoyees: number | null; message: string | null; motifs: string[] }>(
    'select statut, nb_envoyees, message, motifs from alertes_executions order by id',
  );
  return rows;
}

describe('executerAlertes', () => {
  it('Slack non configuré : l’alerte reste visible au journal, « non_configure » dès l’évaluation, et l’exécution réussit', async () => {
    const resultat = await executerAlertes({ depot: creerDepotAlertesPglite(base), slack: { absentes: ['SLACK_BOT_TOKEN'] }, maintenant: () => MERCREDI_SOIR });
    expect(resultat).toMatchObject({ statut: 'succes', bloquee: false, slackConfigure: false, nbCreees: 1, nbEnvoyees: 0 });
    expect(await journal()).toEqual([{ regle: 'equipe_mercredi', statut_envoi: 'non_configure', envoi_essais: 0, erreur_envoi: null }]);
    const [execution] = await executions();
    expect(execution).toMatchObject({ statut: 'succes', nb_envoyees: 0 });
  });

  it('C19 : Slack branché après 10 jours d’alertes accumulées : aucun rattrapage, 0 envoi', async () => {
    for (let jour = 1; jour <= 10; jour++) {
      const instant = `2026-12-${String(jour).padStart(2, '0')}T19:05:00Z`;
      await base.query(
        `insert into collect_runs (source, started_at, finished_at, status, row_count, mode) values ('airtable', $1::timestamptz - interval '6 minutes', $1::timestamptz - interval '5 minutes', 'succes', 1, 'incrementale')`,
        [instant],
      );
      await executerAlertes({ depot: creerDepotAlertesPglite(base), slack: { absentes: ['SLACK_BOT_TOKEN', 'SLACK_DESTINATAIRE_ID'] }, maintenant: () => new Date(instant) });
    }
    expect((await journal()).length).toBeGreaterThanOrEqual(2); // les mercredis 02/12 et 09/12
    const envoyes: string[] = [];
    await base.query(`insert into collect_runs (source, started_at, finished_at, status, row_count, mode) values ('airtable', '2026-12-11T09:00:00Z', '2026-12-11T09:01:00Z', 'succes', 1, 'incrementale')`);
    const resultat = await executerAlertes({
      depot: creerDepotAlertesPglite(base),
      slack: async (t) => {
        envoyes.push(t);
      },
      maintenant: () => new Date('2026-12-11T09:10:00Z'),
    });
    // Seul part le brief du vendredi, évalué après le branchement (10:10, dans la fenêtre C20) ;
    // rien de ce qui s'est accumulé avant.
    expect(resultat).toMatchObject({ slackConfigure: true, nbEnvoyees: 1 });
    expect(envoyes).toHaveLength(1);
    expect(envoyes[0]).toMatch(/^Brief du matin : vendredi 11/);
    const { rows } = await base.query<{ statut_envoi: string }>(`select statut_envoi from alertes where evaluee_le < '2026-12-11T00:00:00Z' and declenchee`);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(new Set(rows.map((r) => r.statut_envoi))).toEqual(new Set(['non_configure']));
  });

  it('Slack configuré : envoie une fois ; relancé, n’envoie rien de plus (idempotent)', async () => {
    const envoyes: string[] = [];
    const slack = async (texte: string) => {
      envoyes.push(texte);
    };
    await executerAlertes({ depot: creerDepotAlertesPglite(base), slack, maintenant: () => MERCREDI_SOIR });
    await executerAlertes({ depot: creerDepotAlertesPglite(base), slack, maintenant: () => new Date('2026-12-09T20:05:00Z') });
    expect(envoyes).toHaveLength(1);
    expect(envoyes[0]).toMatch(/^Équipe sous 50 % de l’objectif ce mercredi/);
    expect(await journal()).toEqual([{ regle: 'equipe_mercredi', statut_envoi: 'envoye', envoi_essais: 1, erreur_envoi: null }]);
  });

  it('envoi en échec : inscrit avec son motif, retenté à l’exécution suivante', async () => {
    let essais = 0;
    const slack = async () => {
      essais += 1;
      if (essais === 1) throw new Error('Slack, chat.postMessage : réponse HTTP 503');
    };
    const premier = await executerAlertes({ depot: creerDepotAlertesPglite(base), slack, maintenant: () => MERCREDI_SOIR });
    expect(premier).toMatchObject({ statut: 'succes', nbEnvoyees: 0, nbEchecs: 1 });
    expect(await journal()).toEqual([{ regle: 'equipe_mercredi', statut_envoi: 'echec', envoi_essais: 1, erreur_envoi: 'Slack, chat.postMessage : réponse HTTP 503' }]);
    await executerAlertes({ depot: creerDepotAlertesPglite(base), slack, maintenant: () => new Date('2026-12-09T20:05:00Z') });
    expect(await journal()).toEqual([{ regle: 'equipe_mercredi', statut_envoi: 'envoye', envoi_essais: 2, erreur_envoi: null }]);
  });

  it('collecte Airtable en retard : rien n’est évalué ni envoyé ; l’exécution est « bloquee » avec le motif', async () => {
    const envoyes: string[] = [];
    const resultat = await executerAlertes({
      depot: creerDepotAlertesPglite(base),
      slack: async (t) => {
        envoyes.push(t);
      },
      maintenant: () => new Date('2026-12-09T21:30:00Z'),
    });
    expect(resultat).toMatchObject({ statut: 'succes', bloquee: true, nbCreees: 0, nbEnvoyees: 0 });
    expect(envoyes).toEqual([]);
    expect(await journal()).toEqual([]);
    const [execution] = await executions();
    expect(execution).toMatchObject({ statut: 'bloquee' });
    expect(execution!.motifs[0]).toMatch(/collecte Airtable en retard/);
  });

  it('une erreur de la base clôt l’exécution en échec avec son contexte, puis la remonte', async () => {
    const depot = creerDepotAlertesPglite(base);
    const casse = { ...depot, aEnvoyer: async () => Promise.reject(new Error('panne factice de la base')) };
    await expect(executerAlertes({ depot: casse, slack: async () => {}, maintenant: () => MERCREDI_SOIR })).rejects.toThrow(
      /alertes, exécution \d+, prise en charge des envois : panne factice de la base/,
    );
    expect((await executions())[0]).toMatchObject({ statut: 'echec', message: expect.stringMatching(/panne factice de la base/) });
  });
});

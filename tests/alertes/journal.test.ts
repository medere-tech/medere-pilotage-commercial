import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { executerAlertes } from '@/lib/alertes/executer-alertes';
import { listerJours, regrouperJournal, type BriefMontre } from '@/lib/alertes/journal';
import { creerLecteurPilotage, type LigneJournal } from '@/lib/alertes/lecteur-pilotage';

import { creerBaseMigree } from '../aide/base-test';
import { creerDepotAlertesPglite } from '../aide/depot-alertes-pglite';
import { insererCommerciaux, insererTransactions, tx, viderDonneesCa } from '../aide/donnees-ca';
import { devis, insererDevis, viderDevisClients } from '../aide/donnees-devis-clients';
import { rpcPglite } from '../aide/rpc-pglite';

import { figerDate } from '../aide/horloge';

figerDate();

/*
 * Page Alertes (lots 8 ter et 9.4b) : alertes du jour, briefs, alertes passées, chacune une
 * seule fois, avec l'envoi inscrit en base ; le reste dans le détail. Et une
 * alerte groupée dans un brief ne part jamais seule sur Slack. Moteur réel sur PGlite,
 * Slack factice, données inventées. Le 09/12/2026 est un mercredi (Paris = UTC + 1).
 */

let base: PGlite;
const A = 'recCOMMERCIALA01';
const ANNEE = '2026';

beforeAll(async () => {
  base = await creerBaseMigree();
});
afterAll(async () => {
  await base.close();
});
beforeEach(async () => {
  await base.exec(`delete from alertes; delete from alertes_executions; delete from collect_runs;
    update reglages set valeur = 900 where cle = 'heure_brief_matin'; update reglages set valeur = 2000 where cle = 'heure_alerte_mercredi';`);
  await viderDevisClients(base);
  await viderDonneesCa(base);
  await insererCommerciaux(base);
  await insererTransactions(base, [tx('2026-12-07', '500.00', 'Commercial A')]);
  await base.query(`update airtable_transactions set cree_le = '2026-02-01T10:00:00Z' where cree_le is null`);
});

/** Une exécution horaire réelle du moteur, les trois collectes fraîches ; rend les messages partis. */
async function heure(instant: string, options: { slack?: boolean } = {}): Promise<string[]> {
  for (const source of ['airtable', 'aircall', 'flunter']) {
    await base.query(
      `insert into collect_runs (source, started_at, finished_at, status, row_count, mode)
       values ($1, $2::timestamptz - interval '6 minutes', $2::timestamptz - interval '5 minutes', 'succes', 1, 'incrementale')`,
      [source, instant],
    );
  }
  const envoyes: string[] = [];
  await executerAlertes({
    depot: creerDepotAlertesPglite(base),
    slack: options.slack === false ? { absentes: ['SLACK_BOT_TOKEN'] } : async (t) => void envoyes.push(t),
    maintenant: () => new Date(instant),
  });
  return envoyes;
}
const journal = async (maintenant: string) => creerLecteurPilotage((f, a) => rpcPglite(base, f, a)).journal(30, new Date(maintenant));

describe('A4 : une alerte groupée dans un brief ne part jamais seule', () => {
  it('brief avec alertes et devis groupés : un seul message, et rien de plus aux heures suivantes', async () => {
    await heure('2026-12-08T08:10:00Z'); // mardi : premier brief, le stock est l'état initial
    await insererDevis(base, [devis('envoye', '2026-12-01T09:00:00Z', '300.00', A)]); // franchit 7 jours avant le brief de mercredi
    const messages = [...(await heure('2026-12-09T08:10:00Z')), ...(await heure('2026-12-09T09:10:00Z')), ...(await heure('2026-12-09T10:10:00Z'))];
    expect(messages).toHaveLength(1);
    const { rows } = await base.query<{ regle: string; statut_envoi: string; envoi_essais: number }>(
      `select regle, statut_envoi, envoi_essais from alertes where brief_id is not null`,
    );
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (const r of rows) expect(r).toMatchObject({ statut_envoi: 'dans_le_brief', envoi_essais: 0 });
  });

  it('alerte du mercredi réglée avant le brief : elle part seule et n’est pas reprise dans le brief', async () => {
    await base.query(`update reglages set valeur = 800 where cle = 'heure_alerte_mercredi'`);
    const messages = await heure('2026-12-09T08:10:00Z');
    expect(messages.filter((m) => m.includes('Équipe sous 50 %'))).toHaveLength(1);
    expect(messages).toHaveLength(2);
  });
});

const JOUR = '2026-12-09';

describe('regrouperJournal', () => {
  it('alertes du jour, briefs et alertes passées : chaque alerte une seule fois, avec son envoi réel', async () => {
    await base.query(`update reglages set valeur = 1 where cle = 'jours_sans_vente'`);
    await insererDevis(base, [devis('envoye', '2026-11-20T12:00:00Z', '200.00', A)]);
    await heure('2026-12-07T08:10:00Z'); // lundi : premier brief, le stock est l'état initial
    await insererDevis(base, [devis('envoye', '2026-12-01T09:00:00Z', '300.00', A), devis('envoye', '2026-12-01T10:00:00Z', '100.50', A)]);
    await heure('2026-12-09T08:10:00Z');
    await heure('2026-12-09T19:10:00Z');
    await base.query(`update reglages set valeur = 3 where cle = 'jours_sans_vente'`);
    const lignes = await journal('2026-12-09T20:00:00Z');
    const { aujourdhui, briefs, passees, details } = regrouperJournal(lignes, JOUR, ANNEE);

    // Les deux devis du brief font une alerte, avec le nombre et le montant inscrits par la base.
    const groupe = aujourdhui.filter((a) => a.regle === 'devis_franchis');
    expect(groupe).toHaveLength(1);
    expect(groupe[0]!.valeurs).toMatchObject({ nb: 2, montant: 400.5, seuil_jours: 7 });
    expect(groupe[0]!.noms).toEqual(['Commercial A']);
    expect(groupe[0]!.envoi).toMatchObject({ statut: 'envoye' });
    // L'alerte du soir, partie seule, garde sa propre heure.
    expect(aujourdhui.at(-1)).toMatchObject({ regle: 'equipe_mercredi', envoi: { statut: 'envoye' } });
    expect(new Date(aujourdhui.at(-1)!.envoi.le!).toISOString()).toBe('2026-12-09T19:10:00.000Z');
    // Même compte que la pastille du menu, calculée par la base.
    const { rows } = await base.query<{ nb: number }>(`select nb from nb_alertes_du_jour('2026-12-09T20:00:00Z')`);
    expect(aujourdhui).toHaveLength(rows[0]!.nb);

    expect(briefs.map((b) => b.jour)).toEqual(['2026-12-09', '2026-12-07']);
    expect(briefs[0]!.nbAlertes).toBe(aujourdhui.length - 1); // tout sauf celle du soir
    expect(passees.length).toBeGreaterThan(0);
    expect(passees.every((a) => a.jour === '2026-12-07')).toBe(true);
    const cles = [...aujourdhui, ...passees].map((a) => a.cle);
    expect(new Set(cles).size).toBe(cles.length);
    expect(details.every((d) => d.statut === 'pas d’alerte')).toBe(true);
  });

  it('brief jamais envoyé (Slack non branché) : dans la liste, avec son état exact', async () => {
    await heure('2026-12-08T08:10:00Z', { slack: false });
    const { briefs } = regrouperJournal(await journal('2026-12-08T12:00:00Z'), JOUR, ANNEE);
    expect(briefs).toMatchObject([{ jour: '2026-12-08', envoi: { statut: 'non_configure', le: null } }]);
  });

  const ligne = (l: Partial<LigneJournal>): LigneJournal => ({
    id: 1, regle: 'jours_sans_vente', cle: 'x', periodeDebut: null, periodeFin: null, commercialRecordId: null, devisRecordId: null, declenchee: true,
    valeurs: { nom: 'Commercial A', nb_jours: 3, jours: ['2026-12-16'], derniere_vente: null }, evalueeLe: '2026-12-22T08:10:00+00:00',
    statutEnvoi: 'dans_le_brief', statutEffectif: 'envoye', envoyeLe: '2026-12-22T08:10:05+00:00', erreurEnvoi: null, briefId: 9, ...l,
  });

  it('alerte groupée : l’envoi est celui de son brief', () => {
    const { passees } = regrouperJournal([ligne({ statutEffectif: 'echec', envoyeLe: null })], '2026-12-23', ANNEE);
    expect(passees).toMatchObject([{ jour: '2026-12-22', envoi: { statut: 'echec', le: null } }]);
  });

  it('alertes passées : la plus récente d’abord ; minuit passé, l’alerte du jour devient passée', () => {
    const lignes = ['2026-12-21T08:10:00Z', '2026-12-22T22:59:00Z', '2026-12-22T23:01:00Z'].map((le, i) => ligne({ id: i + 1, evalueeLe: le, envoyeLe: le }));
    const { aujourdhui, passees } = regrouperJournal(lignes, '2026-12-23', ANNEE);
    expect(aujourdhui.map((a) => a.cle)).toEqual(['3']);
    expect(passees.map((a) => a.cle)).toEqual(['2', '1']);
  });

  it('devis du stock de départ : comptés sur une ligne, jamais une alerte', () => {
    const stock = [1, 2, 3].map((id) => ligne({ id, regle: 'devis_non_signe', briefId: null, statutEnvoi: 'etat_initial', statutEffectif: 'etat_initial', envoyeLe: null }));
    expect(regrouperJournal(stock, '2026-12-22', ANNEE)).toEqual({ aujourdhui: [], briefs: [], passees: [], details: [], stockDevis: 3 });
  });
});

describe('listerJours : un jour ouvré sans brief se voit', () => {
  const brief = (jour: string) => ({ jour }) as BriefMontre;
  const ouvres = ['2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-28'];

  it('du plus récent au plus ancien ; rien avant le premier brief ; aujourd’hui seulement une fois sa fenêtre passée', () => {
    const briefs = [brief('2026-12-23'), brief('2026-12-21')];
    const jours = (passee: boolean) => listerJours(briefs, ouvres, '2026-12-28', passee).map((j) => [j.jour, j.brief !== null]);
    expect(jours(false)).toEqual([['2026-12-24', false], ['2026-12-23', true], ['2026-12-22', false], ['2026-12-21', true]]);
    expect(jours(true)[0]).toEqual(['2026-12-28', false]);
  });

  it('calendrier non lu : les briefs seuls, sans inventer de manque', () => {
    expect(listerJours([brief('2026-12-23')], null, '2026-12-28', true).map((j) => j.jour)).toEqual(['2026-12-23']);
  });
});

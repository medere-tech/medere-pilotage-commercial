import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { executerAlertes } from '@/lib/alertes/executer-alertes';
import { regrouperJournal } from '@/lib/alertes/journal';
import { creerLecteurPilotage, type LigneJournal } from '@/lib/alertes/lecteur-pilotage';

import { creerBaseMigree } from '../aide/base-test';
import { creerDepotAlertesPglite } from '../aide/depot-alertes-pglite';
import { insererCommerciaux, insererTransactions, tx, viderDonneesCa } from '../aide/donnees-ca';
import { devis, insererDevis, viderDevisClients } from '../aide/donnees-devis-clients';
import { rpcPglite } from '../aide/rpc-pglite';

import { figerDate } from '../aide/horloge';

figerDate();

/*
 * Lot 8 ter, partie A : la page Alertes montre ce que la directrice commerciale a reçu. Un bloc par brief avec
 * ses alertes dedans, un bloc par alerte envoyée seule ; le reste dans le détail. Et une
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

describe('regrouperJournal', () => {
  it('un bloc par message reçu, alertes du brief dans leur bloc, évaluations sans alerte dans le détail', async () => {
    await heure('2026-12-08T08:10:00Z');
    await insererDevis(base, [devis('envoye', '2026-12-01T09:00:00Z', '300.00', A)]);
    const [brief] = await heure('2026-12-09T08:10:00Z');
    const [seule] = await heure('2026-12-09T19:10:00Z');
    const lignes = await journal('2026-12-09T20:00:00Z');
    const { messages, details } = regrouperJournal(lignes, ANNEE);

    expect(messages.map((m) => m.titre)).toEqual(['Alerte du mercredi 09/12', 'Brief du mercredi 09/12', 'Brief du mardi 08/12']);
    expect(messages.map((m) => m.statut)).toEqual(['envoyée sur Slack à 20\u00a0h\u00a010', 'envoyé sur Slack à 9\u00a0h\u00a010', 'envoyé sur Slack à 9\u00a0h\u00a010']);
    expect(messages[0]!.contenu).toBe(seule);
    expect(messages[1]!.contenu.split('\n').slice(0, 3)).toEqual(brief!.split('\n').slice(0, 3));
    // Le brief ne donne que le compte des devis : le bloc les détaille, avec leur statut exact.
    expect(messages[1]!.devis).toEqual([expect.stringMatching(/^Devis non signé depuis 7 jours \(Commercial A\) : 300,00/)]);

    // Rien n'est répété : aucune ligne groupée ni envoyée dans le détail.
    const montrees = new Set(lignes.filter((l) => l.declenchee && (l.regle === 'brief_matin' || l.briefId !== null || l.statutEnvoi === 'envoye')).map((l) => l.id));
    expect(montrees.size).toBeGreaterThanOrEqual(5);
    for (const d of details) expect(montrees.has(d.id)).toBe(false);
    expect(details.every((d) => d.statut !== 'envoyé')).toBe(true);
    expect(details.some((d) => d.statut === 'pas d’alerte')).toBe(true);
  });

  it('brief jamais envoyé (Slack non branché) : dans le détail, pas parmi les messages reçus', async () => {
    await heure('2026-12-08T08:10:00Z', { slack: false });
    const { messages, details } = regrouperJournal(await journal('2026-12-08T12:00:00Z'), ANNEE);
    expect(messages).toEqual([]);
    expect(details.find((d) => d.titre === 'Brief du mardi 08/12')).toMatchObject({ statut: 'pas d’envoi : Slack n’était pas encore branché' });
  });

  const ligne = (l: Partial<LigneJournal>): LigneJournal => ({
    id: 1, regle: 'jours_sans_vente', cle: 'x', periodeDebut: null, periodeFin: null, commercialRecordId: null, devisRecordId: null, declenchee: true,
    valeurs: { nom: 'Commercial A', nb_jours: 3, jours: ['2026-12-16'], derniere_vente: null }, evalueeLe: '2026-12-22T08:10:00+00:00',
    statutEnvoi: 'dans_le_brief', envoyeLe: null, erreurEnvoi: null, briefId: 9, ...l,
  });

  it('alerte groupée : « dans le brief du mardi 22/12 », jamais « envoyé »', () => {
    // Brief hors de la fenêtre lue : l'alerte n'est pas perdue, et son statut reste exact.
    const { messages, details } = regrouperJournal([ligne({})], ANNEE);
    expect(messages).toEqual([]);
    expect(details).toMatchObject([{ statut: 'dans le brief du mardi 22/12' }]);
  });

  it.each([
    ['echec', 'échec de l’envoi sur Slack (trois essais au plus, un par heure)'],
    ['a_envoyer', 'en attente d’envoi'],
    ['expiree', 'pas d’envoi sur Slack : délai dépassé'],
  ])('envoi « %s » : visible parmi les messages, avec un statut exact', (statutEnvoi, attendu) => {
    const { messages } = regrouperJournal(
      [ligne({ regle: 'equipe_mercredi', briefId: null, statutEnvoi, valeurs: { seuil_pct: 50, heure: '20:10', ca_equipe: 1, objectif: 2, seuil_montant: 1 } })],
      ANNEE,
    );
    expect(messages).toMatchObject([{ statut: attendu }]);
  });

  it('devis du stock de départ : comptés sur une ligne, pas listés un par un', () => {
    const stock = [1, 2, 3].map((id) => ligne({ id, regle: 'devis_non_signe', briefId: null, statutEnvoi: 'etat_initial' }));
    const { messages, details, stockDevis } = regrouperJournal(stock, ANNEE);
    expect({ messages, details, stockDevis }).toEqual({ messages: [], details: [], stockDevis: 3 });
  });
});

import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { executerControleBrief, messageControle, type Cause } from '@/lib/alertes/controle-brief';
import { lireConfigControleBrief } from '@/lib/env/serveur';

import { creerBaseMigree } from '../aide/base-test';
import { creerDepotControleBriefPglite } from '../aide/depot-controle-brief-pglite';
import { defauts } from '../aide/textes';

/* Lot 9.5 (C56) : le message à Déthié et son envoi, sur la vraie base (PGlite) avec un Slack factice. */
const MERCREDI = '2026-12-09T09:30:00Z';
const ABSENT = { absentes: ['SLACK_SUPERVISION_ID'] };
const CAUSES: Cause[] = ['slack', 'envoi_interrompu', 'envoi_non_tente', 'slack_non_configure', 'aucun_passage', 'donnees_en_retard', 'calcul_en_echec', 'inconnue'];

let base: PGlite;
let messages: string[];
beforeAll(async () => {
  base = await creerBaseMigree();
});
afterAll(async () => {
  await base.close();
});
beforeEach(async () => {
  messages = [];
  await base.exec('delete from controles_brief; delete from alertes;');
});
const slack = async (texte: string) => void messages.push(texte);
const journal = async () => (await base.query('select statut_envoi, erreur_envoi, envoye_le is not null as date from controles_brief')).rows;
const briefEnvoye = () =>
  base.query(`insert into alertes (regle, cle, declenchee, valeurs, evaluee_le, statut_envoi, envoye_le)
              values ('brief_matin', '2026-12-09', true, '{}', '2026-12-09T08:10:00Z', 'envoye', '2026-12-09T08:10:05Z')`);

describe('executerControleBrief', () => {
  it('brief parti : aucun message', async () => {
    await briefEnvoye();
    expect(await executerControleBrief({ depot: creerDepotControleBriefPglite(base, MERCREDI), slack })).toMatchObject({ resultat: 'parti', envoi: 'sans_objet', slackConfigure: true });
    expect(messages).toEqual([]);
  });

  it('brief raté : un seul message, marqué envoyé, jamais répété', async () => {
    const lancer = () => executerControleBrief({ depot: creerDepotControleBriefPglite(base, MERCREDI), slack });
    expect(await lancer()).toMatchObject({ resultat: 'non_parti', envoi: 'envoye' });
    await lancer();
    expect(messages).toEqual([
      'Le brief du jour n’est pas parti (dernière erreur connue : la tâche du matin n’a pas tourné). L’essai de 11\u00a0h\u00a010 reste possible.',
    ]);
    expect(await journal()).toEqual([{ statut_envoi: 'envoye', erreur_envoi: null, date: true }]);
  });

  it.each([['jour férié', '2026-12-25T09:30:00Z'], ['week-end', '2026-12-12T09:30:00Z']])('%s : aucun message', async (_nom, instant) => {
    expect(await executerControleBrief({ depot: creerDepotControleBriefPglite(base, instant), slack })).toMatchObject({ resultat: 'non_controle', envoi: 'sans_objet' });
    expect(messages).toEqual([]);
  });

  it('secret absent : contrôle fait et journalisé, état « non configuré »', async () => {
    expect(await executerControleBrief({ depot: creerDepotControleBriefPglite(base, MERCREDI), slack: ABSENT })).toMatchObject({ resultat: 'non_parti', envoi: 'non_configure', slackConfigure: false });
    expect(await journal()).toEqual([{ statut_envoi: 'non_configure', erreur_envoi: null, date: false }]);
  });

  it('Slack en panne : l’échec est gardé au journal', async () => {
    const panne = async () => { throw new Error('Slack, chat.postMessage : réponse HTTP 503'); };
    expect(await executerControleBrief({ depot: creerDepotControleBriefPglite(base, MERCREDI), slack: panne })).toMatchObject({ resultat: 'non_parti', envoi: 'echec' });
    expect(await journal()).toEqual([{ statut_envoi: 'echec', erreur_envoi: 'Slack, chat.postMessage : réponse HTTP 503', date: false }]);
  });
});

describe('messageControle', () => {
  it.each(CAUSES)('%s : deux phrases simples, sans montant, sans nom, sans code', (cause) => {
    for (const essai of [new Date('2026-12-09T10:10:00Z'), null]) {
      const texte = messageControle({ cause, prochainEssai: essai });
      expect(defauts(texte)).toEqual([]);
      expect(texte.match(/\.(\s|$)/g)).toHaveLength(2);
      expect(texte).not.toMatch(/€|HTTP|_/);
      expect(texte).toMatch(/^Le brief du jour n’est pas parti \(dernière erreur connue : /);
      expect(texte).toContain(essai ? 'L’essai de 11\u00a0h\u00a010 reste possible.' : 'Aucun autre essai n’est prévu aujourd’hui.');
    }
  });
});

describe('lireConfigControleBrief', () => {
  it('lit le jeton et le destinataire de supervision, jamais celui des alertes', () => {
    expect(lireConfigControleBrief({ SLACK_BOT_TOKEN: 'xoxb-factice', SLACK_SUPERVISION_ID: 'UFACTICE02', SLACK_DESTINATAIRE_ID: 'UFACTICE01' })).toEqual({ jeton: 'xoxb-factice', destinataire: 'UFACTICE02' });
  });
  it('absent : nommé, sans repli sur la destinataire des alertes', () => {
    expect(lireConfigControleBrief({ SLACK_BOT_TOKEN: 'xoxb-factice', SLACK_DESTINATAIRE_ID: 'UFACTICE01' })).toEqual(ABSENT);
  });
  it('même personne que la destinataire des alertes : refusé, donc non configuré', () => {
    expect(lireConfigControleBrief({ SLACK_BOT_TOKEN: 'xoxb-factice', SLACK_SUPERVISION_ID: 'UFACTICE01', SLACK_DESTINATAIRE_ID: 'UFACTICE01' })).toEqual(ABSENT);
  });
});
